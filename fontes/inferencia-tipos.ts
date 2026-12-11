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

import { CompiladorBase, TipoDeParametroInferido, anotarLinha } from './compilador-base';
import { ErroCompilador } from './erros/erro-compilador';
import {
    ParametroCompilado,
    TIPO_EXCECAO,
    criarTipoDicionario,
    ehConcatenacaoDeTexto,
    instrucaoCarregarTexto,
    mapearTipoColecaoChaves,
    mapearTipoColecaoValores,
    normalizarTipoVetor,
    posicaoElementoNomeadoTupla,
    obterTipoElementoTupla,
    obterTipoElementoVetor,
    obterTiposDicionario,
    tipoEhDicionario,
    tipoEhNumerico,
    tipoGuardaNuloEmPresenca,
    tipoEhPrimitivoSuportado,
    tipoEhTexto,
    tipoEhTupla,
    tipoEhVetor,
} from './tipos';

// Operador aritmético de cada atribuição composta (`x += 1` equivale a `x = x + 1`).
export const OPERADORES_COMPOSTOS: Record<string, string> = {
    MAIS_IGUAL: 'ADICAO',
    MENOS_IGUAL: 'SUBTRACAO',
    MULTIPLICACAO_IGUAL: 'MULTIPLICACAO',
    DIVISAO_IGUAL: 'DIVISAO',
    MODULO_IGUAL: 'MODULO',
    DIVISAO_INTEIRA_IGUAL: 'DIVISAO_INTEIRA',
    EXPONENCIACAO_IGUAL: 'EXPONENCIACAO',
};

// Métodos de vetor compilados por `emitirMetodoVetor`, venha a chamada como `AcessoMetodo`
// (o parser sabe que o objeto é vetor) ou como `AcessoMetodoOuPropriedade` (propriedade de
// classe, elemento de vetor de vetores). Os que recebem função (`mapear`, `filtrarPor`)
// ficam de fora.
export const METODOS_VETOR = new Set([
    'adicionar',
    'empilhar',
    'inclui',
    'contem',
    'contém',
    'ordenar',
    'juntar',
    'remover',
    'removerPrimeiro',
    'removerUltimo',
    'removerÚltimo',
    'inverter',
    'fatiar',
    'somar',
    'concatenar',
    'encaixar',
    'paraTupla',
]);

// Métodos de vetor que removem e devolvem um elemento, que pode ser `nulo`.
export const METODOS_VETOR_REMOVEM_ELEMENTO = new Set(['removerPrimeiro', 'removerUltimo', 'removerÚltimo']);

export interface MetodoTexto {
    canonico: string;
    retorno: string;
}

// Métodos nativos de texto compilados por `emitirMetodoNativo`, venha a chamada como
// `AcessoMetodo` ou como `AcessoMetodoOuPropriedade`: cada grafia aceita (com e sem
// acento, e os sinônimos `contem` e `contém` de `inclui`) dá o nome canônico e o tipo
// devolvido. Só entram as primitivas de texto do interpretador.
export const METODOS_TEXTO = new Map<string, MetodoTexto>(
    (
        [
            ['concatenar', 'concatenar', 'texto'],
            ['fatiar', 'fatiar', 'texto'],
            ['subtexto', 'subtexto', 'texto'],
            ['inverter', 'inverter', 'texto'],
            ['aparar', 'aparar', 'texto'],
            ['apararInicio', 'apararInicio', 'texto'],
            ['apararInício', 'apararInicio', 'texto'],
            ['apararFim', 'apararFim', 'texto'],
            ['maiusculo', 'maiusculo', 'texto'],
            ['maiúsculo', 'maiusculo', 'texto'],
            ['minusculo', 'minusculo', 'texto'],
            ['minúsculo', 'minusculo', 'texto'],
            ['substituir', 'substituir', 'texto'],
            ['contem', 'contem', 'logico'],
            ['contém', 'contem', 'logico'],
            ['inclui', 'contem', 'logico'],
            ['terminaCom', 'terminaCom', 'logico'],
            ['tudoMaiusculo', 'tudoMaiusculo', 'logico'],
            ['tudoMaiúsculo', 'tudoMaiusculo', 'logico'],
            ['tudoMinusculo', 'tudoMinusculo', 'logico'],
            ['tudoMinúsculo', 'tudoMinusculo', 'logico'],
            ['encontrar', 'encontrar', 'inteiro'],
            ['dividir', 'dividir', 'texto[]'],
            ['particao', 'particao', 'texto()'],
            ['partição', 'particao', 'texto()'],
        ] as [string, string, string][]
    ).map(([nome, canonico, retorno]) => [nome, { canonico, retorno }])
);

export const ERRO_ATRIBUICAO_POR_INDICE_SEM_COLECAO =
    'Atribuição por índice suportada apenas para vetores, tuplas e dicionários nesta fase do compilador.';

// A mensagem do interpretador, que recusa em execução a escrita por índice em tupla.
export const ERRO_TUPLA_IMUTAVEL = 'Não é possível modificar uma tupla. As tuplas são estruturas de dados imutáveis.';

// `nulo` em `inteiro`, `numero` e `logico` só existe em variáveis, que guardam a ausência
// num local de presença; argumentos, retornos, propriedades e elementos não têm onde guardá-la.
const INICIO_MENSAGEM_NULO_PRIMITIVO = "Nulo como valor do tipo '";
const FIM_MENSAGEM_NULO_PRIMITIVO = "' só é suportado em variáveis nesta fase do compilador.";

