import { AcessoIndiceVariavel, AcessoMetodoOuPropriedade, Agrupamento, Unario, Variavel } from '@designliquido/delegua';

import { ErroCompilador } from './erros/erro-compilador';
import { MENSAGEM_INDICE_TEXTO } from './indice-cil';
import { CompiladorInferencia } from './inferencia-tipos';
import {
    CampoClasseCompilado,
    ClasseCompilada,
    TIPO_DICIONARIO_CIL,
    VariavelLocal,
    instrucaoCarregarTexto,
    mapearTipoColecaoValores,
    obterTipoElementoVetor,
    obterTiposDicionario,
    tipoEhDicionario,
    tipoEhTexto,
    tipoGuardaNuloEmPresenca,
    tipoEhTupla,
    tipoEhVetor,
} from './tipos';

/**
 * Emissão de operações comuns sobre coleções: chaves e valores de dicionários na
 * ordem do interpretador, busca por chave, tamanho de vetores, tuplas, textos e
 * dicionários, e a normalização de índices de vetores, tuplas e textos.
 */
export abstract class CompiladorColecoes extends CompiladorInferencia {
    protected emitirChavesOrdenadas(tipoDicionario: string): void {
        this.usaOrdenacaoChaves = true;
        const tipoLista = this.mapearTipoVetorCil('texto');
        this.instrucoes.push(`callvirt instance ${TIPO_DICIONARIO_CIL}/KeyCollection<!0, !1> ${tipoDicionario}::get_Keys()`);
        this.instrucoes.push(`newobj instance void ${tipoLista}::.ctor(class [mscorlib]System.Collections.Generic.IEnumerable\`1<!0>)`);
        this.instrucoes.push(`callvirt instance !0[] ${tipoLista}::ToArray()`);
        this.instrucoes.push('dup', "call void 'ordenar_chaves_dicionario'(string[])");
    }

    protected emitirConstrucaoListaDeChavesDicionario(tipoColecao: string): void {
        this.emitirChavesOrdenadas(this.mapearTipoCil(tipoColecao));
        const tipoLista = this.mapearTipoVetorCil('texto');
        this.instrucoes.push(`newobj instance void ${tipoLista}::.ctor(class [mscorlib]System.Collections.Generic.IEnumerable\`1<!0>)`);
    }

    protected emitirConstrucaoListaDeValoresDicionario(tipoColecao: string): void {
        const tipoValores = mapearTipoColecaoValores(tipoColecao);
        const tipoLista = this.mapearTipoCil(tipoValores);
        const tipoDicionario = this.mapearTipoCil(tipoColecao);
        const dicionario = this.reservarLocalTemporario(tipoColecao);
        const chaves = this.reservarLocalTemporario('texto()');
        const indice = this.reservarLocalTemporario('inteiro');
        const valores = this.reservarLocalTemporario(tipoValores);
        const adicionarValor = this.gerarRotulo();
        const testarIndice = this.gerarRotulo();

        this.instrucoes.push('dup');
        this.emitirArmazenamentoVariavel(dicionario);
        this.emitirChavesOrdenadas(tipoDicionario);
        this.emitirArmazenamentoVariavel(chaves);
        this.instrucoes.push(`newobj instance void ${tipoLista}::.ctor()`);
        this.emitirArmazenamentoVariavel(valores);
        this.instrucoes.push('ldc.i4.0');
        this.emitirArmazenamentoVariavel(indice);
        this.instrucoes.push(`br ${testarIndice}`);

        this.emitirRotulo(adicionarValor);
        this.emitirCarregamentoVariavel(valores);
        this.emitirCarregamentoVariavel(dicionario);
        this.emitirCarregamentoVariavel(chaves);
        this.emitirCarregamentoVariavel(indice);
        this.instrucoes.push('ldelem.ref');
        this.instrucoes.push(`callvirt instance !1 ${tipoDicionario}::get_Item(!0)`);
        this.instrucoes.push(`callvirt instance void ${tipoLista}::Add(!0)`);
        this.emitirCarregamentoVariavel(indice);
        this.instrucoes.push('ldc.i4.1', 'add');
        this.emitirArmazenamentoVariavel(indice);

        this.emitirRotulo(testarIndice);
        this.emitirCarregamentoVariavel(indice);
        this.emitirCarregamentoVariavel(chaves);
        this.instrucoes.push('ldlen', 'conv.i4', `blt ${adicionarValor}`);
        this.emitirCarregamentoVariavel(valores);
    }

