import {
    AcessoMetodo,
    AcessoMetodoOuPropriedade,
    AcessoIndiceVariavel,
    AcessoIntervaloVariavel,
    AtribuicaoPorIndice,
    Agrupamento,
    Atribuir,
    Binario,
    Chamada,
    DefinirValor,
    Dicionario,
    FormatacaoEscrita,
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

import { CompiladorBase, anotarLinha } from './compilador-base';
import { ErroCompilador } from './erros/erro-compilador';
import {
    criarTipoDicionario,
    ehConcatenacaoDeTexto,
    mapearTipoColecaoChaves,
    mapearTipoColecaoValores,
    normalizarTipoVetor,
    obterTipoElementoTupla,
    obterTipoElementoVetor,
    obterTiposDicionario,
    tipoEhDicionario,
    tipoEhNumerico,
    tipoEhPrimitivoSuportado,
    tipoEhTexto,
    tipoEhTupla,
    tipoEhVetor,
} from './tipos';

// Operador aritmético de cada atribuição composta (`x += 1` equivale a `x = x + 1`).
// `**=` não existe: o parser de Delégua recusa.
export const OPERADORES_COMPOSTOS: Record<string, string> = {
    MAIS_IGUAL: 'ADICAO',
    MENOS_IGUAL: 'SUBTRACAO',
    MULTIPLICACAO_IGUAL: 'MULTIPLICACAO',
    DIVISAO_IGUAL: 'DIVISAO',
    MODULO_IGUAL: 'MODULO',
    DIVISAO_INTEIRA_IGUAL: 'DIVISAO_INTEIRA',
};

// Métodos de vetor compilados por `emitirMetodoVetor`, venha a chamada como `AcessoMetodo`
// (o parser sabe que o objeto é vetor) ou como `AcessoMetodoOuPropriedade` (propriedade de
// classe, elemento de vetor de vetores).
export const METODOS_VETOR = new Set(['adicionar', 'inclui', 'ordenar', 'juntar', 'removerUltimo', 'removerÚltimo']);

// O interpretador dá `nulo` para `var w = v[0] = 1`; o compilador recusa.
export const ERRO_ATRIBUICAO_POR_INDICE_COMO_VALOR =
    'Atribuição por índice não pode ser usada como valor nesta fase do compilador.';

// Funções de conversão da biblioteca global e o tipo que cada uma devolve.
export const CONVERSOES: Record<string, string> = {
    texto: 'texto',
    inteiro: 'inteiro',
    numero: 'numero',
    'número': 'numero',
    // O parser também insere `real(...)` sozinho no retorno de funções `real`.
    real: 'numero',
};

/**
 * Inferência de tipos: calcula o tipo Delégua de cada construto sem emitir nada
 * (`resolverTipoConstruto`), as regras de compatibilidade e promoção entre tipos e
 * a emissão de um valor convertido para o tipo do lugar que o recebe.
 */
export abstract class CompiladorInferencia extends CompiladorBase {
    private resolverTipoPrimitivoHomogeneo(construtos: any[], contexto: string): string {
        if (!construtos.length) {
            throw new ErroCompilador(`Não foi possível deduzir o tipo de ${contexto} vazio.`);
        }

        let tipo = this.resolverTipoConstruto(construtos[0]);
        if (!tipoEhPrimitivoSuportado(tipo)) {
            throw new ErroCompilador(`${contexto} suporta apenas tipos primitivos nesta fase do compilador.`);
        }

        for (let indice = 1; indice < construtos.length; indice++) {
            const tipoAtual = this.resolverTipoConstruto(construtos[indice]);
            const tiposCompativeis =
                tipoAtual === tipo || (tipoEhNumerico(tipo) && tipoEhNumerico(tipoAtual));

            if (!tiposCompativeis) {
                throw new ErroCompilador(`${contexto} com tipos incompatíveis não é suportado nesta fase do compilador.`);
            }

            if (tipoAtual === 'numero') {
                tipo = 'numero';
            }
        }

        return tipo;
    }

    private ehVetorVazio(construto: any): boolean {
        return construto instanceof Vetor && construto.elementos.length === 0;
    }

    /**
     * Tipo de um valor que vai ocupar um lugar do tipo `destino`. Igual a
     * `resolverTipoConstruto`, exceto pelo vetor vazio (`[]`), que não tem tipo próprio
     * e assume o do destino quando ele é um vetor.
     */
    protected resolverTipoParaDestino(construto: any, destino: string): string {
        if (this.ehVetorVazio(construto) && tipoEhVetor(destino)) {
            return destino;
        }

        return this.resolverTipoConstruto(construto);
    }

    // Emite um valor para um lugar do tipo esperado: promove `inteiro` a `numero` e cria
    // o vetor vazio com o tipo do destino. Use com `resolverTipoParaDestino`.
    protected async emitirConstrutoParaTipoEsperado(construto: any, tipoEsperado: string): Promise<void> {
        if (this.ehVetorVazio(construto) && tipoEhVetor(tipoEsperado)) {
            this.instrucoes.push(`newobj instance void ${this.mapearTipoCil(tipoEsperado)}::.ctor()`);
            return;
        }

        const tipoAtual = this.resolverTipoConstruto(construto);
        await construto.aceitar(this as any);

        if (tipoEsperado === 'numero' && tipoAtual === 'inteiro') {
            this.instrucoes.push('conv.r8');
        }
    }

    protected resolverTipoIndiceDicionario(indice: any, tipoChave: string): string {
        const tipoIndice = this.resolverTipoConstruto(indice);
        if (tipoIndice === 'texto') {
            return 'texto';
        }
        if (this.tipoAtribuivel(tipoIndice, tipoChave)) {
            return tipoChave;
        }
        throw new ErroCompilador(`Índice de dicionário deve ser '${tipoChave}' ou texto.`);
    }

    /**
     * Diz se um valor do tipo `origem` pode ocupar um lugar do tipo `destino`: mesmo tipo,
     * `inteiro` onde se espera `numero` (com `conv.r8` na emissão) ou instância de uma
     * subclasse onde se espera a classe base.
     */
    protected tipoAtribuivel(origem: string, destino: string): boolean {
        if (origem === destino || (destino === 'numero' && origem === 'inteiro')) {
            return true;
        }

        if (!this.classes.has(origem) || !this.classes.has(destino)) {
            return false;
        }

        const visitadas = new Set<string>();
        let classe = this.classes.get(origem);
        while (classe && !visitadas.has(classe.nome)) {
            if (classe.nome === destino) {
                return true;
            }

            visitadas.add(classe.nome);
            classe = classe.superClasseNome ? this.classes.get(classe.superClasseNome) : undefined;
        }

        return false;
    }

    protected tiposCompativeisParaIgualdade(tipoEsquerdo: string, tipoDireito: string): boolean {
        if (tipoEhNumerico(tipoEsquerdo) && tipoEhNumerico(tipoDireito)) {
            return true;
        }

        return tipoEsquerdo === tipoDireito && ['texto', 'logico'].includes(tipoEsquerdo);
    }

    protected resolverTipoConstruto(construto: any): string {
        try {
            return this.inferirTipoConstruto(construto);
        } catch (erro) {
            throw anotarLinha(erro, construto);
        }
    }

    private inferirTipoConstruto(construto: any): string {
        if (construto instanceof AtribuicaoPorIndice) {
            throw new ErroCompilador(ERRO_ATRIBUICAO_POR_INDICE_COMO_VALOR, construto.linha);
        }

        if (construto instanceof Isto) {
            if (!this.classeAtual) {
                throw new ErroCompilador("'isto' só pode ser usado dentro de métodos de classe.");
            }

            return this.classeAtual.nome;
        }

        if (construto instanceof Super) {
            if (!this.classeAtual) {
                throw new ErroCompilador("'super' só pode ser usado dentro de métodos de classe.");
            }

            if (!this.classeAtual.superClasseNome) {
                throw new ErroCompilador("'super' só pode ser usado em classes com herança.");
            }

            return this.classeAtual.superClasseNome;
        }

        if (construto instanceof Literal) {
            // O parser marca todo literal numérico genericamente como 'número',
            // mesmo quando o valor é um inteiro (ex.: `123`). Por isso o valor
            // real decide inteiro-vs-numero aqui, e não `construto.tipo`.
            if (typeof construto.valor === 'boolean') return 'logico';
            if (typeof construto.valor === 'string') return 'texto';
            if (typeof construto.valor === 'number') {
                // `7.0` é `numero`: o valor é `7`, mas o parser marca como `real` todo
                // literal escrito com ponto decimal.
                return Number.isInteger(construto.valor) && construto.tipo !== 'real' ? 'inteiro' : 'numero';
            }
            throw new ErroCompilador('Não foi possível deduzir o tipo do literal.');
        }
        if (construto instanceof Vetor) {
            const elementos = construto.elementos || [];
            if (elementos.length === 0) {
                // O parser marca `[]` como `qualquer[]`; o tipo vem do destino
                // (`resolverTipoParaDestino`).
                if (construto.tipo && !construto.tipo.startsWith('qualquer')) {
                    return normalizarTipoVetor(construto.tipo);
                }

                throw new ErroCompilador(
                    'Vetor vazio requer um tipo conhecido nesta fase do compilador, como em `var v: inteiro[] = []`.',
                    construto.linha
                );
            }

            const tipoElemento = this.resolverTipoConstruto(elementos[0]);
            for (let indice = 1; indice < elementos.length; indice++) {
                const tipoAtual = this.resolverTipoConstruto(elementos[indice]);
                const tiposCompativeis =
                    tipoAtual === tipoElemento ||
                    (tipoEhNumerico(tipoElemento) && tipoEhNumerico(tipoAtual));

                if (!tiposCompativeis) {
                    throw new ErroCompilador('Vetor com elementos de tipos incompatíveis não é suportado nesta fase do compilador.');
                }
            }

            const tipoNormalizado = tipoEhNumerico(tipoElemento)
                ? elementos.some((elemento: any) => this.resolverTipoConstruto(elemento) === 'numero')
                    ? 'numero'
                    : 'inteiro'
                : tipoElemento;

            return `${tipoNormalizado}[]`;
        }
        if (construto instanceof TuplaN) {
            const elementos = construto.elementos || [];
            if (!elementos.length) {
                throw new ErroCompilador('Não foi possível deduzir o tipo de uma tupla vazia.');
            }

            const tipoElemento = this.resolverTipoConstruto(elementos[0]);
            for (let indice = 1; indice < elementos.length; indice++) {
                const tipoAtual = this.resolverTipoConstruto(elementos[indice]);
                const tiposCompativeis =
                    tipoAtual === tipoElemento ||
                    (tipoEhNumerico(tipoElemento) && tipoEhNumerico(tipoAtual));

                if (!tiposCompativeis) {
                    throw new ErroCompilador('Tupla com elementos de tipos incompatíveis não é suportada nesta fase do compilador.');
                }
            }

            const tipoNormalizado = tipoEhNumerico(tipoElemento)
                ? elementos.some((elemento: any) => this.resolverTipoConstruto(elemento) === 'numero')
                    ? 'numero'
                    : 'inteiro'
                : tipoElemento;

            return `${tipoNormalizado}()`;
        }
        if (construto instanceof Dicionario) {
            const tipoChave = this.resolverTipoPrimitivoHomogeneo(construto.chaves, 'dicionário');
            const tipoValor = this.resolverTipoPrimitivoHomogeneo(construto.valores, 'dicionário');
            return criarTipoDicionario(tipoChave, tipoValor);
        }
        if (construto instanceof FormatacaoEscrita) {
            return 'texto';
        }
        if (construto instanceof Variavel) {
            const local = this.variaveis.get(construto.simbolo.lexema);
            if (!local) throw new ErroCompilador(`Variável '${construto.simbolo.lexema}' não declarada.`);
            return local.tipoDelegua;
        }
        if (construto instanceof Atribuir) {
            const desdobrada = this.desdobrarAtribuicao(construto);
            if (desdobrada !== construto) {
                return this.resolverTipoConstruto(desdobrada);
            }

            if (!(construto.alvo instanceof Variavel)) {
                throw new ErroCompilador('Atribuição suportada apenas para variáveis locais.');
            }

            const local = this.variaveis.get(construto.alvo.simbolo.lexema);
            if (!local) throw new ErroCompilador(`Variável '${construto.alvo.simbolo.lexema}' não declarada.`);
            return local.tipoDelegua;
        }
        if (construto instanceof Binario) {
            if (['MAIOR', 'MAIOR_IGUAL', 'MENOR', 'MENOR_IGUAL', 'IGUAL_IGUAL', 'DIFERENTE'].includes(construto.operador.tipo)) {
                return 'logico';
            }
            const tipoEsquerdo = this.resolverTipoConstruto(construto.esquerda);
            const tipoDireito = this.resolverTipoConstruto(construto.direita);
            if (ehConcatenacaoDeTexto(construto.operador.tipo, tipoEsquerdo, tipoDireito)) return 'texto';
            return this.resolverTipoAritmetico(construto.operador.tipo, tipoEsquerdo, tipoDireito);
        }
        if (construto instanceof Logico) {
            return 'logico';
        }
        if (construto instanceof Chamada) {
            if (construto.entidadeChamada instanceof AcessoMetodo) {
                const tipoObjeto = this.resolverTipoConstruto(construto.entidadeChamada.objeto);
                if (tipoEhVetor(tipoObjeto) && METODOS_VETOR.has(construto.entidadeChamada.nomeMetodo)) {
                    return this.resolverTipoMetodoVetor(construto.entidadeChamada.nomeMetodo, tipoObjeto);
                }

                switch (construto.entidadeChamada.nomeMetodo) {
                    case 'maiusculo':
                    case 'maiúsculo':
                    case 'minusculo':
                    case 'minúsculo':
                    case 'substituir':
                    case 'aparar':
                    case 'apararInicio':
                    case 'apararFim':
                    case 'apararInício':
                    case 'concatenar':
                    case 'fatiar':
                    case 'subtexto':
                    case 'inverter':
                    case 'particao':
                    case 'partição':
                        if (!tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                        }

                        if (construto.entidadeChamada.nomeMetodo === 'particao' || construto.entidadeChamada.nomeMetodo === 'partição') {
                            return 'texto()';
                        }

                        return 'texto';
                    case 'contem':
                    case 'inclui':
                    case 'iniciaCom':
                    case 'terminaCom':
                    case 'tudoMaiusculo':
                    case 'tudoMaiúsculo':
                    case 'tudoMinusculo':
                    case 'tudoMinúsculo':
                        if (!tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'logico';
                    case 'encontrar':
                        if (!tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'inteiro';
                    case 'divida':
                    case 'dividir':
                        if (!tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'texto()';
                    case 'tamanho':
                        if (!tipoEhTexto(tipoObjeto) && !tipoEhVetor(tipoObjeto) && !tipoEhDicionario(tipoObjeto) && !tipoEhTupla(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'inteiro';
                    case 'adicionar':
                        return tipoObjeto;
                    case 'chaves':
                        return mapearTipoColecaoChaves(tipoObjeto);
                    case 'valores':
                        return mapearTipoColecaoValores(tipoObjeto);
                    default:
                        throw new ErroCompilador(`Método '${construto.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
            }

            if (construto.entidadeChamada instanceof AcessoMetodoOuPropriedade) {
                const tipoObjeto = this.resolverTipoConstruto(construto.entidadeChamada.objeto);

                const classe = this.classes.get(tipoObjeto);
                if (classe) {
                    const localizacaoMetodo = this.localizarMetodoClasse(classe.nome, construto.entidadeChamada.simbolo.lexema);
                    const metodoClasse = localizacaoMetodo?.metodo;
                    if (!metodoClasse || metodoClasse.eConstrutor) {
                        throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não existe na classe '${tipoObjeto}'.`);
                    }

                    return metodoClasse.tipoRetornoDelegua;
                }

                if (tipoEhVetor(tipoObjeto) && METODOS_VETOR.has(construto.entidadeChamada.simbolo.lexema)) {
                    return this.resolverTipoMetodoVetor(construto.entidadeChamada.simbolo.lexema, tipoObjeto);
                }

                switch (construto.entidadeChamada.simbolo.lexema) {
                    case 'maiusculo':
                    case 'maiúsculo':
                    case 'minusculo':
                    case 'minúsculo':
                    case 'substituir':
                    case 'aparar':
                    case 'apararInicio':
                    case 'apararFim':
                    case 'apararInício':
                    case 'concatenar':
                    case 'fatiar':
                    case 'subtexto':
                    case 'inverter':
                    case 'particao':
                    case 'partição':
                        if (!tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                        }

                        if (construto.entidadeChamada.simbolo.lexema === 'particao' || construto.entidadeChamada.simbolo.lexema === 'partição') {
                            return 'texto()';
                        }

                        return 'texto';
                    case 'contem':
                    case 'inclui':
                    case 'iniciaCom':
                    case 'terminaCom':
                    case 'tudoMaiusculo':
                    case 'tudoMaiúsculo':
                    case 'tudoMinusculo':
                    case 'tudoMinúsculo':
                        if (!tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'logico';
                    case 'encontrar':
                        if (!tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'inteiro';
                    case 'divida':
                    case 'dividir':
                        if (!tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'texto()';
                    case 'tamanho':
                        if (!tipoEhTexto(tipoObjeto) && !tipoEhVetor(tipoObjeto) && !tipoEhDicionario(tipoObjeto) && !tipoEhTupla(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'inteiro';
                    case 'chaves':
                        return mapearTipoColecaoChaves(tipoObjeto);
                    case 'valores':
                        return mapearTipoColecaoValores(tipoObjeto);
                    default:
                        throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
            }

            if (!(construto.entidadeChamada instanceof Variavel)) {
                if (construto.entidadeChamada instanceof Super) {
                    if (construto.argumentos.length !== 0) {
                        throw new ErroCompilador("'super()' não aceita argumentos nesta fase do compilador.");
                    }

                    return this.resolverTipoConstruto(construto.entidadeChamada);
                }

                throw new ErroCompilador('Chamada suportada apenas para funções nomeadas nesta fase do compilador.');
            }

            const classe = this.classes.get(construto.entidadeChamada.simbolo.lexema);
            if (classe) {
                return classe.nome;
            }

            const nomeChamado = construto.entidadeChamada.simbolo.lexema;
            if (!this.funcoes.has(nomeChamado) && CONVERSOES[nomeChamado]) {
                return CONVERSOES[nomeChamado];
            }

            const funcao = this.funcoes.get(nomeChamado);
            if (!funcao) {
                throw new ErroCompilador(`Função '${nomeChamado}' não declarada.`);
            }

            return funcao.tipoRetornoDelegua;
        }
        if (construto instanceof AcessoIndiceVariavel) {
            const tipoEntidade = this.resolverTipoConstruto(construto.entidadeChamada);
            if (tipoEhVetor(tipoEntidade)) {
                return obterTipoElementoVetor(tipoEntidade);
            }

            if (tipoEhTupla(tipoEntidade)) {
                return obterTipoElementoTupla(tipoEntidade);
            }

            if (tipoEhDicionario(tipoEntidade)) {
                return obterTiposDicionario(tipoEntidade).valor;
            }

            if (tipoEhTexto(tipoEntidade)) {
                return 'texto';
            }

            throw new ErroCompilador('Acesso por índice suportado apenas para vetores, tuplas, dicionários e textos nesta fase do compilador.');
        }
        if (construto instanceof AcessoIntervaloVariavel) {
            return this.resolverTipoConstruto(construto.entidadeChamada);
        }
        if (construto instanceof AcessoMetodo) {
            const tipoObjeto = this.resolverTipoConstruto(construto.objeto);
            switch (construto.nomeMetodo) {
                case 'adicionar':
                    if (tipoEhVetor(tipoObjeto)) return tipoObjeto;
                    break;
                case 'chaves':
                    return mapearTipoColecaoChaves(tipoObjeto);
                case 'valores':
                    return mapearTipoColecaoValores(tipoObjeto);
            }

            throw new ErroCompilador(`Método '${construto.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
        }
        if (construto instanceof AcessoMetodoOuPropriedade) {
            const tipoObjeto = this.resolverTipoConstruto(construto.objeto);

            const classe = this.classes.get(tipoObjeto);
            if (classe) {
                const localizacaoCampo = this.localizarCampoClasse(classe.nome, construto.simbolo.lexema);
                if (!localizacaoCampo) {
                    throw new ErroCompilador(`Propriedade '${construto.simbolo.lexema}' não definida na classe '${classe.nome}'.`);
                }

                return localizacaoCampo.campo.tipoDelegua;
            }

            if (
                construto.simbolo.lexema === 'tamanho' &&
                (tipoEhTexto(tipoObjeto) || tipoEhVetor(tipoObjeto) || tipoEhDicionario(tipoObjeto) || tipoEhTupla(tipoObjeto))
            ) {
                return 'inteiro';
            }

            if (construto.simbolo.lexema === 'chaves') {
                return mapearTipoColecaoChaves(tipoObjeto);
            }

            if (construto.simbolo.lexema === 'valores') {
                return mapearTipoColecaoValores(tipoObjeto);
            }

            throw new ErroCompilador(`Acesso '${construto.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
        }
        if (construto instanceof DefinirValor) {
            const tipoObjeto = this.resolverTipoConstruto(construto.objeto);
            const classe = this.classes.get(tipoObjeto);
            if (!classe) {
                throw new ErroCompilador('Definição de propriedade suportada apenas para instâncias de classe nesta fase do compilador.');
            }

            const nomeCampo = construto.nome.lexema;
            const campoExistente = this.localizarCampoClasse(classe.nome, nomeCampo)?.campo;
            const tipoValor = campoExistente
                ? this.resolverTipoParaDestino(construto.valor, campoExistente.tipoDelegua)
                : this.resolverTipoConstruto(construto.valor);
            if (campoExistente) {
                const compativel =
                    this.tipoAtribuivel(tipoValor, campoExistente.tipoDelegua);
                if (!compativel) {
                    throw new ErroCompilador(
                        `Propriedade '${classe.nome}.${nomeCampo}' é '${campoExistente.tipoDelegua}', mas recebeu '${tipoValor}'.`
                    );
                }

                return campoExistente.tipoDelegua;
            }

            classe.campos.set(nomeCampo, {
                nome: nomeCampo,
                tipoDelegua: tipoValor,
                tipoCil: this.mapearTipoCil(tipoValor),
            });
            return tipoValor;
        }
        if (construto instanceof Unario) {
            if (construto.operador.tipo === 'NEGACAO' || construto.operador.tipo === 'NAO') {
                return 'logico';
            }
            return this.resolverTipoConstruto(construto.operando);
        }
        if (construto instanceof Agrupamento) {
            return this.resolverTipoConstruto((construto as any).expressao);
        }
        if (construto instanceof SeTernario) {
            return this.resolverTipoTernario(construto);
        }
        throw new ErroCompilador('Não foi possível resolver o tipo da expressão.');
    }

    /**
     * Tipo de `condição ? a : b`: o tipo comum aos dois ramos. `inteiro` com `numero`
     * dá `numero`, e uma subclasse com a base dá a base.
     */
    protected resolverTipoTernario(expressao: SeTernario): string {
        // Um ramo `[]` assume o tipo do outro.
        const tipoSe = this.ehVetorVazio(expressao.expressaoSe)
            ? this.resolverTipoParaDestino(expressao.expressaoSe, this.resolverTipoConstruto(expressao.expressaoSenao))
            : this.resolverTipoConstruto(expressao.expressaoSe);
        const tipoSenao = this.resolverTipoParaDestino(expressao.expressaoSenao, tipoSe);
        if (tipoSe !== 'vazio' && this.tipoAtribuivel(tipoSenao, tipoSe)) return tipoSe;
        if (tipoSenao !== 'vazio' && this.tipoAtribuivel(tipoSe, tipoSenao)) return tipoSenao;

        throw new ErroCompilador(
            `Os ramos do operador ternário têm tipos incompatíveis: '${tipoSe}' e '${tipoSenao}'.`,
            expressao.linha
        );
    }

    /**
     * Tipo do resultado de um operador aritmético com operandos numéricos. Divisão e
     * potência sempre dão `numero`, como no interpretador (`5 / 2` é 2.5 e `2 ** -1`
     * é 0.5); os demais só dão `numero` se algum operando for `numero`.
     */
    protected resolverTipoAritmetico(operador: string, tipoEsquerdo: string, tipoDireito: string): string {
        if (operador === 'DIVISAO' || operador === 'EXPONENCIACAO') {
            return 'numero';
        }

        return tipoEsquerdo === 'numero' || tipoDireito === 'numero' ? 'numero' : 'inteiro';
    }

    /**
     * O parser representa `a op= b` como `Atribuir` cujo valor é um `Binario` com o
     * operador composto (`MAIS_IGUAL` etc.) e o alvo lido à esquerda. Aqui a atribuição
     * vira a forma simples equivalente (`a = a op b`), compilada pelos visitantes de
     * atribuição de sempre: em variável (inclusive global e com local de presença), em
     * índice ou em propriedade. Como no interpretador, o alvo é avaliado duas vezes.
     * Devolve a própria expressão quando ela não é composta nem por índice.
     */
    protected desdobrarAtribuicao(expressao: Atribuir): any {
        const valor: any = expressao.valor;
        const operadorBase = valor instanceof Binario ? OPERADORES_COMPOSTOS[valor.operador.tipo] : undefined;
        if (!operadorBase && !expressao.indice) {
            return expressao;
        }

        let novoValor = valor;
        if (operadorBase) {
            const tipoAlvo = this.resolverTipoConstruto(valor.esquerda);
            const tipoDireito = this.resolverTipoConstruto(valor.direita);
            if (tipoAlvo === 'texto' && (operadorBase !== 'ADICAO' || tipoDireito !== 'texto')) {
                throw new ErroCompilador(
                    operadorBase === 'ADICAO'
                        ? `Operador '+=' não pode concatenar texto com '${tipoDireito}'. Use conversão explícita.`
                        : `Operador '${valor.operador.lexema}' não pode ser aplicado a um texto.`,
                    expressao.linha
                );
            }

            novoValor = new Binario(valor.hashArquivo, valor.esquerda, { ...valor.operador, tipo: operadorBase }, valor.direita);
        }

        if (expressao.indice) {
            return new AtribuicaoPorIndice(expressao.hashArquivo, expressao.linha, expressao.alvo, expressao.indice, novoValor);
        }

        const alvo: any = expressao.alvo;
        if (alvo instanceof AcessoMetodoOuPropriedade) {
            return new DefinirValor(expressao.hashArquivo, expressao.linha, alvo.objeto, alvo.simbolo, novoValor);
        }

        return new Atribuir(expressao.hashArquivo, expressao.alvo, novoValor);
    }

    protected resolverTipoMetodoVetor(nome: string, tipoVetor: string): string {
        switch (nome) {
            case 'inclui':
                return 'logico';
            case 'juntar':
                return 'texto';
            case 'removerUltimo':
            case 'removerÚltimo':
                return obterTipoElementoVetor(tipoVetor);
            default:
                // `adicionar` e `ordenar` devolvem o próprio vetor.
                return tipoVetor;
        }
    }
}