export function erroNuloPrimitivo(tipo: string): ErroCompilador {
    return new ErroCompilador(`${INICIO_MENSAGEM_NULO_PRIMITIVO}${tipo}${FIM_MENSAGEM_NULO_PRIMITIVO}`);
}

// O mesmo erro em execução, quando uma variável primitiva nula (presença desligada) é entregue
// a um lugar sem presença (ver `emitirConstrutoExigindoValor`). Recebe a presença e o nome do
// tipo. Anexado ao módulo só quando usado (`usaExigenciaPresenca`).
export const EXIGIR_PRESENCA_CIL = `
.method assembly static void 'exigir_presenca'(bool presente, string tipo) cil managed
{
    .maxstack 3
    ldarg 0
    brtrue presente
    ${instrucaoCarregarTexto(INICIO_MENSAGEM_NULO_PRIMITIVO)}
    ldarg 1
    ${instrucaoCarregarTexto(FIM_MENSAGEM_NULO_PRIMITIVO)}
    call string [mscorlib]System.String::Concat(string, string, string)
    newobj instance void [mscorlib]System.Exception::.ctor(string)
    throw
presente:
    ret
}
`;

// Desde a 1.30, o interpretador recusa em execução um operando nulo numa conta (`n + 1`,
// `-n`, `n++`, `n += 1`) ou numa comparação de ordem (`n < 1`, `t < "a"`), com esta
// mensagem e o lexema do operador.
export function mensagemOperandoNulo(operador: string, comparacao: boolean): string {
    return `Operando nulo em ${comparacao ? 'comparação' : 'operação aritmética'} '${operador}'.`;
}

// O mesmo erro em execução: recebe a presença do operando, o lexema do operador e se é uma
// comparação de ordem. Anexado ao módulo só quando usado (`usaExigenciaOperando`).
export const EXIGIR_OPERANDO_CIL = `
.method assembly static void 'exigir_operando'(bool presente, string operador, bool comparacao) cil managed
{
    .maxstack 3
    ldarg 0
    brtrue presente
    ldarg 2
    brtrue de_comparacao
    ${instrucaoCarregarTexto("Operando nulo em operação aritmética '")}
    br com_prefixo
de_comparacao:
    ${instrucaoCarregarTexto("Operando nulo em comparação '")}
com_prefixo:
    ldarg 1
    ldstr "'."
    call string [mscorlib]System.String::Concat(string, string, string)
    newobj instance void [mscorlib]System.Exception::.ctor(string)
    throw
presente:
    ret
}
`;

