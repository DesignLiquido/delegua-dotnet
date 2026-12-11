import { ErroCompilador } from './erros/erro-compilador';

export interface VariavelLocal {
    indice: number;
    tipoCil: string;
    tipoDelegua: string;
    armazenamento: 'argumento' | 'local' | 'global';
    // Nome do campo estático, para armazenamento global.
    nomeCampo?: string;
    presenca?: VariavelLocal;
    // Declarada com `const`, `constante` ou `fixo`.
    constante?: boolean;
    // Declarada com tipo (`var t: texto`): não é alargada (`var c = 'a'` vira `texto` ao
    // receber um texto; `var c: caractere`, não).
    tipoExplicito?: boolean;
    // A `var` ou `const` que declarou a variável (a mais recente, numa global redeclarada).
    declaracao?: any;
    // Variável ou parâmetro anotado `inteiro`, que, como no interpretador, trunca o `numero`
    // que recebe. As `var` sem anotação inferidas `inteiro`, mesmo as que o parser deduz
    // (`var c = inteiro("3")`), são alargadas para `numero` (`AlargamentoDeVariavel`).
    truncaNumero?: boolean;
}

export interface ParametroCompilado {
    nome: string;
    // Num parâmetro sem tipo explícito, `undefined` até uma chamada definir o tipo.
    tipoDelegua: string;
    tipoCil: string;
    // Parâmetro sem tipo explícito: o tipo vem dos argumentos das chamadas
    // (`conferirParametrosSemTipo`). `no` é o parâmetro na árvore do parser, chave de
    // `tiposDeParametros`; `dono` descreve a função ou o método (`da função 'f'`), e
    // `linha` é a da declaração dele.
    semTipo?: { no: object; dono: string; linha: number };
    // Valor padrão (`b: inteiro = a * 2`), o construto da árvore do parser. O chamado o
    // calcula quando o argumento falta (`emitirValoresPadrao`).
    valorPadrao?: any;
}

// Uma função ou um método com algum parâmetro com valor padrão recebe, depois dos
// parâmetros, este argumento `int32`, com um bit por parâmetro (o do índice dele) que
// pede o valor padrão.
export const NOME_ARGUMENTO_OMITIDOS = "'$omitidos'";

export function temValorPadrao(parametros: ParametroCompilado[]): boolean {
    return parametros.some((parametro) => parametro.valorPadrao);
}

// Os tipos CIL da assinatura, com o `int32` dos omitidos quando há valor padrão.
export function tiposCilDaAssinatura(parametros: ParametroCompilado[]): string {
    return [...parametros.map((parametro) => parametro.tipoCil), ...(temValorPadrao(parametros) ? ['int32'] : [])].join(', ');
}

// Parâmetro anotado `inteiro`: como no interpretador, trunca o `numero` que recebe, como
// argumento ou numa atribuição no corpo.
export function parametroTruncaNumero(parametro: ParametroCompilado): boolean {
    return !parametro.semTipo && parametro.tipoDelegua === 'inteiro';
}

export interface FuncaoCompilada {
    nome: string;
    nomeCil: string;
    tipoRetornoDelegua: string;
    tipoRetornoCil: string;
    parametros: ParametroCompilado[];
    // Retorno anotado `inteiro`: como no interpretador, o `numero` devolvido é truncado.
    retornoTruncaNumero?: boolean;
}

export interface MetodoClasseCompilado {
    nome: string;
    nomeCil: string;
    tipoRetornoDelegua: string;
    tipoRetornoCil: string;
    parametros: ParametroCompilado[];
    eConstrutor: boolean;
    // Retorno anotado `inteiro`: como no interpretador, o `numero` devolvido é truncado.
    retornoTruncaNumero?: boolean;
    // Linha da declaração, para os erros fora dos visitantes.
    linha?: number;
}

export interface CampoClasseCompilado {
    nome: string;
    tipoDelegua: string;
    tipoCil: string;
    // Declarada no corpo da classe (`nome: texto`), e não criada por uma atribuição.
    declarado?: boolean;
}

export interface ClasseCompilada {
    nome: string;
    superClasseNome: string | null;
    metodos: Map<string, MetodoClasseCompilado>;
    campos: Map<string, CampoClasseCompilado>;
}

// Rótulos de `continua` e `sustar` de um laço, com o número de blocos protegidos
// (`tente`, `pegue`, `finalmente`) abertos quando o laço começou.
export interface RotulosLaco {
    continua: string;
    sustar: string;
    profundidadeProtegida: number;
}

// Tipo de bloco protegido aberto no método em compilação: o corpo de `tente` e os de
// `pegue` saem dele por `leave`; do de `finalmente` não se pode sair por salto.
export type BlocoProtegido = 'tente' | 'finalmente';

// Uma saída de bloco por `retorna`, ou por `sustar`/`continua` para os rótulos do laço.
export type SaidaDeBloco = { tipo: 'retorna' } | { tipo: 'sustar' | 'continua'; rotulos: RotulosLaco };

