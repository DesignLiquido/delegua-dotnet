import {
    AcessoMetodo,
    AcessoMetodoOuPropriedade,
    AcessoIndiceVariavel,
    AcessoIntervaloVariavel,
    AtribuicaoPorIndice,
    Agrupamento,
    Atribuir,
    AvaliadorSintatico,
    Binario,
    Bloco,
    Chamada,
    Classe,
    Const,
    Declaracao,
    DefinirValor,
    Dicionario,
    Enquanto,
    ErroAvaliadorSintatico,
    Escolha,
    Escreva,
    Expressao,
    Falhar,
    Fazer,
    FormatacaoEscrita,
    FuncaoDeclaracao,
    Isto,
    Lexador,
    Literal,
    Logico,
    MicroAvaliadorSintatico,
    MicroLexador,
    Para,
    ParaCada,
    Retorna,
    Se,
    SeTernario,
    Super,
    TuplaN,
    Unario,
    Var,
    Variavel,
    Vetor,
} from '@designliquido/delegua';

import { ErroCompilador } from './erros/erro-compilador';
import { MENSAGEM_INDICE_TEXTO, MENSAGEM_INDICE_TUPLA, MENSAGEM_INDICE_VETOR, NORMALIZAR_INDICE_CIL } from './indice-cil';
import { ORDENAR_CHAVES_CIL } from './ordenacao-chaves-cil';
import { VisitanteBaseNaoImplementado } from './visitante-base-nao-implementado';

interface VariavelLocal {
    indice: number;
    tipoCil: string;
    tipoDelegua: string;
    armazenamento: 'argumento' | 'local' | 'global';
    // Nome do campo estático, para armazenamento global.
    nomeCampo?: string;
    presenca?: VariavelLocal;
    // Declarada com `const`, `constante` ou `fixo`.
    constante?: boolean;
}

interface ParametroCompilado {
    nome: string;
    tipoDelegua: string;
    tipoCil: string;
}

interface FuncaoCompilada {
    nome: string;
    nomeCil: string;
    tipoRetornoDelegua: string;
    tipoRetornoCil: string;
    parametros: ParametroCompilado[];
}

interface MetodoClasseCompilado {
    nome: string;
    nomeCil: string;
    tipoRetornoDelegua: string;
    tipoRetornoCil: string;
    parametros: ParametroCompilado[];
    eConstrutor: boolean;
    sintetico?: boolean;
}

interface CampoClasseCompilado {
    nome: string;
    tipoDelegua: string;
    tipoCil: string;
}

interface ClasseCompilada {
    nome: string;
    superClasseNome: string | null;
    metodos: Map<string, MetodoClasseCompilado>;
    campos: Map<string, CampoClasseCompilado>;
}

interface EstadoCompilacao {
    instrucoes: string[];
    variaveis: Map<string, VariavelLocal>;
    locaisDeclarados: VariavelLocal[];
    locaisTemporarios: VariavelLocal[];
    proximoIndiceLocal: number;
    pilhaRotulosLoop: Array<{ continua: string; sustar: string }>;
    funcaoAtual: FuncaoCompilada | null;
    classeAtual: ClasseCompilada | null;
    metodoClasseAtual: MetodoClasseCompilado | null;
}

const MAPA_TIPOS_CIL: Record<string, string> = {
    inteiro: 'int32',
    numero: 'float64',
    logico: 'bool',
    texto: 'string',
    vazio: 'void',
};
const TIPO_LISTA_CIL = 'class [mscorlib]System.Collections.Generic.List`1';
const TIPO_DICIONARIO_CIL = 'class [mscorlib]System.Collections.Generic.Dictionary`2';