// Funções de conversão da biblioteca global e o tipo que cada uma devolve.
export const CONVERSOES: Record<string, string> = {
    texto: 'texto',
    inteiro: 'inteiro',
    numero: 'numero',
    número: 'numero',
    // O parser também insere `real(...)` sozinho no retorno de funções `real`.
    real: 'numero',
    // O valor, como texto, precisa ter uma letra só (`emitirTextoDeUmCaractere`).
    caractere: 'caractere',
    // Novo na 1.30; aceita qualquer valor (`emitirConversaoLogica`).
    logico: 'logico',
    lógico: 'logico',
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

        // `nulo` assume o tipo dos demais valores (`{"a": "x", "b": nulo}`).
        const tipos = construtos.map((construto) => this.resolverTipoConstruto(construto));
        const tiposNaoNulos = tipos.filter((tipo) => tipo !== 'nulo');
        if (!tiposNaoNulos.length) {
            throw new ErroCompilador(`Não foi possível deduzir o tipo de ${contexto} só com nulo.`);
        }

        let tipo = tiposNaoNulos[0];
        if (!tipoEhPrimitivoSuportado(tipo)) {
            throw new ErroCompilador(`${contexto} suporta apenas tipos primitivos nesta fase do compilador.`);
        }

        for (const tipoAtual of tiposNaoNulos.slice(1)) {
            const tiposCompativeis =
                tipoAtual === tipo || (tipoEhNumerico(tipo) && tipoEhNumerico(tipoAtual)) || (tipoEhTexto(tipo) && tipoEhTexto(tipoAtual));

            if (!tiposCompativeis) {
                throw new ErroCompilador(`${contexto} com tipos incompatíveis não é suportado nesta fase do compilador.`);
            }

            if (tipoAtual === 'numero' || (tipoAtual === 'texto' && tipo === 'caractere')) {
                tipo = tipoAtual;
            }
        }

        if (tipos.includes('nulo')) {
            this.tipoAtribuivel('nulo', tipo);
        }
        return tipo;
    }

    /**
     * Tipo comum dos elementos de um vetor ou tupla: `inteiro` com `numero` dá `numero`,
     * `caractere` com `texto` dá `texto` (`['a', "bc"]` é `texto[]`, e todos os elementos são
     * escritos com aspas duplas; o interpretador escreve o caractere com aspas simples),
     * subclasse com a base dá a base (como nos ramos do ternário), e `nulo` assume o tipo
     * dos demais elementos, se ele aceitar nulo. Devolve `nulo` quando todos os elementos
     * são `nulo`.
     */
    private resolverTipoElementos(elementos: any[], mensagemIncompativel: string): string {
        const tipos = elementos.map((elemento) => this.resolverTipoConstruto(elemento));
        const tiposNaoNulos = tipos.filter((tipo) => tipo !== 'nulo');
        if (!tiposNaoNulos.length) {
            return 'nulo';
        }

        let tipoElemento = tiposNaoNulos[0];
        for (const tipoAtual of tiposNaoNulos.slice(1)) {
            const tiposCompativeis = tipoAtual === tipoElemento || (tipoEhNumerico(tipoElemento) && tipoEhNumerico(tipoAtual));
            if (tiposCompativeis) {
                continue;
            }

            if (tipoEhTexto(tipoAtual) && tipoEhTexto(tipoElemento)) {
                tipoElemento = 'texto';
                continue;
            }

            const ambasClasses = this.classes.has(tipoAtual) && this.classes.has(tipoElemento);
            if (ambasClasses && this.tipoAtribuivel(tipoAtual, tipoElemento)) {
                continue;
            }
            if (ambasClasses && this.tipoAtribuivel(tipoElemento, tipoAtual)) {
                tipoElemento = tipoAtual;
                continue;
            }

            throw new ErroCompilador(mensagemIncompativel);
        }

        const tipoNormalizado = tipoEhNumerico(tipoElemento) ? (tiposNaoNulos.includes('numero') ? 'numero' : 'inteiro') : tipoElemento;
        if (tipos.includes('nulo')) {
            this.tipoAtribuivel('nulo', tipoNormalizado);
        }

        return tipoNormalizado;
    }

    // Vetor sem tipo próprio: vazio (`[]`) ou só com `nulo` (`[nulo]`).
    protected ehVetorSemTipo(construto: any): boolean {
        return (
            construto instanceof Vetor &&
            construto.elementos.every(
                (elemento: any) =>
                    !(elemento instanceof Vetor || elemento instanceof Dicionario) && this.resolverTipoConstruto(elemento) === 'nulo'
            )
        );
    }

    // Literal de texto com uma letra só (`"a"`). Os pares substitutos (como os emojis) contam
    // como duas letras, como no `string` do CIL.
    private ehTextoLiteralDeUmaLetra(construto: any): boolean {
        while (construto instanceof Agrupamento) {
            construto = (construto as any).expressao;
        }
        return construto instanceof Literal && typeof construto.valor === 'string' && construto.valor.length === 1;
    }

    // Dicionário vazio (`{}`), sem tipo próprio.
    protected ehDicionarioVazio(construto: any): boolean {
        return construto instanceof Dicionario && !construto.chaves.length;
    }

    /**
     * Tipo de um valor que vai ocupar um lugar do tipo `destino`. Igual a
     * `resolverTipoConstruto`, exceto pelo vetor vazio (`[]`), pelo vetor só com `nulo` e
     * pelo dicionário vazio (`{}`), que não têm tipo próprio e assumem o do destino quando
     * ele é um vetor (ou um dicionário), e pelo literal de texto de uma letra (`"a"`), que
     * ocupa um lugar `caractere`, como no interpretador.
     */
    protected resolverTipoParaDestino(construto: any, destino: string): string {
        if (destino === 'caractere' && this.ehTextoLiteralDeUmaLetra(construto)) {
            return 'caractere';
        }

        if (this.ehVetorSemTipo(construto) && tipoEhVetor(destino)) {
            if (construto.elementos.length) {
                this.tipoAtribuivel('nulo', obterTipoElementoVetor(destino));
            }
            return destino;
        }

        if (this.ehDicionarioVazio(construto) && tipoEhDicionario(destino)) {
            return destino;
        }

        if (this.literalCabeNoDestino(construto, destino)) {
            return destino;
        }

        return this.resolverTipoConstruto(construto);
    }

    // Literal de dicionário ou de vetor, ou ternário com ramos assim, que assume o tipo do destino.
    private literalCabeNoDestino(construto: any, destino: string): boolean {
        return (
            this.dicionarioLiteralCabeNoDestino(construto, destino) ||
            this.vetorLiteralCabeNoDestino(construto, destino) ||
            this.ternarioCabeNoDestino(construto, destino)
        );
    }

    /**
     * Ternário num lugar de tipo de vetor ou de dicionário cujos ramos cabem no destino com
     * o tipo dele (`q ? [1] : [2]` em `numero[]`): é emitido com o tipo do destino, e cada
     * ramo, convertido para ele.
     */
    private ternarioCabeNoDestino(construto: any, destino: string): boolean {
        if (!(construto instanceof SeTernario) || !(tipoEhVetor(destino) || tipoEhDicionario(destino))) {
            return false;
        }

        return [construto.expressaoSe, construto.expressaoSenao].every((ramo) => {
            const tipo = this.resolverTipoParaDestino(ramo, destino);
            return tipo === 'nulo' || this.tipoAtribuivel(tipo, destino);
        });
    }

    /**
     * Diz se um literal de vetor com elementos (`[1]`) ocupa um lugar do tipo de vetor
     * `destino` (`numero[]`), com o tipo dele, como no interpretador, que guarda o literal
     * sem conferir os elementos: cada elemento ocupa o lugar do elemento do destino, com
     * promoção de `inteiro` a `numero`, subclasse no lugar da base, caractere no de texto e
     * vetores e dicionários aninhados (inclusive vazios) com o tipo do destino. Só vale para
     * literais: uma variável `inteiro[]` não ocupa um lugar `numero[]`.
     */
    protected vetorLiteralCabeNoDestino(construto: any, destino: string): boolean {
        if (!(construto instanceof Vetor) || !tipoEhVetor(destino) || this.ehVetorSemTipo(construto)) {
            return false;
        }

        const tipoElemento = obterTipoElementoVetor(destino);
        return construto.elementos.every((elemento: any) => {
            const tipo = this.resolverTipoParaDestino(elemento, tipoElemento);
            return tipo === 'nulo' ? this.tipoAceitaNulo(tipoElemento) : this.tipoAtribuivel(tipo, tipoElemento);
        });
    }

    /**
     * Diz se um literal de dicionário (`{"a": 1}`) ocupa um lugar do tipo de dicionário
     * `destino` (`dicionario<texto,numero>`), com o tipo dele: cada chave é texto ou do tipo
     * da chave do destino (como o índice, em `resolverTipoIndiceDicionario`), e cada valor
     * ocupa o lugar do valor, com promoção de `inteiro` a `numero` e vetores e dicionários
     * aninhados (inclusive vazios) com o tipo do destino. Fora disso, o literal fica com o
     * tipo próprio, e quem o recebe recusa a diferença.
     */
    protected dicionarioLiteralCabeNoDestino(construto: any, destino: string): boolean {
        if (!(construto instanceof Dicionario) || !tipoEhDicionario(destino)) {
            return false;
        }

        const tipos = obterTiposDicionario(destino);
        const chavesCabem = construto.chaves.every((chave: any) => {
            const tipoChave = this.resolverTipoConstruto(chave);
            return tipoEhTexto(tipoChave) || this.tipoAtribuivel(tipoChave, tipos.chave);
        });
        return (
            chavesCabem &&
            construto.valores.every((valor: any) => this.tipoAtribuivel(this.resolverTipoParaDestino(valor, tipos.valor), tipos.valor))
        );
    }

    /**
     * Confere, numa chamada, os argumentos dos parâmetros sem tipo explícito
     * (`ParametroCompilado.semTipo`). O primeiro argumento de tipo conhecido define o tipo
     * do parâmetro, e um argumento de tipo mais largo (`numero` onde o parâmetro é
     * `inteiro`, a classe base onde ele é a subclasse) o alarga; nos dois casos,
     * `compilar()` recomeça (`TipoDeParametroInferido`). Argumentos sem tipo próprio
     * (`nulo`, `[]`, `{}`) não definem o tipo. Devolve falso quando algum parâmetro ainda
     * não tem tipo: a chamada não pode ser emitida, e a tentativa não chega ao fim
     * (`recusarParametrosSemTipoIndefinidos`). `descricao` diz o que é chamado, como nas
     * demais mensagens de argumento (`da função 'f'`).
     */
    protected conferirParametrosSemTipo(argumentos: any[], parametros: ParametroCompilado[], descricao: string): boolean {
        let completo = true;
        parametros.forEach((parametro, indice) => {
            if (!parametro.semTipo) return;

            // Sem argumento (ou com o literal `nulo`), vale o tipo do valor padrão.
            const argumento = argumentos[indice];
            const usaPadrao =
                parametro.valorPadrao && (indice >= argumentos.length || (argumento instanceof Literal && argumento.valor === null));
            const tipoArgumento = usaPadrao
                ? this.resolverTipoDeValorPadrao(parametros, indice)
                : this.ehVetorSemTipo(argumento) || this.ehDicionarioVazio(argumento)
                  ? 'nulo'
                  : this.resolverTipoConstruto(argumento);
            if (tipoArgumento === 'nulo') {
                this.parametrosComArgumentoSemTipo.add(parametro.semTipo.no);
                if (parametro.tipoDelegua === undefined) completo = false;
                return;
            }

            if (tipoArgumento === 'vazio') {
                throw new ErroCompilador(`Argumento ${indice + 1} ${descricao} não tem valor (recebeu 'vazio').`);
            }

            if (
                parametro.tipoDelegua === undefined ||
                (!this.tipoAtribuivel(tipoArgumento, parametro.tipoDelegua) && this.tipoAtribuivel(parametro.tipoDelegua, tipoArgumento))
            ) {
                throw new TipoDeParametroInferido(parametro.semTipo.no, tipoArgumento);
            }

            if (!this.tipoAtribuivel(tipoArgumento, parametro.tipoDelegua)) {
                throw new ErroCompilador(
                    `Argumento ${indice + 1} ${descricao} é '${tipoArgumento}', mas o parâmetro '${parametro.nome}' ` +
                        `não tem tipo explícito e recebe '${parametro.tipoDelegua}' em outra chamada; declare o tipo do parâmetro.`
                );
            }
        });
        return completo;
    }

    /**
     * O tipo do valor padrão do parâmetro `indice`, para um parâmetro sem tipo explícito,
     * com as variáveis que o chamado enxerga no início: as globais e os parâmetros
     * anteriores de tipo já conhecido. Sem tipo dedutível (um nome que o chamador não
     * resolve, `nulo`, `[]`), devolve `nulo`, que não define o tipo do parâmetro.
     */
    private resolverTipoDeValorPadrao(parametros: ParametroCompilado[], indice: number): string {
        const valorPadrao = parametros[indice].valorPadrao;
        if (this.ehVetorSemTipo(valorPadrao) || this.ehDicionarioVazio(valorPadrao)) return 'nulo';

        const variaveisAnteriores = this.variaveis;
        this.variaveis = new Map(this.globais);
        parametros.slice(0, indice).forEach((parametro, posicao) => {
            if (parametro.tipoDelegua === undefined) return;
            this.variaveis.set(parametro.nome, {
                indice: posicao,
                tipoCil: parametro.tipoCil,
                tipoDelegua: parametro.tipoDelegua,
                armazenamento: 'argumento',
            });
        });
        try {
            return this.resolverTipoConstruto(valorPadrao);
        } catch (erro) {
            if (erro instanceof ErroCompilador) return 'nulo';
            throw erro;
        } finally {
            this.variaveis = variaveisAnteriores;
        }
    }

    // Emite um valor para um lugar do tipo esperado: promove `inteiro` a `numero` e cria
    // o vetor vazio (ou só com `nulo`) e o dicionário vazio com o tipo do destino. Use com
    // `resolverTipoParaDestino`.
    protected async emitirConstrutoParaTipoEsperado(construto: any, tipoEsperado: string): Promise<void> {
        if (this.ehVetorSemTipo(construto) && tipoEhVetor(tipoEsperado)) {
            const tipoCil = this.mapearTipoCil(tipoEsperado);
            this.instrucoes.push(`newobj instance void ${tipoCil}::.ctor()`);
            for (let indice = 0; indice < construto.elementos.length; indice++) {
                this.instrucoes.push('dup', 'ldnull', `callvirt instance void ${tipoCil}::Add(!0)`);
            }
            return;
        }

        if (this.ehDicionarioVazio(construto) && tipoEhDicionario(tipoEsperado)) {
            this.instrucoes.push(`newobj instance void ${this.mapearTipoCil(tipoEsperado)}::.ctor()`);
            return;
        }

        // `visitarExpressaoDicionario`, `visitarExpressaoVetor` e `visitarExpressaoSeTernario`
        // emitem o literal com o tipo do destino.
        if (this.literalCabeNoDestino(construto, tipoEsperado)) {
            this.tiposDeLiteralNoDestino.set(construto, tipoEsperado);
            try {
                await construto.aceitar(this as any);
            } finally {
                this.tiposDeLiteralNoDestino.delete(construto);
            }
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
        if (tipoEhTexto(tipoIndice)) {
            return 'texto';
        }
        if (this.tipoAtribuivel(tipoIndice, tipoChave)) {
            return tipoChave;
        }
        const aceitos = tipoChave === 'texto' ? "'texto'" : `'${tipoChave}' ou 'texto'`;
        throw new ErroCompilador(`Índice de dicionário deve ser ${aceitos}, mas recebeu '${tipoIndice}'.`);
    }

    /**
     * Diz se um valor do tipo `origem` pode ocupar um lugar do tipo `destino`: mesmo tipo,
     * `inteiro` onde se espera `numero` (com `conv.r8` na emissão), `caractere` onde se
     * espera `texto` (os dois são `string` no CIL) ou instância de uma subclasse onde se
     * espera a classe base. O `texto` não ocupa um lugar `caractere`, exceto o literal de uma
     * letra (`resolverTipoParaDestino`). Pela mesma razão, uma coleção de caracteres ocupa o
     * lugar da coleção de textos (`caractere[]` onde se espera `texto[]`), sem conversão.
     */
    protected tipoAtribuivel(origem: string, destino: string): boolean {
        if (origem === destino || (destino === 'numero' && origem === 'inteiro') || (destino === 'texto' && origem === 'caractere')) {
            return true;
        }

        const origemComTextos = origem.replace(/\bcaractere\b/g, 'texto');
        if (origemComTextos !== origem && origemComTextos === destino) {
            return true;
        }

        // `nulo` (o tipo do literal) ocupa qualquer lugar de tipo de referência. Em
        // `inteiro`, `numero` e `logico`, só variáveis o aceitam, e quem as atribui
        // confere antes de chegar aqui.
        if (origem === 'nulo') {
            if (tipoGuardaNuloEmPresenca(destino)) {
                throw erroNuloPrimitivo(destino);
            }

            return this.tipoAceitaNulo(destino);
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

    /**
     * Diz se o valor de `construto` pode ser uma referência nula em execução. Literais (fora
     * o `nulo`), operações, conversões e métodos de texto sempre produzem um valor; variáveis,
     * propriedades, elementos e chamadas de funções e métodos do usuário podem guardar `nulo`.
     */
    protected podeSerNulo(construto: any): boolean {
        while (construto instanceof Agrupamento) {
            construto = (construto as any).expressao;
        }

        if (construto instanceof Literal) {
            return construto.valor === null;
        }

        if (construto instanceof SeTernario) {
            return this.podeSerNulo(construto.expressaoSe) || this.podeSerNulo(construto.expressaoSenao);
        }

        if (construto instanceof AcessoIndiceVariavel) {
            return !tipoEhTexto(this.resolverTipoConstruto(construto.entidadeChamada));
        }

        if (construto instanceof Chamada) {
            // Funções e métodos do usuário e `removerUltimo` podem devolver `nulo`; construtores,
            // conversões e os demais métodos nativos, não.
            const entidade: any = construto.entidadeChamada;
            if (entidade instanceof Variavel) {
                return this.funcoes.has(entidade.simbolo.lexema);
            }

            if (entidade instanceof AcessoMetodo || entidade instanceof AcessoMetodoOuPropriedade) {
                const nome = entidade instanceof AcessoMetodo ? entidade.nomeMetodo : entidade.simbolo.lexema;
                const tipoObjeto = this.resolverTipoConstruto(entidade.objeto);
                return this.classes.has(tipoObjeto) || (tipoEhVetor(tipoObjeto) && METODOS_VETOR_REMOVEM_ELEMENTO.has(nome));
            }

            return false;
        }

        return (
            construto instanceof Variavel ||
            construto instanceof AcessoMetodoOuPropriedade ||
            construto instanceof Atribuir ||
            construto instanceof AtribuicaoPorIndice ||
            construto instanceof DefinirValor
        );
    }

    protected tiposCompativeisParaIgualdade(tipoEsquerdo: string, tipoDireito: string): boolean {
        if (tipoEhNumerico(tipoEsquerdo) && tipoEhNumerico(tipoDireito)) {
            return true;
        }

        // `caso nulo` em `escolha`.
        if (tipoEhPrimitivoSuportado(tipoEsquerdo) && tipoDireito === 'nulo') {
            return true;
        }

        // `'a' == "a"` é verdadeiro, como no interpretador.
        if (tipoEhTexto(tipoEsquerdo) && tipoEhTexto(tipoDireito)) {
            return true;
        }

        return tipoEsquerdo === 'logico' && tipoDireito === 'logico';
    }

    protected resolverTipoConstruto(construto: any): string {
        try {
            return this.inferirTipoConstruto(construto);
        } catch (erro) {
            throw anotarLinha(erro, construto);
        }
    }

    private inferirTipoConstruto(construto: any): string {
        // Como valor, a atribuição por índice dá o valor atribuído, no tipo do elemento.
        if (construto instanceof AtribuicaoPorIndice) {
            const tipoObjeto = this.resolverTipoConstruto(construto.objeto);
            if (tipoEhTupla(tipoObjeto)) {
                throw new ErroCompilador(ERRO_TUPLA_IMUTAVEL, construto.linha);
            }
            if (tipoEhVetor(tipoObjeto)) {
                return obterTipoElementoVetor(tipoObjeto);
            }
            if (tipoEhDicionario(tipoObjeto)) {
                return obterTiposDicionario(tipoObjeto).valor;
            }
            throw new ErroCompilador(ERRO_ATRIBUICAO_POR_INDICE_SEM_COLECAO);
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
            // `nulo` tem tipo próprio, atribuível a todo tipo de referência (`tipoAtribuivel`).
            if (construto.valor === null) return 'nulo';
            // O parser marca todo literal numérico genericamente como 'número',
            // mesmo quando o valor é um inteiro (ex.: `123`). Por isso o valor
            // real decide inteiro-vs-numero aqui, e não `construto.tipo`.
            if (typeof construto.valor === 'boolean') return 'logico';
            // `'a'`: o parser marca como `caractere` o literal de uma letra entre aspas simples.
            if (typeof construto.valor === 'string') return construto.tipo === 'caractere' ? 'caractere' : 'texto';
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

            const tipoElemento = this.resolverTipoElementos(
                elementos,
                'Vetor com elementos de tipos incompatíveis não é suportado nesta fase do compilador.'
            );
            if (tipoElemento === 'nulo') {
                throw new ErroCompilador(
                    'Vetor só com nulo requer um tipo conhecido nesta fase do compilador, como em `var v: texto[] = [nulo]`.',
                    construto.linha
                );
            }

            return `${tipoElemento}[]`;
        }
        if (construto instanceof TuplaN) {
            const elementos = construto.elementos || [];
            if (!elementos.length) {
                throw new ErroCompilador('Não foi possível deduzir o tipo de uma tupla vazia.');
            }

            const tipoElemento = this.resolverTipoElementos(
                elementos,
                'Tupla com elementos de tipos incompatíveis não é suportada nesta fase do compilador.'
            );
            if (tipoElemento === 'nulo') {
                throw new ErroCompilador('Não foi possível deduzir o tipo de uma tupla só com nulo.');
            }

            return `${tipoElemento}()`;
        }
        if (construto instanceof Dicionario) {
            // As chaves são primitivas; os valores seguem as regras dos elementos de vetor
            // (vetores, dicionários, tuplas e objetos, com subclasse e base dando a base).
            const tipoChave = this.resolverTipoPrimitivoHomogeneo(construto.chaves, 'dicionário');
            const tipoValor = this.resolverTipoElementos(
                construto.valores,
                'dicionário com tipos incompatíveis não é suportado nesta fase do compilador.'
            );
            if (tipoValor === 'nulo') {
                throw new ErroCompilador('Não foi possível deduzir o tipo de dicionário só com nulo.');
            }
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
                const nome = construto.entidadeChamada.nomeMetodo;
                const tipoObjeto = this.resolverTipoConstruto(construto.entidadeChamada.objeto);
                if (tipoEhVetor(tipoObjeto) && METODOS_VETOR.has(nome)) {
                    return this.resolverTipoMetodoVetor(nome, tipoObjeto);
                }

                // Só por `AcessoMetodo`: `adicionar` fora de vetor dá o tipo do objeto aqui,
                // e a emissão recusa.
                if (nome === 'adicionar') {
                    return tipoObjeto;
                }

                return this.resolverTipoMetodoNativo(nome, tipoObjeto);
            }

            if (construto.entidadeChamada instanceof AcessoMetodoOuPropriedade) {
                const nome = construto.entidadeChamada.simbolo.lexema;
                const tipoObjeto = this.resolverTipoConstruto(construto.entidadeChamada.objeto);

                const classe = this.classes.get(tipoObjeto);
                if (classe) {
                    const localizacaoMetodo = this.localizarMetodoClasse(classe.nome, nome);
                    const metodoClasse = localizacaoMetodo?.metodo;
                    if (!metodoClasse || metodoClasse.eConstrutor) {
                        throw new ErroCompilador(`Método '${nome}' não existe na classe '${tipoObjeto}'.`);
                    }

                    return metodoClasse.tipoRetornoDelegua;
                }

                if (tipoEhVetor(tipoObjeto) && METODOS_VETOR.has(nome)) {
                    return this.resolverTipoMetodoVetor(nome, tipoObjeto);
                }

                return this.resolverTipoMetodoNativo(nome, tipoObjeto);
            }

            if (!(construto.entidadeChamada instanceof Variavel)) {
                if (construto.entidadeChamada instanceof Super) {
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

            // O elemento de um texto é um caractere, como no interpretador.
            if (tipoEhTexto(tipoEntidade)) {
                return 'caractere';
            }

            throw new ErroCompilador(
                'Acesso por índice suportado apenas para vetores, tuplas, dicionários e textos nesta fase do compilador.'
            );
        }
        if (construto instanceof AcessoIntervaloVariavel) {
            const tipoColecao = this.resolverTipoConstruto(construto.entidadeChamada);
            if (!tipoEhVetor(tipoColecao) && !tipoEhTupla(tipoColecao) && !tipoEhTexto(tipoColecao)) {
                throw new ErroCompilador(
                    `Acesso por intervalo suportado apenas em vetores, tuplas e textos, mas recebeu '${tipoColecao}'.`
                );
            }
            // O intervalo de um caractere é um texto (`c[0:1]`).
            return tipoEhTexto(tipoColecao) ? 'texto' : tipoColecao;
        }
        if (construto instanceof AcessoMetodo) {
            const tipoObjeto = this.resolverTipoConstruto(construto.objeto);
            if (construto.nomeMetodo === 'adicionar' && tipoEhVetor(tipoObjeto)) return tipoObjeto;
            if (construto.nomeMetodo === 'chaves' || construto.nomeMetodo === 'valores') {
                return this.resolverTipoMetodoNativo(construto.nomeMetodo, tipoObjeto);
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

            return this.resolverTipoAcessoNativo(construto.simbolo.lexema, tipoObjeto);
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
                const compativel = this.tipoAtribuivel(tipoValor, campoExistente.tipoDelegua);
                if (!compativel) {
                    throw new ErroCompilador(
                        `Propriedade '${classe.nome}.${nomeCampo}' é '${campoExistente.tipoDelegua}', mas recebeu '${tipoValor}'.`
                    );
                }

                return campoExistente.tipoDelegua;
            }

            this.verificarCampoNovoNaoNulo(classe.nome, nomeCampo, tipoValor);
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

    // Uma propriedade criada por atribuição ganha o tipo do valor, e `nulo` não tem tipo.
    protected verificarCampoNovoNaoNulo(nomeClasse: string, nomeCampo: string, tipoValor: string): void {
        if (tipoValor === 'nulo') {
            throw new ErroCompilador(
                `Propriedade '${nomeClasse}.${nomeCampo}' recebe nulo e requer tipo declarado na classe nesta fase do compilador.`
            );
        }
    }

    /**
     * Tipo de `condição ? a : b`: o tipo comum aos dois ramos. `inteiro` com `numero`
     * dá `numero`, e uma subclasse com a base dá a base.
     */
    protected resolverTipoTernario(expressao: SeTernario): string {
        // Um ramo `[]` (ou `[nulo]`) assume o tipo do outro.
        let tipoSe = this.ehVetorSemTipo(expressao.expressaoSe)
            ? this.resolverTipoParaDestino(expressao.expressaoSe, this.resolverTipoConstruto(expressao.expressaoSenao))
            : this.resolverTipoConstruto(expressao.expressaoSe);
        const tipoSenao = this.resolverTipoParaDestino(expressao.expressaoSenao, tipoSe);
        // Um literal de dicionário no primeiro ramo pode assumir o tipo do segundo
        // (`{"a": 1}` com `{"b": 2.5}` dá `dicionario<texto,numero>`).
        if (tipoSenao !== tipoSe && this.dicionarioLiteralCabeNoDestino(expressao.expressaoSe, tipoSenao)) {
            tipoSe = tipoSenao;
        }
        if (tipoSe !== 'vazio' && this.tipoAtribuivel(tipoSenao, tipoSe)) return tipoSe;
        if (tipoSenao !== 'vazio' && this.tipoAtribuivel(tipoSe, tipoSenao)) return tipoSenao;

        throw new ErroCompilador(`Os ramos do operador ternário têm tipos incompatíveis: '${tipoSe}' e '${tipoSenao}'.`, expressao.linha);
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
     * índice ou em propriedade. Em elemento de elemento (`m[0][1] += 5`) ou de propriedade
     * (`p.v[0] += 1`), o parser já entrega uma `AtribuicaoPorIndice` com o valor composto.
     * Na forma desdobrada o alvo aparece duas vezes; a emissão o avalia uma vez só
     * (`fixarAlvoComposto`), como o interpretador. Devolve a própria expressão quando ela
     * não é composta nem por índice.
     */
    protected desdobrarAtribuicao(expressao: Atribuir | AtribuicaoPorIndice): any {
        const valor: any = expressao.valor;
        const operadorBase = valor instanceof Binario ? OPERADORES_COMPOSTOS[valor.operador.tipo] : undefined;
        if (expressao instanceof AtribuicaoPorIndice && !operadorBase) {
            return expressao;
        }
        if (expressao instanceof Atribuir && !operadorBase && !expressao.indice) {
            return expressao;
        }

        let novoValor = valor;
        if (operadorBase) {
            const tipoAlvo = this.resolverTipoConstruto(valor.esquerda);
            const tipoDireito = this.resolverTipoConstruto(valor.direita);
            if (tipoEhTexto(tipoAlvo) && (operadorBase !== 'ADICAO' || !tipoEhTexto(tipoDireito))) {
                throw new ErroCompilador(
                    operadorBase === 'ADICAO'
                        ? `Operador '+=' não pode concatenar texto com '${tipoDireito}'. Use conversão explícita.`
                        : `Operador '${valor.operador.lexema}' não pode ser aplicado a um texto.`,
                    expressao.linha
                );
            }

            novoValor = new Binario(valor.hashArquivo, valor.esquerda, { ...valor.operador, tipo: operadorBase }, valor.direita);
        }

        if (expressao instanceof AtribuicaoPorIndice) {
            return new AtribuicaoPorIndice(expressao.hashArquivo, expressao.linha, expressao.objeto, expressao.indice, novoValor);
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

    /**
     * Tipo devolvido por um método nativo de texto (`METODOS_TEXTO`) ou por `tamanho`,
     * `chaves` e `valores`, ou por `paraTexto()` no erro de `pegue`. `nome` é a grafia do
     * usuário, usada nas mensagens.
     */
    protected resolverTipoMetodoNativo(nome: string, tipoObjeto: string): string {
        if (tipoObjeto === TIPO_EXCECAO && nome === 'paraTexto') {
            return 'texto';
        }

        // No interpretador, `t.primeiro()` chama o elemento e falha: "Só pode chamar função ou classe."
        if (tipoEhTupla(tipoObjeto) && posicaoElementoNomeadoTupla(nome) >= 0) {
            throw new ErroCompilador(`Elemento '${nome}' de tupla não é método; use '.${nome}', sem parênteses.`);
        }

        const metodoTexto = METODOS_TEXTO.get(nome);
        if (metodoTexto) {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${nome}' não implementado para '${tipoObjeto}'.`);
            }

            return metodoTexto.retorno;
        }

        const tipo = this.tipoMembroNativoDeColecao(nome, tipoObjeto);
        if (!tipo) {
            throw new ErroCompilador(`Método '${nome}' não implementado para '${tipoObjeto}'.`);
        }
        return tipo;
    }

    /**
     * Tipo de `tamanho`, `chaves` e `valores` sem parênteses (`v.tamanho`), de `mensagem`
     * no erro de `pegue` e dos elementos nomeados de tupla (`t.primeiro`), na inferência e na emissão (`visitarExpressaoAcessoMetodoOuPropriedade`).
     */
    protected resolverTipoAcessoNativo(nome: string, tipoObjeto: string): string {
        if (tipoObjeto === TIPO_EXCECAO && nome === 'mensagem') {
            return 'texto';
        }

        // `t.primeiro`, `t.segundo` etc. (`emitirElementoNomeadoTupla`).
        if (tipoEhTupla(tipoObjeto) && posicaoElementoNomeadoTupla(nome) >= 0) {
            return obterTipoElementoTupla(tipoObjeto);
        }

        const tipo = this.tipoMembroNativoDeColecao(nome, tipoObjeto);
        if (!tipo) {
            throw new ErroCompilador(`Acesso '${nome}' não implementado para '${tipoObjeto}'.`);
        }
        return tipo;
    }

    /**
     * A regra única de `tamanho`, `chaves` e `valores`, com e sem parênteses: o tipo
     * devolvido, ou `undefined` quando o compilador não os implementa para `tipoObjeto`.
     * `tamanho` vale em textos, vetores, tuplas e dicionários; `chaves`, em dicionários;
     * `valores`, em dicionários.
     */
    private tipoMembroNativoDeColecao(nome: string, tipoObjeto: string): string | undefined {
        switch (nome) {
            case 'tamanho':
                return tipoEhTexto(tipoObjeto) || tipoEhVetor(tipoObjeto) || tipoEhDicionario(tipoObjeto) || tipoEhTupla(tipoObjeto)
                    ? 'inteiro'
                    : undefined;
            case 'chaves':
                return tipoEhDicionario(tipoObjeto) ? mapearTipoColecaoChaves(tipoObjeto) : undefined;
            case 'valores':
                return tipoEhDicionario(tipoObjeto) ? mapearTipoColecaoValores(tipoObjeto) : undefined;
            default:
                return undefined;
        }
    }

    protected resolverTipoMetodoVetor(nome: string, tipoVetor: string): string {
        switch (nome) {
            case 'inclui':
            case 'contem':
            case 'contém':
                return 'logico';
            case 'juntar':
                return 'texto';
            case 'removerPrimeiro':
            case 'removerUltimo':
            case 'removerÚltimo':
                return obterTipoElementoVetor(tipoVetor);
            case 'somar': {
                // Lógicos somam como números; caracteres se concatenam num texto.
                const tipoElemento = obterTipoElementoVetor(tipoVetor);
                return tipoElemento === 'logico' ? 'inteiro' : tipoEhTexto(tipoElemento) ? 'texto' : tipoElemento;
            }
            case 'paraTupla':
                return `${obterTipoElementoVetor(tipoVetor)}()`;
            default:
                // `adicionar`, `empilhar`, `ordenar`, `remover` e `inverter` devolvem o próprio
                // vetor; `fatiar`, `concatenar` e `encaixar`, um vetor novo do mesmo tipo.
                return tipoVetor;
        }
    }
}
