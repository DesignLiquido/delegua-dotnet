import {
    AcessoMetodo,
    AcessoMetodoOuPropriedade,
    AcessoIndiceVariavel,
    AcessoIntervaloVariavel,
    AtribuicaoMultipla,
    AtribuicaoPorIndice,
    Agrupamento,
    Atribuir,
    Binario,
    Chamada,
    DefinirValor,
    Dicionario,
    Isto,
    Literal,
    Logico,
    SeTernario,
    Super,
    TuplaN,
    Unario,
    Variavel,
    Vetor,
} from '@designliquido/delegua';

import { AlargamentoDeVariavel, PresencaDeVariavel } from './compilador-base';
import { ErroCompilador } from './erros/erro-compilador';
import { REGEX_INTERPOLACAO } from './escrita';
import { MENSAGEM_INDICE_TUPLA, MENSAGEM_INDICE_VETOR } from './indice-cil';
import {
    CONVERSOES,
    ERRO_ATRIBUICAO_POR_INDICE_SEM_COLECAO,
    ERRO_TUPLA_IMUTAVEL,
    METODOS_VETOR,
    erroNuloPrimitivo,
    mensagemOperandoNulo,
} from './inferencia-tipos';
import { FIM_OMITIDO, INICIO_OMITIDO } from './intervalo-cil';
import { CompiladorMetodosNativos } from './metodos-nativos';
import {
    ParametroCompilado,
    TIPO_EXCECAO,
    TIPO_LISTA_CIL,
    VariavelLocal,
    ehConcatenacaoDeTexto,
    formatarDouble,
    instrucaoCarregarTexto,
    instrucaoValorPadrao,
    obterTipoElementoTupla,
    obterTipoElementoVetor,
    obterTiposDicionario,
    tipoEhColecaoEscrita,
    tipoEhDicionario,
    tipoEhNumerico,
    tipoEhPrimitivoSuportado,
    tipoEhTexto,
    tipoEhTupla,
    tipoEhVetor,
    tipoGuardaNuloEmPresenca,
    parametroTruncaNumero,
    posicaoElementoNomeadoTupla,
    temValorPadrao,
    tiposCilDaAssinatura,
} from './tipos';

/**
 * Visitantes de expressões: literais, coleções, variáveis, acessos por índice,
 * operadores, atribuições, chamadas e acessos a propriedades, além das condições
 * e da conversão de valores para lógico.
 */
export abstract class CompiladorExpressoes extends CompiladorMetodosNativos {
    /**
     * Diz se `construto.aceitar(this)` deixa um valor na pilha. Atribuições usadas como
     * valor deixam o valor atribuído; em declarações elas passam por
     * `emitirConstrutoComoDeclaracao`, que as emite sem valor.
     */
    private construtoDeixaValorNaPilha(construto: any): boolean {
        if (construto instanceof AtribuicaoMultipla) {
            return false;
        }

        if (construto instanceof Chamada) {
            try {
                return this.resolverTipoConstruto(construto) !== 'vazio';
            } catch {
                return true;
            }
        }

        return true;
    }

    protected async emitirSaltoCondicional(construto: any, rotulo: string, saltarQuandoVerdadeiro: boolean): Promise<void> {
        const tipo = await construto.aceitar(this as any);
        this.emitirValorLogico(construto, tipo);
        this.instrucoes.push(`${saltarQuandoVerdadeiro ? 'brtrue' : 'brfalse'} ${rotulo}`);
    }

    /**
     * Troca o valor de `construto`, já na pilha, pelo lógico que o interpretador usa
     * numa condição: números são falsos só quando valem zero (ou `NaN`), e textos,
     * vetores, dicionários e objetos são verdadeiros, mesmo vazios, exceto quando são
     * `nulo`. O teste da referência só é emitido quando o valor pode ser nulo.
     */
    private emitirValorLogico(construto: any, tipo: string): void {
        switch (tipo) {
            case 'logico':
                return;
            case 'inteiro':
                this.instrucoes.push('ldc.i4.0', 'cgt.un');
                return;
            case 'numero':
                this.instrucoes.push('call float64 [mscorlib]System.Math::Abs(float64)', 'ldc.r8 0.0', 'cgt');
                return;
            case 'nulo':
                this.instrucoes.push('pop', 'ldc.i4.0');
                return;
            default:
                if (!this.construtoDeixaValorNaPilha(construto)) {
                    this.instrucoes.push('ldc.i4.1');
                } else if (this.podeSerNulo(construto)) {
                    this.instrucoes.push('ldnull', 'cgt.un');
                } else {
                    this.instrucoes.push('pop', 'ldc.i4.1');
                }
        }
    }

    /**
     * `logico(x)` (ou `lógico(x)`), como a biblioteca do interpretador: um texto é falso
     * quando, sem os espaços das pontas, é vazio ou `falso`; `nulo` é falso; os demais
     * valores seguem a regra das condições (`emitirValorLogico`).
     */
    private async emitirConversaoLogica(nome: string, expressao: Chamada): Promise<string> {
        if (expressao.argumentos.length !== 1) {
            throw new ErroCompilador(`Função '${nome}' espera 1 argumento.`, expressao.linha);
        }

        const argumento = expressao.argumentos[0];
        const tipo = await argumento.aceitar(this as any);
        if (!tipoEhTexto(tipo)) {
            this.emitirValorLogico(argumento, tipo);
            return 'logico';
        }

        const vazio = this.gerarRotulo();
        const fim = this.gerarRotulo();
        if (this.podeSerNulo(argumento)) {
            this.instrucoes.push('dup', `brfalse ${vazio}`);
        }
        this.instrucoes.push(
            'callvirt instance string [mscorlib]System.String::Trim()',
            'dup',
            'callvirt instance int32 [mscorlib]System.String::get_Length()',
            `brfalse ${vazio}`,
            instrucaoCarregarTexto('falso'),
            'call bool [mscorlib]System.String::op_Equality(string, string)',
            'ldc.i4.0',
            'ceq',
            `br ${fim}`
        );
        this.emitirRotulo(vazio);
        this.instrucoes.push('pop', 'ldc.i4.0');
        this.emitirRotulo(fim);
        return 'logico';
    }

    private async emitirOperacaoComparacao(expressao: Binario, tipoComparacao: string): Promise<void> {
        const tipoEsquerdo = this.resolverTipoConstruto(expressao.esquerda);
        const tipoDireito = this.resolverTipoConstruto(expressao.direita);
        const igualdade = tipoComparacao === 'IGUAL_IGUAL' || tipoComparacao === 'DIFERENTE';

        // `x == nulo` com um tipo de referência compara a referência; `nulo == nulo` é verdadeiro.
        if (
            igualdade &&
            (tipoEsquerdo === 'nulo' || tipoDireito === 'nulo') &&
            this.tipoAceitaNulo(tipoEsquerdo) &&
            this.tipoAceitaNulo(tipoDireito)
        ) {
            await expressao.esquerda.aceitar(this as any);
            await expressao.direita.aceitar(this as any);
            this.instrucoes.push('ceq');
            if (tipoComparacao === 'DIFERENTE') {
                this.instrucoes.push('ldc.i4.0', 'ceq');
            }
            return;
        }

        // `n == nulo` com `n` primitivo testa a presença; sem presença, `n` nunca é nulo.
        if (
            igualdade &&
            (tipoEsquerdo === 'nulo' || tipoDireito === 'nulo') &&
            tipoGuardaNuloEmPresenca(tipoEsquerdo === 'nulo' ? tipoDireito : tipoEsquerdo)
        ) {
            for (const [lado, tipo] of [
                [expressao.esquerda, tipoEsquerdo],
                [expressao.direita, tipoDireito],
            ] as [any, string][]) {
                if (tipo === 'nulo') {
                    await this.emitirNuloSemValor(lado);
                } else if (!(await this.emitirLeituraOpcional(lado))) {
                    await lado.aceitar(this as any);
                    this.instrucoes.push('pop', 'ldc.i4.1');
                }
            }
            if (tipoComparacao === 'IGUAL_IGUAL') {
                this.instrucoes.push('ldc.i4.0', 'ceq');
            }
            return;
        }

        const tiposPrimitivosIguais =
            (tipoEhNumerico(tipoEsquerdo) && tipoEhNumerico(tipoDireito)) || (tipoEsquerdo === 'logico' && tipoDireito === 'logico');
        if (
            igualdade &&
            tiposPrimitivosIguais &&
            (this.ehLeituraOpcional(expressao.esquerda) || this.ehLeituraOpcional(expressao.direita))
        ) {
            await this.emitirIgualdadeComPresenca(expressao, tipoEsquerdo, tipoDireito, tipoComparacao === 'DIFERENTE');
            return;
        }

        const ordem = ['MAIOR', 'MAIOR_IGUAL', 'MENOR', 'MENOR_IGUAL'].includes(tipoComparacao);
        // O literal `nulo` numa comparação de ordem sempre falha no interpretador.
        if (ordem && (tipoEsquerdo === 'nulo' || tipoDireito === 'nulo')) {
            throw new ErroCompilador(mensagemOperandoNulo(expressao.operador.lexema, true), expressao.linha);
        }

        if (tipoEhNumerico(tipoEsquerdo) && tipoEhNumerico(tipoDireito)) {
            const tipoPrevalente = tipoEsquerdo === 'numero' || tipoDireito === 'numero' ? 'numero' : 'inteiro';

            if (ordem) {
                await this.emitirOperandosExigindoValor(expressao, tipoPrevalente, true);
            } else {
                await expressao.esquerda.aceitar(this as any);
                if (tipoEsquerdo !== tipoPrevalente) this.instrucoes.push('conv.r8');

                await expressao.direita.aceitar(this as any);
                if (tipoDireito !== tipoPrevalente) this.instrucoes.push('conv.r8');
            }

            switch (tipoComparacao) {
                case 'MAIOR':
                    this.instrucoes.push('cgt');
                    return;
                case 'MAIOR_IGUAL':
                    this.instrucoes.push('clt');
                    this.instrucoes.push('ldc.i4.0');
                    this.instrucoes.push('ceq');
                    return;
                case 'MENOR':
                    this.instrucoes.push('clt');
                    return;
                case 'MENOR_IGUAL':
                    this.instrucoes.push('cgt');
                    this.instrucoes.push('ldc.i4.0');
                    this.instrucoes.push('ceq');
                    return;
                case 'IGUAL_IGUAL':
                    this.instrucoes.push('ceq');
                    return;
                case 'DIFERENTE':
                    this.instrucoes.push('ceq');
                    this.instrucoes.push('ldc.i4.0');
                    this.instrucoes.push('ceq');
                    return;
            }
        }

        // Texto e caractere se comparam como textos: `'a' == "a"` é verdadeiro.
        if ((tipoComparacao === 'IGUAL_IGUAL' || tipoComparacao === 'DIFERENTE') && tipoEhTexto(tipoEsquerdo) && tipoEhTexto(tipoDireito)) {
            await expressao.esquerda.aceitar(this as any);
            await expressao.direita.aceitar(this as any);
            this.instrucoes.push('call bool [mscorlib]System.String::op_Equality(string, string)');
            if (tipoComparacao === 'DIFERENTE') {
                this.instrucoes.push('ldc.i4.0');
                this.instrucoes.push('ceq');
            }
            return;
        }

        // Ordem entre textos: o interpretador compara como o JavaScript, unidade UTF-16 a
        // unidade UTF-16, que é o que `String.CompareOrdinal` faz.
        if (ordem && tipoEhTexto(tipoEsquerdo) && tipoEhTexto(tipoDireito)) {
            await this.emitirOperandosExigindoValor(expressao, undefined, true);
            this.instrucoes.push('call int32 [mscorlib]System.String::CompareOrdinal(string, string)', 'ldc.i4.0');
            switch (tipoComparacao) {
                case 'MAIOR':
                    this.instrucoes.push('cgt');
                    return;
                case 'MAIOR_IGUAL':
                    this.instrucoes.push('clt', 'ldc.i4.0', 'ceq');
                    return;
                case 'MENOR':
                    this.instrucoes.push('clt');
                    return;
                case 'MENOR_IGUAL':
                    this.instrucoes.push('cgt', 'ldc.i4.0', 'ceq');
                    return;
            }
        }

        if ((tipoComparacao === 'IGUAL_IGUAL' || tipoComparacao === 'DIFERENTE') && tipoEsquerdo === 'logico' && tipoDireito === 'logico') {
            await expressao.esquerda.aceitar(this as any);
            await expressao.direita.aceitar(this as any);
            this.instrucoes.push('ceq');
            if (tipoComparacao === 'DIFERENTE') {
                this.instrucoes.push('ldc.i4.0');
                this.instrucoes.push('ceq');
            }
            return;
        }

        throw new ErroCompilador(`Comparação '${expressao.operador.lexema}' não implementada para '${tipoEsquerdo}' e '${tipoDireito}'.`);
    }