// Operador aritmético de cada atribuição composta (`x += 1` equivale a `x = x + 1`).
// `**=` não existe: o parser de Delégua recusa.
const OPERADORES_COMPOSTOS: Record<string, string> = {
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
const METODOS_VETOR = new Set(['adicionar', 'inclui', 'ordenar', 'juntar', 'removerUltimo', 'removerÚltimo']);

/**
 * Dá a um `ErroCompilador` sem linha a linha do nó em que ele nasceu. Os construtos
 * criados pelo próprio compilador (como em `desdobrarAtribuicao`) herdam a linha do
 * original; nós sem linha válida não mudam o erro.
 */
function anotarLinha(erro: unknown, no: any): unknown {
    const linha = Number(no?.linha);
    if (erro instanceof ErroCompilador && erro.linha === undefined && Number.isInteger(linha) && linha > 0) {
        erro.linha = linha;
    }
    return erro;
}

// O interpretador dá `nulo` para `var w = v[0] = 1`; o compilador recusa.
const ERRO_ATRIBUICAO_POR_INDICE_COMO_VALOR =
    'Atribuição por índice não pode ser usada como valor nesta fase do compilador.';

// Funções de conversão da biblioteca global e o tipo que cada uma devolve.
const CONVERSOES: Record<string, string> = {
    texto: 'texto',
    inteiro: 'inteiro',
    numero: 'numero',
    'número': 'numero',
    // O parser também insere `real(...)` sozinho no retorno de funções `real`.
    real: 'numero',
};

// Estilos de `Double.Parse` aceitos nas conversões de texto: sinal à esquerda e ponto
// decimal (`AllowLeadingSign | AllowDecimalPoint`). Espaços, expoente e separador de
// milhar dão `FormatException`, como o interpretador recusa `" 7 "`, `"1e3"` e `"2,5"`.
const ESTILO_NUMERO_CONVERSAO = 36;

// A mesma expressão regular que o interpretador de Delégua usa para achar `${...}` em textos.
const REGEX_INTERPOLACAO = /\${(.*?)}/;

// Com a saída redirecionada, o .NET no Windows a codifica na página de código do console
// ou do sistema, e acentos variam conforme a máquina. Nesse caso o programa passa a
// escrever UTF-8, como o interpretador de Delégua. No terminal, a saída não muda.
// Ocupa no máximo 3 posições da pilha, abaixo do mínimo de `.maxstack`.
const PROLOGO_SAIDA_UTF8 = [
    'call bool [mscorlib]System.Console::get_IsOutputRedirected()',
    'brfalse saida_configurada',
    'call class [mscorlib]System.IO.Stream [mscorlib]System.Console::OpenStandardOutput()',
    'ldc.i4.0',
    'newobj instance void [mscorlib]System.Text.UTF8Encoding::.ctor(bool)',
    'newobj instance void [mscorlib]System.IO.StreamWriter::.ctor(class [mscorlib]System.IO.Stream, class [mscorlib]System.Text.Encoding)',
    'dup',
    'ldc.i4.1',
    'callvirt instance void [mscorlib]System.IO.StreamWriter::set_AutoFlush(bool)',
    'call void [mscorlib]System.Console::SetOut(class [mscorlib]System.IO.TextWriter)',
    'saida_configurada:',
];

/**
 * Compilador Delégua → CIL (.NET).
 * Suporta o núcleo da fatia inicial (`var`, leitura de variáveis, aritmética,
 * `escreva`) e a etapa atual de controle de fluxo (`se`/`senao`,
 * `enquanto`, `para`, `escolha`, `continua`, `sustar`, atribuição local,
 * comparações, `e`/`ou`, `nao`), além do primeiro recorte de funções e vetores.
 * Demais construtos continuam lançando `ErroCompilador`
 * (ver `VisitanteBaseNaoImplementado`).
 */
export class CompiladorDotnet extends VisitanteBaseNaoImplementado {
    lexador: Lexador;
    avaliadorSintatico: AvaliadorSintatico;

    private instrucoes: string[];
    // Nomes visíveis no escopo atual. Cada bloco trabalha numa cópia (`emitirEmNovoEscopo`).
    private variaveis: Map<string, VariavelLocal>;
    // Todos os locais declarados no método em compilação, inclusive os de escopos já fechados.
    private locaisDeclarados: VariavelLocal[];
    private locaisTemporarios: VariavelLocal[];
    private proximoIndiceLocal: number;
    private proximoRotulo: number;
    private pilhaRotulosLoop: Array<{ continua: string; sustar: string }>;
    private funcoes: Map<string, FuncaoCompilada>;
    private classes: Map<string, ClasseCompilada>;
    private metodosCompilados: string[];
    private classesCompiladas: string[];
    private usaOrdenacaoChaves: boolean;
    // Métodos auxiliares que escrevem coleções como texto, um por tipo Delégua.
    private metodosTextoDeColecao: Map<string, { nome: string; corpo: string }>;
    private usaTextoJson: boolean;
    private usaNormalizacaoIndice: boolean;
    private funcaoAtual: FuncaoCompilada | null;
    private classeAtual: ClasseCompilada | null;
    private metodoClasseAtual: MetodoClasseCompilado | null;
    // `var` de topo que viram campos estáticos (ver `marcarVariaveisGlobais`).
    private declaracoesGlobais: Set<Var | Const>;
    // Variáveis globais visíveis por nome no início de funções e métodos.
    private globais: Map<string, VariavelLocal>;
    // Todos os campos estáticos do módulo, na ordem de criação.
    private camposGlobais: VariavelLocal[];

    constructor() {
        super();
        this.lexador = new Lexador();
        this.avaliadorSintatico = new AvaliadorSintatico();
        this.anotarLinhaNosVisitantes();
    }

    /**
     * Envolve cada `visitar...` (os deste compilador e os não implementados da base) para
     * que um `ErroCompilador` sem linha receba a linha do nó visitado. Como o nó mais
     * interno é o primeiro a capturar o erro, a linha é a do construto em que ele nasceu.
     * `resolverTipoConstruto` faz o mesmo para erros de inferência de tipo.
     */
    private anotarLinhaNosVisitantes(): void {
        const nomes = new Set<string>();
        for (let prototipo = Object.getPrototypeOf(this); prototipo && prototipo !== Object.prototype; prototipo = Object.getPrototypeOf(prototipo)) {
            for (const nome of Object.getOwnPropertyNames(prototipo)) {
                if (nome.startsWith('visitar')) nomes.add(nome);
            }
        }

        for (const nome of nomes) {
            const original = (this as any)[nome];
            if (typeof original !== 'function') continue;
            (this as any)[nome] = (no: any, ...argumentos: any[]) => {
                try {
                    const resultado = original.call(this, no, ...argumentos);
                    return resultado instanceof Promise
                        ? resultado.catch((erro: unknown) => { throw anotarLinha(erro, no); })
                        : resultado;
                } catch (erro) {
                    throw anotarLinha(erro, no);
                }
            };
        }
    }

    async compilar(codigo: string[]): Promise<string> {
        this.instrucoes = [];
        this.variaveis = new Map();
        this.locaisDeclarados = [];
        this.locaisTemporarios = [];
        this.proximoIndiceLocal = 0;
        this.proximoRotulo = 0;
        this.pilhaRotulosLoop = [];
        this.funcoes = new Map();
        this.classes = new Map();
        this.metodosCompilados = [];
        this.classesCompiladas = [];
        this.usaOrdenacaoChaves = false;
        this.metodosTextoDeColecao = new Map();
        this.usaTextoJson = false;
        this.usaNormalizacaoIndice = false;
        this.funcaoAtual = null;
        this.classeAtual = null;
        this.metodoClasseAtual = null;
        this.declaracoesGlobais = new Set();
        this.globais = new Map();
        this.camposGlobais = [];

        const declaracoes = await this.analisarCodigo(codigo);

        for (const declaracao of declaracoes) {
            try {
                if (declaracao instanceof Classe) {
                    this.registrarClasse(declaracao);
                }

                if (declaracao instanceof FuncaoDeclaracao) {
                    this.registrarAssinaturaFuncao(declaracao);
                }
            } catch (erro) {
                throw anotarLinha(erro, declaracao);
            }
        }

        this.marcarVariaveisGlobais(declaracoes);

        // Funções e classes são compiladas depois do código de topo, quando todas as
        // variáveis globais e seus tipos já estão registrados.
        const ehFuncaoOuClasse = (declaracao: Declaracao) =>
            declaracao instanceof FuncaoDeclaracao || declaracao instanceof Classe;
        for (const declaracao of declaracoes.filter((declaracao) => !ehFuncaoOuClasse(declaracao))) {
            await declaracao.aceitar(this as any);
        }
        for (const declaracao of declaracoes.filter(ehFuncaoOuClasse)) {
            await declaracao.aceitar(this as any);
        }

        return this.montarModulo();
    }

    private async analisarCodigo(codigo: string[]): Promise<Declaracao[]> {
        const retornoLexador = this.lexador.mapear(codigo, -1);
        const [erroLexico] = retornoLexador.erros;
        if (erroLexico) {
            throw new ErroCompilador(erroLexico.mensagem, erroLexico.linha);
        }

        try {
            const { declaracoes, erros } = await this.avaliadorSintatico.analisar(retornoLexador, -1);
            if (erros.length > 0) {
                throw erros[0];
            }
            return declaracoes;
        } catch (erro) {
            if (erro instanceof ErroAvaliadorSintatico) {
                throw new ErroCompilador(erro.message, erro.linha);
            }

            // O parser de Delégua pode tentar ler um símbolo inexistente em entradas truncadas.
            const { simbolos } = retornoLexador;
            if (
                erro instanceof TypeError &&
                /^Cannot read properties of undefined \(reading '(tipo|lexema|hashArquivo)'\)$/.test(erro.message) &&
                this.avaliadorSintatico.atual === simbolos.length &&
                simbolos.length > 0
            ) {
                throw new ErroCompilador(
                    'Fim inesperado do arquivo.',
                    simbolos[simbolos.length - 1].linha
                );
            }

            throw erro;
        }
    }

    private montarModulo(): string {
        // O campo de presença de uma global começa "presente": só uma declaração que lê
        // chave ausente o desliga, e a primeira declaração do nome pode não ser dessas.
        for (const global of this.globais.values()) {
            if (global.presenca) {
                this.instrucoes.unshift('ldc.i4.1', `stsfld ${global.presenca.tipoCil} ${global.presenca.nomeCampo}`);
            }
        }

        const locaisOrdenados = [...this.locaisDeclarados, ...this.locaisTemporarios].sort((a, b) => a.indice - b.indice);
        const locais = locaisOrdenados.map((v) => `${v.tipoCil} V_${v.indice}`).join(', ');
        const linhaLocais = locais ? `    .locals init (${locais})\n` : '';
        const corpo = this.instrucoes.map((instrucao) => `    ${instrucao}`).join('\n');
        const escreveNoConsole = [...this.instrucoes, ...this.metodosCompilados, ...this.classesCompiladas].some(
            (trecho) => trecho.includes('[mscorlib]System.Console::Write')
        );
        const configuracaoSaida = escreveNoConsole
            ? PROLOGO_SAIDA_UTF8.map((instrucao) => `    ${instrucao}\n`).join('')
            : '';

        const campos = this.camposGlobais.map((campo) => `.field public static ${campo.tipoCil} ${campo.nomeCampo}\n`).join('');

        return (
            `.assembly extern mscorlib {}\n` +
            `.assembly Programa {}\n` +
            `.module programa.exe\n\n` +
            (campos ? `${campos}\n` : '') +
            `.method public static void Main() cil managed\n` +
            `{\n` +
            `    .entrypoint\n` +
            `    .maxstack ${this.calcularLimitePilha()}\n` +
            linhaLocais +
            configuracaoSaida +
            (corpo ? corpo + '\n' : '') +
            `    ret\n` +
            `}\n` +
            (this.metodosCompilados.length ? `\n${this.metodosCompilados.join('\n\n')}\n` : '') +
            (this.classesCompiladas.length ? `\n${this.classesCompiladas.join('\n\n')}\n` : '') +
            (this.usaOrdenacaoChaves ? ORDENAR_CHAVES_CIL : '') +
            [...this.metodosTextoDeColecao.values()].map((metodo) => `
${metodo.corpo}`).join('') +
            (this.usaTextoJson ? this.montarMetodoTextoJson() : '') +
            (this.usaNormalizacaoIndice ? NORMALIZAR_INDICE_CIL : '')
        );
    }

    private calcularLimitePilha(): number {
        // Cada instrução que aumenta a pilha acrescenta no máximo um valor.
        // A entrada de um bloco catch também pode colocar uma exceção na pilha.
        const carregamentos = this.instrucoes.filter((instrucao) => /^(ld|dup$|call |newobj )/.test(instrucao)).length;
        const limite = 1 + carregamentos;
        return Math.min(0xffff, Math.max(8, limite));
    }

    private normalizarTipo(tipo: string): string {
        // O parser escreve `real` para `real`, `decimal` e literais com ponto decimal.
        if (tipo?.endsWith('[]')) return `${this.normalizarTipo(tipo.slice(0, -2))}[]`;
        if (tipo === 'número' || tipo === 'real') return 'numero';
        if (tipo === 'lógico') return 'logico';
        return tipo;
    }

    private tipoEhNumerico(tipo: string): boolean {
        return tipo === 'inteiro' || tipo === 'numero';
    }

    private tipoEhVetor(tipo: string): boolean {
        return tipo.endsWith('[]');
    }

    private tipoEhDicionario(tipo: string): boolean {
        return tipo.startsWith('dicionario<') && tipo.endsWith('>');
    }

    private tipoEhPrimitivoSuportado(tipo: string): boolean {
        return ['inteiro', 'numero', 'logico', 'texto'].includes(tipo);
    }

    private tipoEhTexto(tipo: string): boolean {
        return tipo === 'texto';
    }

    private tipoEhTupla(tipo: string): boolean {
        return tipo.endsWith('()');
    }

    private obterTipoElementoTupla(tipo: string): string {
        if (!this.tipoEhTupla(tipo)) {
            throw new ErroCompilador(`Tipo '${tipo}' não é uma tupla.`);
        }

        return this.normalizarTipo(tipo.slice(0, -2));
    }

    private normalizarTipoVetor(tipo: string): string {
        if (tipo === 'número[]' || tipo === 'real[]') return 'numero[]';
        if (tipo === 'lógico[]') return 'logico[]';
        return tipo;
    }

    private obterTipoElementoVetor(tipo: string): string {
        if (!this.tipoEhVetor(tipo)) {
            throw new ErroCompilador(`Tipo '${tipo}' não é um vetor.`);
        }

        return this.normalizarTipo(tipo.slice(0, -2));
    }

    private criarTipoDicionario(tipoChave: string, tipoValor: string): string {
        return `dicionario<${tipoChave},${tipoValor}>`;
    }

    private obterTiposDicionario(tipo: string): { chave: string; valor: string } {
        if (!this.tipoEhDicionario(tipo)) {
            throw new ErroCompilador(`Tipo '${tipo}' não é um dicionário.`);
        }

        const conteudo = tipo.slice('dicionario<'.length, -1);
        const separador = conteudo.indexOf(',');
        return {
            chave: conteudo.slice(0, separador),
            valor: conteudo.slice(separador + 1),
        };
    }

    private resolverTipoPrimitivoHomogeneo(construtos: any[], contexto: string): string {
        if (!construtos.length) {
            throw new ErroCompilador(`Não foi possível deduzir o tipo de ${contexto} vazio.`);
        }

        let tipo = this.resolverTipoConstruto(construtos[0]);
        if (!this.tipoEhPrimitivoSuportado(tipo)) {
            throw new ErroCompilador(`${contexto} suporta apenas tipos primitivos nesta fase do compilador.`);
        }

        for (let indice = 1; indice < construtos.length; indice++) {
            const tipoAtual = this.resolverTipoConstruto(construtos[indice]);
            const tiposCompativeis =
                tipoAtual === tipo || (this.tipoEhNumerico(tipo) && this.tipoEhNumerico(tipoAtual));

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
    private resolverTipoParaDestino(construto: any, destino: string): string {
        if (this.ehVetorVazio(construto) && this.tipoEhVetor(destino)) {
            return destino;
        }

        return this.resolverTipoConstruto(construto);
    }

    // Emite um valor para um lugar do tipo esperado: promove `inteiro` a `numero` e cria
    // o vetor vazio com o tipo do destino. Use com `resolverTipoParaDestino`.
    private async emitirConstrutoParaTipoEsperado(construto: any, tipoEsperado: string): Promise<void> {
        if (this.ehVetorVazio(construto) && this.tipoEhVetor(tipoEsperado)) {
            this.instrucoes.push(`newobj instance void ${this.mapearTipoCil(tipoEsperado)}::.ctor()`);
            return;
        }

        const tipoAtual = this.resolverTipoConstruto(construto);
        await construto.aceitar(this as any);

        if (tipoEsperado === 'numero' && tipoAtual === 'inteiro') {
            this.instrucoes.push('conv.r8');
        }
    }

    private mapearTipoElementoCil(tipoDelegua: string): string {
        return this.mapearTipoCil(tipoDelegua);
    }

    private mapearTipoVetorCil(tipoElementoDelegua: string): string {
        return `${TIPO_LISTA_CIL}<${this.mapearTipoElementoCil(tipoElementoDelegua)}>`;
    }

    private mapearTipoTuplaCil(tipoElementoDelegua: string): string {
        return `${this.mapearTipoElementoCil(tipoElementoDelegua)}[]`;
    }

    private mapearTipoDicionarioCil(tipoValorDelegua: string): string {
        return `${TIPO_DICIONARIO_CIL}<string, ${this.mapearTipoElementoCil(tipoValorDelegua)}>`;
    }

    private mapearTipoColecaoChaves(tipoColecao: string): string {
        if (this.tipoEhVetor(tipoColecao)) {
            return 'inteiro[]';
        }

        if (this.tipoEhDicionario(tipoColecao)) {
            return 'texto[]';
        }

        throw new ErroCompilador(`Tipo '${tipoColecao}' não possui chaves.`);
    }

    private mapearTipoColecaoValores(tipoColecao: string): string {
        if (this.tipoEhVetor(tipoColecao)) {
            return tipoColecao;
        }

        if (this.tipoEhDicionario(tipoColecao)) {
            return `${this.obterTiposDicionario(tipoColecao).valor}[]`;
        }

        throw new ErroCompilador(`Tipo '${tipoColecao}' não possui valores.`);
    }

    private emitirChavesOrdenadas(tipoDicionario: string): void {
        this.usaOrdenacaoChaves = true;
        const tipoLista = this.mapearTipoVetorCil('texto');
        this.instrucoes.push(`callvirt instance ${TIPO_DICIONARIO_CIL}/KeyCollection<!0, !1> ${tipoDicionario}::get_Keys()`);
        this.instrucoes.push(`newobj instance void ${tipoLista}::.ctor(class [mscorlib]System.Collections.Generic.IEnumerable\`1<!0>)`);
        this.instrucoes.push(`callvirt instance !0[] ${tipoLista}::ToArray()`);
        this.instrucoes.push('dup', "call void 'ordenar_chaves_dicionario'(string[])");
    }

    private emitirConstrucaoListaDeChavesDicionario(tipoColecao: string): void {
        this.emitirChavesOrdenadas(this.mapearTipoCil(tipoColecao));
        const tipoLista = this.mapearTipoVetorCil('texto');
        this.instrucoes.push(`newobj instance void ${tipoLista}::.ctor(class [mscorlib]System.Collections.Generic.IEnumerable\`1<!0>)`);
    }

    private emitirConstrucaoListaDeValoresDicionario(tipoColecao: string): void {
        const tipoValores = this.mapearTipoColecaoValores(tipoColecao);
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

    private emitirCarregamentoTamanhoColecao(tipoColecao: string): void {
        if (this.tipoEhTexto(tipoColecao)) {
            this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::get_Length()');
            return;
        }

        if (this.tipoEhTupla(tipoColecao)) {
            this.instrucoes.push('ldlen');
            this.instrucoes.push('conv.i4');
            return;
        }

        if (this.tipoEhVetor(tipoColecao)) {
            this.instrucoes.push(
                `callvirt instance int32 ${this.mapearTipoVetorCil(this.obterTipoElementoVetor(tipoColecao))}::get_Count()`
            );
            return;
        }

        if (this.tipoEhDicionario(tipoColecao)) {
            this.instrucoes.push(
                `callvirt instance int32 ${this.mapearTipoCil(tipoColecao)}::get_Count()`
            );
            return;
        }

        throw new ErroCompilador(`Tipo '${tipoColecao}' não possui 'tamanho'.`);
    }

    private emitirCarregamentoVariavel(local: VariavelLocal): void {
        if (local.armazenamento === 'global') {
            this.instrucoes.push(`ldsfld ${local.tipoCil} ${local.nomeCampo}`);
            return;
        }

        this.instrucoes.push(`${local.armazenamento === 'argumento' ? 'ldarg' : 'ldloc'} ${local.indice}`);
    }

    private emitirArmazenamentoVariavel(local: VariavelLocal): void {
        if (local.armazenamento === 'global') {
            this.instrucoes.push(`stsfld ${local.tipoCil} ${local.nomeCampo}`);
            return;
        }

        this.instrucoes.push(`${local.armazenamento === 'argumento' ? 'starg' : 'stloc'} ${local.indice}`);
    }

    private async emitirChaveDicionario(chave: any, tipo: string): Promise<void> {
        await this.emitirConstrutoParaTipoEsperado(chave, tipo);
        this.emitirConversaoParaTexto(tipo);
    }

    private resolverTipoIndiceDicionario(indice: any, tipoChave: string): string {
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
     * Troca o valor no topo da pilha pelo texto que o interpretador de Delégua produz
     * para ele: lógicos viram `verdadeiro`/`falso`, e números usam a cultura invariante,
     * com `-0` escrito como `0`.
     */
    private emitirConversaoParaTexto(tipoDelegua: string): void {
        switch (tipoDelegua) {
            case 'texto':
                return;
            case 'logico': {
                const falso = this.gerarRotulo();
                const fim = this.gerarRotulo();
                this.instrucoes.push(`brfalse ${falso}`, 'ldstr "verdadeiro"', `br ${fim}`);
                this.emitirRotulo(falso);
                this.instrucoes.push('ldstr "falso"');
                this.emitirRotulo(fim);
                return;
            }
            case 'numero': {
                const diferenteDeZero = this.gerarRotulo();
                this.instrucoes.push('dup', 'ldc.r8 0.0', `bne.un ${diferenteDeZero}`, 'pop', 'ldc.r8 0.0');
                this.emitirRotulo(diferenteDeZero);
            }
            // falls through
            case 'inteiro':
                this.instrucoes.push(`box ${this.mapearTipoCil(tipoDelegua)}`);
                this.instrucoes.push('call class [mscorlib]System.Globalization.CultureInfo [mscorlib]System.Globalization.CultureInfo::get_InvariantCulture()');
                this.instrucoes.push('call string [mscorlib]System.Convert::ToString(object, class [mscorlib]System.IFormatProvider)');
                return;
            default:
                this.instrucoes.push('callvirt instance string [mscorlib]System.Object::ToString()');
        }
    }

    /**
     * Diz se um valor do tipo `origem` pode ocupar um lugar do tipo `destino`: mesmo tipo,
     * `inteiro` onde se espera `numero` (com `conv.r8` na emissão) ou instância de uma
     * subclasse onde se espera a classe base.
     */
    private tipoAtribuivel(origem: string, destino: string): boolean {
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

    private ehConcatenacaoDeTexto(operador: string, tipoEsquerdo: string, tipoDireito: string): boolean {
        return operador === 'ADICAO' && (tipoEsquerdo === 'texto' || tipoDireito === 'texto');
    }

    private tiposCompativeisParaIgualdade(tipoEsquerdo: string, tipoDireito: string): boolean {
        if (this.tipoEhNumerico(tipoEsquerdo) && this.tipoEhNumerico(tipoDireito)) {
            return true;
        }

        return tipoEsquerdo === tipoDireito && ['texto', 'logico'].includes(tipoEsquerdo);
    }

    private gerarRotulo(): string {
        const sufixo = this.proximoRotulo.toString().padStart(4, '0');
        this.proximoRotulo += 1;
        return `IL_${sufixo}`;
    }

    private emitirRotulo(rotulo: string): void {
        this.instrucoes.push(`${rotulo}:`);
    }

    private reservarLocalTemporario(tipoDelegua: string): VariavelLocal {
        const local = {
            indice: this.proximoIndiceLocal++,
            tipoCil: this.mapearTipoCil(tipoDelegua),
            tipoDelegua,
            armazenamento: 'local' as const,
        };

        this.locaisTemporarios.push(local);
        return local;
    }

    /**
     * Encerra o corpo de uma função ou método. Os vazios terminam em `ret`. Os demais
     * terminam lançando uma exceção: o CIL não admite que a execução passe do fim do
     * método, o que acontece, por exemplo, quando o corpo termina num `se`/`senão`
     * que retorna nos dois ramos e deixa um rótulo como última instrução.
     */
    private emitirFimDeCorpo(nome: string, tipoRetornoDelegua: string): void {
        if (tipoRetornoDelegua === 'vazio') {
            this.instrucoes.push('ret');
            return;
        }

        this.instrucoes.push(this.instrucaoCarregarTexto(`'${nome}' terminou sem retornar um valor.`));
        this.instrucoes.push('newobj instance void [mscorlib]System.Exception::.ctor(string)');
        this.instrucoes.push('throw');
    }

    private rotuloLoopAtual(): { continua: string; sustar: string } {
        const rotulos = this.pilhaRotulosLoop[this.pilhaRotulosLoop.length - 1];
        if (!rotulos) {
            throw new ErroCompilador('`continua` e `sustar` só podem ser usados dentro de laços de repetição.');
        }

        return rotulos;
    }

    /**
     * Diz se `construto.aceitar(this)` deixa um valor na pilha. Atribuições usadas como
     * valor deixam o valor atribuído; em declarações elas passam por
     * `emitirConstrutoComoDeclaracao`, que as emite sem valor.
     */
    private construtoDeixaValorNaPilha(construto: any): boolean {
        if (construto instanceof AtribuicaoPorIndice) {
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

    private async emitirSaltoCondicional(
        construto: any,
        rotulo: string,
        saltarQuandoVerdadeiro: boolean
    ): Promise<void> {
        const tipo = await construto.aceitar(this as any);
        this.emitirValorLogico(construto, tipo);
        this.instrucoes.push(`${saltarQuandoVerdadeiro ? 'brtrue' : 'brfalse'} ${rotulo}`);
    }

    /**
     * Troca o valor de `construto`, já na pilha, pelo lógico que o interpretador usa
     * numa condição: números são falsos só quando valem zero (ou `NaN`), e textos,
     * vetores, dicionários e objetos são sempre verdadeiros, mesmo vazios.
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
            default:
                if (this.construtoDeixaValorNaPilha(construto)) {
                    this.instrucoes.push('pop');
                }
                this.instrucoes.push('ldc.i4.1');
        }
    }

    private async emitirOperacaoComparacao(expressao: Binario, tipoComparacao: string): Promise<void> {
        const tipoEsquerdo = this.resolverTipoConstruto(expressao.esquerda);
        const tipoDireito = this.resolverTipoConstruto(expressao.direita);

        if (this.tipoEhNumerico(tipoEsquerdo) && this.tipoEhNumerico(tipoDireito)) {
            const tipoPrevalente = tipoEsquerdo === 'numero' || tipoDireito === 'numero' ? 'numero' : 'inteiro';

            await expressao.esquerda.aceitar(this as any);
            if (tipoEsquerdo !== tipoPrevalente) this.instrucoes.push('conv.r8');

            await expressao.direita.aceitar(this as any);
            if (tipoDireito !== tipoPrevalente) this.instrucoes.push('conv.r8');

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

        if ((tipoComparacao === 'IGUAL_IGUAL' || tipoComparacao === 'DIFERENTE') && tipoEsquerdo === 'texto' && tipoDireito === 'texto') {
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
        if (['MAIOR', 'MAIOR_IGUAL', 'MENOR', 'MENOR_IGUAL'].includes(tipoComparacao) && tipoEsquerdo === 'texto' && tipoDireito === 'texto') {
            await expressao.esquerda.aceitar(this as any);
            await expressao.direita.aceitar(this as any);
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

    private async emitirComparacaoIgualdadeComLocal(local: VariavelLocal, construto: any): Promise<void> {
        const tipoConstruto = this.resolverTipoConstruto(construto);

        if (!this.tiposCompativeisParaIgualdade(local.tipoDelegua, tipoConstruto)) {
            throw new ErroCompilador(
                `Não pode comparar valor do tipo '${local.tipoDelegua}' com caso do tipo '${tipoConstruto}' em 'escolha'.`
            );
        }

        if (this.tipoEhNumerico(local.tipoDelegua) && this.tipoEhNumerico(tipoConstruto)) {
            const tipoPrevalente = local.tipoDelegua === 'numero' || tipoConstruto === 'numero' ? 'numero' : 'inteiro';
            this.instrucoes.push(`ldloc ${local.indice}`);
            if (local.tipoDelegua !== tipoPrevalente) {
                this.instrucoes.push('conv.r8');
            }

            await construto.aceitar(this as any);
            if (tipoConstruto !== tipoPrevalente) {
                this.instrucoes.push('conv.r8');
            }

            this.instrucoes.push('ceq');
            return;
        }

        this.instrucoes.push(`ldloc ${local.indice}`);
        await construto.aceitar(this as any);

        if (local.tipoDelegua === 'texto') {
            this.instrucoes.push('call bool [mscorlib]System.String::op_Equality(string, string)');
            return;
        }

        this.instrucoes.push('ceq');
    }

    private mapearTipoCil(tipoDelegua: string): string {
        if (this.classes.has(tipoDelegua)) {
            return `class ${tipoDelegua}`;
        }

        if (this.tipoEhTupla(tipoDelegua)) {
            return this.mapearTipoTuplaCil(this.obterTipoElementoTupla(tipoDelegua));
        }

        if (this.tipoEhVetor(tipoDelegua)) {
            return this.mapearTipoVetorCil(this.obterTipoElementoVetor(tipoDelegua));
        }

        if (this.tipoEhDicionario(tipoDelegua)) {
            const tipos = this.obterTiposDicionario(tipoDelegua);
            return this.mapearTipoDicionarioCil(tipos.valor);
        }

        const tipoCil = MAPA_TIPOS_CIL[tipoDelegua];
        if (!tipoCil) {
            throw new ErroCompilador(`Tipo '${tipoDelegua}' não implementado para .NET.`);
        }
        return tipoCil;
    }

    private extrairTipoRetornoFuncao(declaracao: FuncaoDeclaracao): string {
        const tipoExplicito = declaracao.funcao.tipo;
        if (tipoExplicito && tipoExplicito !== 'qualquer') {
            return this.normalizarTipo(tipoExplicito);
        }

        for (const item of declaracao.funcao.corpo) {
            if (item instanceof Retorna) {
                return this.normalizarTipo(item.tipo || 'vazio');
            }
        }

        return 'vazio';
    }

    private registrarAssinaturaFuncao(declaracao: FuncaoDeclaracao): void {
        const nome = declaracao.simbolo.lexema;
        if (this.funcoes.has(nome)) {
            throw new ErroCompilador(`Função '${nome}' já declarada.`);
        }

        const parametros = declaracao.funcao.parametros.map((parametro: any) => {
            const tipoDelegua = this.normalizarTipo(parametro.tipoDado || 'qualquer');
            if (tipoDelegua === 'qualquer') {
                throw new ErroCompilador(`Função '${nome}' requer tipos explícitos de parâmetros nesta fase do compilador.`);
            }

            return {
                nome: parametro.nome.lexema,
                tipoDelegua,
                tipoCil: this.mapearTipoCil(tipoDelegua),
            };
        });

        const tipoRetornoDelegua = this.extrairTipoRetornoFuncao(declaracao);
        this.funcoes.set(nome, {
            nome,
            nomeCil: `'funcao_${nome}'`,
            tipoRetornoDelegua,
            tipoRetornoCil: this.mapearTipoCil(tipoRetornoDelegua),
            parametros,
        });
    }

    private extrairTipoRetornoMetodoClasse(metodo: FuncaoDeclaracao): string {
        if (metodo.simbolo.lexema === 'construtor') {
            return 'vazio';
        }

        const tipoExplicito = metodo.funcao.tipo;
        if (tipoExplicito && tipoExplicito !== 'qualquer') {
            return this.normalizarTipo(tipoExplicito);
        }

        for (const item of metodo.funcao.corpo) {
            if (item instanceof Retorna) {
                return this.normalizarTipo(item.tipo || 'vazio');
            }
        }

        return 'vazio';
    }

    private registrarClasse(declaracao: Classe): void {
        const nome = declaracao.simbolo.lexema;
        if (this.classes.has(nome) || this.funcoes.has(nome)) {
            throw new ErroCompilador(`Classe '${nome}' já declarada.`);
        }

        if ((declaracao.superClasses?.length || 0) > 1) {
            throw new ErroCompilador(`Herança múltipla ainda não é suportada para a classe '${nome}'.`);
        }

        if (declaracao.implementa?.length) {
            throw new ErroCompilador(`Interfaces ainda não são suportadas para a classe '${nome}'.`);
        }

        if (declaracao.mesclas?.length) {
            throw new ErroCompilador(`Mesclas ainda não são suportadas para a classe '${nome}'.`);
        }

        if (declaracao.abstrata) {
            throw new ErroCompilador(`Classes abstratas ainda não são suportadas ('${nome}').`);
        }

        if (declaracao.classeEstatica) {
            throw new ErroCompilador(`Classes estáticas ainda não são suportadas ('${nome}').`);
        }

        const campos = new Map<string, CampoClasseCompilado>();
        for (const propriedade of declaracao.propriedades || []) {
            if (propriedade.estatico) {
                throw new ErroCompilador(`Propriedades estáticas ainda não são suportadas ('${nome}.${propriedade.nome.lexema}').`);
            }

            const nomePropriedade = propriedade.nome.lexema;
            if (campos.has(nomePropriedade)) {
                throw new ErroCompilador(`Propriedade '${nomePropriedade}' duplicada na classe '${nome}'.`);
            }

            const tipoPropriedade = this.normalizarTipo(propriedade.tipo || 'qualquer');
            if (tipoPropriedade === 'qualquer') {
                throw new ErroCompilador(`Propriedade '${nome}.${nomePropriedade}' requer tipo explícito nesta fase do compilador.`);
            }

            campos.set(nomePropriedade, {
                nome: nomePropriedade,
                tipoDelegua: tipoPropriedade,
                tipoCil: this.mapearTipoCil(tipoPropriedade),
            });
        }

        const metodos = new Map<string, MetodoClasseCompilado>();
        for (const metodo of declaracao.metodos) {
            const nomeMetodoOriginal = metodo.simbolo.lexema;
            if (metodos.has(nomeMetodoOriginal)) {
                throw new ErroCompilador(`Método '${nomeMetodoOriginal}' duplicado na classe '${nome}'.`);
            }

            if (metodo.estatico) {
                throw new ErroCompilador(`Métodos estáticos ainda não são suportados ('${nome}.${nomeMetodoOriginal}').`);
            }

            if (metodo.abstrato) {
                throw new ErroCompilador(`Métodos abstratos ainda não são suportados ('${nome}.${nomeMetodoOriginal}').`);
            }

            const parametros = metodo.funcao.parametros.map((parametro: any) => {
                const tipoDelegua = this.normalizarTipo(parametro.tipoDado || 'qualquer');
                if (tipoDelegua === 'qualquer') {
                    throw new ErroCompilador(`Método '${nomeMetodoOriginal}' da classe '${nome}' requer tipos explícitos de parâmetros.`);
                }

                return {
                    nome: parametro.nome.lexema,
                    tipoDelegua,
                    tipoCil: this.mapearTipoCil(tipoDelegua),
                };
            });

            const tipoRetornoDelegua = this.extrairTipoRetornoMetodoClasse(metodo);
            metodos.set(nomeMetodoOriginal, {
                nome: nomeMetodoOriginal,
                nomeCil: nomeMetodoOriginal === 'construtor' ? '.ctor' : nomeMetodoOriginal,
                tipoRetornoDelegua,
                tipoRetornoCil: this.mapearTipoCil(tipoRetornoDelegua),
                parametros,
                eConstrutor: nomeMetodoOriginal === 'construtor',
            });
        }

        if (!metodos.has('construtor')) {
            metodos.set('construtor', {
                nome: 'construtor',
                nomeCil: '.ctor',
                tipoRetornoDelegua: 'vazio',
                tipoRetornoCil: this.mapearTipoCil('vazio'),
                parametros: [],
                eConstrutor: true,
                sintetico: true,
            });
        }

        const superClasseNome = declaracao.superClasses?.[0]?.simbolo?.lexema || declaracao.superClasses?.[0]?.lexema || null;
        if (superClasseNome === nome) {
            throw new ErroCompilador(`Classe '${nome}' não pode herdar de si mesma.`);
        }

        this.classes.set(nome, {
            nome,
            superClasseNome,
            metodos,
            campos,
        });
    }

    private capturarEstadoCompilacao(): EstadoCompilacao {
        return {
            instrucoes: this.instrucoes,
            variaveis: this.variaveis,
            locaisDeclarados: this.locaisDeclarados,
            locaisTemporarios: this.locaisTemporarios,
            proximoIndiceLocal: this.proximoIndiceLocal,
            pilhaRotulosLoop: this.pilhaRotulosLoop,
            funcaoAtual: this.funcaoAtual,
            classeAtual: this.classeAtual,
            metodoClasseAtual: this.metodoClasseAtual,
        };
    }

    private localizarMetodoClasse(nomeClasse: string, nomeMetodo: string): { classeDona: ClasseCompilada; metodo: MetodoClasseCompilado } | null {
        const visitados = new Set<string>();
        let classeAtual = this.classes.get(nomeClasse);

        while (classeAtual) {
            if (visitados.has(classeAtual.nome)) {
                throw new ErroCompilador(`Ciclo de herança detectado na classe '${nomeClasse}'.`);
            }

            visitados.add(classeAtual.nome);
            const metodo = classeAtual.metodos.get(nomeMetodo);
            if (metodo) {
                return { classeDona: classeAtual, metodo };
            }

            classeAtual = classeAtual.superClasseNome ? this.classes.get(classeAtual.superClasseNome) : undefined;
        }

        return null;
    }

    private localizarCampoClasse(nomeClasse: string, nomeCampo: string): { classeDona: ClasseCompilada; campo: CampoClasseCompilado } | null {
        const visitados = new Set<string>();
        let classeAtual = this.classes.get(nomeClasse);

        while (classeAtual) {
            if (visitados.has(classeAtual.nome)) {
                throw new ErroCompilador(`Ciclo de herança detectado na classe '${nomeClasse}'.`);
            }

            visitados.add(classeAtual.nome);
            const campo = classeAtual.campos.get(nomeCampo);
            if (campo) {
                return { classeDona: classeAtual, campo };
            }

            classeAtual = classeAtual.superClasseNome ? this.classes.get(classeAtual.superClasseNome) : undefined;
        }

        return null;
    }

    private restaurarEstadoCompilacao(estado: EstadoCompilacao): void {
        this.instrucoes = estado.instrucoes;
        this.variaveis = estado.variaveis;
        this.locaisDeclarados = estado.locaisDeclarados;
        this.locaisTemporarios = estado.locaisTemporarios;
        this.proximoIndiceLocal = estado.proximoIndiceLocal;
        this.pilhaRotulosLoop = estado.pilhaRotulosLoop;
        this.funcaoAtual = estado.funcaoAtual;
        this.classeAtual = estado.classeAtual;
        this.metodoClasseAtual = estado.metodoClasseAtual;
    }

    private resolverTipoConstruto(construto: any): string {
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
                    return this.normalizarTipoVetor(construto.tipo);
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
                    (this.tipoEhNumerico(tipoElemento) && this.tipoEhNumerico(tipoAtual));

                if (!tiposCompativeis) {
                    throw new ErroCompilador('Vetor com elementos de tipos incompatíveis não é suportado nesta fase do compilador.');
                }
            }

            const tipoNormalizado = this.tipoEhNumerico(tipoElemento)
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
                    (this.tipoEhNumerico(tipoElemento) && this.tipoEhNumerico(tipoAtual));

                if (!tiposCompativeis) {
                    throw new ErroCompilador('Tupla com elementos de tipos incompatíveis não é suportada nesta fase do compilador.');
                }
            }

            const tipoNormalizado = this.tipoEhNumerico(tipoElemento)
                ? elementos.some((elemento: any) => this.resolverTipoConstruto(elemento) === 'numero')
                    ? 'numero'
                    : 'inteiro'
                : tipoElemento;

            return `${tipoNormalizado}()`;
        }
        if (construto instanceof Dicionario) {
            const tipoChave = this.resolverTipoPrimitivoHomogeneo(construto.chaves, 'dicionário');
            const tipoValor = this.resolverTipoPrimitivoHomogeneo(construto.valores, 'dicionário');
            return this.criarTipoDicionario(tipoChave, tipoValor);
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
            if (this.ehConcatenacaoDeTexto(construto.operador.tipo, tipoEsquerdo, tipoDireito)) return 'texto';
            return this.resolverTipoAritmetico(construto.operador.tipo, tipoEsquerdo, tipoDireito);
        }
        if (construto instanceof Logico) {
            return 'logico';
        }
        if (construto instanceof Chamada) {
            if (construto.entidadeChamada instanceof AcessoMetodo) {
                const tipoObjeto = this.resolverTipoConstruto(construto.entidadeChamada.objeto);
                if (this.tipoEhVetor(tipoObjeto) && METODOS_VETOR.has(construto.entidadeChamada.nomeMetodo)) {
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
                        if (!this.tipoEhTexto(tipoObjeto)) {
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
                        if (!this.tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'logico';
                    case 'encontrar':
                        if (!this.tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'inteiro';
                    case 'divida':
                    case 'dividir':
                        if (!this.tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'texto()';
                    case 'tamanho':
                        if (!this.tipoEhTexto(tipoObjeto) && !this.tipoEhVetor(tipoObjeto) && !this.tipoEhDicionario(tipoObjeto) && !this.tipoEhTupla(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'inteiro';
                    case 'adicionar':
                        return tipoObjeto;
                    case 'chaves':
                        return this.mapearTipoColecaoChaves(tipoObjeto);
                    case 'valores':
                        return this.mapearTipoColecaoValores(tipoObjeto);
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

                if (this.tipoEhVetor(tipoObjeto) && METODOS_VETOR.has(construto.entidadeChamada.simbolo.lexema)) {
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
                        if (!this.tipoEhTexto(tipoObjeto)) {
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
                        if (!this.tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'logico';
                    case 'encontrar':
                        if (!this.tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'inteiro';
                    case 'divida':
                    case 'dividir':
                        if (!this.tipoEhTexto(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'texto()';
                    case 'tamanho':
                        if (!this.tipoEhTexto(tipoObjeto) && !this.tipoEhVetor(tipoObjeto) && !this.tipoEhDicionario(tipoObjeto) && !this.tipoEhTupla(tipoObjeto)) {
                            throw new ErroCompilador(`Método '${construto.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                        }

                        return 'inteiro';
                    case 'chaves':
                        return this.mapearTipoColecaoChaves(tipoObjeto);
                    case 'valores':
                        return this.mapearTipoColecaoValores(tipoObjeto);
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
            if (this.tipoEhVetor(tipoEntidade)) {
                return this.obterTipoElementoVetor(tipoEntidade);
            }

            if (this.tipoEhTupla(tipoEntidade)) {
                return this.obterTipoElementoTupla(tipoEntidade);
            }

            if (this.tipoEhDicionario(tipoEntidade)) {
                return this.obterTiposDicionario(tipoEntidade).valor;
            }

            if (this.tipoEhTexto(tipoEntidade)) {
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
                    if (this.tipoEhVetor(tipoObjeto)) return tipoObjeto;
                    break;
                case 'chaves':
                    return this.mapearTipoColecaoChaves(tipoObjeto);
                case 'valores':
                    return this.mapearTipoColecaoValores(tipoObjeto);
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
                (this.tipoEhTexto(tipoObjeto) || this.tipoEhVetor(tipoObjeto) || this.tipoEhDicionario(tipoObjeto) || this.tipoEhTupla(tipoObjeto))
            ) {
                return 'inteiro';
            }

            if (construto.simbolo.lexema === 'chaves') {
                return this.mapearTipoColecaoChaves(tipoObjeto);
            }

            if (construto.simbolo.lexema === 'valores') {
                return this.mapearTipoColecaoValores(tipoObjeto);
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
    private resolverTipoTernario(expressao: SeTernario): string {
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

    async visitarExpressaoSeTernario(expressao: SeTernario): Promise<string> {
        const tipo = this.resolverTipoTernario(expressao);
        const rotuloSenao = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        await this.emitirSaltoCondicional(expressao.condicao, rotuloSenao, false);
        await this.emitirConstrutoParaTipoEsperado(expressao.expressaoSe, tipo);
        this.instrucoes.push(`br ${rotuloFim}`);
        this.emitirRotulo(rotuloSenao);
        await this.emitirConstrutoParaTipoEsperado(expressao.expressaoSenao, tipo);
        this.emitirRotulo(rotuloFim);
        return tipo;
    }

    private formatarDouble(valor: number): string {
        return Number.isInteger(valor) ? `${valor}.0` : `${valor}`;
    }

    /**
     * Gera o `ldstr` de um texto. Fora do ASCII imprimível o texto vai como `bytearray`
     * em UTF-16LE: assim acentos e quebras de linha não dependem da codificação com
     * que o `ilasm` lê o arquivo `.il`.
     */
    private instrucaoCarregarTexto(valor: string): string {
        if (/^[\x20-\x7e]*$/.test(valor)) {
            return `ldstr "${valor.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
        }

        const bytes = Array.from(Buffer.from(valor, 'utf16le'), (byte) =>
            byte.toString(16).toUpperCase().padStart(2, '0')
        );
        return `ldstr bytearray (${bytes.join(' ')})`;
    }

    async visitarDeclaracaoVar(declaracao: Var | Const): Promise<any> {
        if (!declaracao.inicializador) {
            this.declararVariavelSemValor(declaracao);
            return;
        }

        // `declaracao.tipo` é preenchido pelo parser a partir do tipo do inicializador
        // quando não há anotação explícita — e sofre da mesma generalização de
        // 'número' descrita em `resolverTipoConstruto`. Só confia nele quando o
        // usuário anotou o tipo explicitamente (`var x: inteiro = 10`).
        const tipoInicializador = declaracao.tipoExplicito
            ? this.resolverTipoParaDestino(declaracao.inicializador, this.normalizarTipo(declaracao.tipo))
            : this.resolverTipoConstruto(declaracao.inicializador);
        const tipoDelegua = declaracao.tipoExplicito ? this.normalizarTipo(declaracao.tipo) : tipoInicializador;
        if (!this.tipoAtribuivel(tipoInicializador, tipoDelegua)) {
            throw new ErroCompilador(
                `Variável '${declaracao.simbolo.lexema}' é '${tipoDelegua}', mas recebeu '${tipoInicializador}'.`,
                declaracao.linha
            );
        }

        const global = this.declaracoesGlobais.has(declaracao);
        // Uma redeclaração de topo reaproveita o campo (e o de presença) da anterior.
        const presencaGlobalAnterior = global ? this.globalRedeclarada(declaracao, tipoDelegua)?.presenca : undefined;
        const opcional = await this.emitirLeituraOpcional(declaracao.inicializador);
        let presenca: VariavelLocal | undefined;
        if (opcional) {
            presenca = global
                ? presencaGlobalAnterior ?? this.criarCampoGlobal(`${declaracao.simbolo.lexema}_presente`, 'logico')
                : this.reservarLocalTemporario('logico');
            this.emitirArmazenamentoVariavel(presenca);
            this.emitirCarregamentoVariavel(opcional);
            if (tipoDelegua === 'numero' && opcional.tipoDelegua === 'inteiro') {
                this.instrucoes.push('conv.r8');
            }
        } else {
            await this.emitirConstrutoParaTipoEsperado(declaracao.inicializador, tipoDelegua);
            presenca = presencaGlobalAnterior;
            if (presenca) {
                this.instrucoes.push('ldc.i4.1');
                this.emitirArmazenamentoVariavel(presenca);
            }
        }

        const variavel = this.declararVariavel(declaracao, tipoDelegua);
        variavel.presenca = presenca;
        this.emitirArmazenamentoVariavel(variavel);
    }

    // `const`, `constante` e `fixo` compilam como `var`, mas a variável não aceita
    // atribuição nem incremento (ver `verificarAtribuivel`).
    async visitarDeclaracaoConst(declaracao: Const): Promise<any> {
        await this.visitarDeclaracaoVar(declaracao);
    }

    /**
     * Declara a variável de uma `var` ou `const`. As de topo usadas dentro de funções ou
     * métodos viram campos estáticos do módulo, para que esses corpos as enxerguem; as
     * demais são locais do método em compilação.
     */
    private declararVariavel(declaracao: Var | Const, tipoDelegua: string): VariavelLocal {
        const nome = declaracao.simbolo.lexema;
        const constante = declaracao instanceof Const;
        if (this.declaracoesGlobais.has(declaracao)) {
            const variavel = this.globalRedeclarada(declaracao, tipoDelegua) ?? this.criarCampoGlobal(nome, tipoDelegua);
            variavel.constante = constante;
            this.globais.set(nome, variavel);
            this.variaveis.set(nome, variavel);
            return variavel;
        }

        const local: VariavelLocal = {
            indice: this.proximoIndiceLocal++,
            tipoCil: this.mapearTipoCil(tipoDelegua),
            tipoDelegua,
            armazenamento: 'local',
            constante,
        };
        this.declararLocal(nome, local);
        return local;
    }

    // Recusa atribuir a uma constante, como o interpretador faz em tempo de execução.
    private verificarAtribuivel(nome: string, variavel: VariavelLocal, linha?: number): void {
        if (variavel.constante) {
            throw new ErroCompilador(`Constante '${nome}' não pode receber novos valores.`, linha);
        }
    }

    /**
     * Campo de uma `var` de topo já declarada com o mesmo nome. A redeclaração usa o mesmo
     * campo: as funções o leem durante toda a execução, e o interpretador as faz ver o
     * valor da declaração mais recente no momento da chamada. Com outro tipo, a função
     * não teria como ler os dois valores, e a redeclaração é recusada.
     */
    private globalRedeclarada(declaracao: Var | Const, tipoDelegua: string): VariavelLocal | undefined {
        const nome = declaracao.simbolo.lexema;
        const anterior = this.globais.get(nome);
        if (anterior && anterior.tipoDelegua !== tipoDelegua) {
            throw new ErroCompilador(
                `Variável '${nome}' é usada em funções ou métodos e não pode ser redeclarada com outro tipo ` +
                    `('${tipoDelegua}'; era '${anterior.tipoDelegua}') nesta fase do compilador.`,
                declaracao.linha
            );
        }
        return anterior;
    }

    // Cria um campo estático com nome único (`global_x_presente` não colide com `global_x`).
    private criarCampoGlobal(nome: string, tipoDelegua: string): VariavelLocal {
        const nomesUsados = new Set(this.camposGlobais.map((campo) => campo.nomeCampo));
        let nomeCampo = `'global_${nome}'`;
        for (let sufixo = 2; nomesUsados.has(nomeCampo); sufixo++) {
            nomeCampo = `'global_${nome}_${sufixo}'`;
        }

        const campo: VariavelLocal = {
            indice: -1,
            tipoCil: this.mapearTipoCil(tipoDelegua),
            tipoDelegua,
            armazenamento: 'global',
            nomeCampo,
        };
        this.camposGlobais.push(campo);
        return campo;
    }

    /**
     * Escolhe as `var` de topo que precisam virar campos estáticos: as que têm o nome
     * de alguma variável lida ou atribuída dentro de uma função ou método.
     */
    private marcarVariaveisGlobais(declaracoes: Declaracao[]): void {
        const nomesUsadosEmCorpos = new Set<string>();
        const visitados = new Set<any>();
        const coletar = (no: any): void => {
            if (!no || typeof no !== 'object' || visitados.has(no)) return;
            visitados.add(no);
            if (no instanceof Variavel) {
                nomesUsadosEmCorpos.add(no.simbolo.lexema);
            }
            for (const valor of Object.values(no)) {
                coletar(valor);
            }
        };

        for (const declaracao of declaracoes) {
            if (declaracao instanceof FuncaoDeclaracao || declaracao instanceof Classe) {
                coletar(declaracao);
            }
        }

        for (const declaracao of declaracoes) {
            if ((declaracao instanceof Var || declaracao instanceof Const) && nomesUsadosEmCorpos.has(declaracao.simbolo.lexema)) {
                this.declaracoesGlobais.add(declaracao);
            }
        }
    }

    // O `.locals init` zera o local, e o campo estático também começa zerado:
    // a variável começa com o valor padrão do tipo no .NET. A redeclaração de uma
    // global reaproveita o campo, que então é zerado aqui.
    private declararVariavelSemValor(declaracao: Var | Const): void {
        const nome = declaracao.simbolo.lexema;
        const tipoDelegua = declaracao.tipoExplicito ? this.normalizarTipo(declaracao.tipo) : 'qualquer';
        if (tipoDelegua === 'qualquer') {
            throw new ErroCompilador(
                `Variável '${nome}' declarada sem valor inicial requer tipo explícito nesta fase do compilador.`,
                declaracao.linha
            );
        }

        const redeclarada = this.declaracoesGlobais.has(declaracao) && this.globalRedeclarada(declaracao, tipoDelegua);
        const variavel = this.declararVariavel(declaracao, tipoDelegua);
        if (redeclarada) {
            const tipoCil = variavel.tipoCil;
            this.instrucoes.push(
                tipoCil === 'int32' || tipoCil === 'bool' ? 'ldc.i4.0' : tipoCil === 'float64' ? 'ldc.r8 0.0' : 'ldnull'
            );
            this.emitirArmazenamentoVariavel(variavel);
            if (variavel.presenca) {
                this.instrucoes.push('ldc.i4.1');
                this.emitirArmazenamentoVariavel(variavel.presenca);
            }
        }
    }

    /**
     * Emite um texto com `${expressão}` como concatenação dos trechos fixos com cada
     * expressão convertida para texto. Segue o interpretador de Delégua, que delimita
     * as expressões com a mesma expressão regular e as analisa com o micro-avaliador.
     */
    private async emitirTextoInterpolado(texto: string, linha: number): Promise<void> {
        const partes: Array<{ fixo: string } | { expressao: string }> = [];
        const busca = new RegExp(REGEX_INTERPOLACAO.source, 'g');
        let posicao = 0;
        let correspondencia: RegExpExecArray | null;
        while ((correspondencia = busca.exec(texto)) !== null) {
            partes.push({ fixo: texto.slice(posicao, correspondencia.index) });
            partes.push({ expressao: correspondencia[1] });
            posicao = correspondencia.index + correspondencia[0].length;
        }
        partes.push({ fixo: texto.slice(posicao) });

        let possuiValorNaPilha = false;
        for (const parte of partes) {
            if ('fixo' in parte) {
                if (!parte.fixo) continue;
                this.instrucoes.push(this.instrucaoCarregarTexto(parte.fixo));
            } else {
                const construto = this.analisarExpressaoInterpolada(parte.expressao, linha);
                if (!construto) continue;

                const tipo = this.resolverTipoConstruto(construto);
                if (!this.tipoEhPrimitivoSuportado(tipo)) {
                    throw new ErroCompilador(
                        `Interpolação de valor do tipo '${tipo}' não é suportada nesta fase do compilador.`,
                        linha
                    );
                }

                await construto.aceitar(this as any);
                this.emitirConversaoParaTexto(tipo);
            }

            if (possuiValorNaPilha) {
                this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string)');
            }
            possuiValorNaPilha = true;
        }

        if (!possuiValorNaPilha) {
            this.instrucoes.push('ldstr ""');
        }
    }

    private analisarExpressaoInterpolada(expressao: string, linha: number): any {
        try {
            const retorno = new MicroAvaliadorSintatico().analisar(new MicroLexador().mapear(expressao), linha);
            if (retorno.erros.length === 0) {
                return retorno.declaracoes[0];
            }
        } catch {
            // O micro-avaliador lança erros internos em expressões incompletas.
        }

        throw new ErroCompilador(`Expressão inválida na interpolação: '\${${expressao}}'.`, linha);
    }

    async visitarExpressaoLiteral(expressao: Literal): Promise<string> {
        const tipo = this.resolverTipoConstruto(expressao);
        switch (tipo) {
            case 'inteiro':
                this.instrucoes.push(`ldc.i4 ${expressao.valor}`);
                break;
            case 'numero':
                this.instrucoes.push(`ldc.r8 ${this.formatarDouble(expressao.valor as number)}`);
                break;
            case 'logico':
                this.instrucoes.push(expressao.valor ? 'ldc.i4.1' : 'ldc.i4.0');
                break;
            case 'texto':
                if (REGEX_INTERPOLACAO.test(expressao.valor as string)) {
                    await this.emitirTextoInterpolado(expressao.valor as string, expressao.linha);
                } else {
                    this.instrucoes.push(this.instrucaoCarregarTexto(expressao.valor as string));
                }
                break;
            default:
                throw new ErroCompilador(`Literal de tipo '${tipo}' não implementado.`);
        }
        return tipo;
    }

    async visitarExpressaoVetor(expressao: Vetor): Promise<string> {
        const tipoVetor = this.resolverTipoConstruto(expressao);
        const tipoElemento = this.obterTipoElementoVetor(tipoVetor);
        const tipoVetorCil = this.mapearTipoVetorCil(tipoElemento);

        this.instrucoes.push(`newobj instance void ${tipoVetorCil}::.ctor()`);

        for (const elemento of expressao.elementos) {
            const tipoAtual = this.resolverTipoConstruto(elemento);
            this.instrucoes.push('dup');
            await elemento.aceitar(this as any);
            if (tipoElemento === 'numero' && tipoAtual === 'inteiro') {
                this.instrucoes.push('conv.r8');
            }
            this.instrucoes.push(`callvirt instance void ${tipoVetorCil}::Add(!0)`);
        }

        return tipoVetor;
    }

    async visitarExpressaoTuplaN(expressao: TuplaN): Promise<string> {
        const tipoTupla = this.resolverTipoConstruto(expressao);
        const tipoElemento = this.obterTipoElementoTupla(tipoTupla);
        const tipoElementoCil = this.mapearTipoElementoCil(tipoElemento);

        this.instrucoes.push(`ldc.i4 ${expressao.elementos.length}`);
        this.instrucoes.push(`newarr ${tipoElementoCil}`);

        for (let indice = 0; indice < expressao.elementos.length; indice++) {
            const elemento = expressao.elementos[indice];
            const tipoAtual = this.resolverTipoConstruto(elemento);
            this.instrucoes.push('dup');
            this.instrucoes.push(`ldc.i4 ${indice}`);
            await elemento.aceitar(this as any);
            if (tipoElemento === 'numero' && tipoAtual === 'inteiro') {
                this.instrucoes.push('conv.r8');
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
        const tipoDicionario = this.resolverTipoConstruto(expressao);
        const tipos = this.obterTiposDicionario(tipoDicionario);
        const tipoDicionarioCil = this.mapearTipoCil(tipoDicionario);

        this.instrucoes.push(`newobj instance void ${tipoDicionarioCil}::.ctor()`);

        for (let indice = 0; indice < expressao.chaves.length; indice++) {
            this.instrucoes.push('dup');
            await this.emitirChaveDicionario(expressao.chaves[indice], tipos.chave);

            const valor = expressao.valores[indice];
            await this.emitirConstrutoParaTipoEsperado(valor, tipos.valor);

            this.instrucoes.push(`callvirt instance void ${tipoDicionarioCil}::set_Item(!0, !1)`);
        }

        return tipoDicionario;
    }

    private async emitirBuscaDicionario(expressao: AcessoIndiceVariavel, tipoEntidade: string): Promise<VariavelLocal> {
        const tipos = this.obterTiposDicionario(tipoEntidade);
        const tipoIndice = this.resolverTipoIndiceDicionario(expressao.indice, tipos.chave);

        const valor = this.reservarLocalTemporario(tipos.valor);
        await expressao.entidadeChamada.aceitar(this);
        await this.emitirChaveDicionario(expressao.indice, tipoIndice);
        this.instrucoes.push(`ldloca ${valor.indice}`);
        this.instrucoes.push(`callvirt instance bool ${this.mapearTipoCil(tipoEntidade)}::TryGetValue(!0, !1&)`);
        return valor;
    }

    // Deixa a presença na pilha e retorna o local que guarda o valor da leitura.
    private async emitirLeituraOpcional(expressao: any): Promise<VariavelLocal | undefined> {
        while (expressao instanceof Agrupamento) {
            expressao = expressao.expressao;
        }

        if (expressao instanceof Variavel) {
            const local = this.variaveis.get(expressao.simbolo.lexema);
            if (local?.presenca) {
                this.emitirCarregamentoVariavel(local.presenca);
                return local;
            }
        }

        if (expressao instanceof AcessoIndiceVariavel) {
            const tipoEntidade = this.resolverTipoConstruto(expressao.entidadeChamada);
            if (this.tipoEhDicionario(tipoEntidade)) {
                return this.emitirBuscaDicionario(expressao, tipoEntidade);
            }
        }
    }

    async visitarExpressaoDeVariavel(expressao: Variavel): Promise<string> {
        const local = this.variaveis.get(expressao.simbolo.lexema);
        if (!local) throw new ErroCompilador(`Variável '${expressao.simbolo.lexema}' não declarada.`);
        this.emitirCarregamentoVariavel(local);
        return local.tipoDelegua;
    }

    async visitarExpressaoAcessoIndiceVariavel(expressao: AcessoIndiceVariavel): Promise<string> {
        const tipoEntidade = this.resolverTipoConstruto(expressao.entidadeChamada);
        if (this.tipoEhVetor(tipoEntidade)) {
            const tipoElemento = this.obterTipoElementoVetor(tipoEntidade);
            const tipoVetorCil = this.mapearTipoVetorCil(tipoElemento);
            const tipoIndice = this.resolverTipoConstruto(expressao.indice);
            if (!this.tipoEhNumerico(tipoIndice)) {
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

        if (this.tipoEhTupla(tipoEntidade)) {
            const tipoElemento = this.obterTipoElementoTupla(tipoEntidade);
            const tipoElementoCil = this.mapearTipoElementoCil(tipoElemento);
            const tipoIndice = this.resolverTipoConstruto(expressao.indice);
            if (!this.tipoEhNumerico(tipoIndice)) {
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

        if (this.tipoEhDicionario(tipoEntidade)) {
            const valor = await this.emitirBuscaDicionario(expressao, tipoEntidade);
            this.instrucoes.push('pop');
            this.emitirCarregamentoVariavel(valor);
            return valor.tipoDelegua;
        }

        if (this.tipoEhTexto(tipoEntidade)) {
            await this.emitirCaractereDeTexto(expressao);
            return 'texto';
        }

        throw new ErroCompilador('Acesso por índice suportado apenas para vetores, tuplas, dicionários e textos nesta fase do compilador.');
    }

    private instrucaoCarregarElementoTupla(tipoElemento: string): string {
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
    private emitirNormalizacaoIndice(mensagem: string, acrescimo = 0): void {
        this.usaNormalizacaoIndice = true;
        this.instrucoes.push(`ldc.i4.${acrescimo}`, this.instrucaoCarregarTexto(mensagem));
        this.instrucoes.push(
            "call int32 'normalizar_indice_colecao'(class [mscorlib]System.Collections.ICollection, int32, int32, string)"
        );
    }

    /**
     * `t[i]` em texto: o caractere da posição como texto de tamanho 1. Índice negativo
     * conta do fim (`t[-1]` é o último); fora do texto, lança a exceção do interpretador
     * (`Índice fora do tamanho.`).
     */
    private async emitirCaractereDeTexto(expressao: AcessoIndiceVariavel): Promise<void> {
        const tipoIndice = this.resolverTipoConstruto(expressao.indice);
        if (tipoIndice !== 'inteiro') {
            throw new ErroCompilador('Índice de texto deve ser inteiro.', expressao.linha);
        }

        this.usaNormalizacaoIndice = true;
        await expressao.entidadeChamada.aceitar(this as any);
        this.instrucoes.push('dup', 'callvirt instance int32 [mscorlib]System.String::get_Length()');
        await expressao.indice.aceitar(this as any);
        this.instrucoes.push('ldc.i4.0', this.instrucaoCarregarTexto(MENSAGEM_INDICE_TEXTO));
        this.instrucoes.push("call int32 'normalizar_indice'(int32, int32, int32, string)");
        this.instrucoes.push('ldc.i4.1', 'callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
    }

    async visitarExpressaoAcessoIntervaloVariavel(expressao: AcessoIntervaloVariavel): Promise<string> {
        const { entidadeChamada, indiceInicio, indiceFim, indicePasso } = expressao;
        const tipoVetor = this.resolverTipoConstruto(entidadeChamada);
        if (!this.tipoEhVetor(tipoVetor)) {
            throw new ErroCompilador('Acesso por intervalo suportado apenas para vetores nesta fase do compilador.');
        }

        if (indicePasso) {
            throw new ErroCompilador('Intervalo com passo ainda não é suportado.');
        }

        for (const indice of [indiceInicio, indiceFim]) {
            if (indice && this.resolverTipoConstruto(indice) !== 'inteiro') {
                throw new ErroCompilador('Índice de intervalo deve ser inteiro.');
            }
        }

        await entidadeChamada.aceitar(this);
        const vetor = indiceFim ? null : this.reservarLocalTemporario(tipoVetor);
        if (vetor) {
            this.instrucoes.push('dup');
            this.emitirArmazenamentoVariavel(vetor);
        }

        const inicio = indiceInicio ? this.reservarLocalTemporario('inteiro') : null;
        if (indiceInicio) {
            await indiceInicio.aceitar(this);
            this.instrucoes.push('dup');
            this.emitirArmazenamentoVariavel(inicio);
        } else {
            this.instrucoes.push('ldc.i4.0');
        }

        if (indiceFim) {
            await indiceFim.aceitar(this);
        } else {
            this.emitirCarregamentoVariavel(vetor);
            this.emitirCarregamentoTamanhoColecao(tipoVetor);
        }

        if (inicio) {
            this.emitirCarregamentoVariavel(inicio);
            this.instrucoes.push('sub');
        }

        const tipoVetorCil = this.mapearTipoCil(tipoVetor);
        this.instrucoes.push(`callvirt instance ${TIPO_LISTA_CIL}<!0> ${tipoVetorCil}::GetRange(int32, int32)`);
        return tipoVetor;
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

        if (this.ehConcatenacaoDeTexto(expressao.operador.tipo, tipoEsquerdo, tipoDireito)) {
            const operandos: Array<[any, string]> = [
                [expressao.esquerda, tipoEsquerdo],
                [expressao.direita, tipoDireito],
            ];
            for (const [operando, tipo] of operandos) {
                if (!this.tipoEhPrimitivoSuportado(tipo)) {
                    throw new ErroCompilador(
                        `Concatenação de texto com '${tipo}' não é suportada nesta fase do compilador.`,
                        expressao.linha
                    );
                }

                await operando.aceitar(this as any);
                this.emitirConversaoParaTexto(tipo);
            }

            this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string)');
            return 'texto';
        }

        if (!this.tipoEhNumerico(tipoEsquerdo) || !this.tipoEhNumerico(tipoDireito)) {
            throw new ErroCompilador(
                `Operador '${expressao.operador.lexema}' requer operandos numéricos, mas recebeu '${tipoEsquerdo}' e '${tipoDireito}'.`,
                expressao.linha
            );
        }

        const tipoPrevalente = this.resolverTipoAritmetico(expressao.operador.tipo, tipoEsquerdo, tipoDireito);

        await expressao.esquerda.aceitar(this as any);
        if (tipoEsquerdo !== tipoPrevalente) this.instrucoes.push('conv.r8');

        await expressao.direita.aceitar(this as any);
        if (tipoDireito !== tipoPrevalente) this.instrucoes.push('conv.r8');

        this.emitirInstrucaoAritmetica(expressao.operador, tipoPrevalente, expressao.linha);
        return tipoPrevalente;
    }

    /**
     * Tipo do resultado de um operador aritmético com operandos numéricos. Divisão e
     * potência sempre dão `numero`, como no interpretador (`5 / 2` é 2.5 e `2 ** -1`
     * é 0.5); os demais só dão `numero` se algum operando for `numero`.
     */
    private resolverTipoAritmetico(operador: string, tipoEsquerdo: string, tipoDireito: string): string {
        if (operador === 'DIVISAO' || operador === 'EXPONENCIACAO') {
            return 'numero';
        }

        return tipoEsquerdo === 'numero' || tipoDireito === 'numero' ? 'numero' : 'inteiro';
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
                if (!this.tipoEhNumerico(tipoOperando)) {
                    throw new ErroCompilador(`Operador '${expressao.operador.lexema}' requer operando numérico.`);
                }

                await expressao.operando.aceitar(this as any);
                return tipoOperando;
            case 'SUBTRACAO':
                if (!this.tipoEhNumerico(tipoOperando)) {
                    throw new ErroCompilador(`Operador '${expressao.operador.lexema}' requer operando numérico.`);
                }

                await expressao.operando.aceitar(this as any);
                this.instrucoes.push('neg');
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
     * `x++`, `x--`, `++x` e `--x`. Atualiza a variável ou o elemento de vetor ou dicionário
     * e deixa na pilha o valor de antes (forma pós-fixa) ou o de depois (prefixa); numa
     * declaração de expressão esse valor é descartado com `pop`. Propriedades e elementos
     * de tupla são recusados: o interpretador devolve o valor sem alterá-los.
     */
    private async emitirIncremento(expressao: Unario, tipoOperando: string): Promise<string> {
        const lexema = expressao.operador.lexema;
        if (expressao.operando instanceof AcessoIndiceVariavel) {
            return this.emitirIncrementoPorIndice(expressao, expressao.operando, tipoOperando);
        }

        if (!(expressao.operando instanceof Variavel)) {
            throw new ErroCompilador(`Operador '${lexema}' suportado apenas em variáveis e elementos de vetor ou dicionário.`);
        }

        const nome = expressao.operando.simbolo.lexema;
        const local = this.variaveis.get(nome);
        if (!local) throw new ErroCompilador(`Variável '${nome}' não declarada.`, expressao.linha);
        this.verificarAtribuivel(nome, local, expressao.linha);
        if (!this.tipoEhNumerico(tipoOperando)) {
            throw new ErroCompilador(`Operador '${lexema}' requer variável numérica, mas '${nome}' é '${tipoOperando}'.`, expressao.linha);
        }

        const posFixo = (expressao as any).incidenciaOperador === 'DEPOIS';
        this.emitirCarregamentoVariavel(local);
        if (posFixo) this.instrucoes.push('dup');
        this.instrucoes.push(tipoOperando === 'numero' ? 'ldc.r8 1.0' : 'ldc.i4.1');
        this.instrucoes.push(expressao.operador.tipo === 'INCREMENTAR' ? 'add' : 'sub');
        if (!posFixo) this.instrucoes.push('dup');
        this.emitirArmazenamentoVariavel(local);
        if (local.presenca) {
            this.instrucoes.push('ldc.i4.1');
            this.emitirArmazenamentoVariavel(local.presenca);
        }

        return tipoOperando;
    }

    /**
     * `v[i]++`, `--d[c]` etc. A coleção e o índice (ou a chave, já convertida para texto)
     * são avaliados uma vez só e guardados em temporários; o interpretador os avalia duas
     * vezes (ver `desdobrarAtribuicao`). Chave ausente de dicionário conta como zero.
     */
    private async emitirIncrementoPorIndice(expressao: Unario, alvo: AcessoIndiceVariavel, tipoElemento: string): Promise<string> {
        const lexema = expressao.operador.lexema;
        const tipoColecao = this.resolverTipoConstruto(alvo.entidadeChamada);
        const ehVetor = this.tipoEhVetor(tipoColecao);
        if (!ehVetor && !this.tipoEhDicionario(tipoColecao)) {
            throw new ErroCompilador(`Operador '${lexema}' suportado apenas em variáveis e elementos de vetor ou dicionário.`);
        }
        if (!this.tipoEhNumerico(tipoElemento)) {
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
            const tipoChave = this.resolverTipoIndiceDicionario(alvo.indice, this.obterTiposDicionario(tipoColecao).chave);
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
            // `TryGetValue` deixa o valor padrão (zero) no temporário quando a chave falta.
            this.emitirCarregamentoVariavel(colecao);
            this.emitirCarregamentoVariavel(indice);
            this.instrucoes.push(`ldloca ${resultado.indice}`);
            this.instrucoes.push(`callvirt instance bool ${tipoCil}::TryGetValue(!0, !1&)`, 'pop');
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

    /**
     * O parser representa `a op= b` como `Atribuir` cujo valor é um `Binario` com o
     * operador composto (`MAIS_IGUAL` etc.) e o alvo lido à esquerda. Aqui a atribuição
     * vira a forma simples equivalente (`a = a op b`), compilada pelos visitantes de
     * atribuição de sempre: em variável (inclusive global e com local de presença), em
     * índice ou em propriedade. Como no interpretador, o alvo é avaliado duas vezes.
     * Devolve a própria expressão quando ela não é composta nem por índice.
     */
    private desdobrarAtribuicao(expressao: Atribuir): any {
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
        const atribuicaoValida =
            this.tipoAtribuivel(tipoValor, local.tipoDelegua);

        if (!atribuicaoValida) {
            throw new ErroCompilador(
                `Não pode atribuir valor do tipo '${tipoValor}' à variável '${expressao.alvo.simbolo.lexema}' do tipo '${local.tipoDelegua}'.`
            );
        }

        const opcional = local.presenca && await this.emitirLeituraOpcional(expressao.valor);
        if (opcional) {
            this.emitirArmazenamentoVariavel(local.presenca);
            this.emitirCarregamentoVariavel(opcional);
            if (local.tipoDelegua === 'numero' && tipoValor === 'inteiro') {
                this.instrucoes.push('conv.r8');
            }
        } else {
            await this.emitirConstrutoParaTipoEsperado(expressao.valor, local.tipoDelegua);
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

    private async emitirAtribuicaoPorIndice(expressao: AtribuicaoPorIndice): Promise<void> {
        const tipoObjeto = this.resolverTipoConstruto(expressao.objeto);
        if (this.tipoEhVetor(tipoObjeto)) {
            const tipoElemento = this.obterTipoElementoVetor(tipoObjeto);
            const tipoIndice = this.resolverTipoConstruto(expressao.indice);
            if (!this.tipoEhNumerico(tipoIndice) || tipoIndice === 'numero') {
                throw new ErroCompilador('Índice de vetor deve ser inteiro nesta fase do compilador.');
            }

            const tipoValor = this.resolverTipoParaDestino(expressao.valor, tipoElemento);
            const tipoCompativel =
                this.tipoAtribuivel(tipoValor, tipoElemento);
            if (!tipoCompativel) {
                throw new ErroCompilador(
                    `Não pode atribuir valor do tipo '${tipoValor}' a vetor de elementos '${tipoElemento}'.`
                );
            }

            // Como no interpretador, o vetor, o índice e o valor são avaliados antes de conferir
            // o índice; o índice igual ao tamanho acrescenta o valor ao fim do vetor.
            const tipoVetorCil = this.mapearTipoVetorCil(tipoElemento);
            const vetor = this.reservarLocalTemporario(tipoObjeto);
            const indice = this.reservarLocalTemporario('inteiro');
            const valor = this.reservarLocalTemporario(tipoElemento);
            const acrescentar = this.gerarRotulo();
            const fim = this.gerarRotulo();

            await expressao.objeto.aceitar(this as any);
            this.emitirArmazenamentoVariavel(vetor);
            await expressao.indice.aceitar(this as any);
            this.emitirArmazenamentoVariavel(indice);
            await this.emitirConstrutoParaTipoEsperado(expressao.valor, tipoElemento);
            this.emitirArmazenamentoVariavel(valor);
            this.emitirCarregamentoVariavel(vetor);
            this.emitirCarregamentoVariavel(indice);
            this.emitirNormalizacaoIndice(MENSAGEM_INDICE_VETOR, 1);
            this.emitirArmazenamentoVariavel(indice);

            this.emitirCarregamentoVariavel(indice);
            this.emitirCarregamentoVariavel(vetor);
            this.instrucoes.push(`callvirt instance int32 ${tipoVetorCil}::get_Count()`, `beq ${acrescentar}`);
            this.emitirCarregamentoVariavel(vetor);
            this.emitirCarregamentoVariavel(indice);
            this.emitirCarregamentoVariavel(valor);
            this.instrucoes.push(`callvirt instance void ${tipoVetorCil}::set_Item(int32, !0)`, `br ${fim}`);
            this.emitirRotulo(acrescentar);
            this.emitirCarregamentoVariavel(vetor);
            this.emitirCarregamentoVariavel(valor);
            this.instrucoes.push(`callvirt instance void ${tipoVetorCil}::Add(!0)`);
            this.emitirRotulo(fim);
            return;
        }

        if (this.tipoEhTupla(tipoObjeto)) {
            const tipoElemento = this.obterTipoElementoTupla(tipoObjeto);
            const tipoIndice = this.resolverTipoConstruto(expressao.indice);
            if (!this.tipoEhNumerico(tipoIndice) || tipoIndice === 'numero') {
                throw new ErroCompilador('Índice de tupla deve ser inteiro nesta fase do compilador.');
            }

            const tipoValor = this.resolverTipoParaDestino(expressao.valor, tipoElemento);
            const tipoCompativel =
                this.tipoAtribuivel(tipoValor, tipoElemento);
            if (!tipoCompativel) {
                throw new ErroCompilador(
                    `Não pode atribuir valor do tipo '${tipoValor}' a tupla de elementos '${tipoElemento}'.`
                );
            }

            const tipoElementoCil = this.mapearTipoElementoCil(tipoElemento);

            await expressao.objeto.aceitar(this as any);
            this.instrucoes.push('dup');
            await expressao.indice.aceitar(this as any);
            this.emitirNormalizacaoIndice(MENSAGEM_INDICE_TUPLA);
            await this.emitirConstrutoParaTipoEsperado(expressao.valor, tipoElemento);

            this.instrucoes.push(
                tipoElementoCil === 'int32' || tipoElementoCil === 'bool'
                    ? 'stelem.i4'
                    : tipoElementoCil === 'float64'
                      ? 'stelem.r8'
                      : tipoElementoCil === 'string'
                        ? 'stelem.ref'
                        : `stelem ${tipoElementoCil}`
            );
            return;
        }

        if (this.tipoEhDicionario(tipoObjeto)) {
            const tipos = this.obterTiposDicionario(tipoObjeto);
            const tipoIndice = this.resolverTipoIndiceDicionario(expressao.indice, tipos.chave);

            const tipoValor = this.resolverTipoParaDestino(expressao.valor, tipos.valor);
            const tipoCompativel =
                this.tipoAtribuivel(tipoValor, tipos.valor);
            if (!tipoCompativel) {
                throw new ErroCompilador(
                    `Não pode atribuir valor do tipo '${tipoValor}' a dicionário de valores '${tipos.valor}'.`
                );
            }

            const tipoDicionarioCil = this.mapearTipoCil(tipoObjeto);

            await expressao.objeto.aceitar(this as any);
            await this.emitirChaveDicionario(expressao.indice, tipoIndice);
            await this.emitirConstrutoParaTipoEsperado(expressao.valor, tipos.valor);

            this.instrucoes.push(`callvirt instance void ${tipoDicionarioCil}::set_Item(!0, !1)`);
            return;
        }

        throw new ErroCompilador('Atribuição por índice suportada apenas para vetores, tuplas e dicionários nesta fase do compilador.');
    }

    async visitarExpressaoDeChamada(expressao: Chamada): Promise<string> {
        if (expressao.entidadeChamada instanceof AcessoMetodo) {
            const tipoObjeto = this.resolverTipoConstruto(expressao.entidadeChamada.objeto);
            if (this.tipoEhVetor(tipoObjeto) && METODOS_VETOR.has(expressao.entidadeChamada.nomeMetodo)) {
                return this.emitirMetodoVetor(expressao.entidadeChamada.nomeMetodo, expressao.entidadeChamada.objeto, expressao, tipoObjeto);
            }

            switch (expressao.entidadeChamada.nomeMetodo) {
                case 'concatenar':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length < 1) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera ao menos 1 argumento.`);
                    }
                    if (expressao.argumentos.some((argumento: any) => this.resolverTipoConstruto(argumento) !== 'texto')) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumentos de texto.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    for (const argumento of expressao.argumentos) {
                        await this.emitirConstrutoParaTipoEsperado(argumento, 'texto');
                        this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string)');
                    }
                    return 'texto';
                case 'fatiar':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 ou 2 argumentos.`);
                    }
                    if (!this.tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[0])) || this.resolverTipoConstruto(expressao.argumentos[0]) === 'numero') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer índice inicial inteiro.`);
                    }
                    if (expressao.argumentos[1] && (!this.tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[1])) || this.resolverTipoConstruto(expressao.argumentos[1]) === 'numero')) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer índice final inteiro.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    await expressao.argumentos[0].aceitar(this as any);
                    if (expressao.argumentos[1]) {
                        const localInicio = this.reservarLocalTemporario('inteiro');
                        this.instrucoes.push('dup');
                        this.emitirArmazenamentoVariavel(localInicio);
                        await expressao.argumentos[1].aceitar(this as any);
                        this.emitirCarregamentoVariavel(localInicio);
                        this.instrucoes.push('sub');
                        this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
                    } else {
                        this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32)');
                    }
                    return 'texto';
                case 'subtexto':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 2) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 2 argumentos.`);
                    }
                    if (
                        !this.tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[0])) ||
                        this.resolverTipoConstruto(expressao.argumentos[0]) === 'numero' ||
                        !this.tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[1])) ||
                        this.resolverTipoConstruto(expressao.argumentos[1]) === 'numero'
                    ) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer índices inteiros.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    await expressao.argumentos[0].aceitar(this as any);
                    const localInicioSubtexto = this.reservarLocalTemporario('inteiro');
                    this.instrucoes.push('dup');
                    this.emitirArmazenamentoVariavel(localInicioSubtexto);
                    await expressao.argumentos[1].aceitar(this as any);
                    this.emitirCarregamentoVariavel(localInicioSubtexto);
                    this.instrucoes.push('sub');
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
                    return 'texto';
                case 'inverter':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 0) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    this.instrucoes.push('callvirt instance char[] [mscorlib]System.String::ToCharArray()');
                    this.instrucoes.push('dup');
                    this.instrucoes.push('call void [mscorlib]System.Array::Reverse(class [mscorlib]System.Array)');
                    this.instrucoes.push('newobj instance void [mscorlib]System.String::.ctor(char[])');
                    return 'texto';
                case 'aparar':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 0) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::Trim()');
                    return 'texto';
                case 'apararInicio':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 0) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::TrimStart()');
                    return 'texto';
                case 'apararFim':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 0) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::TrimEnd()');
                    return 'texto';
                case 'contem':
                case 'inclui':
                case 'tudoMaiusculo':
                case 'tudoMaiúsculo':
                case 'tudoMinusculo':
                case 'tudoMinúsculo':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (
                        (expressao.entidadeChamada.nomeMetodo === 'contem' || expressao.entidadeChamada.nomeMetodo === 'inclui') &&
                        expressao.argumentos.length !== 1
                    ) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 argumento.`);
                    }
                    if (
                        (expressao.entidadeChamada.nomeMetodo === 'contem' || expressao.entidadeChamada.nomeMetodo === 'inclui') &&
                        this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto'
                    ) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumento de texto.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    if (expressao.entidadeChamada.nomeMetodo === 'contem' || expressao.entidadeChamada.nomeMetodo === 'inclui') {
                        await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                        this.instrucoes.push('callvirt instance bool [mscorlib]System.String::Contains(string)');
                    } else {
                        this.instrucoes.push('dup');
                        if (expressao.entidadeChamada.nomeMetodo === 'tudoMaiusculo' || expressao.entidadeChamada.nomeMetodo === 'tudoMaiúsculo') {
                            this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToUpper()');
                        } else {
                            this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToLower()');
                        }
                        this.instrucoes.push('call bool [mscorlib]System.String::op_Equality(string, string)');
                    }
                    return 'logico';
                case 'encontrar':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 ou 2 argumentos.`);
                    }
                    if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer subtexto de tipo texto.`);
                    }
                    if (expressao.argumentos[1]) {
                        const tipoIndiceInicio = this.resolverTipoConstruto(expressao.argumentos[1]);
                        if (!this.tipoEhNumerico(tipoIndiceInicio) || tipoIndiceInicio === 'numero') {
                            throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer índice inicial inteiro.`);
                        }
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                    if (expressao.argumentos[1]) {
                        await expressao.argumentos[1].aceitar(this as any);
                        this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string, int32)');
                    } else {
                        this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string)');
                    }
                    return 'inteiro';
                case 'iniciaCom':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 1) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 argumento.`);
                    }
                    if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumento de texto.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                    this.instrucoes.push('callvirt instance bool [mscorlib]System.String::StartsWith(string)');
                    return 'logico';
                case 'terminaCom':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 1) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 argumento.`);
                    }
                    if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumento de texto.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                    this.instrucoes.push('callvirt instance bool [mscorlib]System.String::EndsWith(string)');
                    return 'logico';
                case 'maiusculo':
                case 'maiúsculo':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 0) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToUpper()');
                    return 'texto';
                case 'minusculo':
                case 'minúsculo':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 0) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToLower()');
                    return 'texto';
                case 'substituir':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 2) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 2 argumento(s).`);
                    }

                    if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto' || this.resolverTipoConstruto(expressao.argumentos[1]) !== 'texto') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumentos de texto.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                    await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[1], 'texto');
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::Replace(string, string)');
                    return 'texto';
                case 'divida':
                case 'dividir':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 ou 2 argumentos.`);
                    }

                    if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumento de texto.`);
                    }

                    if (expressao.argumentos[1]) {
                        const tipoLimite = this.resolverTipoConstruto(expressao.argumentos[1]);
                        if (!this.tipoEhNumerico(tipoLimite) || tipoLimite === 'numero') {
                            throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer limite inteiro quando informado.`);
                        }
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                    this.instrucoes.push('callvirt instance char[] [mscorlib]System.String::ToCharArray()');
                    if (expressao.argumentos[1]) {
                        await expressao.argumentos[1].aceitar(this as any);
                        this.instrucoes.push('callvirt instance string[] [mscorlib]System.String::Split(char[], int32)');
                    } else {
                        this.instrucoes.push('callvirt instance string[] [mscorlib]System.String::Split(char[])');
                    }
                    return 'texto()';
                case 'particao':
                case 'partição':
                    if (!this.tipoEhTexto(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }
                    if (expressao.argumentos.length !== 1) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 argumento.`);
                    }
                    if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumento de texto.`);
                    }

                    const localTextoParticao = this.reservarLocalTemporario('texto');
                    const localSeparadorParticao = this.reservarLocalTemporario('texto');
                    const localIndiceParticao = this.reservarLocalTemporario('inteiro');
                    const localResultadoParticao = this.reservarLocalTemporario('texto()');
                    const rotuloSeparadorEncontrado = this.gerarRotulo();
                    const rotuloFimParticao = this.gerarRotulo();

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    this.emitirArmazenamentoVariavel(localTextoParticao);
                    await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                    this.emitirArmazenamentoVariavel(localSeparadorParticao);

                    this.emitirCarregamentoVariavel(localTextoParticao);
                    this.emitirCarregamentoVariavel(localSeparadorParticao);
                    this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string)');
                    this.emitirArmazenamentoVariavel(localIndiceParticao);

                    this.instrucoes.push('ldc.i4.3');
                    this.instrucoes.push('newarr string');
                    this.emitirArmazenamentoVariavel(localResultadoParticao);

                    this.emitirCarregamentoVariavel(localIndiceParticao);
                    this.instrucoes.push('ldc.i4.m1');
                    this.instrucoes.push('ceq');
                    this.instrucoes.push(`brfalse ${rotuloSeparadorEncontrado}`);

                    this.emitirCarregamentoVariavel(localResultadoParticao);
                    this.instrucoes.push('ldc.i4.0');
                    this.emitirCarregamentoVariavel(localTextoParticao);
                    this.instrucoes.push('stelem.ref');
                    this.emitirCarregamentoVariavel(localResultadoParticao);
                    this.instrucoes.push('ldc.i4.1');
                    this.instrucoes.push('ldstr ""');
                    this.instrucoes.push('stelem.ref');
                    this.emitirCarregamentoVariavel(localResultadoParticao);
                    this.instrucoes.push('ldc.i4.2');
                    this.instrucoes.push('ldstr ""');
                    this.instrucoes.push('stelem.ref');
                    this.instrucoes.push(`br ${rotuloFimParticao}`);

                    this.emitirRotulo(rotuloSeparadorEncontrado);
                    this.emitirCarregamentoVariavel(localResultadoParticao);
                    this.instrucoes.push('ldc.i4.0');
                    this.emitirCarregamentoVariavel(localTextoParticao);
                    this.instrucoes.push('ldc.i4.0');
                    this.emitirCarregamentoVariavel(localIndiceParticao);
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
                    this.instrucoes.push('stelem.ref');
                    this.emitirCarregamentoVariavel(localResultadoParticao);
                    this.instrucoes.push('ldc.i4.1');
                    this.emitirCarregamentoVariavel(localSeparadorParticao);
                    this.instrucoes.push('stelem.ref');
                    this.emitirCarregamentoVariavel(localResultadoParticao);
                    this.instrucoes.push('ldc.i4.2');
                    this.emitirCarregamentoVariavel(localTextoParticao);
                    this.emitirCarregamentoVariavel(localIndiceParticao);
                    this.emitirCarregamentoVariavel(localSeparadorParticao);
                    this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::get_Length()');
                    this.instrucoes.push('add');
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32)');
                    this.instrucoes.push('stelem.ref');

                    this.emitirRotulo(rotuloFimParticao);
                    this.emitirCarregamentoVariavel(localResultadoParticao);
                    return 'texto()';
                case 'tamanho':
                    if (expressao.argumentos.length !== 0) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    this.emitirCarregamentoTamanhoColecao(tipoObjeto);
                    return 'inteiro';
                case 'chaves':
                    if (expressao.argumentos.length !== 0) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                    }
                    if (!this.tipoEhDicionario(tipoObjeto)) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    this.emitirConstrucaoListaDeChavesDicionario(tipoObjeto);
                    return this.mapearTipoColecaoChaves(tipoObjeto);
                case 'valores':
                    if (expressao.argumentos.length !== 0) {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                    }

                    await expressao.entidadeChamada.objeto.aceitar(this as any);
                    if (this.tipoEhVetor(tipoObjeto)) {
                        return tipoObjeto;
                    }
                    if (this.tipoEhDicionario(tipoObjeto)) {
                        this.emitirConstrucaoListaDeValoresDicionario(tipoObjeto);
                        return this.mapearTipoColecaoValores(tipoObjeto);
                    }
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
            }

            throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
        }

        if (expressao.entidadeChamada instanceof AcessoMetodoOuPropriedade) {
            const tipoObjeto = this.resolverTipoConstruto(expressao.entidadeChamada.objeto);
            const classe = this.classes.get(tipoObjeto);
            if (classe) {
                const localizacaoMetodo = this.localizarMetodoClasse(classe.nome, expressao.entidadeChamada.simbolo.lexema);
                const metodoClasse = localizacaoMetodo?.metodo;
                if (!metodoClasse || metodoClasse.eConstrutor) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não existe na classe '${classe.nome}'.`);
                }

                if (expressao.argumentos.length !== metodoClasse.parametros.length) {
                    throw new ErroCompilador(
                        `Método '${classe.nome}.${metodoClasse.nome}' espera ${metodoClasse.parametros.length} argumento(s), mas recebeu ${expressao.argumentos.length}.`
                    );
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                for (let indice = 0; indice < expressao.argumentos.length; indice++) {
                    const argumento = expressao.argumentos[indice];
                    const parametro = metodoClasse.parametros[indice];
                    const tipoArgumento = this.resolverTipoParaDestino(argumento, parametro.tipoDelegua);
                    const compativel =
                        this.tipoAtribuivel(tipoArgumento, parametro.tipoDelegua);
                    if (!compativel) {
                        throw new ErroCompilador(
                            `Argumento ${indice + 1} do método '${classe.nome}.${metodoClasse.nome}' deve ser '${parametro.tipoDelegua}', mas recebeu '${tipoArgumento}'.`
                        );
                    }

                    await this.emitirConstrutoParaTipoEsperado(argumento, parametro.tipoDelegua);
                }

                // Métodos de classe são virtuais. Pela `super`, a chamada precisa ser não
                // virtual: com `callvirt`, voltaria para a sobrescrita da classe derivada.
                const objeto: any = expressao.entidadeChamada.objeto;
                const viaSuper = objeto instanceof Super || (objeto instanceof Chamada && objeto.entidadeChamada instanceof Super);
                this.instrucoes.push(
                    `${viaSuper ? 'call' : 'callvirt'} instance ${metodoClasse.tipoRetornoCil} class ${localizacaoMetodo?.classeDona.nome || classe.nome}::${metodoClasse.nomeCil}(${metodoClasse.parametros
                        .map((parametro) => parametro.tipoCil)
                        .join(', ')})`
                );
                return metodoClasse.tipoRetornoDelegua;
            }

            if (this.tipoEhVetor(tipoObjeto) && METODOS_VETOR.has(expressao.entidadeChamada.simbolo.lexema)) {
                return this.emitirMetodoVetor(expressao.entidadeChamada.simbolo.lexema, expressao.entidadeChamada.objeto, expressao, tipoObjeto);
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'maiusculo' || expressao.entidadeChamada.simbolo.lexema === 'maiúsculo') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToUpper()');
                return 'texto';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'concatenar') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length < 1) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera ao menos 1 argumento.`);
                }
                if (expressao.argumentos.some((argumento: any) => this.resolverTipoConstruto(argumento) !== 'texto')) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumentos de texto.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                for (const argumento of expressao.argumentos) {
                    await this.emitirConstrutoParaTipoEsperado(argumento, 'texto');
                    this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string)');
                }
                return 'texto';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'fatiar') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 ou 2 argumentos.`);
                }
                if (!this.tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[0])) || this.resolverTipoConstruto(expressao.argumentos[0]) === 'numero') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer índice inicial inteiro.`);
                }
                if (expressao.argumentos[1] && (!this.tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[1])) || this.resolverTipoConstruto(expressao.argumentos[1]) === 'numero')) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer índice final inteiro.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await expressao.argumentos[0].aceitar(this as any);
                if (expressao.argumentos[1]) {
                    const localInicio = this.reservarLocalTemporario('inteiro');
                    this.instrucoes.push('dup');
                    this.emitirArmazenamentoVariavel(localInicio);
                    await expressao.argumentos[1].aceitar(this as any);
                    this.emitirCarregamentoVariavel(localInicio);
                    this.instrucoes.push('sub');
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
                } else {
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32)');
                }
                return 'texto';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'subtexto') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 2) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 2 argumentos.`);
                }
                if (
                    !this.tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[0])) ||
                    this.resolverTipoConstruto(expressao.argumentos[0]) === 'numero' ||
                    !this.tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[1])) ||
                    this.resolverTipoConstruto(expressao.argumentos[1]) === 'numero'
                ) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer índices inteiros.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await expressao.argumentos[0].aceitar(this as any);
                const localInicioSubtexto = this.reservarLocalTemporario('inteiro');
                this.instrucoes.push('dup');
                this.emitirArmazenamentoVariavel(localInicioSubtexto);
                await expressao.argumentos[1].aceitar(this as any);
                this.emitirCarregamentoVariavel(localInicioSubtexto);
                this.instrucoes.push('sub');
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
                return 'texto';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'inverter') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance char[] [mscorlib]System.String::ToCharArray()');
                this.instrucoes.push('dup');
                this.instrucoes.push('call void [mscorlib]System.Array::Reverse(class [mscorlib]System.Array)');
                this.instrucoes.push('newobj instance void [mscorlib]System.String::.ctor(char[])');
                return 'texto';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'aparar') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Trim()');
                return 'texto';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'apararInício') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::TrimStart()');
                return 'texto';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'apararInicio') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::TrimStart()');
                return 'texto';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'apararFim') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::TrimEnd()');
                return 'texto';
            }

            if (
                expressao.entidadeChamada.simbolo.lexema === 'contem' ||
                expressao.entidadeChamada.simbolo.lexema === 'inclui' ||
                expressao.entidadeChamada.simbolo.lexema === 'tudoMaiusculo' ||
                expressao.entidadeChamada.simbolo.lexema === 'tudoMaiúsculo' ||
                expressao.entidadeChamada.simbolo.lexema === 'tudoMinusculo' ||
                expressao.entidadeChamada.simbolo.lexema === 'tudoMinúsculo'
            ) {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (
                    (expressao.entidadeChamada.simbolo.lexema === 'contem' || expressao.entidadeChamada.simbolo.lexema === 'inclui') &&
                    expressao.argumentos.length !== 1
                ) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 argumento.`);
                }
                if (
                    (expressao.entidadeChamada.simbolo.lexema === 'contem' || expressao.entidadeChamada.simbolo.lexema === 'inclui') &&
                    this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto'
                ) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumento de texto.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                if (expressao.entidadeChamada.simbolo.lexema === 'contem' || expressao.entidadeChamada.simbolo.lexema === 'inclui') {
                    await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                    this.instrucoes.push('callvirt instance bool [mscorlib]System.String::Contains(string)');
                } else {
                    this.instrucoes.push('dup');
                    if (expressao.entidadeChamada.simbolo.lexema === 'tudoMaiusculo' || expressao.entidadeChamada.simbolo.lexema === 'tudoMaiúsculo') {
                        this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToUpper()');
                    } else {
                        this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToLower()');
                    }
                    this.instrucoes.push('call bool [mscorlib]System.String::op_Equality(string, string)');
                }
                return 'logico';
            }
            if (expressao.entidadeChamada.simbolo.lexema === 'particao' || expressao.entidadeChamada.simbolo.lexema === 'partição') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 1) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 argumento.`);
                }
                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumento de texto.`);
                }

                const localTextoParticao = this.reservarLocalTemporario('texto');
                const localSeparadorParticao = this.reservarLocalTemporario('texto');
                const localIndiceParticao = this.reservarLocalTemporario('inteiro');
                const localResultadoParticao = this.reservarLocalTemporario('texto()');
                const rotuloSeparadorEncontrado = this.gerarRotulo();
                const rotuloFimParticao = this.gerarRotulo();

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.emitirArmazenamentoVariavel(localTextoParticao);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                this.emitirArmazenamentoVariavel(localSeparadorParticao);

                this.emitirCarregamentoVariavel(localTextoParticao);
                this.emitirCarregamentoVariavel(localSeparadorParticao);
                this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string)');
                this.emitirArmazenamentoVariavel(localIndiceParticao);

                this.instrucoes.push('ldc.i4.3');
                this.instrucoes.push('newarr string');
                this.emitirArmazenamentoVariavel(localResultadoParticao);

                this.emitirCarregamentoVariavel(localIndiceParticao);
                this.instrucoes.push('ldc.i4.m1');
                this.instrucoes.push('ceq');
                this.instrucoes.push(`brfalse ${rotuloSeparadorEncontrado}`);

                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.0');
                this.emitirCarregamentoVariavel(localTextoParticao);
                this.instrucoes.push('stelem.ref');
                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.1');
                this.instrucoes.push('ldstr ""');
                this.instrucoes.push('stelem.ref');
                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.2');
                this.instrucoes.push('ldstr ""');
                this.instrucoes.push('stelem.ref');
                this.instrucoes.push(`br ${rotuloFimParticao}`);

                this.emitirRotulo(rotuloSeparadorEncontrado);
                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.0');
                this.emitirCarregamentoVariavel(localTextoParticao);
                this.instrucoes.push('ldc.i4.0');
                this.emitirCarregamentoVariavel(localIndiceParticao);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
                this.instrucoes.push('stelem.ref');
                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.1');
                this.emitirCarregamentoVariavel(localSeparadorParticao);
                this.instrucoes.push('stelem.ref');
                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.2');
                this.emitirCarregamentoVariavel(localTextoParticao);
                this.emitirCarregamentoVariavel(localIndiceParticao);
                this.emitirCarregamentoVariavel(localSeparadorParticao);
                this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::get_Length()');
                this.instrucoes.push('add');
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32)');
                this.instrucoes.push('stelem.ref');

                this.emitirRotulo(rotuloFimParticao);
                this.emitirCarregamentoVariavel(localResultadoParticao);
                return 'texto()';
            }


            if (expressao.entidadeChamada.simbolo.lexema === 'encontrar') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 ou 2 argumentos.`);
                }
                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer subtexto de tipo texto.`);
                }
                if (expressao.argumentos[1]) {
                    const tipoIndiceInicio = this.resolverTipoConstruto(expressao.argumentos[1]);
                    if (!this.tipoEhNumerico(tipoIndiceInicio) || tipoIndiceInicio === 'numero') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer índice inicial inteiro.`);
                    }
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                if (expressao.argumentos[1]) {
                    await expressao.argumentos[1].aceitar(this as any);
                    this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string, int32)');
                } else {
                    this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string)');
                }
                return 'inteiro';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'iniciaCom') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 1) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 argumento.`);
                }
                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumento de texto.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                this.instrucoes.push('callvirt instance bool [mscorlib]System.String::StartsWith(string)');
                return 'logico';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'terminaCom') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 1) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 argumento.`);
                }
                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumento de texto.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                this.instrucoes.push('callvirt instance bool [mscorlib]System.String::EndsWith(string)');
                return 'logico';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'minusculo') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToLower()');
                return 'texto';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'substituir') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 2) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 2 argumento(s).`);
                }
                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto' || this.resolverTipoConstruto(expressao.argumentos[1]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumentos de texto.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[1], 'texto');
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Replace(string, string)');
                return 'texto';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'divida' || expressao.entidadeChamada.simbolo.lexema === 'dividir') {
                if (!this.tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 ou 2 argumentos.`);
                }
                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumento de texto.`);
                }

                if (expressao.argumentos[1]) {
                    const tipoLimite = this.resolverTipoConstruto(expressao.argumentos[1]);
                    if (!this.tipoEhNumerico(tipoLimite) || tipoLimite === 'numero') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer limite inteiro quando informado.`);
                    }
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                this.instrucoes.push('callvirt instance char[] [mscorlib]System.String::ToCharArray()');
                if (expressao.argumentos[1]) {
                    await expressao.argumentos[1].aceitar(this as any);
                    this.instrucoes.push('callvirt instance string[] [mscorlib]System.String::Split(char[], int32)');
                } else {
                    this.instrucoes.push('callvirt instance string[] [mscorlib]System.String::Split(char[])');
                }
                return 'texto()';
            }

            if (expressao.argumentos.length !== 0) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'tamanho') {
                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.emitirCarregamentoTamanhoColecao(tipoObjeto);
                return 'inteiro';
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'chaves') {
                if (!this.tipoEhDicionario(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.emitirConstrucaoListaDeChavesDicionario(tipoObjeto);
                return this.mapearTipoColecaoChaves(tipoObjeto);
            }

            if (expressao.entidadeChamada.simbolo.lexema === 'valores') {
                await expressao.entidadeChamada.objeto.aceitar(this as any);
                if (this.tipoEhVetor(tipoObjeto)) {
                    return tipoObjeto;
                }
                if (this.tipoEhDicionario(tipoObjeto)) {
                    this.emitirConstrucaoListaDeValoresDicionario(tipoObjeto);
                    return this.mapearTipoColecaoValores(tipoObjeto);
                }

                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }

            throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
        }

        if (!(expressao.entidadeChamada instanceof Variavel)) {
            if (expressao.entidadeChamada instanceof Super) {
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador("'super()' não aceita argumentos nesta fase do compilador.");
                }

                const tipoSuper = this.resolverTipoConstruto(expressao.entidadeChamada);
                this.instrucoes.push('ldarg 0');
                return tipoSuper;
            }

            throw new ErroCompilador('Chamada suportada apenas para funções nomeadas nesta fase do compilador.');
        }

        const classe = this.classes.get(expressao.entidadeChamada.simbolo.lexema);
        if (classe) {
            const construtor = classe.metodos.get('construtor');
            const parametros = construtor?.parametros || [];
            if (expressao.argumentos.length !== parametros.length) {
                throw new ErroCompilador(
                    `Construtor '${classe.nome}' espera ${parametros.length} argumento(s), mas recebeu ${expressao.argumentos.length}.`
                );
            }

            for (let indice = 0; indice < expressao.argumentos.length; indice++) {
                const argumento = expressao.argumentos[indice];
                const parametro = parametros[indice];
                const tipoArgumento = this.resolverTipoParaDestino(argumento, parametro.tipoDelegua);
                const compativel =
                    this.tipoAtribuivel(tipoArgumento, parametro.tipoDelegua);
                if (!compativel) {
                    throw new ErroCompilador(
                        `Argumento ${indice + 1} do construtor '${classe.nome}' deve ser '${parametro.tipoDelegua}', mas recebeu '${tipoArgumento}'.`
                    );
                }

                await this.emitirConstrutoParaTipoEsperado(argumento, parametro.tipoDelegua);
            }

            this.instrucoes.push(
                `newobj instance void class ${classe.nome}::.ctor(${parametros.map((parametro) => parametro.tipoCil).join(', ')})`
            );
            return classe.nome;
        }

        const nomeChamado = expressao.entidadeChamada.simbolo.lexema;
        if (!this.funcoes.has(nomeChamado) && CONVERSOES[nomeChamado]) {
            return this.emitirConversao(nomeChamado, expressao);
        }

        const funcao = this.funcoes.get(nomeChamado);
        if (!funcao) {
            throw new ErroCompilador(`Função '${nomeChamado}' não declarada.`);
        }

        if (expressao.argumentos.length !== funcao.parametros.length) {
            throw new ErroCompilador(
                `Função '${funcao.nome}' espera ${funcao.parametros.length} argumento(s), mas recebeu ${expressao.argumentos.length}.`
            );
        }

        for (let indice = 0; indice < expressao.argumentos.length; indice++) {
            const argumento = expressao.argumentos[indice];
            const parametro = funcao.parametros[indice];
            const tipoArgumento = this.resolverTipoParaDestino(argumento, parametro.tipoDelegua);
            const tipoCompativel =
                this.tipoAtribuivel(tipoArgumento, parametro.tipoDelegua);

            if (!tipoCompativel) {
                throw new ErroCompilador(
                    `Argumento ${indice + 1} da função '${funcao.nome}' deve ser '${parametro.tipoDelegua}', mas recebeu '${tipoArgumento}'.`
                );
            }

            await this.emitirConstrutoParaTipoEsperado(argumento, parametro.tipoDelegua);
        }

        this.instrucoes.push(
            `call ${funcao.tipoRetornoCil} ${funcao.nomeCil}(${funcao.parametros.map((p) => p.tipoCil).join(', ')})`
        );
        return funcao.tipoRetornoDelegua;
    }

    // Comentários não geram código. Os que ficam dentro de literais de vetor e de
    // dicionário o parser já descarta de `elementos`, `chaves` e `valores`.
    async visitarDeclaracaoComentario(): Promise<any> {}

    private resolverTipoMetodoVetor(nome: string, tipoVetor: string): string {
        switch (nome) {
            case 'inclui':
                return 'logico';
            case 'juntar':
                return 'texto';
            case 'removerUltimo':
            case 'removerÚltimo':
                return this.obterTipoElementoVetor(tipoVetor);
            default:
                // `adicionar` e `ordenar` devolvem o próprio vetor.
                return tipoVetor;
        }
    }

    /**
     * Métodos de vetor, como no interpretador: `adicionar(x)` e `ordenar()` alteram o
     * vetor e o devolvem; `inclui(x)` compara por igualdade; `juntar(separador = ",")`
     * converte os elementos como o `Array.join` do JavaScript; `removerUltimo()` remove
     * e devolve o último elemento. `ordenar()` compara textos por unidade UTF-16, como o
     * `sort()` do JavaScript.
     */
    private async emitirMetodoVetor(nome: string, objeto: any, expressao: Chamada, tipoVetor: string): Promise<string> {
        const tipoElemento = this.obterTipoElementoVetor(tipoVetor);
        const tipoLista = this.mapearTipoCil(tipoVetor);
        const argumentos = expressao.argumentos;
        const exigirArgumentos = (minimo: number, maximo: number) => {
            if (argumentos.length < minimo || argumentos.length > maximo) {
                const esperado = minimo === maximo ? `${minimo} argumento(s)` : `de ${minimo} a ${maximo} argumento(s)`;
                throw new ErroCompilador(`Método '${nome}' espera ${esperado}, mas recebeu ${argumentos.length}.`, expressao.linha);
            }
        };
        const exigirElementoPrimitivo = () => {
            if (!this.tipoEhPrimitivoSuportado(tipoElemento)) {
                throw new ErroCompilador(
                    `Método '${nome}' suportado apenas em vetores de tipos primitivos nesta fase do compilador, mas recebeu '${tipoVetor}'.`,
                    expressao.linha
                );
            }
        };

        switch (nome) {
            case 'adicionar':
            case 'inclui': {
                exigirArgumentos(1, 1);
                const tipoArgumento = this.resolverTipoParaDestino(argumentos[0], tipoElemento);
                if (!this.tipoAtribuivel(tipoArgumento, tipoElemento)) {
                    throw new ErroCompilador(`Método '${nome}' requer '${tipoElemento}', mas recebeu '${tipoArgumento}'.`, expressao.linha);
                }

                await objeto.aceitar(this as any);
                if (nome === 'adicionar') this.instrucoes.push('dup');
                await this.emitirConstrutoParaTipoEsperado(argumentos[0], tipoElemento);
                this.instrucoes.push(
                    nome === 'adicionar'
                        ? `callvirt instance void ${tipoLista}::Add(!0)`
                        : `callvirt instance bool ${tipoLista}::Contains(!0)`
                );
                return this.resolverTipoMetodoVetor(nome, tipoVetor);
            }
            case 'ordenar':
                if (argumentos.length > 0) {
                    throw new ErroCompilador("'ordenar' com função de comparação ainda não é suportado.", expressao.linha);
                }
                exigirElementoPrimitivo();

                await objeto.aceitar(this as any);
                this.instrucoes.push('dup');
                if (tipoElemento === 'texto') {
                    this.instrucoes.push('call class [mscorlib]System.StringComparer [mscorlib]System.StringComparer::get_Ordinal()');
                    this.instrucoes.push(`callvirt instance void ${tipoLista}::Sort(class [mscorlib]System.Collections.Generic.IComparer\`1<!0>)`);
                } else {
                    this.instrucoes.push(`callvirt instance void ${tipoLista}::Sort()`);
                }
                return tipoVetor;
            case 'juntar': {
                exigirArgumentos(0, 1);
                exigirElementoPrimitivo();
                if (argumentos[0] && this.resolverTipoConstruto(argumentos[0]) !== 'texto') {
                    throw new ErroCompilador("Método 'juntar' requer separador de texto.", expressao.linha);
                }

                const lista = this.reservarLocalTemporario(tipoVetor);
                const textos = this.reservarLocalTemporario('texto()');
                const indice = this.reservarLocalTemporario('inteiro');
                const corpo = this.gerarRotulo();
                const teste = this.gerarRotulo();

                await objeto.aceitar(this as any);
                this.emitirArmazenamentoVariavel(lista);
                this.emitirCarregamentoVariavel(lista);
                this.instrucoes.push(`callvirt instance int32 ${tipoLista}::get_Count()`, 'newarr string');
                this.emitirArmazenamentoVariavel(textos);
                this.instrucoes.push('ldc.i4.0');
                this.emitirArmazenamentoVariavel(indice);
                this.instrucoes.push(`br ${teste}`);

                this.emitirRotulo(corpo);
                this.emitirCarregamentoVariavel(textos);
                this.emitirCarregamentoVariavel(indice);
                this.emitirCarregamentoVariavel(lista);
                this.emitirCarregamentoVariavel(indice);
                this.instrucoes.push(`callvirt instance !0 ${tipoLista}::get_Item(int32)`);
                this.emitirConversaoParaTextoComoJavaScript(tipoElemento);
                this.instrucoes.push('stelem.ref');
                this.emitirCarregamentoVariavel(indice);
                this.instrucoes.push('ldc.i4.1', 'add');
                this.emitirArmazenamentoVariavel(indice);

                this.emitirRotulo(teste);
                this.emitirCarregamentoVariavel(indice);
                this.emitirCarregamentoVariavel(textos);
                this.instrucoes.push('ldlen', 'conv.i4', `blt ${corpo}`);

                if (argumentos[0]) {
                    await argumentos[0].aceitar(this as any);
                } else {
                    this.instrucoes.push('ldstr ","');
                }
                this.emitirCarregamentoVariavel(textos);
                this.instrucoes.push('call string [mscorlib]System.String::Join(string, string[])');
                return 'texto';
            }
            case 'removerUltimo':
            case 'removerÚltimo': {
                exigirArgumentos(0, 0);
                const lista = this.reservarLocalTemporario(tipoVetor);
                await objeto.aceitar(this as any);
                this.emitirArmazenamentoVariavel(lista);
                for (const metodo of [`callvirt instance !0 ${tipoLista}::get_Item(int32)`, `callvirt instance void ${tipoLista}::RemoveAt(int32)`]) {
                    this.emitirCarregamentoVariavel(lista);
                    this.emitirCarregamentoVariavel(lista);
                    this.instrucoes.push(`callvirt instance int32 ${tipoLista}::get_Count()`, 'ldc.i4.1', 'sub', metodo);
                }
                return tipoElemento;
            }
            default:
                throw new ErroCompilador(`Método '${nome}' não implementado para '${tipoVetor}'.`, expressao.linha);
        }
    }

    /**
     * `texto(x)`, `inteiro(x)` e `numero(x)` (ou `número(x)`) sobre valores primitivos.
     * `texto` escreve como o interpretador, que usa `${x}` do JavaScript: lógicos viram
     * `true`/`false`. `inteiro` trunca em direção a zero, como `parseInt`, e lança
     * `OverflowException` fora da faixa de `int32`. De texto, os dois leem o número com
     * ponto decimal na cultura invariante; texto malformado lança `FormatException`.
     */
    private async emitirConversao(nome: string, expressao: Chamada): Promise<string> {
        const tipoDestino = CONVERSOES[nome];
        if (expressao.argumentos.length !== 1) {
            throw new ErroCompilador(`Função '${nome}' espera 1 argumento.`, expressao.linha);
        }

        const argumento = expressao.argumentos[0];
        const tipoOrigem = this.resolverTipoConstruto(argumento);
        const conversivel = tipoDestino === 'texto'
            ? this.tipoEhPrimitivoSuportado(tipoOrigem)
            : this.tipoEhNumerico(tipoOrigem) || tipoOrigem === 'texto';
        if (!conversivel) {
            throw new ErroCompilador(`Não é possível converter '${tipoOrigem}' com '${nome}()'.`, expressao.linha);
        }

        await argumento.aceitar(this as any);
        if (tipoDestino === 'texto') {
            this.emitirConversaoParaTextoComoJavaScript(tipoOrigem);
            return 'texto';
        }

        if (tipoOrigem === 'texto') {
            this.instrucoes.push(`ldc.i4 ${ESTILO_NUMERO_CONVERSAO}`);
            this.instrucoes.push('call class [mscorlib]System.Globalization.CultureInfo [mscorlib]System.Globalization.CultureInfo::get_InvariantCulture()');
            this.instrucoes.push('call float64 [mscorlib]System.Double::Parse(string, valuetype [mscorlib]System.Globalization.NumberStyles, class [mscorlib]System.IFormatProvider)');
        }

        const tipoNumerico = tipoOrigem === 'texto' ? 'numero' : tipoOrigem;
        if (tipoDestino === 'inteiro' && tipoNumerico === 'numero') {
            this.instrucoes.push('conv.ovf.i4');
        } else if (tipoDestino === 'numero' && tipoNumerico === 'inteiro') {
            this.instrucoes.push('conv.r8');
        }

        return tipoDestino;
    }

    // Como `emitirConversaoParaTexto`, mas com lógicos em `true`/`false`, que é o que o
    // JavaScript produz em `${x}` e em `Array.join` (usados por `texto()` e `juntar()`).
    private emitirConversaoParaTextoComoJavaScript(tipo: string): void {
        if (tipo !== 'logico') {
            this.emitirConversaoParaTexto(tipo);
            return;
        }

        const falso = this.gerarRotulo();
        const fim = this.gerarRotulo();
        this.instrucoes.push(`brfalse ${falso}`, 'ldstr "true"', `br ${fim}`);
        this.emitirRotulo(falso);
        this.instrucoes.push('ldstr "false"');
        this.emitirRotulo(fim);
    }

    async visitarDeclaracaoDeExpressao(declaracao: Expressao): Promise<any> {
        await this.emitirConstrutoComoDeclaracao(declaracao.expressao);
    }

    /**
     * Emite um construto cujo valor é descartado: uma declaração de expressão ou o
     * incremento do `para`. Atribuições são emitidas sem deixar o valor na pilha; os
     * demais construtos que deixam valor ganham um `pop`.
     */
    private async emitirConstrutoComoDeclaracao(construto: any): Promise<void> {
        if (construto instanceof Atribuir || construto instanceof AtribuicaoPorIndice || construto instanceof DefinirValor) {
            await this.emitirAtribuicao(construto, false);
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
     * devolve em `var y = x = 1`. Atribuição por índice não devolve valor: o interpretador
     * dá `nulo` nesse caso.
     */
    private async emitirAtribuicao(
        expressao: Atribuir | AtribuicaoPorIndice | DefinirValor,
        deixarValor: boolean
    ): Promise<string | undefined> {
        if (expressao instanceof Atribuir) {
            const desdobrada = this.desdobrarAtribuicao(expressao);
            if (desdobrada !== expressao) {
                return this.emitirAtribuicao(desdobrada, deixarValor);
            }
            return this.emitirAtribuicaoVariavel(expressao, deixarValor);
        }

        if (expressao instanceof DefinirValor) {
            return this.emitirDefinirValor(expressao, deixarValor);
        }

        if (deixarValor) {
            throw new ErroCompilador(ERRO_ATRIBUICAO_POR_INDICE_COMO_VALOR, expressao.linha);
        }
        await this.emitirAtribuicaoPorIndice(expressao);
        return undefined;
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

        if (
            expressao.simbolo.lexema === 'tamanho' &&
            (this.tipoEhTexto(tipoObjeto) || this.tipoEhVetor(tipoObjeto) || this.tipoEhDicionario(tipoObjeto) || this.tipoEhTupla(tipoObjeto))
        ) {
            await expressao.objeto.aceitar(this as any);
            this.emitirCarregamentoTamanhoColecao(tipoObjeto);
            return 'inteiro';
        }

        if (expressao.simbolo.lexema === 'chaves') {
            await expressao.objeto.aceitar(this as any);
            if (!this.tipoEhDicionario(tipoObjeto)) {
                throw new ErroCompilador(`Acesso '${expressao.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }

            this.emitirConstrucaoListaDeChavesDicionario(tipoObjeto);
            return this.mapearTipoColecaoChaves(tipoObjeto);
        }

        if (expressao.simbolo.lexema === 'valores') {
            await expressao.objeto.aceitar(this as any);
            if (this.tipoEhVetor(tipoObjeto)) {
                return tipoObjeto;
            }
            if (this.tipoEhDicionario(tipoObjeto)) {
                this.emitirConstrucaoListaDeValoresDicionario(tipoObjeto);
                return this.mapearTipoColecaoValores(tipoObjeto);
            }
            throw new ErroCompilador(`Acesso '${expressao.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
        }

        throw new ErroCompilador(`Acesso '${expressao.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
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
            campo = {
                nome: nomeCampo,
                tipoDelegua: tipoValor,
                tipoCil: this.mapearTipoCil(tipoValor),
            };
            classe.campos.set(nomeCampo, campo);
        }

        const compativel =
            this.tipoAtribuivel(tipoValor, campo.tipoDelegua);
        if (!compativel) {
            throw new ErroCompilador(
                `Propriedade '${classe.nome}.${nomeCampo}' é '${campo.tipoDelegua}', mas recebeu '${tipoValor}'.`
            );
        }

        await expressao.objeto.aceitar(this as any);
        await this.emitirConstrutoParaTipoEsperado(expressao.valor, campo.tipoDelegua);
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

    async visitarExpressaoBloco(declaracao: Bloco): Promise<any> {
        await this.emitirDeclaracoesEmNovoEscopo(declaracao.declaracoes);
    }

    private declararLocal(nome: string, local: VariavelLocal): void {
        this.locaisDeclarados.push(local);
        this.variaveis.set(nome, local);
    }

    /**
     * Compila declarações num escopo próprio, como o interpretador faz com blocos, casos
     * de `escolha` e os blocos de `tente`. Uma `var` interna sombreia a externa até o fim
     * do escopo; atribuições a variáveis externas continuam usando o local de fora.
     */
    private async emitirDeclaracoesEmNovoEscopo(declaracoes: Declaracao[]): Promise<void> {
        const escopoAnterior = this.variaveis;
        this.variaveis = new Map(escopoAnterior);
        try {
            for (const item of declaracoes) {
                await item.aceitar(this as any);
            }
        } finally {
            this.variaveis = escopoAnterior;
        }
    }

    async visitarDeclaracaoSe(declaracao: Se): Promise<any> {
        const rotuloFim = this.gerarRotulo();
        const caminhosSeSenao = declaracao.caminhosSeSenao || [];
        let rotuloProximoCaminho = this.gerarRotulo();

        await this.emitirSaltoCondicional(declaracao.condicao, rotuloProximoCaminho, false);
        await declaracao.caminhoEntao.aceitar(this as any);
        this.instrucoes.push(`br ${rotuloFim}`);

        this.emitirRotulo(rotuloProximoCaminho);

        for (let indice = 0; indice < caminhosSeSenao.length; indice++) {
            const caminho = caminhosSeSenao[indice];
            const rotuloFalha = this.gerarRotulo();

            await this.emitirSaltoCondicional(caminho.condicao, rotuloFalha, false);
            await caminho.caminho.aceitar(this as any);
            this.instrucoes.push(`br ${rotuloFim}`);
            this.emitirRotulo(rotuloFalha);
        }

        if (declaracao.caminhoSenao) {
            await declaracao.caminhoSenao.aceitar(this as any);
        }

        this.emitirRotulo(rotuloFim);
    }

    async visitarDeclaracaoEscolha(declaracao: Escolha): Promise<any> {
        const tipoEscolha = this.resolverTipoConstruto(declaracao.identificadorOuLiteral);
        if (!['inteiro', 'numero', 'texto', 'logico'].includes(tipoEscolha)) {
            throw new ErroCompilador(`Tipo '${tipoEscolha}' não suportado em 'escolha'.`);
        }

        const localEscolha = this.reservarLocalTemporario(tipoEscolha);
        await declaracao.identificadorOuLiteral.aceitar(this as any);
        this.emitirArmazenamentoVariavel(localEscolha);

        const rotuloFim = this.gerarRotulo();

        for (const caminho of declaracao.caminhos) {
            const rotuloExecutar = this.gerarRotulo();
            const rotuloProximoCaminho = this.gerarRotulo();

            for (const condicao of caminho.condicoes) {
                await this.emitirComparacaoIgualdadeComLocal(localEscolha, condicao);
                this.instrucoes.push(`brtrue ${rotuloExecutar}`);
            }

            this.instrucoes.push(`br ${rotuloProximoCaminho}`);
            this.emitirRotulo(rotuloExecutar);

            await this.emitirDeclaracoesEmNovoEscopo(caminho.declaracoes);

            this.instrucoes.push(`br ${rotuloFim}`);
            this.emitirRotulo(rotuloProximoCaminho);
        }

        if (declaracao.caminhoPadrao?.declaracoes) {
            await this.emitirDeclaracoesEmNovoEscopo(declaracao.caminhoPadrao.declaracoes);
        }

        this.emitirRotulo(rotuloFim);
    }

    /**
     * Métodos de classe são virtuais, para que uma instância de subclasse guardada como
     * a classe base execute a sobrescrita, como no interpretador. Um método novo abre
     * uma entrada na tabela virtual (`newslot`); uma sobrescrita reaproveita a da base,
     * o que exige a mesma assinatura no CIL.
     */
    private resolverModificadoresVirtuais(metodo: MetodoClasseCompilado): string {
        const classe = this.classeAtual;
        const metodoBase = classe.superClasseNome
            ? this.localizarMetodoClasse(classe.superClasseNome, metodo.nome)
            : null;
        if (!metodoBase) {
            return 'newslot virtual';
        }

        const assinatura = (alvo: MetodoClasseCompilado) =>
            `${alvo.tipoRetornoCil}(${alvo.parametros.map((parametro) => parametro.tipoCil).join(', ')})`;
        if (assinatura(metodo) !== assinatura(metodoBase.metodo)) {
            throw new ErroCompilador(
                `Método '${classe.nome}.${metodo.nome}' sobrescreve '${metodoBase.classeDona.nome}.${metodo.nome}' com outra assinatura, o que ainda não é suportado.`
            );
        }

        return 'virtual';
    }

    private async compilarMetodoClasse(declaracaoMetodo: FuncaoDeclaracao): Promise<string> {
        if (!this.classeAtual) {
            throw new ErroCompilador('Contexto de classe ausente durante compilação de método.');
        }

        const metodoClasse = this.classeAtual.metodos.get(declaracaoMetodo.simbolo.lexema);
        if (!metodoClasse) {
            throw new ErroCompilador(`Método '${declaracaoMetodo.simbolo.lexema}' não registrado na classe '${this.classeAtual.nome}'.`);
        }

        const modificadoresVirtuais = metodoClasse.eConstrutor ? '' : this.resolverModificadoresVirtuais(metodoClasse);

        const estadoAnterior = this.capturarEstadoCompilacao();
        this.instrucoes = [];
        this.variaveis = new Map(this.globais);
        this.locaisDeclarados = [];
        this.locaisTemporarios = [];
        this.proximoIndiceLocal = 0;
        this.pilhaRotulosLoop = [];
        this.funcaoAtual = null;
        this.metodoClasseAtual = metodoClasse;

        try {
            for (let indice = 0; indice < metodoClasse.parametros.length; indice++) {
                const parametro = metodoClasse.parametros[indice];
                this.variaveis.set(parametro.nome, {
                    indice: indice + 1,
                    tipoCil: parametro.tipoCil,
                    tipoDelegua: parametro.tipoDelegua,
                    armazenamento: 'argumento',
                });
            }

            if (metodoClasse.eConstrutor) {
                this.instrucoes.push('ldarg 0');
                if (this.classeAtual.superClasseNome) {
                    const construtorBase = this.classes.get(this.classeAtual.superClasseNome)?.metodos.get('construtor');
                    if (!construtorBase) {
                        throw new ErroCompilador(`Classe base '${this.classeAtual.superClasseNome}' não possui construtor acessível.`);
                    }

                    if (construtorBase.parametros.length !== 0) {
                        throw new ErroCompilador(
                            `Construtor da classe base '${this.classeAtual.superClasseNome}' deve ser sem parâmetros para herança nesta fase do compilador.`
                        );
                    }

                    this.instrucoes.push(`call instance void class ${this.classeAtual.superClasseNome}::.ctor()`);
                } else {
                    this.instrucoes.push('call instance void [mscorlib]System.Object::.ctor()');
                }
            }

            for (const item of declaracaoMetodo.funcao.corpo) {
                await item.aceitar(this as any);
            }

            this.emitirFimDeCorpo(`${this.classeAtual.nome}.${metodoClasse.nome}`, metodoClasse.tipoRetornoDelegua);

            const locaisOrdenados = [...this.locaisDeclarados, ...this.locaisTemporarios].sort((a, b) => a.indice - b.indice);
            const linhaLocais = locaisOrdenados.length
                ? `    .locals init (${locaisOrdenados.map((local) => `${local.tipoCil} V_${local.indice}`).join(', ')})\n`
                : '';
            const corpo = this.instrucoes.map((instrucao) => `    ${instrucao}`).join('\n');
            const cabecalhoMetodo = metodoClasse.eConstrutor
                ? `.method public hidebysig specialname rtspecialname instance void ${metodoClasse.nomeCil}(${metodoClasse.parametros
                      .map((parametro) => `${parametro.tipoCil} ${parametro.nome}`)
                      .join(', ')}) cil managed`
                : `.method public hidebysig ${modificadoresVirtuais} instance ${metodoClasse.tipoRetornoCil} ${metodoClasse.nomeCil}(${metodoClasse.parametros
                      .map((parametro) => `${parametro.tipoCil} ${parametro.nome}`)
                      .join(', ')}) cil managed`;

            return (
                `${cabecalhoMetodo}\n` +
                `  {\n` +
                `    .maxstack ${this.calcularLimitePilha()}\n` +
                linhaLocais +
                (corpo ? corpo + '\n' : '') +
                `  }`
            );
        } finally {
            this.restaurarEstadoCompilacao(estadoAnterior);
            this.metodoClasseAtual = null;
        }
    }

    async visitarDeclaracaoClasse(declaracao: Classe): Promise<any> {
        const classe = this.classes.get(declaracao.simbolo.lexema);
        if (!classe) {
            throw new ErroCompilador(`Classe '${declaracao.simbolo.lexema}' não registrada.`);
        }

        if (classe.superClasseNome && !this.classes.has(classe.superClasseNome)) {
            throw new ErroCompilador(`Classe base '${classe.superClasseNome}' não declarada para '${classe.nome}'.`);
        }

        const estadoAnterior = this.capturarEstadoCompilacao();
        this.classeAtual = classe;
        this.funcaoAtual = null;

        try {
            const metodosOrdenados = [...declaracao.metodos].sort((a, b) => {
                if (a.simbolo.lexema === 'construtor') return -1;
                if (b.simbolo.lexema === 'construtor') return 1;
                return 0;
            });

            const metodosCompilados: string[] = [];
            const possuiConstrutorDeclarado = declaracao.metodos.some((metodo) => metodo.simbolo.lexema === 'construtor');
            if (!possuiConstrutorDeclarado) {
                if (classe.superClasseNome) {
                    const construtorBase = this.classes.get(classe.superClasseNome)?.metodos.get('construtor');
                    if (!construtorBase) {
                        throw new ErroCompilador(`Classe base '${classe.superClasseNome}' não possui construtor acessível.`);
                    }

                    if (construtorBase.parametros.length !== 0) {
                        throw new ErroCompilador(
                            `Construtor da classe base '${classe.superClasseNome}' deve ser sem parâmetros para herança nesta fase do compilador.`
                        );
                    }
                }

                const chamadaBase = classe.superClasseNome
                    ? `call instance void class ${classe.superClasseNome}::.ctor()`
                    : 'call instance void [mscorlib]System.Object::.ctor()';

                metodosCompilados.push(
                    `.method public hidebysig specialname rtspecialname instance void .ctor() cil managed\n` +
                        `  {\n` +
                        `    .maxstack 8\n` +
                        `    ldarg 0\n` +
                        `    ${chamadaBase}\n` +
                        `    ret\n` +
                        `  }`
                );
            }

            for (const metodo of metodosOrdenados) {
                metodosCompilados.push(await this.compilarMetodoClasse(metodo));
            }

            const campos = [...classe.campos.values()]
                .map((campo) => `  .field public ${campo.tipoCil} ${campo.nome}`)
                .join('\n');

            this.classesCompiladas.push(
                `.class public auto ansi beforefieldinit ${classe.nome}\n` +
                    // Em `extends` o tipo base é nomeado sem o prefixo `class`; com ele, o ilasm
                    // gera um TypeSpec, e o runtime recusa carregar a classe derivada.
                    `       extends ${classe.superClasseNome || '[mscorlib]System.Object'}\n` +
                    `{\n` +
                    (campos ? `${campos}\n\n` : '') +
                    `${metodosCompilados.join('\n\n')}\n` +
                    `}`
            );
        } finally {
            this.restaurarEstadoCompilacao(estadoAnterior);
            this.classeAtual = null;
        }
    }

    async visitarDeclaracaoDefinicaoFuncao(declaracao: FuncaoDeclaracao): Promise<any> {
        if (this.funcaoAtual || this.metodoClasseAtual) {
            throw new ErroCompilador('Funções aninhadas ainda não são suportadas neste compilador.');
        }

        const funcao = this.funcoes.get(declaracao.simbolo.lexema);
        if (!funcao) {
            throw new ErroCompilador(`Função '${declaracao.simbolo.lexema}' não registrada.`);
        }

        const estadoAnterior = this.capturarEstadoCompilacao();
        this.instrucoes = [];
        this.variaveis = new Map(this.globais);
        this.locaisDeclarados = [];
        this.locaisTemporarios = [];
        this.proximoIndiceLocal = 0;
        this.pilhaRotulosLoop = [];
        this.funcaoAtual = funcao;

        try {
            for (let indice = 0; indice < funcao.parametros.length; indice++) {
                const parametro = funcao.parametros[indice];
                this.variaveis.set(parametro.nome, {
                    indice,
                    tipoCil: parametro.tipoCil,
                    tipoDelegua: parametro.tipoDelegua,
                    armazenamento: 'argumento',
                });
            }

            for (const item of declaracao.funcao.corpo) {
                await item.aceitar(this as any);
            }

            this.emitirFimDeCorpo(funcao.nome, funcao.tipoRetornoDelegua);

            const locaisOrdenados = [...this.locaisDeclarados, ...this.locaisTemporarios].sort((a, b) => a.indice - b.indice);
            const linhaLocais = locaisOrdenados.length
                ? `    .locals init (${locaisOrdenados.map((local) => `${local.tipoCil} V_${local.indice}`).join(', ')})\n`
                : '';
            const corpo = this.instrucoes.map((instrucao) => `    ${instrucao}`).join('\n');

            this.metodosCompilados.push(
                `.method public static ${funcao.tipoRetornoCil} ${funcao.nomeCil}(${funcao.parametros
                    .map((parametro) => `${parametro.tipoCil} '${parametro.nome}'`)
                    .join(', ')}) cil managed\n` +
                    `{\n` +
                    `    .maxstack ${this.calcularLimitePilha()}\n` +
                    linhaLocais +
                    (corpo ? corpo + '\n' : '') +
                    `}`
            );
        } finally {
            this.restaurarEstadoCompilacao(estadoAnterior);
        }
    }

    async visitarDeclaracaoEnquanto(declaracao: Enquanto): Promise<any> {
        const rotuloInicio = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        this.emitirRotulo(rotuloInicio);
        await this.emitirSaltoCondicional(declaracao.condicao, rotuloFim, false);

        this.pilhaRotulosLoop.push({ continua: rotuloInicio, sustar: rotuloFim });
        try {
            await declaracao.corpo.aceitar(this as any);
        } finally {
            this.pilhaRotulosLoop.pop();
        }

        this.instrucoes.push(`br ${rotuloInicio}`);
        this.emitirRotulo(rotuloFim);
    }

    /**
     * `para cada x em v` (ou `de v`) sobre vetores e textos. Como no interpretador, o
     * laço anda por índice e relê o tamanho a cada volta, então enxerga elementos
     * adicionados durante a iteração; e a variável de iteração pertence ao escopo de
     * fora: reaproveita uma variável já visível do mesmo tipo e continua visível depois
     * do laço com o último valor.
     */
    async visitarDeclaracaoParaCada(declaracao: ParaCada): Promise<any> {
        if (!(declaracao.variavelIteracao instanceof Variavel)) {
            throw new ErroCompilador("'para cada' com par chave-valor ainda não é suportado.", declaracao.linha);
        }

        const tipoColecao = this.resolverTipoConstruto(declaracao.vetorOuDicionario);
        let tipoElemento: string;
        if (this.tipoEhVetor(tipoColecao)) {
            tipoElemento = this.obterTipoElementoVetor(tipoColecao);
        } else if (this.tipoEhTexto(tipoColecao)) {
            tipoElemento = 'texto';
        } else {
            throw new ErroCompilador(
                `'para cada' suportado apenas em vetores e textos nesta fase do compilador, mas recebeu '${tipoColecao}'.`,
                declaracao.linha
            );
        }

        const nome = declaracao.variavelIteracao.simbolo.lexema;
        let variavel = this.variaveis.get(nome);
        if (!variavel || variavel.tipoDelegua !== tipoElemento || variavel.constante) {
            variavel = {
                indice: this.proximoIndiceLocal++,
                tipoCil: this.mapearTipoCil(tipoElemento),
                tipoDelegua: tipoElemento,
                armazenamento: 'local',
            };
            this.declararLocal(nome, variavel);
        }

        const colecao = this.reservarLocalTemporario(tipoColecao);
        const indice = this.reservarLocalTemporario('inteiro');
        const rotuloInicio = this.gerarRotulo();
        const rotuloProximo = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        await declaracao.vetorOuDicionario.aceitar(this as any);
        this.emitirArmazenamentoVariavel(colecao);
        this.instrucoes.push('ldc.i4.0');
        this.emitirArmazenamentoVariavel(indice);

        this.emitirRotulo(rotuloInicio);
        this.emitirCarregamentoVariavel(indice);
        this.emitirCarregamentoVariavel(colecao);
        this.emitirCarregamentoTamanhoColecao(tipoColecao);
        this.instrucoes.push(`bge ${rotuloFim}`);

        this.emitirCarregamentoVariavel(colecao);
        this.emitirCarregamentoVariavel(indice);
        if (this.tipoEhTexto(tipoColecao)) {
            this.instrucoes.push('ldc.i4.1', 'callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
        } else {
            this.instrucoes.push(`callvirt instance !0 ${this.mapearTipoCil(tipoColecao)}::get_Item(int32)`);
        }
        this.emitirArmazenamentoVariavel(variavel);
        if (variavel.presenca) {
            this.instrucoes.push('ldc.i4.1');
            this.emitirArmazenamentoVariavel(variavel.presenca);
        }

        this.pilhaRotulosLoop.push({ continua: rotuloProximo, sustar: rotuloFim });
        try {
            await declaracao.corpo.aceitar(this as any);
        } finally {
            this.pilhaRotulosLoop.pop();
        }

        this.emitirRotulo(rotuloProximo);
        this.emitirCarregamentoVariavel(indice);
        this.instrucoes.push('ldc.i4.1', 'add');
        this.emitirArmazenamentoVariavel(indice);
        this.instrucoes.push(`br ${rotuloInicio}`);
        this.emitirRotulo(rotuloFim);
    }

    // `fazer { ... } enquanto (condição)`: o corpo roda antes do primeiro teste, e
    // `continua` salta para o teste da condição, como no interpretador.
    async visitarDeclaracaoFazer(declaracao: Fazer): Promise<any> {
        const rotuloInicio = this.gerarRotulo();
        const rotuloCondicao = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        this.emitirRotulo(rotuloInicio);
        this.pilhaRotulosLoop.push({ continua: rotuloCondicao, sustar: rotuloFim });
        try {
            await declaracao.caminhoFazer.aceitar(this as any);
        } finally {
            this.pilhaRotulosLoop.pop();
        }

        this.emitirRotulo(rotuloCondicao);
        await this.emitirSaltoCondicional(declaracao.condicaoEnquanto, rotuloInicio, true);
        this.emitirRotulo(rotuloFim);
    }

    async visitarDeclaracaoTente(declaracao: any): Promise<any> {
        if (declaracao.caminhoSenao) {
            throw new ErroCompilador("Bloco 'senão' em 'tente' ainda não é suportado neste compilador.");
        }

        if ((!declaracao.caminhoPegue || declaracao.caminhoPegue.length === 0) && !declaracao.caminhoFinalmente) {
            throw new ErroCompilador("'tente' requer ao menos um bloco 'pegue' ou 'finalmente'.");
        }

        const rotuloFim = this.gerarRotulo();
        const blocosPegue = declaracao.caminhoPegue || [];
        // No CIL, um bloco protegido tem catch ou finally, não os dois. Com ambos,
        // o try/catch fica dentro de um try/finally externo.
        const envolverEmFinally = blocosPegue.length > 0 && Boolean(declaracao.caminhoFinalmente);
        if (envolverEmFinally) {
            this.instrucoes.push('.try');
            this.instrucoes.push('{');
        }

        this.instrucoes.push('.try');
        this.instrucoes.push('{');
        await this.emitirDeclaracoesEmNovoEscopo(declaracao.caminhoTente || []);
        this.instrucoes.push(`leave ${rotuloFim}`);
        this.instrucoes.push('}');

        for (const blocoPegue of blocosPegue) {
            if (blocoPegue.parametro || blocoPegue.tipoExcecao) {
                throw new ErroCompilador("Blocos 'pegue' tipados ou com parâmetro ainda não são suportados neste compilador.");
            }

            this.instrucoes.push('catch [mscorlib]System.Exception');
            this.instrucoes.push('{');
            this.instrucoes.push('pop');
            await this.emitirDeclaracoesEmNovoEscopo(blocoPegue.corpo || []);
            this.instrucoes.push(`leave ${rotuloFim}`);
            this.instrucoes.push('}');
        }

        if (envolverEmFinally) {
            this.instrucoes.push(`leave ${rotuloFim}`);
            this.instrucoes.push('}');
        }

        if (declaracao.caminhoFinalmente) {
            this.instrucoes.push('finally');
            this.instrucoes.push('{');
            await this.emitirDeclaracoesEmNovoEscopo(declaracao.caminhoFinalmente);
            this.instrucoes.push('endfinally');
            this.instrucoes.push('}');
        }

        this.emitirRotulo(rotuloFim);
    }

    async visitarDeclaracaoPara(declaracao: Para): Promise<any> {
        const inicializador = Array.isArray(declaracao.inicializador)
            ? declaracao.inicializador[0]
            : declaracao.inicializador;

        if (inicializador) {
            await inicializador.aceitar(this as any);
        }

        const rotuloInicio = this.gerarRotulo();
        const rotuloIncremento = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        this.emitirRotulo(rotuloInicio);

        if (declaracao.condicao) {
            await this.emitirSaltoCondicional(declaracao.condicao, rotuloFim, false);
        }

        this.pilhaRotulosLoop.push({ continua: rotuloIncremento, sustar: rotuloFim });
        try {
            await declaracao.corpo.aceitar(this as any);
        } finally {
            this.pilhaRotulosLoop.pop();
        }

        this.emitirRotulo(rotuloIncremento);

        if (declaracao.incrementar) {
            await this.emitirConstrutoComoDeclaracao(declaracao.incrementar);
        }

        this.instrucoes.push(`br ${rotuloInicio}`);
        this.emitirRotulo(rotuloFim);
    }

    async visitarExpressaoContinua(): Promise<any> {
        this.instrucoes.push(`br ${this.rotuloLoopAtual().continua}`);
    }

    async visitarExpressaoSustar(): Promise<any> {
        this.instrucoes.push(`br ${this.rotuloLoopAtual().sustar}`);
    }

    async visitarExpressaoRetornar(declaracao: Retorna): Promise<any> {
        if (!this.funcaoAtual && !this.metodoClasseAtual) {
            throw new ErroCompilador('`retorna` só pode ser usado dentro de funções ou métodos.');
        }

        const escopoRetorno = this.funcaoAtual || this.metodoClasseAtual;
        if (!escopoRetorno) {
            throw new ErroCompilador('Escopo de retorno inválido.');
        }

        if (escopoRetorno.tipoRetornoDelegua === 'vazio') {
            if (declaracao.valor) {
                throw new ErroCompilador(`'${escopoRetorno.nome}' não deve retornar valor.`);
            }

            this.instrucoes.push('ret');
            return;
        }

        if (!declaracao.valor) {
            throw new ErroCompilador(`'${escopoRetorno.nome}' deve retornar valor.`);
        }

        const tipoValor = this.resolverTipoParaDestino(declaracao.valor, escopoRetorno.tipoRetornoDelegua);
        const tipoCompativel =
            this.tipoAtribuivel(tipoValor, escopoRetorno.tipoRetornoDelegua);

        if (!tipoCompativel) {
            throw new ErroCompilador(
                `'${escopoRetorno.nome}' retorna '${escopoRetorno.tipoRetornoDelegua}', mas recebeu '${tipoValor}'.`
            );
        }

        await this.emitirConstrutoParaTipoEsperado(declaracao.valor, escopoRetorno.tipoRetornoDelegua);

        this.instrucoes.push('ret');
    }

    async visitarExpressaoFalhar(expressao: Falhar | any): Promise<any> {
        if (!expressao.explicacao) {
            throw new ErroCompilador("'falhar' requer uma explicação de texto nesta fase do compilador.");
        }

        const explicacao = expressao.explicacao.expressao || expressao.explicacao;
        const tipoExplicacao = this.resolverTipoConstruto(explicacao);
        if (tipoExplicacao !== 'texto') {
            throw new ErroCompilador("'falhar' requer explicação do tipo texto nesta fase do compilador.");
        }

        await explicacao.aceitar(this as any);
        this.instrucoes.push('newobj instance void [mscorlib]System.Exception::.ctor(string)');
        this.instrucoes.push('throw');
    }

    async visitarExpressaoFormatacaoEscrita(expressao: FormatacaoEscrita): Promise<string> {
        const tipoConteudo = this.resolverTipoConstruto(expressao.expressao);
        await expressao.expressao.aceitar(this as any);

        if (this.tipoEhNumerico(tipoConteudo) && expressao.casasDecimais > 0) {
            if (tipoConteudo === 'inteiro') {
                this.instrucoes.push('conv.r8');
            }

            this.instrucoes.push(`ldstr "F${expressao.casasDecimais}"`);
            this.instrucoes.push('call instance string [mscorlib]System.Double::ToString(string)');
        } else {
            this.emitirConversaoParaTexto(tipoConteudo);
        }

        if (expressao.espacos > 0) {
            this.instrucoes.push(`ldstr "${' '.repeat(expressao.espacos)}"`);
            this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string)');
        }

        return 'texto';
    }

    /**
     * Com um argumento, escreve o valor numa linha. Com vários, como o interpretador,
     * escreve todos numa linha só, separados por espaço; sem argumentos, uma linha vazia.
     */
    async visitarDeclaracaoEscreva(declaracao: Escreva): Promise<any> {
        if (declaracao.argumentos.length !== 1) {
            if (declaracao.argumentos.length === 0) {
                this.instrucoes.push('call void [mscorlib]System.Console::WriteLine()');
                return;
            }

            for (const [posicao, argumento] of declaracao.argumentos.entries()) {
                if (posicao > 0) this.instrucoes.push('ldstr " "');
                await this.emitirArgumentoDeEscritaComoTexto(argumento);
                if (posicao > 0) {
                    this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string, string)');
                }
            }
            this.instrucoes.push('call void [mscorlib]System.Console::WriteLine(string)');
            return;
        }

        for (const argumento of declaracao.argumentos) {
            const opcional = await this.emitirLeituraOpcional(argumento);
            if (opcional) {
                const presente = this.gerarRotulo();
                const fim = this.gerarRotulo();
                this.instrucoes.push(`brtrue ${presente}`, 'ldstr "nulo"');
                this.instrucoes.push('call void [mscorlib]System.Console::WriteLine(string)', `br ${fim}`);
                this.emitirRotulo(presente);
                this.emitirCarregamentoVariavel(opcional);
                this.emitirEscritaDeValor(opcional.tipoDelegua);
                this.emitirRotulo(fim);
                continue;
            }

            const tipo: string = await (argumento as any).aceitar(this as any);
            this.emitirEscritaDeValor(tipo);
        }
    }

    // Empilha o texto de um argumento de `escreva`, com `nulo` para chave ausente.
    private async emitirArgumentoDeEscritaComoTexto(argumento: any): Promise<void> {
        const opcional = await this.emitirLeituraOpcional(argumento);
        if (!opcional) {
            const tipo: string = await argumento.aceitar(this as any);
            this.emitirConversaoParaTextoDeEscrita(tipo);
            return;
        }

        const presente = this.gerarRotulo();
        const fim = this.gerarRotulo();
        this.instrucoes.push(`brtrue ${presente}`, 'ldstr "nulo"', `br ${fim}`);
        this.emitirRotulo(presente);
        this.emitirCarregamentoVariavel(opcional);
        this.emitirConversaoParaTextoDeEscrita(opcional.tipoDelegua);
        this.emitirRotulo(fim);
    }

    private emitirEscritaDeValor(tipo: string): void {
        switch (tipo) {
            case 'inteiro':
                this.instrucoes.push('call void [mscorlib]System.Console::WriteLine(int32)');
                break;
            case 'texto':
                this.instrucoes.push('call void [mscorlib]System.Console::WriteLine(string)');
                break;
            default:
                this.emitirConversaoParaTextoDeEscrita(tipo);
                this.instrucoes.push('call void [mscorlib]System.Console::WriteLine(string)');
        }
    }

    /**
     * Troca o valor do topo da pilha pelo texto que `escreva` mostra no interpretador.
     * Primitivos passam por `emitirConversaoParaTexto`; vetores, tuplas e dicionários
     * chamam um método auxiliar gerado uma vez por tipo (`obterMetodoTextoDeColecao`).
     */
    private emitirConversaoParaTextoDeEscrita(tipo: string): void {
        if (this.tipoEhPrimitivoSuportado(tipo)) {
            this.emitirConversaoParaTexto(tipo);
            return;
        }

        const nome = this.obterMetodoTextoDeColecao(tipo);
        this.instrucoes.push(`call string ${nome}(${this.mapearTipoCil(tipo)})`);
    }

    /**
     * Gera (uma vez por tipo) o método estático que monta o texto de uma coleção como o
     * interpretador: vetor `[1, 'a', verdadeiro]`, com textos entre aspas simples e
     * vetores aninhados; tupla `(1, a, true)`, com textos sem aspas e lógicos como no
     * JavaScript; dicionário em JSON (`{"a":1,"b":"verdadeiro"}`), com as chaves na ordem
     * de `chaves()` e lógicos como texto. Os locais são fixos: 0 é o `StringBuilder`, 1 a
     * posição e 2 as chaves do dicionário; o argumento 0 é a coleção.
     */
    private obterMetodoTextoDeColecao(tipo: string): string {
        const existente = this.metodosTextoDeColecao.get(tipo);
        if (existente) return existente.nome;

        const ehVetor = this.tipoEhVetor(tipo);
        const ehTupla = this.tipoEhTupla(tipo);
        const ehDicionario = this.tipoEhDicionario(tipo);
        const tipoElemento = ehVetor
            ? this.obterTipoElementoVetor(tipo)
            : ehTupla
              ? this.obterTipoElementoTupla(tipo)
              : ehDicionario
                ? this.obterTiposDicionario(tipo).valor
                : undefined;
        const elementoAceito =
            tipoElemento !== undefined &&
            (this.tipoEhPrimitivoSuportado(tipoElemento) || (ehVetor && this.tipoEhVetor(tipoElemento)));
        if (!elementoAceito) {
            throw new ErroCompilador(`Não sabe como escrever valor de tipo '${tipo}'.`);
        }

        const metodo = { nome: `'texto_de_colecao_${this.metodosTextoDeColecao.size}'`, corpo: '' };
        this.metodosTextoDeColecao.set(tipo, metodo);
        const tipoCil = this.mapearTipoCil(tipo);
        const instrucoesAnteriores = this.instrucoes;
        this.instrucoes = [];
        try {
            const acrescentar = (...carregar: string[]) => {
                this.instrucoes.push('ldloc 0', ...carregar);
                this.instrucoes.push('callvirt instance class [mscorlib]System.Text.StringBuilder [mscorlib]System.Text.StringBuilder::Append(string)', 'pop');
            };
            const [abre, fecha, separador] = ehVetor ? ['[', ']', ', '] : ehTupla ? ['(', ')', ', '] : ['{', '}', ','];
            const corpoLaco = this.gerarRotulo();
            const testarPosicao = this.gerarRotulo();
            const semSeparador = this.gerarRotulo();

            this.instrucoes.push('newobj instance void [mscorlib]System.Text.StringBuilder::.ctor()', 'stloc 0');
            acrescentar(this.instrucaoCarregarTexto(abre));
            if (ehDicionario) {
                this.instrucoes.push('ldarg 0');
                this.emitirChavesOrdenadas(tipoCil);
                this.instrucoes.push('stloc 2');
            }
            this.instrucoes.push('ldc.i4.0', 'stloc 1', `br ${testarPosicao}`);

            this.emitirRotulo(corpoLaco);
            this.instrucoes.push('ldloc 1', `brfalse ${semSeparador}`);
            acrescentar(this.instrucaoCarregarTexto(separador));
            this.emitirRotulo(semSeparador);
            if (ehVetor) {
                if (tipoElemento === 'texto') acrescentar(`ldstr "'"`);
                this.instrucoes.push('ldloc 0', 'ldarg 0', 'ldloc 1', `callvirt instance !0 ${tipoCil}::get_Item(int32)`);
                this.emitirConversaoParaTextoDeEscrita(tipoElemento);
                this.instrucoes.push('callvirt instance class [mscorlib]System.Text.StringBuilder [mscorlib]System.Text.StringBuilder::Append(string)', 'pop');
                if (tipoElemento === 'texto') acrescentar(`ldstr "'"`);
            } else if (ehTupla) {
                this.instrucoes.push('ldloc 0', 'ldarg 0', 'ldloc 1', this.instrucaoCarregarElementoTupla(tipoElemento));
                this.emitirConversaoParaTextoComoJavaScript(tipoElemento);
                this.instrucoes.push('callvirt instance class [mscorlib]System.Text.StringBuilder [mscorlib]System.Text.StringBuilder::Append(string)', 'pop');
            } else {
                this.usaTextoJson = true;
                acrescentar('ldloc 2', 'ldloc 1', 'ldelem.ref', "call string 'texto_json'(string)");
                acrescentar('ldstr ":"');
                this.instrucoes.push('ldloc 0', 'ldarg 0', 'ldloc 2', 'ldloc 1', 'ldelem.ref', `callvirt instance !1 ${tipoCil}::get_Item(!0)`);
                this.emitirConversaoParaTexto(tipoElemento);
                if (tipoElemento === 'texto' || tipoElemento === 'logico') {
                    this.instrucoes.push("call string 'texto_json'(string)");
                }
                this.instrucoes.push('callvirt instance class [mscorlib]System.Text.StringBuilder [mscorlib]System.Text.StringBuilder::Append(string)', 'pop');
            }
            this.instrucoes.push('ldloc 1', 'ldc.i4.1', 'add', 'stloc 1');

            this.emitirRotulo(testarPosicao);
            this.instrucoes.push('ldloc 1');
            if (ehDicionario) {
                this.instrucoes.push('ldloc 2', 'ldlen', 'conv.i4');
            } else {
                this.instrucoes.push('ldarg 0');
                this.emitirCarregamentoTamanhoColecao(tipo);
            }
            this.instrucoes.push(`blt ${corpoLaco}`);
            acrescentar(this.instrucaoCarregarTexto(fecha));
            this.instrucoes.push('ldloc 0', 'callvirt instance string [mscorlib]System.Object::ToString()', 'ret');

            const locais = ['class [mscorlib]System.Text.StringBuilder V_0', 'int32 V_1', ...(ehDicionario ? ['string[] V_2'] : [])];
            metodo.corpo =
                `.method assembly static string ${metodo.nome}(${tipoCil} colecao) cil managed\n` +
                `{\n` +
                `    .maxstack 8\n` +
                `    .locals init (${locais.join(', ')})\n` +
                this.instrucoes.map((instrucao) => `    ${instrucao}\n`).join('') +
                `}\n`;
        } finally {
            this.instrucoes = instrucoesAnteriores;
        }

        return metodo.nome;
    }

    // Texto entre aspas duplas com os escapes de `JSON.stringify` para os caracteres comuns.
    private montarMetodoTextoJson(): string {
        const trocas: [string, string][] = [
            ['\\', '\\\\'],
            ['"', '\\"'],
            ['\n', '\\n'],
            ['\r', '\\r'],
            ['\t', '\\t'],
            ['\b', '\\b'],
            ['\f', '\\f'],
        ];
        const instrucoes = [
            'ldstr "\\""',
            'ldarg 0',
            ...trocas.flatMap(([de, para]) => [
                this.instrucaoCarregarTexto(de),
                this.instrucaoCarregarTexto(para),
                'callvirt instance string [mscorlib]System.String::Replace(string, string)',
            ]),
            'ldstr "\\""',
            'call string [mscorlib]System.String::Concat(string, string, string)',
            'ret',
        ];
        return (
            `\n.method assembly static string 'texto_json'(string valor) cil managed\n` +
            `{\n` +
            `    .maxstack 4\n` +
            instrucoes.map((instrucao) => `    ${instrucao}\n`).join('') +
            `}\n`
        );
    }
}
