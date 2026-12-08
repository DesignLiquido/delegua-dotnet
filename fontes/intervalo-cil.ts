import { TIPO_LISTA_CIL, instrucaoCarregarTexto } from './tipos';

export const MENSAGEM_PASSO_ZERO = 'O passo do fatiamento não pode ser zero.';

// Bits do argumento `omitidos` dos auxiliares: limites que o intervalo não informa.
export const INICIO_OMITIDO = 1;
export const FIM_OMITIDO = 2;

const LISTA_INTEIROS = `${TIPO_LISTA_CIL}<int32>`;
const LISTA_GENERICA = `${TIPO_LISTA_CIL}<!!T>`;
const ARGUMENTOS = 'int32 inicio, int32 fim, int32 passo, int32 omitidos';
const OBTER_INDICES = [
    'ldarg.1',
    'ldarg.2',
    'ldarg.3',
    'ldarg.s 4',
    `call ${LISTA_INTEIROS} 'indices_intervalo'(int32, int32, int32, int32, int32)`,
    'stloc.0',
];
const LER_INDICE = ['ldloc.0', 'ldloc.2', `callvirt instance !0 ${LISTA_INTEIROS}::get_Item(int32)`];

function montarMetodo(cabecalho: string, maxstack: number, locais: string, instrucoes: string[]): string {
    const corpo = instrucoes.map((instrucao) => (instrucao.endsWith(':') ? `  ${instrucao}` : `    ${instrucao}`)).join('\n');
    return `\n${cabecalho} cil managed\n{\n    .maxstack ${maxstack}\n    .locals init (${locais})\n${corpo}\n}\n`;
}

/**
 * Os índices que o intervalo `colecao[inicio:fim:passo]` seleciona, como no interpretador
 * de Delégua: o passo vale 1 se omitido, e zero lança o erro dele; sem início, começa em 0
 * (passo positivo) ou no último (negativo); sem fim, vai até o tamanho ou até -1. Limite
 * negativo informado soma o tamanho uma vez. Os índices andam de `inicio` a `fim` (sem
 * incluí-lo) pelo passo, e só os que caem dentro da coleção entram. As contas usam `int64`,
 * e o laço salta direto para o primeiro índice válido e para no primeiro que passa do fim,
 * para não percorrer posições fora da coleção.
 */
const INDICES_INTERVALO = montarMetodo(
    `.method assembly static ${LISTA_INTEIROS} 'indices_intervalo'(int32 tamanho, ${ARGUMENTOS})`,
    6,
    `${LISTA_INTEIROS} V_0, int64 V_1, int64 V_2, int64 V_3`,
    [
        'ldarg.3',
        'brtrue passo_valido',
        instrucaoCarregarTexto(MENSAGEM_PASSO_ZERO),
        'newobj instance void [mscorlib]System.Exception::.ctor(string)',
        'throw',
        'passo_valido:',
        // Início (V_2).
        'ldarg.s 4',
        `ldc.i4.${INICIO_OMITIDO}`,
        'and',
        'brfalse inicio_informado',
        'ldc.i4.0',
        'conv.i8',
        'stloc.2',
        'ldarg.3',
        'ldc.i4.0',
        'bgt inicio_pronto',
        'ldarg.0',
        'ldc.i4.1',
        'sub',
        'conv.i8',
        'stloc.2',
        'br inicio_pronto',
        'inicio_informado:',
        'ldarg.1',
        'conv.i8',
        'stloc.2',
        'ldarg.1',
        'ldc.i4.0',
        'bge inicio_pronto',
        'ldloc.2',
        'ldarg.0',
        'conv.i8',
        'add',
        'stloc.2',
        'inicio_pronto:',
        // Fim (V_3).
        'ldarg.s 4',
        `ldc.i4.${FIM_OMITIDO}`,
        'and',
        'brfalse fim_informado',
        'ldarg.0',
        'conv.i8',
        'stloc.3',
        'ldarg.3',
        'ldc.i4.0',
        'bgt fim_pronto',
        'ldc.i4.m1',
        'conv.i8',
        'stloc.3',
        'br fim_pronto',
        'fim_informado:',
        'ldarg.2',
        'conv.i8',
        'stloc.3',
        'ldarg.2',
        'ldc.i4.0',
        'bge fim_pronto',
        'ldloc.3',
        'ldarg.0',
        'conv.i8',
        'add',
        'stloc.3',
        'fim_pronto:',
        `newobj instance void ${LISTA_INTEIROS}::.ctor()`,
        'stloc.0',
        'ldloc.2',
        'stloc.1',
        'ldarg.3',
        'ldc.i4.0',
        'blt ajustar_descendo',
        // Passo positivo com início negativo: avança ceil(-i / passo) passos.
        'ldloc.1',
        'ldc.i4.0',
        'conv.i8',
        'bge laco',
        'ldloc.1',
        'ldloc.1',
        'neg',
        'ldarg.3',
        'conv.i8',
        'add',
        'ldc.i4.1',
        'conv.i8',
        'sub',
        'ldarg.3',
        'conv.i8',
        'div',
        'ldarg.3',
        'conv.i8',
        'mul',
        'add',
        'stloc.1',
        'br laco',
        // Passo negativo com início além do último: recua (i - tamanho - passo) / -passo passos.
        'ajustar_descendo:',
        'ldloc.1',
        'ldarg.0',
        'conv.i8',
        'blt laco',
        'ldloc.1',
        'ldloc.1',
        'ldarg.0',
        'conv.i8',
        'sub',
        'ldarg.3',
        'conv.i8',
        'sub',
        'ldarg.3',
        'conv.i8',
        'neg',
        'div',
        'ldarg.3',
        'conv.i8',
        'mul',
        'add',
        'stloc.1',
        'laco:',
        'ldarg.3',
        'ldc.i4.0',
        'blt testar_descendo',
        'ldloc.1',
        'ldloc.3',
        'bge fim_laco',
        'ldloc.1',
        'ldarg.0',
        'conv.i8',
        'bge fim_laco',
        'br acrescentar',
        'testar_descendo:',
        'ldloc.1',
        'ldloc.3',
        'ble fim_laco',
        'ldloc.1',
        'ldc.i4.0',
        'conv.i8',
        'blt fim_laco',
        'acrescentar:',
        'ldloc.0',
        'ldloc.1',
        'conv.i4',
        `callvirt instance void ${LISTA_INTEIROS}::Add(!0)`,
        'ldloc.1',
        'ldarg.3',
        'conv.i8',
        'add',
        'stloc.1',
        'br laco',
        'fim_laco:',
        'ldloc.0',
        'ret',
    ]
);