    /**
     * `a == b` com valores primitivos em que algum lado pode ser nulo (variável com presença
     * ou leitura de dicionário): iguais quando os dois são nulos, ou os dois presentes com
     * o mesmo valor. Como o valor de um nulo é sempre o padrão (zero), basta comparar os
     * valores e as presenças. Cada lado vai para temporários na ordem de avaliação.
     */
    private async emitirIgualdadeComPresenca(
        expressao: Binario,
        tipoEsquerdo: string,
        tipoDireito: string,
        diferente: boolean
    ): Promise<void> {
        const tipoComum =
            tipoEsquerdo === 'logico' ? 'logico' : tipoEsquerdo === 'numero' || tipoDireito === 'numero' ? 'numero' : 'inteiro';
        const lados: Array<{ valor: VariavelLocal; presenca?: VariavelLocal }> = [];
        for (const [lado, tipo] of [
            [expressao.esquerda, tipoEsquerdo],
            [expressao.direita, tipoDireito],
        ] as [any, string][]) {
            let presenca: VariavelLocal | undefined;
            const opcional = await this.emitirLeituraOpcional(lado);
            if (opcional) {
                presenca = this.reservarLocalTemporario('logico');
                this.emitirArmazenamentoVariavel(presenca);
                this.emitirCarregamentoVariavel(opcional);
            } else {
                await lado.aceitar(this as any);
            }
            if (tipo !== tipoComum) this.instrucoes.push('conv.r8');
            const valor = this.reservarLocalTemporario(tipoComum);
            this.emitirArmazenamentoVariavel(valor);
            lados.push({ valor, presenca });
        }

        for (const { valor } of lados) this.emitirCarregamentoVariavel(valor);
        this.instrucoes.push('ceq');
        for (const { presenca } of lados) {
            if (presenca) this.emitirCarregamentoVariavel(presenca);
            else this.instrucoes.push('ldc.i4.1');
        }
        this.instrucoes.push('ceq', 'and');
        if (diferente) {
            this.instrucoes.push('ldc.i4.0', 'ceq');
        }
    }

    /**
     * Emite os dois operandos de uma conta ou de uma comparação de ordem, convertidos para
     * `tipoComum` quando dado. Desde a 1.30, o interpretador avalia os dois e lança
     * `Operando nulo em operação aritmética '+'.` (ou `em comparação '<'.`) se algum for
     * nulo. Só os que podem ser nulos pagam o teste: a leitura opcional primitiva (variável
     * com presença ou chave de dicionário, pela presença) e o texto que `podeSerNulo` (pela
     * referência). A presença da esquerda vai para um temporário quando a direita pode ter
     * efeitos, para o erro sair depois de avaliá-la, como no interpretador.
     */
    private async emitirOperandosExigindoValor(expressao: Binario, tipoComum: string | undefined, comparacao: boolean): Promise<void> {
        let presencaEsquerda: VariavelLocal | undefined;
        for (const [lado, ehDireita] of [
            [expressao.esquerda, false],
            [expressao.direita, true],
        ] as [any, boolean][]) {
            const tipo = this.resolverTipoConstruto(lado);
            let valor: VariavelLocal | undefined;
            let verificar = false;
            if (tipoGuardaNuloEmPresenca(tipo) && this.ehLeituraOpcional(lado)) {
                // A presença fica na pilha, e o valor, no local devolvido.
                valor = await this.emitirLeituraOpcional(lado);
                verificar = true;
            } else {
                await lado.aceitar(this as any);
                if (!tipoGuardaNuloEmPresenca(tipo) && this.podeSerNulo(lado)) {
                    this.instrucoes.push('dup', 'ldnull', 'cgt.un');
                    verificar = true;
                }
            }

            if (verificar && !ehDireita && !this.semEfeitos(expressao.direita)) {
                presencaEsquerda = this.reservarLocalTemporario('logico');
                this.emitirArmazenamentoVariavel(presencaEsquerda);
            } else if (verificar || presencaEsquerda) {
                if (presencaEsquerda) {
                    this.emitirCarregamentoVariavel(presencaEsquerda);
                    if (verificar) this.instrucoes.push('and');
                }
                this.emitirExigenciaOperando(expressao.operador.lexema, comparacao);
            }

            if (valor) this.emitirCarregamentoVariavel(valor);
            if (tipoComum && tipo !== tipoComum) this.instrucoes.push('conv.r8');
        }
    }

    // Construto cuja avaliação não tem efeitos nem pode lançar: literal ou variável.
    private semEfeitos(construto: any): boolean {
        while (construto instanceof Agrupamento) {
            construto = (construto as any).expressao;
        }

        return construto instanceof Literal || construto instanceof Variavel;
    }

    // Consome a presença do topo da pilha e lança o erro do operando nulo se estiver desligada.
    private emitirExigenciaOperando(operador: string, comparacao: boolean): void {
        this.usaExigenciaOperando = true;
        this.instrucoes.push(
            instrucaoCarregarTexto(operador),
            comparacao ? 'ldc.i4.1' : 'ldc.i4.0',
            "call void 'exigir_operando'(bool, string, bool)"
        );
    }

    async visitarExpressaoSeTernario(expressao: SeTernario): Promise<string> {
        // Num lugar de tipo de coleção, os ramos literais assumem o tipo dele (`ternarioCabeNoDestino`).
        const tipo = this.tiposDeLiteralNoDestino.get(expressao) ?? this.resolverTipoTernario(expressao);
        const rotuloSenao = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        await this.emitirSaltoCondicional(expressao.condicao, rotuloSenao, false);
        await this.emitirConstrutoExigindoValor(expressao.expressaoSe, tipo);
        this.instrucoes.push(`br ${rotuloFim}`);
        this.emitirRotulo(rotuloSenao);
        await this.emitirConstrutoExigindoValor(expressao.expressaoSenao, tipo);
        this.emitirRotulo(rotuloFim);
        return tipo;
    }

    // Avalia um valor do tipo `nulo` que não vai para a pilha: o literal não gera nada.
    protected async emitirNuloSemValor(construto: any): Promise<void> {
        if (construto instanceof Literal) return;
        await construto.aceitar(this as any);
        this.instrucoes.push('pop');
    }

    // Recusa atribuir a uma constante, como o interpretador faz em tempo de execução.
    private verificarAtribuivel(nome: string, variavel: VariavelLocal, linha?: number): void {
        if (variavel.constante) {
            throw new ErroCompilador(`Constante '${nome}' não pode receber novos valores.`, linha);
        }
    }

    async visitarExpressaoLiteral(expressao: Literal): Promise<string> {
        const tipo = this.resolverTipoConstruto(expressao);
        switch (tipo) {
            case 'inteiro':
                this.instrucoes.push(`ldc.i4 ${expressao.valor}`);
                break;
            case 'numero':
                this.instrucoes.push(`ldc.r8 ${formatarDouble(expressao.valor as number)}`);
                break;
            case 'logico':
                this.instrucoes.push(expressao.valor ? 'ldc.i4.1' : 'ldc.i4.0');
                break;
            case 'nulo':
                this.instrucoes.push('ldnull');
                break;
            case 'caractere':
                this.instrucoes.push(instrucaoCarregarTexto(expressao.valor as string));
                break;
            case 'texto':
                if (REGEX_INTERPOLACAO.test(expressao.valor as string)) {
                    await this.emitirTextoInterpolado(expressao.valor as string, expressao.linha);
                } else {
                    this.instrucoes.push(instrucaoCarregarTexto(expressao.valor as string));
                }
                break;
            default:
                throw new ErroCompilador(`Literal de tipo '${tipo}' não implementado.`);
        }
        return tipo;
    }