    protected emitirCarregamentoTamanhoColecao(tipoColecao: string): void {
        if (tipoEhTexto(tipoColecao)) {
            this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::get_Length()');
            return;
        }

        if (tipoEhTupla(tipoColecao)) {
            this.instrucoes.push('ldlen');
            this.instrucoes.push('conv.i4');
            return;
        }

        if (tipoEhVetor(tipoColecao)) {
            this.instrucoes.push(
                `callvirt instance int32 ${this.mapearTipoVetorCil(obterTipoElementoVetor(tipoColecao))}::get_Count()`
            );
            return;
        }

        if (tipoEhDicionario(tipoColecao)) {
            this.instrucoes.push(
                `callvirt instance int32 ${this.mapearTipoCil(tipoColecao)}::get_Count()`
            );
            return;
        }

        throw new ErroCompilador(`Tipo '${tipoColecao}' não possui 'tamanho'.`);
    }

    protected async emitirChaveDicionario(chave: any, tipo: string): Promise<void> {
        await this.emitirConstrutoParaTipoEsperado(chave, tipo);
        this.emitirConversaoParaTexto(tipo);
    }

    protected async emitirBuscaDicionario(expressao: AcessoIndiceVariavel, tipoEntidade: string): Promise<VariavelLocal> {
        const tipos = obterTiposDicionario(tipoEntidade);
        const tipoIndice = this.resolverTipoIndiceDicionario(expressao.indice, tipos.chave);

        const valor = this.reservarLocalTemporario(tipos.valor);
        await expressao.entidadeChamada.aceitar(this);
        await this.emitirChaveDicionario(expressao.indice, tipoIndice);
        this.instrucoes.push(`ldloca ${valor.indice}`);
        this.instrucoes.push(`callvirt instance bool ${this.mapearTipoCil(tipoEntidade)}::TryGetValue(!0, !1&)`);
        return valor;
    }

    // Diz, sem emitir nada, se `emitirLeituraOpcional` trata a expressão.
    protected ehLeituraOpcional(expressao: any): boolean {
        while (expressao instanceof Agrupamento) {
            expressao = expressao.expressao;
        }

        if (expressao instanceof Variavel) {
            return Boolean(this.variaveis.get(expressao.simbolo.lexema)?.presenca);
        }

        return (
            Boolean(this.variavelDePosIncrementoComPresenca(expressao)) ||
            Boolean(this.propriedadeComPresenca(expressao)) ||
            (expressao instanceof AcessoIndiceVariavel &&
                tipoEhDicionario(this.resolverTipoConstruto(expressao.entidadeChamada)))
        );
    }

    // Propriedade de classe lida por `p.n` que tem campo de presença (`CampoClasseCompilado.presenca`).
    private propriedadeComPresenca(expressao: any): { classeDona: ClasseCompilada; campo: CampoClasseCompilado } | undefined {
        if (!(expressao instanceof AcessoMetodoOuPropriedade)) return undefined;
        const classe = this.classes.get(this.resolverTipoConstruto(expressao.objeto));
        const localizacao = classe && this.localizarCampoClasse(classe.nome, expressao.simbolo.lexema);
        return localizacao?.campo.presenca ? localizacao : undefined;
    }

    /**
     * Variável com presença de um `x++` ou `x--`. Como no interpretador, o valor devolvido
     * é o de antes, que pode ser nulo: a leitura carrega a presença de antes do incremento,
     * e a variável fica presente. `++x` e `--x` devolvem o valor de depois, nunca nulo.
     */
    private variavelDePosIncrementoComPresenca(expressao: any): VariavelLocal | undefined {
        if (
            !(expressao instanceof Unario) ||
            !['INCREMENTAR', 'DECREMENTAR'].includes(expressao.operador.tipo) ||
            (expressao as any).incidenciaOperador !== 'DEPOIS' ||
            !(expressao.operando instanceof Variavel)
        ) {
            return undefined;
        }

        const local = this.variaveis.get(expressao.operando.simbolo.lexema);
        return local?.presenca ? local : undefined;
    }

    // Deixa a presença na pilha e retorna o local que guarda o valor da leitura.
    protected async emitirLeituraOpcional(expressao: any): Promise<VariavelLocal | undefined> {
        while (expressao instanceof Agrupamento) {
            expressao = expressao.expressao;
        }

        const incrementada = this.variavelDePosIncrementoComPresenca(expressao);
        if (incrementada) {
            this.emitirCarregamentoVariavel(incrementada.presenca);
            const valor = this.reservarLocalTemporario(incrementada.tipoDelegua);
            await expressao.aceitar(this);
            this.emitirArmazenamentoVariavel(valor);
            return valor;
        }

        if (expressao instanceof Variavel) {
            const local = this.variaveis.get(expressao.simbolo.lexema);
            if (local?.presenca) {
                this.emitirCarregamentoVariavel(local.presenca);
                return local;
            }
        }

        // O objeto é avaliado uma vez só; o valor vai para um temporário.
        const propriedade = this.propriedadeComPresenca(expressao);
        if (propriedade) {
            const campoCil = `class ${propriedade.classeDona.nome}::`;
            const valor = this.reservarLocalTemporario(propriedade.campo.tipoDelegua);
            await expressao.objeto.aceitar(this);
            this.instrucoes.push('dup', `ldfld ${propriedade.campo.tipoCil} ${campoCil}${propriedade.campo.nome}`);
            this.emitirArmazenamentoVariavel(valor);
            this.instrucoes.push(`ldfld bool ${campoCil}${propriedade.campo.presenca}`);
            return valor;
        }

        if (expressao instanceof AcessoIndiceVariavel) {
            const tipoEntidade = this.resolverTipoConstruto(expressao.entidadeChamada);
            if (tipoEhDicionario(tipoEntidade)) {
                return this.emitirBuscaDicionario(expressao, tipoEntidade);
            }
        }
    }