// Percorre os índices (V_0) com a posição em V_2, chamando `copiar` para cada um.
function percorrerIndices(copiar: string[]): string[] {
    return [
        'ldc.i4.0',
        'stloc.2',
        'br testar',
        'copiar:',
        ...copiar,
        'ldloc.2',
        'ldc.i4.1',
        'add',
        'stloc.2',
        'testar:',
        'ldloc.2',
        'ldloc.0',
        `callvirt instance int32 ${LISTA_INTEIROS}::get_Count()`,
        'blt copiar',
    ];
}

// `v[inicio:fim:passo]` num vetor: um vetor novo, do mesmo tipo.
const FATIAR_VETOR = montarMetodo(
    `.method assembly static ${LISTA_GENERICA} 'fatiar_vetor'<T>(${LISTA_GENERICA} colecao, ${ARGUMENTOS})`,
    6,
    `${LISTA_INTEIROS} V_0, ${LISTA_GENERICA} V_1, int32 V_2`,
    [
        'ldarg.0',
        `callvirt instance int32 ${LISTA_GENERICA}::get_Count()`,
        ...OBTER_INDICES,
        `newobj instance void ${LISTA_GENERICA}::.ctor()`,
        'stloc.1',
        ...percorrerIndices([
            'ldloc.1',
            'ldarg.0',
            ...LER_INDICE,
            `callvirt instance !0 ${LISTA_GENERICA}::get_Item(int32)`,
            `callvirt instance void ${LISTA_GENERICA}::Add(!0)`,
        ]),
        'ldloc.1',
        'ret',
    ]
);

// `t[inicio:fim:passo]` numa tupla: uma tupla nova, do mesmo tipo.
const FATIAR_TUPLA = montarMetodo(
    `.method assembly static !!T[] 'fatiar_tupla'<T>(!!T[] colecao, ${ARGUMENTOS})`,
    7,
    `${LISTA_INTEIROS} V_0, !!T[] V_1, int32 V_2`,
    [
        'ldarg.0',
        'ldlen',
        'conv.i4',
        ...OBTER_INDICES,
        'ldloc.0',
        `callvirt instance int32 ${LISTA_INTEIROS}::get_Count()`,
        'newarr !!T',
        'stloc.1',
        ...percorrerIndices(['ldloc.1', 'ldloc.2', 'ldarg.0', ...LER_INDICE, 'ldelem !!T', 'stelem !!T']),
        'ldloc.1',
        'ret',
    ]
);

// `s[inicio:fim:passo]` num texto: um texto novo, com as unidades UTF-16 escolhidas.
const FATIAR_TEXTO = montarMetodo(
    `.method assembly static string 'fatiar_texto_intervalo'(string colecao, ${ARGUMENTOS})`,
    6,
    `${LISTA_INTEIROS} V_0, class [mscorlib]System.Text.StringBuilder V_1, int32 V_2`,
    [
        'ldarg.0',
        'callvirt instance int32 [mscorlib]System.String::get_Length()',
        ...OBTER_INDICES,
        'newobj instance void [mscorlib]System.Text.StringBuilder::.ctor()',
        'stloc.1',
        ...percorrerIndices([
            'ldloc.1',
            'ldarg.0',
            ...LER_INDICE,
            'callvirt instance char [mscorlib]System.String::get_Chars(int32)',
            'callvirt instance class [mscorlib]System.Text.StringBuilder [mscorlib]System.Text.StringBuilder::Append(char)',
            'pop',
        ]),
        'ldloc.1',
        'callvirt instance string [mscorlib]System.Object::ToString()',
        'ret',
    ]
);

export type TipoColecaoIntervalo = 'vetor' | 'tupla' | 'texto';

export const AUXILIARES_DE_INTERVALO_CIL: Record<TipoColecaoIntervalo, string> = {
    vetor: FATIAR_VETOR,
    tupla: FATIAR_TUPLA,
    texto: FATIAR_TEXTO,
};

// Os auxiliares de intervalo em uso, mais o `indices_intervalo`, que todos chamam.
export function montarAuxiliaresDeIntervalo(tipos: Set<TipoColecaoIntervalo>): string {
    if (!tipos.size) return '';
    return [...tipos].map((tipo) => AUXILIARES_DE_INTERVALO_CIL[tipo]).join('') + INDICES_INTERVALO;
}