    async visitarExpressaoVetor(expressao: Vetor): Promise<string> {
        // O literal num lugar de tipo de vetor tem o tipo dele (`emitirConstrutoParaTipoEsperado`).
        const tipoDestino = this.tiposDeLiteralNoDestino.get(expressao);
        const tipoVetor = tipoDestino ?? this.resolverTipoConstruto(expressao);
        const tipoElemento = obterTipoElementoVetor(tipoVetor);
        const tipoVetorCil = this.mapearTipoVetorCil(tipoElemento);

        this.instrucoes.push(`newobj instance void ${tipoVetorCil}::.ctor()`);

        for (const elemento of expressao.elementos) {
            this.instrucoes.push('dup');
            if (tipoDestino || this.ehLeituraOpcionalPrimitiva(elemento)) {
                await this.emitirConstrutoExigindoValor(elemento, tipoElemento);
            } else {
                const tipoAtual = this.resolverTipoConstruto(elemento);
                await elemento.aceitar(this as any);
                if (tipoElemento === 'numero' && tipoAtual === 'inteiro') {
                    this.instrucoes.push('conv.r8');
                }
            }
            this.instrucoes.push(`callvirt instance void ${tipoVetorCil}::Add(!0)`);
        }

        return tipoVetor;
    }

    async visitarExpressaoTuplaN(expressao: TuplaN): Promise<string> {
        const tipoTupla = this.resolverTipoConstruto(expressao);
        const tipoElemento = obterTipoElementoTupla(tipoTupla);
        const tipoElementoCil = this.mapearTipoElementoCil(tipoElemento);

        this.instrucoes.push(`ldc.i4 ${expressao.elementos.length}`);
        this.instrucoes.push(`newarr ${tipoElementoCil}`);

        for (let indice = 0; indice < expressao.elementos.length; indice++) {
            const elemento = expressao.elementos[indice];
            const tipoAtual = this.resolverTipoConstruto(elemento);
            this.instrucoes.push('dup');
            this.instrucoes.push(`ldc.i4 ${indice}`);
            if (this.ehLeituraOpcionalPrimitiva(elemento)) {
                await this.emitirConstrutoExigindoValor(elemento, tipoElemento);
            } else {
                await elemento.aceitar(this as any);
                if (tipoElemento === 'numero' && tipoAtual === 'inteiro') {
                    this.instrucoes.push('conv.r8');
                }
            }

            this.instrucoes.push(
                tipoElementoCil === 'int32' || tipoElementoCil === 'bool'
                    ? `stelem.i4`
                    : tipoElementoCil === 'float64'
                      ? `stelem.r8`
                      : tipoElementoCil === 'string'
                        ? `stelem.ref`
                        : `stelem ${tipoElementoCil}`
            );
        }

        return tipoTupla;
    }

    async visitarExpressaoDicionario(expressao: Dicionario): Promise<string> {
        // O literal num lugar de tipo de dicionário tem o tipo dele (`emitirConstrutoParaTipoEsperado`).
        const tipoDicionario = this.tiposDeLiteralNoDestino.get(expressao) ?? this.resolverTipoConstruto(expressao);
        const tipos = obterTiposDicionario(tipoDicionario);
        const tipoDicionarioCil = this.mapearTipoCil(tipoDicionario);

        this.instrucoes.push(`newobj instance void ${tipoDicionarioCil}::.ctor()`);

        for (let indice = 0; indice < expressao.chaves.length; indice++) {
            this.instrucoes.push('dup');
            const chave = expressao.chaves[indice];
            await this.emitirChaveDicionario(chave, this.resolverTipoIndiceDicionario(chave, tipos.chave));

            const valor = expressao.valores[indice];
            await this.emitirConstrutoExigindoValor(valor, tipos.valor);

            this.instrucoes.push(`callvirt instance void ${tipoDicionarioCil}::set_Item(!0, !1)`);
        }

        return tipoDicionario;
    }

    async visitarExpressaoDeVariavel(expressao: Variavel): Promise<string> {
        const local = this.variaveis.get(expressao.simbolo.lexema);
        if (!local) throw new ErroCompilador(`Variável '${expressao.simbolo.lexema}' não declarada.`);
        this.emitirCarregamentoVariavel(local);
        return local.tipoDelegua;
    }

    async visitarExpressaoAcessoIndiceVariavel(expressao: AcessoIndiceVariavel): Promise<string> {
        const tipoEntidade = this.resolverTipoConstruto(expressao.entidadeChamada);
        if (tipoEhVetor(tipoEntidade)) {
            const tipoElemento = obterTipoElementoVetor(tipoEntidade);
            const tipoVetorCil = this.mapearTipoVetorCil(tipoElemento);
            const tipoIndice = this.resolverTipoConstruto(expressao.indice);
            if (!tipoEhNumerico(tipoIndice)) {
                throw new ErroCompilador('Índice de vetor deve ser numérico.');
            }

            await expressao.entidadeChamada.aceitar(this as any);
            this.instrucoes.push('dup');
            await expressao.indice.aceitar(this as any);
            if (tipoIndice === 'numero') {
                throw new ErroCompilador('Índice de vetor deve ser inteiro nesta fase do compilador.');
            }

            this.emitirNormalizacaoIndice(MENSAGEM_INDICE_VETOR);
            this.instrucoes.push(`callvirt instance !0 ${tipoVetorCil}::get_Item(int32)`);
            return tipoElemento;
        }

        if (tipoEhTupla(tipoEntidade)) {
            const tipoElemento = obterTipoElementoTupla(tipoEntidade);
            const tipoIndice = this.resolverTipoConstruto(expressao.indice);
            if (!tipoEhNumerico(tipoIndice)) {
                throw new ErroCompilador('Índice de tupla deve ser numérico.');
            }

            await expressao.entidadeChamada.aceitar(this as any);
            this.instrucoes.push('dup');
            await expressao.indice.aceitar(this as any);
            if (tipoIndice === 'numero') {
                throw new ErroCompilador('Índice de tupla deve ser inteiro nesta fase do compilador.');
            }

            this.emitirNormalizacaoIndice(MENSAGEM_INDICE_TUPLA);
            this.instrucoes.push(this.instrucaoCarregarElementoTupla(tipoElemento));
            return tipoElemento;
        }

        if (tipoEhDicionario(tipoEntidade)) {
            const valor = await this.emitirBuscaDicionario(expressao, tipoEntidade);
            this.instrucoes.push('pop');
            this.emitirCarregamentoVariavel(valor);
            return valor.tipoDelegua;
        }

        if (tipoEhTexto(tipoEntidade)) {
            await this.emitirCaractereDeTexto(expressao);
            return 'caractere';
        }

        throw new ErroCompilador('Acesso por índice suportado apenas para vetores, tuplas, dicionários e textos nesta fase do compilador.');
    }

    /**
     * `colecao[inicio:fim:passo]` em vetores, tuplas e textos, com qualquer parte omitida,
     * como no interpretador: devolve uma coleção nova do mesmo tipo (texto de texto, tupla de
     * tupla). Limites negativos contam do fim, os que passam da coleção são ignorados, e o
     * passo pode ser negativo; passo zero lança o erro do interpretador. A conta dos índices
     * fica nos auxiliares de `intervalo-cil.ts`, que recebem os limites omitidos num campo
     * de bits.
     */
    async visitarExpressaoAcessoIntervaloVariavel(expressao: AcessoIntervaloVariavel): Promise<string> {
        const { entidadeChamada, indiceInicio, indiceFim, indicePasso } = expressao;
        const tipoColecao = this.resolverTipoConstruto(entidadeChamada);
        const tipoAuxiliar = tipoEhVetor(tipoColecao)
            ? 'vetor'
            : tipoEhTupla(tipoColecao)
              ? 'tupla'
              : tipoEhTexto(tipoColecao)
                ? 'texto'
                : undefined;
        if (!tipoAuxiliar) {
            throw new ErroCompilador(`Acesso por intervalo suportado apenas em vetores, tuplas e textos, mas recebeu '${tipoColecao}'.`);
        }

        for (const indice of [indiceInicio, indiceFim, indicePasso]) {
            if (indice && this.resolverTipoConstruto(indice) !== 'inteiro') {
                throw new ErroCompilador(
                    indice === indicePasso ? 'Passo de intervalo deve ser inteiro.' : 'Índice de intervalo deve ser inteiro.'
                );
            }
        }

        await entidadeChamada.aceitar(this);
        for (const [indice, padrao] of [
            [indiceInicio, 0],
            [indiceFim, 0],
            [indicePasso, 1],
        ] as const) {
            if (indice) {
                await this.emitirConstrutoExigindoValor(indice, 'inteiro');
            } else {
                this.instrucoes.push(`ldc.i4.${padrao}`);
            }
        }
        const omitidos = (indiceInicio ? 0 : INICIO_OMITIDO) | (indiceFim ? 0 : FIM_OMITIDO);
        this.instrucoes.push(`ldc.i4.${omitidos}`);

        this.auxiliaresDeIntervalo.add(tipoAuxiliar);
        const argumentos = 'int32, int32, int32, int32';
        if (tipoAuxiliar === 'texto') {
            this.instrucoes.push(`call string 'fatiar_texto_intervalo'(string, ${argumentos})`);
        } else if (tipoAuxiliar === 'tupla') {
            const tipoElemento = this.mapearTipoElementoCil(obterTipoElementoTupla(tipoColecao));
            this.instrucoes.push(`call !!0[] 'fatiar_tupla'<${tipoElemento}>(!!0[], ${argumentos})`);
        } else {
            const tipoElemento = this.mapearTipoElementoCil(obterTipoElementoVetor(tipoColecao));
            this.instrucoes.push(`call ${TIPO_LISTA_CIL}<!!0> 'fatiar_vetor'<${tipoElemento}>(${TIPO_LISTA_CIL}<!!0>, ${argumentos})`);
        }
        return tipoAuxiliar === 'texto' ? 'texto' : tipoColecao;
    }

    async visitarExpressaoAgrupamento(expressao: Agrupamento): Promise<string> {
        return await (expressao as any).expressao.aceitar(this as any);
    }

    async visitarExpressaoBinaria(expressao: Binario): Promise<string> {
        if (['MAIOR', 'MAIOR_IGUAL', 'MENOR', 'MENOR_IGUAL', 'IGUAL_IGUAL', 'DIFERENTE'].includes(expressao.operador.tipo)) {
            await this.emitirOperacaoComparacao(expressao, expressao.operador.tipo);
            return 'logico';
        }

        const tipoEsquerdo = this.resolverTipoConstruto(expressao.esquerda);
        const tipoDireito = this.resolverTipoConstruto(expressao.direita);

        if (ehConcatenacaoDeTexto(expressao.operador.tipo, tipoEsquerdo, tipoDireito)) {
            const operandos: Array<[any, string]> = [
                [expressao.esquerda, tipoEsquerdo],
                [expressao.direita, tipoDireito],
            ];
            for (const [operando, tipo] of operandos) {
                if (
                    !tipoEhPrimitivoSuportado(tipo) &&
                    !tipoEhColecaoEscrita(tipo) &&
                    !this.classes.has(tipo) &&
                    tipo !== 'nulo' &&
                    tipo !== TIPO_EXCECAO
                ) {
                    throw new ErroCompilador(
                        `Concatenação de texto com '${tipo}' não é suportada nesta fase do compilador.`,
                        expressao.linha
                    );
                }

                await this.emitirArgumentoDeEscritaComoTexto(operando);
            }

            this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string)');
            return 'texto';
        }