/**
 * Um `tente` cujo `finalmente` sai do bloco (`retorna`, `sustar` ou `continua`), compilado
 * sem `finally` do CIL: o `finalmente` fica depois da região protegida, que guarda a saída
 * pendente em `acao` (0, fim normal; 1, exceção, guardada num local; 2 em diante, uma das
 * `saidas`) e salta para `rotulo`. Um salto do `finalmente` descarta a saída pendente.
 */
export interface FinalmenteEmulado {
    rotulo: string;
    acao: VariavelLocal;
    saidas: SaidaDeBloco[];
}

// Destino comum dos `retorna` dentro de blocos protegidos: o rótulo no fim do método e o
// local que guarda o valor (ausente nos métodos `vazio`).
export interface RetornoProtegido {
    rotulo: string;
    valor?: VariavelLocal;
}

export interface EstadoCompilacao {
    instrucoes: string[];
    variaveis: Map<string, VariavelLocal>;
    locaisDeclarados: VariavelLocal[];
    locaisTemporarios: VariavelLocal[];
    proximoIndiceLocal: number;
    pilhaRotulosLoop: RotulosLaco[];
    blocosProtegidos: (BlocoProtegido | FinalmenteEmulado)[];
    retornoProtegido: RetornoProtegido | null;
    funcaoAtual: FuncaoCompilada | null;
    classeAtual: ClasseCompilada | null;
    metodoClasseAtual: MetodoClasseCompilado | null;
}

// Tipo do parâmetro de `pegue erro { }`: como no interpretador, um objeto da classe
// `Excecao`, com a propriedade `mensagem` e o método `paraTexto()`. No CIL é a própria
// exceção capturada.
export const TIPO_EXCECAO = 'Excecao';

export const MAPA_TIPOS_CIL: Record<string, string> = {
    inteiro: 'int32',
    numero: 'float64',
    logico: 'bool',
    texto: 'string',
    // Um caractere é um texto de uma letra no CIL (`'a'`, `s[0]`).
    caractere: 'string',
    vazio: 'void',
    [TIPO_EXCECAO]: 'class [mscorlib]System.Exception',
};
export const TIPO_LISTA_CIL = 'class [mscorlib]System.Collections.Generic.List`1';
export const TIPO_DICIONARIO_CIL = 'class [mscorlib]System.Collections.Generic.Dictionary`2';

export function normalizarTipo(tipo: string): string {
    // O parser escreve `real` para `real`, `decimal` e literais com ponto decimal.
    if (tipo?.endsWith('[]')) return `${normalizarTipo(tipo.slice(0, -2))}[]`;
    const dicionario = normalizarTipoDicionarioAnotado(tipo);
    if (dicionario) return dicionario;
    if (tipo === 'número' || tipo === 'real') return 'numero';
    if (tipo === 'lógico') return 'logico';
    if (tipo === 'dicionário') return 'dicionario';
    return tipo;
}

/**
 * Anotação de dicionário com os tipos (`dicionario<texto, inteiro>`, `dicionário< texto ,
 * número >`, `dicionario<texto, dicionario<texto, inteiro>>`) no tipo interno, sem espaços
 * nem acentos: `dicionario<texto,inteiro>`. Devolve `undefined` para os demais tipos.
 */
function normalizarTipoDicionarioAnotado(tipo: string): string | undefined {
    const partes = /^\s*dicion[aá]rio\s*<([^]*)>\s*$/.exec(tipo ?? '');
    if (!partes) return undefined;

    const conteudo = partes[1];
    let profundidade = 0;
    for (let posicao = 0; posicao < conteudo.length; posicao++) {
        const caractere = conteudo[posicao];
        if (caractere === '<') profundidade++;
        else if (caractere === '>') profundidade--;
        else if (caractere === ',' && profundidade === 0) {
            const chave = normalizarTipo(conteudo.slice(0, posicao).trim());
            const valor = normalizarTipo(conteudo.slice(posicao + 1).trim());
            return chave && valor ? criarTipoDicionario(chave, valor) : undefined;
        }
    }

    return undefined;
}

export function tipoEhNumerico(tipo: string): boolean {
    return tipo === 'inteiro' || tipo === 'numero';
}

export function tipoEhVetor(tipo: string): boolean {
    return tipo.endsWith('[]');
}

export function tipoEhDicionario(tipo: string): boolean {
    return tipo.startsWith('dicionario<') && tipo.endsWith('>');
}

export function tipoEhPrimitivoSuportado(tipo: string): boolean {
    return ['inteiro', 'numero', 'logico', 'texto', 'caractere'].includes(tipo);
}

// `inteiro`, `numero` e `logico` são tipos de valor no CIL: uma variável desses tipos guarda
// `nulo` num local (ou campo) de presença, que vale 0 quando ela é nula.
export function tipoGuardaNuloEmPresenca(tipo: string): boolean {
    return tipo === 'inteiro' || tipo === 'numero' || tipo === 'logico';
}

