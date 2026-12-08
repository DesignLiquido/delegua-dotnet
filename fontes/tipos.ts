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
}

export interface ParametroCompilado {
    nome: string;
    tipoDelegua: string;
    tipoCil: string;
}

export interface FuncaoCompilada {
    nome: string;
    nomeCil: string;
    tipoRetornoDelegua: string;
    tipoRetornoCil: string;
    parametros: ParametroCompilado[];
}

export interface MetodoClasseCompilado {
    nome: string;
    nomeCil: string;
    tipoRetornoDelegua: string;
    tipoRetornoCil: string;
    parametros: ParametroCompilado[];
    eConstrutor: boolean;
    sintetico?: boolean;
}

export interface CampoClasseCompilado {
    nome: string;
    tipoDelegua: string;
    tipoCil: string;
}

export interface ClasseCompilada {
    nome: string;
    superClasseNome: string | null;
    metodos: Map<string, MetodoClasseCompilado>;
    campos: Map<string, CampoClasseCompilado>;
}

export interface EstadoCompilacao {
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

export const MAPA_TIPOS_CIL: Record<string, string> = {
    inteiro: 'int32',
    numero: 'float64',
    logico: 'bool',
    texto: 'string',
    vazio: 'void',
};
export const TIPO_LISTA_CIL = 'class [mscorlib]System.Collections.Generic.List`1';
export const TIPO_DICIONARIO_CIL = 'class [mscorlib]System.Collections.Generic.Dictionary`2';