        // O literal `nulo` numa conta sempre falha no interpretador.
        if (tipoEsquerdo === 'nulo' || tipoDireito === 'nulo') {
            throw new ErroCompilador(mensagemOperandoNulo(expressao.operador.lexema, false), expressao.linha);
        }

        if (!tipoEhNumerico(tipoEsquerdo) || !tipoEhNumerico(tipoDireito)) {
            throw new ErroCompilador(
                `Operador '${expressao.operador.lexema}' requer operandos numéricos, mas recebeu '${tipoEsquerdo}' e '${tipoDireito}'.`,
                expressao.linha
            );
        }

        const tipoPrevalente = this.resolverTipoAritmetico(expressao.operador.tipo, tipoEsquerdo, tipoDireito);
        await this.emitirOperandosExigindoValor(expressao, tipoPrevalente, false);
        this.emitirInstrucaoAritmetica(expressao.operador, tipoPrevalente, expressao.linha);
        return tipoPrevalente;
    }

    /**
     * Emite a operação sobre os dois operandos do topo da pilha, já convertidos para
     * `tipo` (o de `resolverTipoAritmetico`), e deixa o resultado no lugar deles.
     */
    private emitirInstrucaoAritmetica(operador: { tipo: string; lexema: string }, tipo: string, linha?: number): void {
        switch (operador.tipo) {
            case 'ADICAO':
                this.instrucoes.push('add');
                return;
            case 'SUBTRACAO':
                this.instrucoes.push('sub');
                return;
            case 'MULTIPLICACAO':
                this.instrucoes.push('mul');
                return;
            case 'DIVISAO':
                this.instrucoes.push('div');
                return;
            case 'MODULO':
                this.emitirResto(tipo);
                return;
            case 'EXPONENCIACAO':
                this.instrucoes.push('call float64 [mscorlib]System.Math::Pow(float64, float64)');
                return;
            case 'DIVISAO_INTEIRA':
                this.emitirDivisaoInteira(tipo);
                return;
            default:
                throw new ErroCompilador(`Operador '${operador.lexema}' não implementado.`, linha);
        }
    }

    /**
     * Resto da divisão arredondada para baixo, com o sinal do divisor, como o
     * interpretador desde a versão 1.28.8 (`-7 % 3` dá `2`). `rem` dá o resto com o
     * sinal do dividendo; quando ele não é zero e os sinais diferem, soma-se o divisor.
     */
    private emitirResto(tipo: string): void {
        const divisor = this.reservarLocalTemporario(tipo);
        const fim = this.gerarRotulo();
        this.emitirArmazenamentoVariavel(divisor);
        this.emitirCarregamentoVariavel(divisor);
        this.instrucoes.push('rem');
        if (tipo === 'numero') {
            // Com divisor zero, `rem` dá `NaN`, que passa pelos dois testes sem mudar.
            this.instrucoes.push('dup', 'ldc.r8 0.0', `beq ${fim}`, 'dup', 'ldc.r8 0.0', 'clt');
            this.emitirCarregamentoVariavel(divisor);
            this.instrucoes.push('ldc.r8 0.0', 'clt', `beq ${fim}`);
        } else {
            this.instrucoes.push('dup', `brfalse ${fim}`, 'dup');
            this.emitirCarregamentoVariavel(divisor);
            this.instrucoes.push('xor', 'ldc.i4.0', `bge ${fim}`);
        }
        this.emitirCarregamentoVariavel(divisor);
        this.instrucoes.push('add');
        this.emitirRotulo(fim);
    }

    /**
     * Divisão arredondada para baixo, como `Math.floor(a / b)` no interpretador. Com
     * inteiros, `div` trunca em direção a zero; quando há resto e os sinais diferem,
     * o quociente é decrementado.
     */
    private emitirDivisaoInteira(tipo: string): void {
        if (tipo === 'numero') {
            this.instrucoes.push('div', 'call float64 [mscorlib]System.Math::Floor(float64)');
            return;
        }

        const divisor = this.reservarLocalTemporario('inteiro');
        const dividendo = this.reservarLocalTemporario('inteiro');
        const fim = this.gerarRotulo();
        this.emitirArmazenamentoVariavel(divisor);
        this.emitirArmazenamentoVariavel(dividendo);
        this.emitirCarregamentoVariavel(dividendo);
        this.emitirCarregamentoVariavel(divisor);
        this.instrucoes.push('div');
        this.emitirCarregamentoVariavel(dividendo);
        this.emitirCarregamentoVariavel(divisor);
        this.instrucoes.push('rem', `brfalse ${fim}`);
        this.emitirCarregamentoVariavel(dividendo);
        this.emitirCarregamentoVariavel(divisor);
        this.instrucoes.push('xor', 'ldc.i4.0', `bge ${fim}`, 'ldc.i4.1', 'sub');
        this.emitirRotulo(fim);
    }

    async visitarExpressaoLogica(expressao: Logico): Promise<string> {
        const rotuloCurtoCircuito = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        switch (expressao.operador.tipo) {
            case 'E':
                await this.emitirSaltoCondicional(expressao.esquerda, rotuloCurtoCircuito, false);
                await this.emitirSaltoCondicional(expressao.direita, rotuloCurtoCircuito, false);
                this.instrucoes.push('ldc.i4.1');
                this.instrucoes.push(`br ${rotuloFim}`);
                this.emitirRotulo(rotuloCurtoCircuito);
                this.instrucoes.push('ldc.i4.0');
                this.emitirRotulo(rotuloFim);
                return 'logico';
            case 'OU':
                await this.emitirSaltoCondicional(expressao.esquerda, rotuloCurtoCircuito, true);
                await this.emitirSaltoCondicional(expressao.direita, rotuloCurtoCircuito, true);
                this.instrucoes.push('ldc.i4.0');
                this.instrucoes.push(`br ${rotuloFim}`);
                this.emitirRotulo(rotuloCurtoCircuito);
                this.instrucoes.push('ldc.i4.1');
                this.emitirRotulo(rotuloFim);
                return 'logico';
            default:
                throw new ErroCompilador(`Operador lógico '${expressao.operador.lexema}' não implementado.`);
        }
    }

    async visitarExpressaoUnaria(expressao: Unario): Promise<string> {
        const tipoOperando = this.resolverTipoConstruto(expressao.operando);

        switch (expressao.operador.tipo) {
            case 'ADICAO':
            case 'SUBTRACAO':
                if (tipoOperando === 'nulo') {
                    throw new ErroCompilador(mensagemOperandoNulo(expressao.operador.lexema, false));
                }
                if (!tipoEhNumerico(tipoOperando)) {
                    throw new ErroCompilador(`Operador '${expressao.operador.lexema}' requer operando numérico.`);
                }

                // Operando nulo é erro no interpretador desde a 1.30, como nas contas binárias.
                if (this.ehLeituraOpcional(expressao.operando)) {
                    const valor = await this.emitirLeituraOpcional(expressao.operando);
                    this.emitirExigenciaOperando(expressao.operador.lexema, false);
                    this.emitirCarregamentoVariavel(valor);
                } else {
                    await expressao.operando.aceitar(this as any);
                }
                if (expressao.operador.tipo === 'SUBTRACAO') this.instrucoes.push('neg');
                return tipoOperando;
            case 'NEGACAO':
            case 'NAO':
                await expressao.operando.aceitar(this as any);
                this.emitirValorLogico(expressao.operando, tipoOperando);
                this.instrucoes.push('ldc.i4.0', 'ceq');

                return 'logico';
            case 'INCREMENTAR':
            case 'DECREMENTAR':
                return this.emitirIncremento(expressao, tipoOperando);
            default:
                throw new ErroCompilador(`Operador unário '${expressao.operador.lexema}' não implementado.`);
        }
    }

    /**
     * `x++`, `x--`, `++x` e `--x`. Atualiza a variável, a propriedade ou o elemento de vetor
     * ou dicionário e deixa na pilha o valor de antes (forma pós-fixa) ou o de depois
     * (prefixa); numa declaração de expressão esse valor é descartado com `pop`. Elementos
     * de tupla são recusados, como no interpretador.
     */
    private async emitirIncremento(expressao: Unario, tipoOperando: string): Promise<string> {
        const lexema = expressao.operador.lexema;
        if (expressao.operando instanceof AcessoIndiceVariavel) {
            return this.emitirIncrementoPorIndice(expressao, expressao.operando, tipoOperando);
        }

        if (expressao.operando instanceof AcessoMetodoOuPropriedade) {
            return this.emitirIncrementoPropriedade(expressao, expressao.operando, tipoOperando);
        }

        if (!(expressao.operando instanceof Variavel)) {
            throw new ErroCompilador(
                `Operador '${lexema}' suportado apenas em variáveis, propriedades e elementos de vetor ou dicionário.`
            );
        }

        const nome = expressao.operando.simbolo.lexema;
        const local = this.variaveis.get(nome);
        if (!local) throw new ErroCompilador(`Variável '${nome}' não declarada.`, expressao.linha);
        this.verificarAtribuivel(nome, local, expressao.linha);
        if (!tipoEhNumerico(tipoOperando)) {
            throw new ErroCompilador(`Operador '${lexema}' requer variável numérica, mas '${nome}' é '${tipoOperando}'.`, expressao.linha);
        }

        const posFixo = (expressao as any).incidenciaOperador === 'DEPOIS';
        // Variável nula: erro do interpretador desde a 1.30.
        if (local.presenca) {
            this.emitirCarregamentoVariavel(local.presenca);
            this.emitirExigenciaOperando(lexema, false);
        }
        this.emitirCarregamentoVariavel(local);
        if (posFixo) this.instrucoes.push('dup');
        this.instrucoes.push(tipoOperando === 'numero' ? 'ldc.r8 1.0' : 'ldc.i4.1');
        this.instrucoes.push(expressao.operador.tipo === 'INCREMENTAR' ? 'add' : 'sub');
        if (!posFixo) this.instrucoes.push('dup');
        this.emitirArmazenamentoVariavel(local);
        return tipoOperando;
    }

    /**
     * `p.n++`, `--isto.n` etc. em propriedade numérica de objeto de classe. O objeto é
     * avaliado uma vez só (`dup`), e o valor devolvido sai de um temporário, porque o `stfld`
     * consome o objeto e o valor novo.
     */
    private async emitirIncrementoPropriedade(
        expressao: Unario,
        alvo: AcessoMetodoOuPropriedade,
        tipoPropriedade: string
    ): Promise<string> {
        const lexema = expressao.operador.lexema;
        const classe = this.classes.get(this.resolverTipoConstruto(alvo.objeto));
        if (!classe) {
            throw new ErroCompilador(
                `Operador '${lexema}' suportado apenas em variáveis, propriedades e elementos de vetor ou dicionário.`
            );
        }
        const nome = alvo.simbolo.lexema;
        const localizacao = this.localizarCampoClasse(classe.nome, nome);
        if (!localizacao) {
            throw new ErroCompilador(`Propriedade '${nome}' não definida na classe '${classe.nome}'.`);
        }
        if (!tipoEhNumerico(tipoPropriedade)) {
            throw new ErroCompilador(`Operador '${lexema}' requer propriedade numérica, mas '${nome}' é '${tipoPropriedade}'.`);
        }

        const campo = `${localizacao.campo.tipoCil} class ${localizacao.classeDona.nome}::${localizacao.campo.nome}`;
        const resultado = this.reservarLocalTemporario(tipoPropriedade);
        const posFixo = (expressao as any).incidenciaOperador === 'DEPOIS';
        await alvo.objeto.aceitar(this as any);
        this.instrucoes.push('dup', `ldfld ${campo}`);
        if (posFixo) {
            this.instrucoes.push('dup');
            this.emitirArmazenamentoVariavel(resultado);
        }
        this.instrucoes.push(tipoPropriedade === 'numero' ? 'ldc.r8 1.0' : 'ldc.i4.1');
        this.instrucoes.push(expressao.operador.tipo === 'INCREMENTAR' ? 'add' : 'sub');
        if (!posFixo) {
            this.instrucoes.push('dup');
            this.emitirArmazenamentoVariavel(resultado);
        }
        this.instrucoes.push(`stfld ${campo}`);
        this.emitirCarregamentoVariavel(resultado);
        return tipoPropriedade;
    }

    /**
     * `v[i]++`, `--d[c]` etc. A coleção e o índice (ou a chave, já convertida para texto)
     * são avaliados uma vez só e guardados em temporários, como no interpretador. A coleção
     * pode ser ela mesma um elemento ou uma propriedade (`m[0][1]++`, `p.v[0]++`). Chave
     * ausente de dicionário é erro, como no interpretador.
     */
    private async emitirIncrementoPorIndice(expressao: Unario, alvo: AcessoIndiceVariavel, tipoElemento: string): Promise<string> {
        const lexema = expressao.operador.lexema;
        const tipoColecao = this.resolverTipoConstruto(alvo.entidadeChamada);
        const ehVetor = tipoEhVetor(tipoColecao);
        if (!ehVetor && !tipoEhDicionario(tipoColecao)) {
            throw new ErroCompilador(`Operador '${lexema}' suportado apenas em variáveis e elementos de vetor ou dicionário.`);
        }
        if (!tipoEhNumerico(tipoElemento)) {
            throw new ErroCompilador(`Operador '${lexema}' requer elemento numérico, mas o elemento é '${tipoElemento}'.`);
        }

        const colecao = this.reservarLocalTemporario(tipoColecao);
        const tipoCil = this.mapearTipoCil(tipoColecao);
        let indice: VariavelLocal;
        await alvo.entidadeChamada.aceitar(this as any);
        this.emitirArmazenamentoVariavel(colecao);
        if (ehVetor) {
            if (this.resolverTipoConstruto(alvo.indice) !== 'inteiro') {
                throw new ErroCompilador('Índice de vetor deve ser inteiro nesta fase do compilador.');
            }
            indice = this.reservarLocalTemporario('inteiro');
            this.emitirCarregamentoVariavel(colecao);
            await alvo.indice.aceitar(this as any);
            this.emitirNormalizacaoIndice(MENSAGEM_INDICE_VETOR);
        } else {
            const tipoChave = this.resolverTipoIndiceDicionario(alvo.indice, obterTiposDicionario(tipoColecao).chave);
            indice = this.reservarLocalTemporario('texto');
            await this.emitirChaveDicionario(alvo.indice, tipoChave);
        }
        this.emitirArmazenamentoVariavel(indice);

        const resultado = this.reservarLocalTemporario(tipoElemento);
        this.emitirCarregamentoVariavel(colecao);
        this.emitirCarregamentoVariavel(indice);
        if (ehVetor) {
            this.emitirCarregamentoVariavel(colecao);
            this.emitirCarregamentoVariavel(indice);
            this.instrucoes.push(`callvirt instance !0 ${tipoCil}::get_Item(int32)`);
        } else {
            // Chave ausente: erro do interpretador desde a 1.30.
            this.emitirCarregamentoVariavel(colecao);
            this.emitirCarregamentoVariavel(indice);
            this.instrucoes.push(`ldloca ${resultado.indice}`);
            this.instrucoes.push(`callvirt instance bool ${tipoCil}::TryGetValue(!0, !1&)`);
            this.emitirExigenciaOperando(lexema, false);
            this.emitirCarregamentoVariavel(resultado);
        }

        const posFixo = (expressao as any).incidenciaOperador === 'DEPOIS';
        if (posFixo) {
            this.instrucoes.push('dup');
            this.emitirArmazenamentoVariavel(resultado);
        }
        this.instrucoes.push(tipoElemento === 'numero' ? 'ldc.r8 1.0' : 'ldc.i4.1');
        this.instrucoes.push(expressao.operador.tipo === 'INCREMENTAR' ? 'add' : 'sub');
        if (!posFixo) {
            this.instrucoes.push('dup');
            this.emitirArmazenamentoVariavel(resultado);
        }
        this.instrucoes.push(
            ehVetor ? `callvirt instance void ${tipoCil}::set_Item(int32, !0)` : `callvirt instance void ${tipoCil}::set_Item(!0, !1)`
        );
        this.emitirCarregamentoVariavel(resultado);
        return tipoElemento;
    }

    // Atribuição usada como valor; em declarações, ver `emitirConstrutoComoDeclaracao`.
    async visitarExpressaoDeAtribuicao(expressao: Atribuir): Promise<string> {
        return this.emitirAtribuicao(expressao, true);
    }

    private async emitirAtribuicaoVariavel(expressao: Atribuir, deixarValor: boolean): Promise<string> {
        if (!(expressao.alvo instanceof Variavel)) {
            throw new ErroCompilador('Atribuição suportada apenas para variáveis locais.');
        }

        const local = this.variaveis.get(expressao.alvo.simbolo.lexema);
        if (!local) throw new ErroCompilador(`Variável '${expressao.alvo.simbolo.lexema}' não declarada.`);
        this.verificarAtribuivel(expressao.alvo.simbolo.lexema, local, expressao.linha);

        const tipoValor = this.resolverTipoParaDestino(expressao.valor, local.tipoDelegua);
        // `n = nulo` numa variável primitiva: valor padrão e presença desligada (contas e
        // comparações de ordem com ela lançam o erro do interpretador).
        if (tipoValor === 'nulo' && tipoGuardaNuloEmPresenca(local.tipoDelegua)) {
            if (!local.presenca || deixarValor) {
                throw erroNuloPrimitivo(local.tipoDelegua);
            }

            await this.emitirNuloSemValor(expressao.valor);
            this.instrucoes.push('ldc.i4.0');
            this.emitirArmazenamentoVariavel(local.presenca);
            this.instrucoes.push(instrucaoValorPadrao(local.tipoCil));
            this.emitirArmazenamentoVariavel(local);
            return local.tipoDelegua;
        }

        // `numero` numa variável `inteiro`: trunca, se o tipo vem da declaração (`truncaNumero`);
        // numa `var` sem tipo, alarga a variável para `numero` e recomeça a compilação.
        const truncar = local.tipoDelegua === 'inteiro' && tipoValor === 'numero' && local.truncaNumero;
        if (local.tipoDelegua === 'inteiro' && tipoValor === 'numero' && !truncar && local.declaracao) {
            throw new AlargamentoDeVariavel(local.declaracao, local.armazenamento === 'global');
        }
        // `texto` (mesmo de uma letra) numa `var` sem tipo inferida `caractere` (`var c = 'a'`): o
        // interpretador passa a guardar o texto, e a variável é alargada para `texto`.
        if (
            local.tipoDelegua === 'caractere' &&
            !local.tipoExplicito &&
            local.declaracao &&
            this.resolverTipoConstruto(expressao.valor) === 'texto'
        ) {
            throw new AlargamentoDeVariavel(local.declaracao, local.armazenamento === 'global');
        }

        const atribuicaoValida = truncar || this.tipoAtribuivel(tipoValor, local.tipoDelegua);

        if (!atribuicaoValida) {
            throw new ErroCompilador(
                `Não pode atribuir valor do tipo '${tipoValor}' à variável '${expressao.alvo.simbolo.lexema}' do tipo '${local.tipoDelegua}'.`
            );
        }

        // `x = d["z"]` (ou `x = y`, com `y` nula) numa variável primitiva sem presença: o
        // interpretador guarda o nulo, e a variável precisa da presença desde a declaração.
        // Só a leitura de dicionário ou de variável com presença recompila, o que deixa o
        // CIL dos demais programas como está. Um nome já marcado que ainda não tenha
        // presença (não deveria ocorrer) segue como antes, sem recompilar sem fim.
        const nome = expressao.alvo.simbolo.lexema;
        if (
            !local.presenca &&
            tipoGuardaNuloEmPresenca(local.tipoDelegua) &&
            !this.nomesQueRecebemNulo.has(nome) &&
            this.ehLeituraOpcional(expressao.valor)
        ) {
            throw new PresencaDeVariavel(nome);
        }

        const opcional = local.presenca && (await this.emitirLeituraOpcional(expressao.valor));
        if (opcional) {
            this.emitirArmazenamentoVariavel(local.presenca);
            this.emitirCarregamentoVariavel(opcional);
            if (local.tipoDelegua === 'numero' && tipoValor === 'inteiro') {
                this.instrucoes.push('conv.r8');
            }
            if (truncar) this.instrucoes.push('conv.ovf.i4');
        } else {
            await this.emitirConstrutoParaTipoEsperado(expressao.valor, local.tipoDelegua);
            if (truncar) this.instrucoes.push('conv.ovf.i4');
            if (local.presenca) {
                this.instrucoes.push('ldc.i4.1');
                this.emitirArmazenamentoVariavel(local.presenca);
            }
        }

        if (deixarValor) this.instrucoes.push('dup');
        this.emitirArmazenamentoVariavel(local);
        return local.tipoDelegua;
    }

    async visitarExpressaoAtribuicaoPorIndice(expressao: AtribuicaoPorIndice): Promise<any> {
        return this.emitirAtribuicao(expressao, true);
    }

    /**
     * Atribuição por índice em vetor ou dicionário. Com `deixarValor`, o valor atribuído (já
     * no tipo do elemento) fica na pilha, como o interpretador devolve em `var w = v[0] = 9`.
     */
    private async emitirAtribuicaoPorIndice(expressao: AtribuicaoPorIndice, deixarValor: boolean): Promise<string> {
        const tipoObjeto = this.resolverTipoConstruto(expressao.objeto);
        if (tipoEhVetor(tipoObjeto)) {
            const tipoElemento = obterTipoElementoVetor(tipoObjeto);
            const tipoIndice = this.resolverTipoConstruto(expressao.indice);
            if (!tipoEhNumerico(tipoIndice) || tipoIndice === 'numero') {
                throw new ErroCompilador('Índice de vetor deve ser inteiro nesta fase do compilador.');
            }

            const tipoValor = this.resolverTipoParaDestino(expressao.valor, tipoElemento);
            const tipoCompativel = this.tipoAtribuivel(tipoValor, tipoElemento);
            if (!tipoCompativel) {
                throw new ErroCompilador(`Não pode atribuir valor do tipo '${tipoValor}' a vetor de elementos '${tipoElemento}'.`);
            }

            // Como no interpretador, o vetor, o índice e o valor são avaliados antes de conferir
            // o índice; fora do vetor (inclusive no índice igual ao tamanho), a escrita lança
            // o erro da leitura.
            const tipoVetorCil = this.mapearTipoVetorCil(tipoElemento);
            const vetor = this.reservarLocalTemporario(tipoObjeto);
            const indice = this.reservarLocalTemporario('inteiro');
            const valor = this.reservarLocalTemporario(tipoElemento);

            await expressao.objeto.aceitar(this as any);
            this.emitirArmazenamentoVariavel(vetor);
            await expressao.indice.aceitar(this as any);
            this.emitirArmazenamentoVariavel(indice);
            await this.emitirConstrutoExigindoValor(expressao.valor, tipoElemento);
            this.emitirArmazenamentoVariavel(valor);
            this.emitirCarregamentoVariavel(vetor);
            this.emitirCarregamentoVariavel(indice);
            this.emitirNormalizacaoIndice(MENSAGEM_INDICE_VETOR);
            this.emitirArmazenamentoVariavel(indice);

            this.emitirCarregamentoVariavel(vetor);
            this.emitirCarregamentoVariavel(indice);
            this.emitirCarregamentoVariavel(valor);
            this.instrucoes.push(`callvirt instance void ${tipoVetorCil}::set_Item(int32, !0)`);
            if (deixarValor) this.emitirCarregamentoVariavel(valor);
            return tipoElemento;
        }

        // Como no interpretador, que recusa a escrita em execução com esta mensagem.
        if (tipoEhTupla(tipoObjeto)) {
            throw new ErroCompilador(ERRO_TUPLA_IMUTAVEL);
        }

        if (tipoEhDicionario(tipoObjeto)) {
            const tipos = obterTiposDicionario(tipoObjeto);
            const tipoIndice = this.resolverTipoIndiceDicionario(expressao.indice, tipos.chave);

            const tipoValor = this.resolverTipoParaDestino(expressao.valor, tipos.valor);
            const tipoCompativel = this.tipoAtribuivel(tipoValor, tipos.valor);
            if (!tipoCompativel) {
                throw new ErroCompilador(`Não pode atribuir valor do tipo '${tipoValor}' a dicionário de valores '${tipos.valor}'.`);
            }

            const tipoDicionarioCil = this.mapearTipoCil(tipoObjeto);

            await expressao.objeto.aceitar(this as any);
            await this.emitirChaveDicionario(expressao.indice, tipoIndice);
            await this.emitirConstrutoExigindoValor(expressao.valor, tipos.valor);
            // `set_Item` consome o valor; o valor devolvido sai de um temporário.
            const copia = deixarValor ? this.reservarLocalTemporario(tipos.valor) : undefined;
            if (copia) {
                this.instrucoes.push('dup');
                this.emitirArmazenamentoVariavel(copia);
            }

            this.instrucoes.push(`callvirt instance void ${tipoDicionarioCil}::set_Item(!0, !1)`);
            if (copia) this.emitirCarregamentoVariavel(copia);
            return tipos.valor;
        }

        throw new ErroCompilador(ERRO_ATRIBUICAO_POR_INDICE_SEM_COLECAO);
    }

    async visitarExpressaoDeChamada(expressao: Chamada): Promise<string> {
        if (expressao.entidadeChamada instanceof AcessoMetodo) {
            const nome = expressao.entidadeChamada.nomeMetodo;
            const objeto = expressao.entidadeChamada.objeto;
            const tipoObjeto = this.resolverTipoConstruto(objeto);
            if (tipoEhVetor(tipoObjeto) && METODOS_VETOR.has(nome)) {
                return this.emitirMetodoVetor(nome, objeto, expressao, tipoObjeto);
            }

            return this.emitirMetodoNativo(nome, objeto, expressao, tipoObjeto);
        }

        if (expressao.entidadeChamada instanceof AcessoMetodoOuPropriedade) {
            const nome = expressao.entidadeChamada.simbolo.lexema;
            const objeto: any = expressao.entidadeChamada.objeto;
            const tipoObjeto = this.resolverTipoConstruto(objeto);
            const classe = this.classes.get(tipoObjeto);
            if (classe) {
                const localizacaoMetodo = this.localizarMetodoClasse(classe.nome, nome);
                const metodoClasse = localizacaoMetodo?.metodo;
                if (!metodoClasse || metodoClasse.eConstrutor) {
                    throw new ErroCompilador(`Método '${nome}' não existe na classe '${classe.nome}'.`);
                }

                const descricao = `do método '${classe.nome}.${metodoClasse.nome}'`;
                const rotulo = `Método '${classe.nome}.${metodoClasse.nome}'`;
                if (!this.conferirArgumentosDeChamada(expressao.argumentos, metodoClasse.parametros, rotulo, descricao)) {
                    return metodoClasse.tipoRetornoDelegua;
                }

                await objeto.aceitar(this as any);
                await this.emitirArgumentosDeChamada(expressao.argumentos, metodoClasse.parametros, descricao);

                // Métodos de classe são virtuais. Pela `super`, a chamada precisa ser não
                // virtual: com `callvirt`, voltaria para a sobrescrita da classe derivada.
                const viaSuper = objeto instanceof Super || (objeto instanceof Chamada && objeto.entidadeChamada instanceof Super);
                this.instrucoes.push(
                    `${viaSuper ? 'call' : 'callvirt'} instance ${metodoClasse.tipoRetornoCil} class ${localizacaoMetodo?.classeDona.nome || classe.nome}::${metodoClasse.nomeCil}(${tiposCilDaAssinatura(metodoClasse.parametros)})`
                );
                return metodoClasse.tipoRetornoDelegua;
            }

            if (tipoEhVetor(tipoObjeto) && METODOS_VETOR.has(nome)) {
                return this.emitirMetodoVetor(nome, objeto, expressao, tipoObjeto);
            }

            return this.emitirMetodoNativo(nome, objeto, expressao, tipoObjeto);
        }

        if (!(expressao.entidadeChamada instanceof Variavel)) {
            // `super(...)` executa o construtor da classe base (o da mais próxima que tiver
            // um) sobre `isto` e deixa `isto` na pilha, com o tipo da base, para
            // `super(...).metodo()`. Como no interpretador, vale em qualquer método.
            if (expressao.entidadeChamada instanceof Super) {
                const tipoSuper = this.resolverTipoConstruto(expressao.entidadeChamada);
                this.instrucoes.push('ldarg 0');
                await this.emitirChamadaConstrutor(tipoSuper, expressao.argumentos);
                return tipoSuper;
            }

            throw new ErroCompilador('Chamada suportada apenas para funções nomeadas nesta fase do compilador.');
        }

        const classe = this.classes.get(expressao.entidadeChamada.simbolo.lexema);
        if (classe) {
            this.instrucoes.push(`newobj instance void class ${classe.nome}::.ctor()`);
            await this.emitirChamadaConstrutor(classe.nome, expressao.argumentos);
            return classe.nome;
        }

        const nomeChamado = expressao.entidadeChamada.simbolo.lexema;
        if (!this.funcoes.has(nomeChamado) && CONVERSOES[nomeChamado]) {
            if (CONVERSOES[nomeChamado] === 'logico') return this.emitirConversaoLogica(nomeChamado, expressao);
            return this.emitirConversao(nomeChamado, expressao);
        }

        const funcao = this.funcoes.get(nomeChamado);
        if (!funcao) {
            throw new ErroCompilador(`Função '${nomeChamado}' não declarada.`);
        }

        const descricao = `da função '${funcao.nome}'`;
        if (!this.conferirArgumentosDeChamada(expressao.argumentos, funcao.parametros, `Função '${funcao.nome}'`, descricao)) {
            return funcao.tipoRetornoDelegua;
        }

        await this.emitirArgumentosDeChamada(expressao.argumentos, funcao.parametros, descricao);
        this.instrucoes.push(`call ${funcao.tipoRetornoCil} ${funcao.nomeCil}(${tiposCilDaAssinatura(funcao.parametros)})`);
        return funcao.tipoRetornoDelegua;
    }

    /**
     * Com uma instância de `nomeClasse` (ou de uma subclasse) no topo da pilha, executa
     * sobre ela o construtor do usuário: o da própria classe ou, se ela não tiver, o da
     * base mais próxima que tiver, como no interpretador. Sem construtor na cadeia, não
     * há chamada, e o construtor não aceita argumentos. A instância continua na pilha.
     */
    private async emitirChamadaConstrutor(nomeClasse: string, argumentos: any[]): Promise<void> {
        const localizacao = this.localizarMetodoClasse(nomeClasse, 'construtor');
        const parametros = localizacao?.metodo.parametros || [];
        const descricao = `do construtor '${nomeClasse}'`;
        if (!this.conferirArgumentosDeChamada(argumentos, parametros, `Construtor '${nomeClasse}'`, descricao) || !localizacao) return;

        this.instrucoes.push('dup');
        await this.emitirArgumentosDeChamada(argumentos, parametros, descricao);
        this.instrucoes.push(
            `call instance void class ${localizacao.classeDona.nome}::${localizacao.metodo.nomeCil}(${tiposCilDaAssinatura(parametros)})`
        );
    }

    /**
     * Confere o número de argumentos de uma chamada (os parâmetros com valor padrão podem
     * faltar) e os tipos dos parâmetros sem tipo (`conferirParametrosSemTipo`). Devolve
     * falso quando a chamada não pode ser emitida. `rotulo` abre a mensagem do número de
     * argumentos (`Função 'f'`), e `descricao` diz o que é chamado (`da função 'f'`).
     */
    private conferirArgumentosDeChamada(argumentos: any[], parametros: ParametroCompilado[], rotulo: string, descricao: string): boolean {
        const obrigatorios = parametros.filter((parametro) => !parametro.valorPadrao).length;
        if (argumentos.length > parametros.length || argumentos.length < obrigatorios) {
            const esperado = obrigatorios === parametros.length ? `${parametros.length}` : `de ${obrigatorios} a ${parametros.length}`;
            throw new ErroCompilador(`${rotulo} espera ${esperado} argumento(s), mas recebeu ${argumentos.length}.`);
        }

        // O interpretador dá `nulo` ao parâmetro sem valor padrão que falta; aqui ele é recusado.
        const semValor = parametros.findIndex((parametro, indice) => indice >= argumentos.length && !parametro.valorPadrao);
        if (semValor >= 0) {
            throw new ErroCompilador(
                `Argumento ${semValor + 1} ${descricao} ('${parametros[semValor].nome}') não tem valor padrão e não pode faltar.`
            );
        }

        return this.conferirParametrosSemTipo(argumentos, parametros, descricao);
    }

    /**
     * Emite os argumentos de uma chamada já conferida (`conferirArgumentosDeChamada`), cada
     * um convertido para o tipo do parâmetro. Com valores padrão, emite também o argumento
     * dos omitidos (`NOME_ARGUMENTO_OMITIDOS`), e o chamado calcula o valor padrão dos
     * parâmetros com o bit ligado. Como no interpretador, o padrão vale para o argumento que
     * falta, para o literal `nulo` e para o valor nulo de uma expressão que não seja variável
     * (chamada, propriedade, elemento, chave ausente de dicionário): esse último é testado
     * em execução. Variável nula passa como está.
     */
    private async emitirArgumentosDeChamada(argumentos: any[], parametros: ParametroCompilado[], descricao: string): Promise<void> {
        const comPadrao = temValorPadrao(parametros);
        const omitido = (indice: number) =>
            Boolean(parametros[indice].valorPadrao) && (indice >= argumentos.length || this.ehLiteralNuloSimples(argumentos[indice]));
        const testaNulo = (indice: number) => {
            if (!parametros[indice].valorPadrao || omitido(indice)) return false;
            let argumento = argumentos[indice];
            while (argumento instanceof Agrupamento) argumento = (argumento as any).expressao;
            if (argumento instanceof Variavel || argumento instanceof SeTernario) return false;
            return tipoGuardaNuloEmPresenca(parametros[indice].tipoDelegua)
                ? this.ehLeituraOpcionalPrimitiva(argumento)
                : this.podeSerNulo(argumento);
        };

        let constante = 0;
        parametros.forEach((_parametro, indice) => {
            if (omitido(indice)) constante |= 1 << indice;
        });
        let omitidos: VariavelLocal | undefined;
        if (parametros.some((_parametro, indice) => testaNulo(indice))) {
            omitidos = this.reservarLocalTemporario('inteiro');
            this.instrucoes.push(`ldc.i4 ${constante}`);
            this.emitirArmazenamentoVariavel(omitidos);
        }
        // Com o teste de nulo (`ceq`) no topo da pilha, liga o bit do parâmetro nos omitidos.
        const acumularOmitido = (indice: number) => {
            this.instrucoes.push(`ldc.i4 ${1 << indice}`, 'mul');
            this.emitirCarregamentoVariavel(omitidos);
            this.instrucoes.push('or');
            this.emitirArmazenamentoVariavel(omitidos);
        };

        for (let indice = 0; indice < parametros.length; indice++) {
            const parametro = parametros[indice];
            if (omitido(indice)) {
                this.instrucoes.push(instrucaoValorPadrao(parametro.tipoCil));
                continue;
            }

            const argumento = argumentos[indice];
            const tipoArgumento = this.resolverTipoParaDestino(argumento, parametro.tipoDelegua);
            const truncar = parametroTruncaNumero(parametro) && tipoArgumento === 'numero';
            if (!truncar && !this.tipoAtribuivel(tipoArgumento, parametro.tipoDelegua)) {
                throw new ErroCompilador(
                    `Argumento ${indice + 1} ${descricao} deve ser '${parametro.tipoDelegua}', mas recebeu '${tipoArgumento}'.`
                );
            }

            if (!testaNulo(indice)) {
                await this.emitirConstrutoExigindoValor(argumento, parametro.tipoDelegua, truncar);
            } else if (tipoGuardaNuloEmPresenca(parametro.tipoDelegua)) {
                // Chave ausente de dicionário: a presença desligada pede o valor padrão.
                const valor = await this.emitirLeituraOpcional(argumento);
                this.instrucoes.push('ldc.i4.0', 'ceq');
                acumularOmitido(indice);
                this.emitirCarregamentoVariavel(valor);
                const tipoValor = this.resolverTipoConstruto(argumento);
                if (truncar) {
                    this.instrucoes.push('conv.ovf.i4');
                } else if (parametro.tipoDelegua === 'numero' && tipoValor === 'inteiro') {
                    this.instrucoes.push('conv.r8');
                }
            } else {
                await this.emitirConstrutoExigindoValor(argumento, parametro.tipoDelegua, truncar);
                this.instrucoes.push('dup', 'ldnull', 'ceq');
                acumularOmitido(indice);
            }
        }

        if (comPadrao) {
            if (omitidos) this.emitirCarregamentoVariavel(omitidos);
            else this.instrucoes.push(`ldc.i4 ${constante}`);
        }
    }

    private ehLiteralNuloSimples(construto: any): boolean {
        while (construto instanceof Agrupamento) construto = (construto as any).expressao;
        return construto instanceof Literal && construto.valor === null;
    }

    /**
     * Emite um construto cujo valor é descartado: uma declaração de expressão ou o
     * incremento do `para`. Atribuições são emitidas sem deixar o valor na pilha; os
     * demais construtos que deixam valor ganham um `pop`.
     */
    protected async emitirConstrutoComoDeclaracao(construto: any): Promise<void> {
        if (construto instanceof Atribuir || construto instanceof AtribuicaoPorIndice || construto instanceof DefinirValor) {
            await this.emitirAtribuicao(construto, false);
            return;
        }

        if (construto instanceof AtribuicaoMultipla) {
            await this.emitirAtribuicaoMultipla(construto);
            return;
        }

        await construto.aceitar(this as any);
        if (this.construtoDeixaValorNaPilha(construto)) {
            this.instrucoes.push('pop');
        }
    }

    /**
     * Emite uma atribuição a variável, índice ou propriedade. Com `deixarValor`, o valor
     * atribuído (já convertido para o tipo do destino) fica na pilha, como o interpretador
     * devolve em `var y = x = 1` e em `var w = v[0] = 9`. As compostas são desdobradas
     * (`desdobrarAtribuicao`), com as partes do alvo avaliadas uma vez só (`fixarAlvoComposto`).
     */
    private async emitirAtribuicao(
        expressao: Atribuir | AtribuicaoPorIndice | DefinirValor,
        deixarValor: boolean
    ): Promise<string | undefined> {
        if (expressao instanceof Atribuir || expressao instanceof AtribuicaoPorIndice) {
            const desdobrada = this.desdobrarAtribuicao(expressao);
            if (desdobrada !== expressao) {
                return this.emitirAtribuicao(await this.fixarAlvoComposto(desdobrada), deixarValor);
            }
        }

        if (expressao instanceof Atribuir) {
            return this.emitirAtribuicaoVariavel(expressao, deixarValor);
        }

        if (expressao instanceof DefinirValor) {
            return this.emitirDefinirValor(expressao, deixarValor);
        }

        return this.emitirAtribuicaoPorIndice(expressao, deixarValor);
    }

    /**
     * Recebe uma atribuição composta já desdobrada (`v[i] = v[i] + x`, `p.n = p.n + x`), em
     * que o alvo aparece duas vezes, e emite as partes dele que podem ter efeito (a coleção e
     * o índice, ou o objeto) para temporários (`guardarEmTemporario`), devolvendo a mesma
     * atribuição sobre eles. Assim a coleção, o índice e o objeto são avaliados uma vez só,
     * antes da leitura do elemento e do lado direito, como no interpretador
     * (`v[p()] += 10` chama `p` uma vez). A atribuição a variável volta como está.
     */
    private async fixarAlvoComposto(expressao: any): Promise<any> {
        const valor: any = expressao.valor;
        if (
            expressao instanceof AtribuicaoPorIndice &&
            valor instanceof Binario &&
            valor.esquerda instanceof AcessoIndiceVariavel &&
            valor.esquerda.entidadeChamada === expressao.objeto &&
            valor.esquerda.indice === expressao.indice
        ) {
            const objeto = await this.guardarEmTemporario(expressao.objeto, valor.direita);
            const indice = await this.guardarEmTemporario(expressao.indice, valor.direita);
            const leitura = new AcessoIndiceVariavel(valor.hashArquivo, objeto, indice, valor.esquerda.simboloFechamento);
            const novoValor = new Binario(valor.hashArquivo, leitura, valor.operador, valor.direita);
            return new AtribuicaoPorIndice(expressao.hashArquivo, expressao.linha, objeto, indice, novoValor);
        }

        if (
            expressao instanceof DefinirValor &&
            valor instanceof Binario &&
            valor.esquerda instanceof AcessoMetodoOuPropriedade &&
            valor.esquerda.objeto === expressao.objeto
        ) {
            const objeto = await this.guardarEmTemporario(expressao.objeto, valor.direita);
            const leitura = new AcessoMetodoOuPropriedade(valor.hashArquivo, objeto, valor.esquerda.simbolo);
            const novoValor = new Binario(valor.hashArquivo, leitura, valor.operador, valor.direita);
            return new DefinirValor(expressao.hashArquivo, expressao.linha, objeto, expressao.nome, novoValor);
        }

        return expressao;
    }

    /**
     * Avalia o construto uma vez e o troca por uma variável interna que guarda o valor: um
     * temporário visível em `variaveis` com um nome que não é identificador de Delégua
     * (`$temporario_N`), para os visitantes de sempre o lerem quantas vezes for preciso. Uma
     * leitura opcional primitiva (chave de dicionário, variável com presença) leva a
     * presença junto. Literais e `isto` voltam como estão, e também, quando há um lado
     * direito `depois` (o de uma atribuição composta), as variáveis locais que ele não altera.
     */
    private async guardarEmTemporario(construto: any, depois?: any): Promise<any> {
        if (construto instanceof Literal || construto instanceof Isto) {
            return construto;
        }
        if (
            depois &&
            construto instanceof Variavel &&
            this.variaveis.get(construto.simbolo.lexema)?.armazenamento !== 'global' &&
            !contemEscritaEmVariavel(depois, construto.simbolo.lexema)
        ) {
            return construto;
        }

        const tipo = this.resolverTipoConstruto(construto);
        const local = this.reservarLocalTemporario(tipo);
        if (this.ehLeituraOpcionalPrimitiva(construto)) {
            local.presenca = this.reservarLocalTemporario('logico');
            const valor = await this.emitirLeituraOpcional(construto);
            this.emitirArmazenamentoVariavel(local.presenca);
            this.emitirCarregamentoVariavel(valor);
        } else {
            await construto.aceitar(this as any);
        }
        this.emitirArmazenamentoVariavel(local);

        const nome = `$temporario_${local.indice}`;
        this.variaveis.set(nome, local);
        return new Variavel(construto.hashArquivo, { tipo: 'IDENTIFICADOR', lexema: nome, literal: null, linha: construto.linha } as any);
    }

    /**
     * `a, b = 10, 20`. Como no interpretador, todos os valores são avaliados (da esquerda
     * para a direita) antes de qualquer variável recebê-los, e `a, b = b, a` troca os
     * valores. Cada valor vai para um temporário (`guardarEmTemporario`), e cada variável o
     * recebe como numa atribuição simples, com as mesmas regras de tipo, alargamento e
     * nulo. Literais e coleções sem tipo próprio (`[]`, `{}`) ficam para a atribuição.
     * O parser só a aceita como declaração e confere as quantidades.
     */
    private async emitirAtribuicaoMultipla(expressao: AtribuicaoMultipla): Promise<void> {
        const valores: any[] = [];
        for (const valor of expressao.valores) {
            const semTipoProprio =
                valor instanceof Literal ||
                this.ehVetorSemTipo(valor) ||
                this.ehDicionarioVazio(valor) ||
                this.resolverTipoConstruto(valor) === 'nulo';
            valores.push(semTipoProprio ? valor : await this.guardarEmTemporario(valor));
        }

        for (const [posicao, alvo] of expressao.alvos.entries()) {
            await this.emitirAtribuicao(new Atribuir(expressao.hashArquivo, alvo, valores[posicao]), false);
        }
    }

    async visitarExpressaoAtribuicaoMultipla(): Promise<string> {
        throw new ErroCompilador('Atribuição múltipla só pode ser usada como declaração.');
    }

    async visitarExpressaoAcessoMetodoOuPropriedade(expressao: AcessoMetodoOuPropriedade): Promise<string> {
        const tipoObjeto = this.resolverTipoConstruto(expressao.objeto);
        const classe = this.classes.get(tipoObjeto);
        if (classe) {
            const localizacaoCampo = this.localizarCampoClasse(classe.nome, expressao.simbolo.lexema);
            if (!localizacaoCampo) {
                throw new ErroCompilador(`Propriedade '${expressao.simbolo.lexema}' não definida na classe '${classe.nome}'.`);
            }

            await expressao.objeto.aceitar(this as any);
            this.instrucoes.push(
                `ldfld ${localizacaoCampo.campo.tipoCil} class ${localizacaoCampo.classeDona.nome}::${localizacaoCampo.campo.nome}`
            );
            return localizacaoCampo.campo.tipoDelegua;
        }

        // `tamanho`, `chaves` e `valores` sem parênteses, pela mesma regra da inferência.
        const tipo = this.resolverTipoAcessoNativo(expressao.simbolo.lexema, tipoObjeto);
        const posicao = posicaoElementoNomeadoTupla(expressao.simbolo.lexema);
        if (tipoEhTupla(tipoObjeto) && posicao >= 0) {
            await this.emitirElementoNomeadoTupla(expressao.objeto, tipo, posicao, expressao.simbolo.lexema);
            return tipo;
        }

        await this.emitirMembroNativoDeColecao(expressao.simbolo.lexema, expressao.objeto, tipoObjeto);
        return tipo;
    }

    /**
     * `t.primeiro`, `t.segundo` etc.: o elemento da posição, como `t[posicao]`. A tupla que
     * não chega à posição lança a mensagem do interpretador, com o número de elementos.
     */
    private async emitirElementoNomeadoTupla(objeto: any, tipoElemento: string, posicao: number, nome: string): Promise<void> {
        const tupla = this.reservarLocalTemporario(this.resolverTipoConstruto(objeto));
        const presente = this.gerarRotulo();
        await objeto.aceitar(this as any);
        this.emitirArmazenamentoVariavel(tupla);
        this.emitirCarregamentoVariavel(tupla);
        this.instrucoes.push('ldlen', 'conv.i4', `ldc.i4 ${posicao}`, `bgt ${presente}`);
        this.instrucoes.push(instrucaoCarregarTexto('A tupla possui '));
        this.emitirCarregamentoVariavel(tupla);
        this.instrucoes.push(
            'ldlen',
            'conv.i4',
            'call string [mscorlib]System.Convert::ToString(int32)',
            instrucaoCarregarTexto(` elementos e não tem o elemento '${nome}'.`),
            'call string [mscorlib]System.String::Concat(string, string, string)',
            'newobj instance void [mscorlib]System.Exception::.ctor(string)',
            'throw'
        );
        this.emitirRotulo(presente);
        this.emitirCarregamentoVariavel(tupla);
        this.instrucoes.push(`ldc.i4 ${posicao}`, this.instrucaoCarregarElementoTupla(tipoElemento));
    }

    async visitarExpressaoIsto(): Promise<string> {
        if (!this.classeAtual || !this.metodoClasseAtual) {
            throw new ErroCompilador("'isto' só pode ser usado dentro de métodos de classe.");
        }

        this.instrucoes.push('ldarg 0');
        return this.classeAtual.nome;
    }

    async visitarExpressaoSuper(expressao: Super): Promise<string> {
        if (!this.classeAtual || !this.metodoClasseAtual) {
            throw new ErroCompilador("'super' só pode ser usado dentro de métodos de classe.");
        }

        if (!this.classeAtual.superClasseNome) {
            throw new ErroCompilador("'super' só pode ser usado em classes com herança.");
        }

        this.instrucoes.push('ldarg 0');
        return this.classeAtual.superClasseNome;
    }

    async visitarExpressaoDefinirValor(expressao: DefinirValor): Promise<any> {
        return this.emitirAtribuicao(expressao, true);
    }

    private async emitirDefinirValor(expressao: DefinirValor, deixarValor: boolean): Promise<string> {
        const tipoObjeto = this.resolverTipoConstruto(expressao.objeto);
        const classe = this.classes.get(tipoObjeto);
        if (!classe) {
            throw new ErroCompilador('Definição de propriedade suportada apenas para instâncias de classe nesta fase do compilador.');
        }

        const nomeCampo = expressao.nome.lexema;
        const localizacaoCampo = this.localizarCampoClasse(classe.nome, nomeCampo);
        let campo = localizacaoCampo?.campo;
        const classeDonaCampo = localizacaoCampo?.classeDona || classe;
        const tipoValor = campo
            ? this.resolverTipoParaDestino(expressao.valor, campo.tipoDelegua)
            : this.resolverTipoConstruto(expressao.valor);

        if (!campo) {
            this.verificarCampoNovoNaoNulo(classe.nome, nomeCampo, tipoValor);
            campo = {
                nome: nomeCampo,
                tipoDelegua: tipoValor,
                tipoCil: this.mapearTipoCil(tipoValor),
            };
            classe.campos.set(nomeCampo, campo);
        }

        const compativel = this.tipoAtribuivel(tipoValor, campo.tipoDelegua);
        if (!compativel) {
            throw new ErroCompilador(`Propriedade '${classe.nome}.${nomeCampo}' é '${campo.tipoDelegua}', mas recebeu '${tipoValor}'.`);
        }

        await expressao.objeto.aceitar(this as any);
        await this.emitirConstrutoExigindoValor(expressao.valor, campo.tipoDelegua);
        // `stfld` consome o objeto e o valor; o valor devolvido sai de um temporário.
        const copia = deixarValor ? this.reservarLocalTemporario(campo.tipoDelegua) : undefined;
        if (copia) {
            this.instrucoes.push('dup');
            this.emitirArmazenamentoVariavel(copia);
        }
        this.instrucoes.push(`stfld ${campo.tipoCil} class ${classeDonaCampo.nome}::${nomeCampo}`);
        if (copia) this.emitirCarregamentoVariavel(copia);
        return campo.tipoDelegua;
    }
}

// Diz se o construto atribui à variável `nome` (`(i = 2)`, `i++`, `i += 1`) em algum ponto.
function contemEscritaEmVariavel(construto: any, nome: string, visitados = new Set<any>()): boolean {
    if (!construto || typeof construto !== 'object' || visitados.has(construto)) return false;
    visitados.add(construto);
    if (construto instanceof Atribuir && construto.alvo instanceof Variavel && construto.alvo.simbolo.lexema === nome) {
        return true;
    }
    if (construto instanceof AtribuicaoMultipla && construto.alvos.some((alvo) => alvo.simbolo.lexema === nome)) {
        return true;
    }
    if (
        construto instanceof Unario &&
        ['INCREMENTAR', 'DECREMENTAR'].includes(construto.operador.tipo) &&
        construto.operando instanceof Variavel &&
        construto.operando.simbolo.lexema === nome
    ) {
        return true;
    }
    return Object.values(construto).some((valor) => contemEscritaEmVariavel(valor, nome, visitados));
}