// Instrução que carrega o valor padrão do .NET para o tipo CIL (zero, falso ou `null`).
export function instrucaoValorPadrao(tipoCil: string): string {
    return tipoCil === 'int32' || tipoCil === 'bool' ? 'ldc.i4.0' : tipoCil === 'float64' ? 'ldc.r8 0.0' : 'ldnull';
}

// Texto ou caractere: o caractere (`'a'`, `s[0]`) é um texto de uma letra, com os mesmos
// métodos, índices, comparações e concatenação; os dois são `string` no CIL.
export function tipoEhTexto(tipo: string): boolean {
    return tipo === 'texto' || tipo === 'caractere';
}

// Os nomes dos elementos de tupla, na ordem (`t.primeiro` é `t[0]`), como no interpretador;
// depois do décimo, só por índice.
const NOMES_ELEMENTOS_TUPLA: string[][] = [
    ['primeiro'],
    ['segundo'],
    ['terceiro'],
    ['quarto'],
    ['quinto'],
    ['sexto'],
    ['setimo', 'sétimo'],
    ['oitavo'],
    ['nono'],
    ['decimo', 'décimo'],
];

// A posição do elemento de tupla de nome `nome` (`primeiro` é 0), ou -1.
export function posicaoElementoNomeadoTupla(nome: string): number {
    return NOMES_ELEMENTOS_TUPLA.findIndex((nomes) => nomes.includes(nome));
}

export function tipoEhTupla(tipo: string): boolean {
    return tipo.endsWith('()');
}

export function obterTipoElementoTupla(tipo: string): string {
    if (!tipoEhTupla(tipo)) {
        throw new ErroCompilador(`Tipo '${tipo}' não é uma tupla.`);
    }

    return normalizarTipo(tipo.slice(0, -2));
}

export function normalizarTipoVetor(tipo: string): string {
    if (tipo === 'número[]' || tipo === 'real[]') return 'numero[]';
    if (tipo === 'lógico[]') return 'logico[]';
    return tipo;
}

export function obterTipoElementoVetor(tipo: string): string {
    if (!tipoEhVetor(tipo)) {
        throw new ErroCompilador(`Tipo '${tipo}' não é um vetor.`);
    }

    return normalizarTipo(tipo.slice(0, -2));
}

export function criarTipoDicionario(tipoChave: string, tipoValor: string): string {
    return `dicionario<${tipoChave},${tipoValor}>`;
}

export function obterTiposDicionario(tipo: string): { chave: string; valor: string } {
    if (!tipoEhDicionario(tipo)) {
        throw new ErroCompilador(`Tipo '${tipo}' não é um dicionário.`);
    }

    const conteudo = tipo.slice('dicionario<'.length, -1);
    const separador = conteudo.indexOf(',');
    return {
        chave: conteudo.slice(0, separador),
        valor: conteudo.slice(separador + 1),
    };
}

export function mapearTipoColecaoChaves(tipoColecao: string): string {
    if (tipoEhVetor(tipoColecao)) {
        return 'inteiro[]';
    }

    if (tipoEhDicionario(tipoColecao)) {
        return 'texto[]';
    }

    throw new ErroCompilador(`Tipo '${tipoColecao}' não possui chaves.`);
}

export function mapearTipoColecaoValores(tipoColecao: string): string {
    if (tipoEhDicionario(tipoColecao)) {
        return `${obterTiposDicionario(tipoColecao).valor}[]`;
    }

    throw new ErroCompilador(`Tipo '${tipoColecao}' não possui valores.`);
}

// Vetor, tupla ou dicionário: os tipos que `escreva` mostra por um auxiliar de texto de coleção.
export function tipoEhColecaoEscrita(tipo: string): boolean {
    return tipoEhVetor(tipo) || tipoEhTupla(tipo) || tipoEhDicionario(tipo);
}

export function ehConcatenacaoDeTexto(operador: string, tipoEsquerdo: string, tipoDireito: string): boolean {
    return operador === 'ADICAO' && (tipoEhTexto(tipoEsquerdo) || tipoEhTexto(tipoDireito));
}

export function formatarDouble(valor: number): string {
    return Number.isInteger(valor) ? `${valor}.0` : `${valor}`;
}

/**
 * Gera o `ldstr` de um texto. Fora do ASCII imprimível o texto vai como `bytearray`
 * em UTF-16LE: assim acentos e quebras de linha não dependem da codificação com
 * que o `ilasm` lê o arquivo `.il`.
 */
export function instrucaoCarregarTexto(valor: string): string {
    if (/^[\x20-\x7e]*$/.test(valor)) {
        return `ldstr "${valor.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    }

    const bytes = Array.from(Buffer.from(valor, 'utf16le'), (byte) => byte.toString(16).toUpperCase().padStart(2, '0'));
    return `ldstr bytearray (${bytes.join(' ')})`;
}