    // Leitura opcional (`ehLeituraOpcional`) de um valor `inteiro`, `numero` ou `logico`.
    protected ehLeituraOpcionalPrimitiva(construto: any): boolean {
        return this.ehLeituraOpcional(construto) && tipoGuardaNuloEmPresenca(this.resolverTipoConstruto(construto));
    }

    /**
     * Como `emitirConstrutoParaTipoEsperado`, para um lugar que não guarda a ausência de um
     * valor primitivo (argumento, retorno, propriedade, elemento de coleção, ramo de
     * ternário). Uma leitura opcional primitiva (variável com presença ou chave de
     * dicionário) que esteja nula lança em execução o erro de `erroNuloPrimitivo`, em vez
     * de entregar zero ou falso. As demais leituras emitem o mesmo CIL de antes.
     */
    protected async emitirConstrutoExigindoValor(construto: any, tipoEsperado: string): Promise<void> {
        if (!this.ehLeituraOpcionalPrimitiva(construto)) {
            await this.emitirConstrutoParaTipoEsperado(construto, tipoEsperado);
            return;
        }

        // A presença fica na pilha; o auxiliar a consome e lança se estiver desligada.
        const tipo = this.resolverTipoConstruto(construto);
        const valor = await this.emitirLeituraOpcional(construto);
        this.usaExigenciaPresenca = true;
        this.instrucoes.push(instrucaoCarregarTexto(tipo), "call void 'exigir_presenca'(bool, string)");
        this.emitirCarregamentoVariavel(valor);
        if (tipoEsperado === 'numero' && tipo === 'inteiro') {
            this.instrucoes.push('conv.r8');
        }
    }

    protected instrucaoCarregarElementoTupla(tipoElemento: string): string {
        const tipoElementoCil = this.mapearTipoElementoCil(tipoElemento);
        return tipoElementoCil === 'int32' || tipoElementoCil === 'bool'
            ? 'ldelem.i4'
            : tipoElementoCil === 'float64'
              ? 'ldelem.r8'
              : tipoElementoCil === 'string'
                ? 'ldelem.ref'
                : `ldelem ${tipoElementoCil}`;
    }

    /**
     * Troca a coleção (vetor ou tupla) e o índice do topo da pilha pelo índice que o
     * interpretador usaria: negativo conta do fim, e fora do intervalo lança uma exceção
     * com a mensagem dele, que `pegue` captura. Com `acrescimo` 1, aceita o índice igual
     * ao tamanho (escrita em vetor, que acrescenta um elemento).
     */
    protected emitirNormalizacaoIndice(mensagem: string, acrescimo = 0): void {
        this.usaNormalizacaoIndice = true;
        this.instrucoes.push(`ldc.i4.${acrescimo}`, instrucaoCarregarTexto(mensagem));
        this.instrucoes.push(
            "call int32 'normalizar_indice_colecao'(class [mscorlib]System.Collections.ICollection, int32, int32, string)"
        );
    }

    /**
     * `t[i]` em texto: o caractere da posição como texto de tamanho 1. Índice negativo
     * conta do fim (`t[-1]` é o último); fora do texto, lança a exceção do interpretador
     * (`Índice fora do tamanho.`).
     */
    protected async emitirCaractereDeTexto(expressao: AcessoIndiceVariavel): Promise<void> {
        const tipoIndice = this.resolverTipoConstruto(expressao.indice);
        if (tipoIndice !== 'inteiro') {
            throw new ErroCompilador('Índice de texto deve ser inteiro.', expressao.linha);
        }

        this.usaNormalizacaoIndice = true;
        await expressao.entidadeChamada.aceitar(this as any);
        this.instrucoes.push('dup', 'callvirt instance int32 [mscorlib]System.String::get_Length()');
        await expressao.indice.aceitar(this as any);
        this.instrucoes.push('ldc.i4.0', instrucaoCarregarTexto(MENSAGEM_INDICE_TEXTO));
        this.instrucoes.push("call int32 'normalizar_indice'(int32, int32, int32, string)");
        this.instrucoes.push('ldc.i4.1', 'callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
    }
}
