import {
    Agrupamento,
    Atribuir,
    AvaliadorSintatico,
    Bloco,
    Chamada,
    Classe,
    Const,
    Continua,
    Declaracao,
    DefinirValor,
    Dupla,
    Enquanto,
    ErroAvaliadorSintatico,
    Escolha,
    Expressao,
    Falhar,
    Fazer,
    FuncaoConstruto,
    FuncaoDeclaracao,
    Isto,
    Lexador,
    Literal,
    Para,
    ParaCada,
    Retorna,
    Se,
    Super,
    Sustar,
    Var,
    Variavel,
} from '@designliquido/delegua';

import { AlargamentoDeVariavel, PresencaDeVariavel, Recompilacao, TipoDeParametroInferido, anotarLinha } from './compilador-base';
import { ErroCompilador } from './erros/erro-compilador';
import { TEXTO_OU_NULO_CIL } from './escrita';
import { CompiladorExpressoes } from './expressoes';
import { NORMALIZAR_INDICE_CIL } from './indice-cil';
import { TEXTO_DE_NUMERO_CIL } from './numero-cil';
import { EXIGIR_PRESENCA_CIL } from './inferencia-tipos';
import { montarAuxiliaresDeIntervalo } from './intervalo-cil';
import { ORDENAR_CHAVES_CIL } from './ordenacao-chaves-cil';
import { AUXILIARES_DE_TEXTO_CIL } from './texto-cil';
import { ENCAIXAR_VETOR_CIL } from './vetor-cil';
import {
    BlocoProtegido,
    CampoClasseCompilado,
    ClasseCompilada,
    FinalmenteEmulado,
    FuncaoCompilada,
    MAPA_TIPOS_CIL,
    MetodoClasseCompilado,
    ParametroCompilado,
    TIPO_EXCECAO,
    VariavelLocal,
    instrucaoCarregarTexto,
    instrucaoValorPadrao,
    normalizarTipo,
    obterTipoElementoVetor,
    obterTiposDicionario,
    tipoEhDicionario,
    tipoEhNumerico,
    tipoEhTexto,
    tipoEhVetor,
    tipoGuardaNuloEmPresenca,
} from './tipos';

/**
 * Diz se as declarações saem do próprio bloco: um `retorna` em qualquer ponto, ou um
 * `sustar`/`continua` fora de um laço aberto dentro delas. Desce por todos os nós filhos
 * (blocos, `se`, `escolha`, `tente`), menos funções e classes.
 */
function contemSaidaDeBloco(no: any, dentroDeLaco: boolean, visitados = new Set<any>()): boolean {
    if (!no || typeof no !== 'object' || visitados.has(no)) return false;
    visitados.add(no);

    if (Array.isArray(no)) {
        return no.some((filho) => contemSaidaDeBloco(filho, dentroDeLaco, visitados));
    }
    if (no instanceof Retorna) return true;
    if (no instanceof Sustar || no instanceof Continua) return !dentroDeLaco;
    if (no instanceof FuncaoDeclaracao || no instanceof Classe) return false;

    const ehLaco = no instanceof Enquanto || no instanceof Para || no instanceof ParaCada || no instanceof Fazer;
    return Object.values(no).some((filho) => contemSaidaDeBloco(filho, dentroDeLaco || ehLaco, visitados));
}

/**
 * Diz se o corpo de uma função devolve valor: um `retorna` com valor em qualquer ponto,
 * fora de funções e classes aninhadas.
 */
function devolveValor(no: any, visitados = new Set<any>()): boolean {
    if (!no || typeof no !== 'object' || visitados.has(no)) return false;
    visitados.add(no);

    if (no instanceof Retorna) return no.valor !== null && no.valor !== undefined;
    if (no instanceof FuncaoDeclaracao || no instanceof FuncaoConstruto || no instanceof Classe) return false;
    return Object.values(no).some((filho) => devolveValor(filho, visitados));
}

// Os nomes das variáveis de iteração de `para cada`: um, ou a chave e o valor do par.
function nomesDeIteracao(paraCada: ParaCada): string[] {
    const variavel: any = paraCada.variavelIteracao;
    if (variavel instanceof Dupla) {
        return [String((variavel.primeiro as Literal).valor), String((variavel.segundo as Literal).valor)];
    }
    return [variavel?.simbolo?.lexema];
}

type ConstrutorEfetivo = (nomeClasse: string) => { construtor: FuncaoDeclaracao; classe: string } | undefined;

/** O que difere entre função global e método de classe em `compilarCorpoDeMetodo`. */
interface CorpoDeMetodo {
    corpo: Declaracao[];
    parametros: ParametroCompilado[];
    /** Índice do argumento do primeiro parâmetro: 0 em função global; 1 em método, em que o 0 é `isto`. */
    primeiroArgumento: number;
    /** Nome na mensagem do fim de corpo sem `retorna`: `f` ou `Classe.metodo`. */
    nomeParaMensagens: string;
    tipoRetornoDelegua: string;
    funcaoAtual: FuncaoCompilada | null;
    metodoClasseAtual: MetodoClasseCompilado | null;
    /** A linha `.method`, montada depois do corpo. */
    cabecalho: () => string;
    /** Recuo das chaves do método: nenhum em função global, dois espaços dentro da classe. */
    recuoDasChaves: string;
}

// Limite de tentativas de `compilar()`: proteção contra um defeito que faça a geração
// recomeçar sem fim (ver `Recompilacao`).
const LIMITE_TENTATIVAS_DE_COMPILACAO = 1000;

/**
 * O parser de Delégua guarda em `erros`, além dos `ErroAvaliadorSintatico`, exceções
 * comuns lançadas durante a análise, sem linha: um `Error` do construtor de `Atribuir`
 * (`d["a"][0] += 1`) ou um `TypeError` em entrada truncada. Esta subclasse anota cada
 * erro sem linha com a do último símbolo lido quando ele foi lançado. Na recuperação de
 * uma declaração, `sincronizar` avança antes de o erro entrar na lista; por isso a linha
 * é lida antes, ali.
 */
class AvaliadorSintaticoComLinha extends AvaliadorSintatico {
    readonly linhasDosErros = new WeakMap<object, number>();
    private linhaAntesDeSincronizar: number | undefined;

    constructor() {
        super();
        let erros: any[] = [];
        Object.defineProperty(this, 'erros', {
            configurable: true,
            enumerable: true,
            get: () => erros,
            set: (lista: any[]) => {
                erros = lista;
                const acrescentar = lista.push;
                lista.push = (...itens: any[]) => {
                    for (const item of itens) {
                        if (item && typeof item === 'object' && typeof item.linha !== 'number') {
                            const linha = this.linhaAntesDeSincronizar ?? this.simbolos[this.atual - 1]?.linha;
                            if (typeof linha === 'number') this.linhasDosErros.set(item, linha);
                        }
                    }
                    this.linhaAntesDeSincronizar = undefined;
                    return acrescentar.apply(lista, itens);
                };
            },
        });
    }

    protected sincronizar(indiceInicioDeclaracao?: number): void {
        this.linhaAntesDeSincronizar = this.simbolos[this.atual - 1]?.linha;
        super.sincronizar(indiceInicioDeclaracao);
    }

    /**
     * Nas funções, `funcao.tipoExplicito` diz se o tipo de retorno foi anotado; nos métodos
     * de classe, o parser não o preenche. Aqui ele é preenchido também nos métodos: o
     * método começa no nome (`this.atual`), e o tipo é anotado quando o `)` que fecha os
     * parâmetros é seguido de `:`.
     */
    protected async analisarMembroMetodo(
        ehEstatico: boolean,
        modificadorAcesso: any,
        ehAbstratoPadrao: boolean,
        ehAbstrata: boolean,
        ehEstrangeira: boolean,
        metodos: FuncaoDeclaracao[],
        docAtual: any
    ): Promise<void> {
        const inicio = this.atual;
        const quantidade = metodos.length;
        await super.analisarMembroMetodo(ehEstatico, modificadorAcesso, ehAbstratoPadrao, ehAbstrata, ehEstrangeira, metodos, docAtual);
        if (metodos.length <= quantidade) return;

        let profundidade = 0;
        for (let indice = inicio + 1; indice < this.simbolos.length; indice++) {
            const tipo = this.simbolos[indice].tipo;
            if (tipo === 'PARENTESE_ESQUERDO') profundidade++;
            if (tipo === 'PARENTESE_DIREITO' && --profundidade === 0) {
                if (this.simbolos[indice + 1]?.tipo === 'DOIS_PONTOS') metodos[quantidade].funcao.tipoExplicito = true;
                return;
            }
        }
    }
}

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
export class CompiladorDotnet extends CompiladorExpressoes {
    // `var x = nulo` sem tipo e a primeira atribuição a `x` (ver `marcarPrimeirasAtribuicoesDeNulo`).
    private primeiraAtribuicaoDeNulo: Map<Var | Const, Atribuir>;

    constructor() {
        super();
        this.lexador = new Lexador();
        this.avaliadorSintatico = new AvaliadorSintaticoComLinha();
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
        for (
            let prototipo = Object.getPrototypeOf(this);
            prototipo && prototipo !== Object.prototype;
            prototipo = Object.getPrototypeOf(prototipo)
        ) {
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
                        ? resultado.catch((erro: unknown) => {
                              throw anotarLinha(erro, no);
                          })
                        : resultado;
                } catch (erro) {
                    throw anotarLinha(erro, no);
                }
            };
        }
    }

    async compilar(codigo: string[]): Promise<string> {
        this.declaracoesAlargadas = new Set();
        this.globaisAlargadas = new Set();
        this.tiposDeParametros = new Map();
        this.nomesQueRecebemLeituraOpcional = new Set();
        const declaracoes = await this.analisarCodigo(codigo);

        // Cada `var` sem tipo que se mostra `numero` e cada parâmetro sem tipo cujo tipo uma
        // chamada define ou alarga recomeça a geração, já com a descoberta aplicada
        // (`Recompilacao`), como cada variável que precisa de presença. Cada tentativa
        // aplica uma descoberta nova, e as descobertas só definem ou alargam tipos e
        // acrescentam presenças, então o laço termina; o limite protege contra defeitos.
        for (let tentativa = 1; ; tentativa++) {
            try {
                return await this.compilarDeclaracoes(declaracoes);
            } catch (erro) {
                if (!(erro instanceof Recompilacao) || !this.aplicarRecompilacao(erro)) {
                    throw erro;
                }
                if (tentativa >= LIMITE_TENTATIVAS_DE_COMPILACAO) {
                    throw new ErroCompilador(
                        `Erro interno do compilador: a geração do código não se estabilizou em ${LIMITE_TENTATIVAS_DE_COMPILACAO} tentativas.`
                    );
                }
            }
        }
    }

    // Guarda a descoberta de uma tentativa para as seguintes. Falso se ela não é nova.
    private aplicarRecompilacao(sinal: Recompilacao): boolean {
        if (sinal instanceof AlargamentoDeVariavel) {
            if (this.declaracoesAlargadas.has(sinal.declaracao)) return false;
            this.declaracoesAlargadas.add(sinal.declaracao);
            if (sinal.global) this.globaisAlargadas.add(sinal.declaracao.simbolo.lexema);
            return true;
        }

        if (sinal instanceof TipoDeParametroInferido) {
            if (this.tiposDeParametros.get(sinal.parametro) === sinal.tipo) return false;
            this.tiposDeParametros.set(sinal.parametro, sinal.tipo);
            return true;
        }

        if (sinal instanceof PresencaDeVariavel) {
            if (this.nomesQueRecebemLeituraOpcional.has(sinal.nome)) return false;
            this.nomesQueRecebemLeituraOpcional.add(sinal.nome);
            return true;
        }

        return false;
    }

    private async compilarDeclaracoes(declaracoes: Declaracao[]): Promise<string> {
        this.instrucoes = [];
        this.variaveis = new Map();
        this.locaisDeclarados = [];
        this.locaisTemporarios = [];
        this.proximoIndiceLocal = 0;
        this.proximoRotulo = 0;
        this.pilhaRotulosLoop = [];
        this.blocosProtegidos = [];
        this.retornoProtegido = null;
        this.funcoes = new Map();
        this.classes = new Map();
        this.nomesDeClasses = new Set();
        this.declaracoesDeTopo = new Set(declaracoes);
        this.metodosCompilados = [];
        this.classesCompiladas = [];
        this.usaTextoDeObjeto = false;
        this.usaOrdenacaoChaves = false;
        this.metodosTextoDeColecao = new Map();
        this.usaTextoJson = false;
        this.usaTextoOuNulo = false;
        this.usaExigenciaPresenca = false;
        this.usaNormalizacaoIndice = false;
        this.usaTextoDeNumero = false;
        this.auxiliaresDeTexto = new Set();
        this.auxiliaresDeIntervalo = new Set();
        this.usaEncaixarVetor = false;
        this.funcaoAtual = null;
        this.classeAtual = null;
        this.metodoClasseAtual = null;
        this.declaracoesGlobais = new Set();
        this.globais = new Map();
        this.camposGlobais = [];
        this.nomesQueRecebemNulo = new Set();
        this.primeiraAtribuicaoDeNulo = new Map();
        this.parametrosComArgumentoSemTipo = new Set();

        for (const declaracao of declaracoes) {
            if (declaracao instanceof Classe) {
                this.nomesDeClasses.add(declaracao.simbolo.lexema);
            }
        }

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

        for (const declaracao of declaracoes) {
            if (!(declaracao instanceof Classe)) continue;
            try {
                this.verificarHerancaSemCiclo(declaracao.simbolo.lexema);
            } catch (erro) {
                throw anotarLinha(erro, declaracao);
            }
        }

        this.marcarPropriedadesSemValorInicial(declaracoes);
        this.marcarVariaveisGlobais(declaracoes);
        this.marcarVariaveisQueRecebemNulo(declaracoes);
        this.marcarPrimeirasAtribuicoesDeNulo(declaracoes);

        // Funções e classes são compiladas depois do código de topo, quando todas as
        // variáveis globais e seus tipos já estão registrados.
        const ehFuncaoOuClasse = (declaracao: Declaracao) => declaracao instanceof FuncaoDeclaracao || declaracao instanceof Classe;
        for (const declaracao of declaracoes.filter((declaracao) => !ehFuncaoOuClasse(declaracao))) {
            await declaracao.aceitar(this as any);
        }
        for (const declaracao of declaracoes.filter(ehFuncaoOuClasse)) {
            await declaracao.aceitar(this as any);
        }

        this.recusarParametrosSemTipoIndefinidos(declaracoes);
        return this.montarModulo();
    }

    /**
     * Ao fim de uma tentativa sem descobertas, um parâmetro sem tipo explícito que continua
     * sem tipo não recebeu, em nenhuma chamada compilada, um argumento de tipo conhecido. A
     * função ou o método dele não foi compilado (nem as chamadas a ele), e o programa é
     * recusado, apontando a declaração.
     */
    private recusarParametrosSemTipoIndefinidos(declaracoes: Declaracao[]): void {
        const parametros: ParametroCompilado[] = [];
        for (const declaracao of declaracoes) {
            if (declaracao instanceof FuncaoDeclaracao) {
                parametros.push(...(this.funcoes.get(declaracao.simbolo.lexema)?.parametros || []));
            }
            if (declaracao instanceof Classe) {
                for (const metodo of this.classes.get(declaracao.simbolo.lexema)?.metodos.values() || []) {
                    parametros.push(...metodo.parametros);
                }
            }
        }

        const parametro = parametros.find((candidato) => candidato.semTipo && candidato.tipoDelegua === undefined);
        if (!parametro) return;

        const { no, dono, linha } = parametro.semTipo;
        const motivo = this.parametrosComArgumentoSemTipo.has(no)
            ? 'as chamadas só passam a ele valores sem tipo próprio (nulo, [] ou {})'
            : 'nenhuma chamada passa a ele um valor de tipo conhecido';
        throw new ErroCompilador(
            `Parâmetro '${parametro.nome}' ${dono} não tem tipo explícito, e ${motivo}; ` +
                `declare o tipo, como em \`${parametro.nome}: texto\`.`,
            linha
        );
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
                throw new ErroCompilador('Fim inesperado do arquivo.', simbolos[simbolos.length - 1].linha);
            }

            // Outras exceções do parser: um `Error` com mensagem para o usuário, ou uma
            // falha interna dele (`TypeError` etc.), que não deve chegar como erro de JavaScript.
            if (erro instanceof Error) {
                // Fora da lista, a exceção escapou de `analisar`, e o parser parou onde ela nasceu.
                const linha =
                    (this.avaliadorSintatico as AvaliadorSintaticoComLinha).linhasDosErros.get(erro) ??
                    simbolos[this.avaliadorSintatico.atual - 1]?.linha;
                const mensagem =
                    erro.constructor === Error ? erro.message : `Erro interno do avaliador sintático de Delégua: ${erro.message}`;
                throw new ErroCompilador(mensagem, linha);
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
        const classesCompiladas = this.classesCompiladas.map(
            ({ nome, texto }) => texto + (this.usaTextoDeObjeto ? `\n${this.montarMetodoTextoDeObjeto(nome)}\n` : '') + '}'
        );
        const escreveNoConsole = [...this.instrucoes, ...this.metodosCompilados, ...classesCompiladas].some((trecho) =>
            trecho.includes('[mscorlib]System.Console::Write')
        );
        const configuracaoSaida = escreveNoConsole ? PROLOGO_SAIDA_UTF8.map((instrucao) => `    ${instrucao}\n`).join('') : '';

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
            (classesCompiladas.length ? `\n${classesCompiladas.join('\n\n')}\n` : '') +
            (this.usaOrdenacaoChaves ? ORDENAR_CHAVES_CIL : '') +
            [...this.metodosTextoDeColecao.values()]
                .map(
                    (metodo) => `
${metodo.corpo}`
                )
                .join('') +
            (this.usaTextoJson ? this.montarMetodoTextoJson() : '') +
            (this.usaTextoOuNulo ? TEXTO_OU_NULO_CIL : '') +
            (this.usaExigenciaPresenca ? EXIGIR_PRESENCA_CIL : '') +
            (this.usaNormalizacaoIndice ? NORMALIZAR_INDICE_CIL : '') +
            (this.usaTextoDeNumero ? TEXTO_DE_NUMERO_CIL : '') +
            [...this.auxiliaresDeTexto].map((nome) => AUXILIARES_DE_TEXTO_CIL[nome]).join('') +
            montarAuxiliaresDeIntervalo(this.auxiliaresDeIntervalo) +
            (this.usaEncaixarVetor ? ENCAIXAR_VETOR_CIL : '')
        );
    }

    /**
     * O `ToString()` de uma classe, com o texto que o interpretador mostra para os objetos
     * dela: `<[ Nome métodos=[...] propriedades=[...] ]>`, com os métodos declarados na
     * própria classe (o construtor incluído), na ordem da declaração, e as propriedades de
     * toda a cadeia de herança, da base para a derivada. Sobrescreve o de `System.Object`,
     * para que o texto siga o tipo do objeto em execução.
     */
    private montarMetodoTextoDeObjeto(nomeClasse: string): string {
        const cadeia: ClasseCompilada[] = [];
        for (let classe = this.classes.get(nomeClasse); classe; classe = this.classes.get(classe.superClasseNome)) {
            cadeia.unshift(classe);
        }

        const metodos = [...this.classes.get(nomeClasse).metodos.keys()];
        const propriedades = [...new Set(cadeia.flatMap((classe) => [...classe.campos.keys()]))];
        const texto = `<[ ${nomeClasse} métodos=[${metodos.join(', ')}] propriedades=[${propriedades.join(', ')}] ]>`;
        return (
            `.method public hidebysig virtual instance string ToString() cil managed\n` +
            `  {\n` +
            `    .maxstack 1\n` +
            `    ${instrucaoCarregarTexto(texto)}\n` +
            `    ret\n` +
            `  }`
        );
    }

    private async emitirComparacaoIgualdadeComLocal(local: VariavelLocal, construto: any): Promise<void> {
        const tipoConstruto = this.resolverTipoConstruto(construto);

        if (!this.tiposCompativeisParaIgualdade(local.tipoDelegua, tipoConstruto)) {
            throw new ErroCompilador(
                `Não pode comparar valor do tipo '${local.tipoDelegua}' com caso do tipo '${tipoConstruto}' em 'escolha'.`
            );
        }

        // Valor primitivo: `caso nulo` vale quando a presença está desligada, e os demais
        // casos exigem a presença ligada.
        if (tipoGuardaNuloEmPresenca(local.tipoDelegua)) {
            if (tipoConstruto === 'nulo') {
                await this.emitirNuloSemValor(construto);
                if (local.presenca) {
                    this.emitirCarregamentoVariavel(local.presenca);
                    this.instrucoes.push('ldc.i4.0', 'ceq');
                } else {
                    this.instrucoes.push('ldc.i4.0');
                }
                return;
            }

            if (local.presenca) {
                await this.emitirComparacaoIgualdadeComLocal({ ...local, presenca: undefined }, construto);
                this.emitirCarregamentoVariavel(local.presenca);
                this.instrucoes.push('and');
                return;
            }
        }

        if (tipoEhNumerico(local.tipoDelegua) && tipoEhNumerico(tipoConstruto)) {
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

    private extrairTipoRetornoFuncao(declaracao: FuncaoDeclaracao): string {
        const tipoExplicito = declaracao.funcao.tipo;
        if (tipoExplicito && tipoExplicito !== 'qualquer') {
            return normalizarTipo(tipoExplicito);
        }

        for (const item of declaracao.funcao.corpo) {
            if (item instanceof Retorna) {
                return normalizarTipo(item.tipo || 'vazio');
            }
        }

        return 'vazio';
    }

    /**
     * Parâmetros de uma função ou método. Um parâmetro sem tipo explícito só é aceito
     * quando o tipo de retorno é explícito ou a função não devolve valor (um construtor
     * nunca devolve): o tipo de retorno não pode depender dele. O tipo do parâmetro vem dos
     * argumentos das chamadas (`conferirParametrosSemTipo`); até uma delas o definir, fica
     * `undefined`, e a função não é compilada. `nomeDescrito` abre a mensagem de erro
     * (`Função 'f'`), `dono` descreve a função nas demais (`da função 'f'`), e
     * `exemploRetorno` é o começo da declaração, antes dos parâmetros (`funcao f`).
     */
    private registrarParametros(
        declaracao: FuncaoDeclaracao,
        nomeDescrito: string,
        dono: string,
        exemploRetorno: string,
        ehConstrutor = false
    ): ParametroCompilado[] {
        const { funcao } = declaracao;
        const semTipo = (parametro: any) => normalizarTipo(parametro.tipoDado || 'qualquer') === 'qualquer';
        const primeiroSemTipo = funcao.parametros.find(semTipo);
        const retornoExplicito = funcao.tipoExplicito && normalizarTipo(funcao.tipo || 'qualquer') !== 'qualquer';
        if (primeiroSemTipo && !retornoExplicito && !ehConstrutor && devolveValor(funcao.corpo)) {
            const nomeParametro = primeiroSemTipo.nome.lexema;
            throw new ErroCompilador(
                `${nomeDescrito} tem parâmetro sem tipo explícito ('${nomeParametro}') e devolve valor sem tipo de retorno explícito; ` +
                    `declare o tipo do parâmetro, como em \`${nomeParametro}: inteiro\`, ou o de retorno, como em ` +
                    `\`${exemploRetorno}(${funcao.parametros.map((parametro: any) => parametro.nome.lexema).join(', ')}): inteiro\`.`,
                declaracao.linha
            );
        }

        return funcao.parametros.map((parametro: any) => {
            const nome = parametro.nome.lexema;
            if (!semTipo(parametro)) {
                const tipoDelegua = normalizarTipo(parametro.tipoDado);
                return { nome, tipoDelegua, tipoCil: this.mapearTipoCil(tipoDelegua) };
            }

            const tipoDelegua = this.tiposDeParametros.get(parametro);
            return {
                nome,
                tipoDelegua,
                tipoCil: tipoDelegua === undefined ? undefined : this.mapearTipoCil(tipoDelegua),
                semTipo: { no: parametro, dono, linha: declaracao.linha },
            };
        });
    }

    private registrarAssinaturaFuncao(declaracao: FuncaoDeclaracao): void {
        const nome = declaracao.simbolo.lexema;
        if (this.funcoes.has(nome)) {
            throw new ErroCompilador(`Função '${nome}' já declarada.`);
        }

        const parametros = this.registrarParametros(declaracao, `Função '${nome}'`, `da função '${nome}'`, `funcao ${nome}`);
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
            return normalizarTipo(tipoExplicito);
        }

        for (const item of metodo.funcao.corpo) {
            if (item instanceof Retorna) {
                return normalizarTipo(item.tipo || 'vazio');
            }
        }

        return 'vazio';
    }

    /**
     * No interpretador, uma propriedade `inteiro` declarada na classe começa sem valor
     * (`undefined`, escrita como `nulo`), assim como as anotadas `número`, `real`, `decimal`
     * e `lógico`; só `numero` e `logico`, sem acento, começam com `0` e `falso`. Essas
     * propriedades ganham um campo de presença (`CampoClasseCompilado.presenca`), lido como
     * as variáveis com presença, salvo quando todo objeto que as tem recebe um valor para
     * elas no início do construtor (`construtorIniciaPropriedade`), o caso comum.
     */
    private marcarPropriedadesSemValorInicial(declaracoes: Declaracao[]): void {
        const declaracoesDeClasse = new Map<string, Classe>();
        for (const declaracao of declaracoes) {
            if (declaracao instanceof Classe) declaracoesDeClasse.set(declaracao.simbolo.lexema, declaracao);
        }

        // O construtor que roda ao criar um objeto da classe, com a classe que o declara: o
        // da classe mais próxima na cadeia que declarar um (`emitirChamadaConstrutor`).
        const construtorEfetivo: ConstrutorEfetivo = (nomeClasse) => {
            for (let classe = this.classes.get(nomeClasse); classe; classe = this.classes.get(classe.superClasseNome)) {
                const construtor = declaracoesDeClasse.get(classe.nome)?.metodos.find((metodo) => metodo.simbolo.lexema === 'construtor');
                if (construtor) return { construtor, classe: classe.nome };
            }
            return undefined;
        };
        const descendeDe = (nomeClasse: string, base: string): boolean => {
            for (let classe = this.classes.get(nomeClasse); classe; classe = this.classes.get(classe.superClasseNome)) {
                if (classe.nome === base) return true;
            }
            return false;
        };

        for (const [nomeClasse, declaracao] of declaracoesDeClasse) {
            for (const propriedade of declaracao.propriedades || []) {
                const campo = this.classes.get(nomeClasse).campos.get(propriedade.nome.lexema);
                if (!tipoGuardaNuloEmPresenca(campo.tipoDelegua) || ['numero', 'logico'].includes(propriedade.tipo)) continue;

                const sempreIniciada = [...this.classes.keys()]
                    .filter((nome) => descendeDe(nome, nomeClasse))
                    .every((nome) => this.construtorIniciaPropriedade(construtorEfetivo(nome), campo.nome, construtorEfetivo));
                if (!sempreIniciada) campo.presenca = `'${campo.nome}$presente'`;
            }
        }
    }

    /**
     * Diz se o construtor dá valor à propriedade antes que ela possa ser lida: percorre as
     * instruções do início do corpo enquanto forem `isto.x = valor` ou `super(...)` cujos
     * valores e argumentos não citem `isto` nem `super` (só por eles o objeto em construção
     * é alcançável), ou instruções que não citem nenhum dos dois nem contenham `retorna`, e
     * para na primeira que for outra coisa.
     */
    private construtorIniciaPropriedade(
        efetivo: ReturnType<ConstrutorEfetivo>,
        nomeCampo: string,
        construtorEfetivo: ConstrutorEfetivo
    ): boolean {
        const citaObjeto = (no: any, visitados = new Set<any>()): boolean => {
            if (!no || typeof no !== 'object' || visitados.has(no)) return false;
            visitados.add(no);
            if (no instanceof Isto || no instanceof Super) return true;
            return Object.values(no).some((filho) => citaObjeto(filho, visitados));
        };

        for (const instrucao of efetivo?.construtor.funcao.corpo || []) {
            const expressao: any = instrucao instanceof Expressao ? instrucao.expressao : undefined;
            if (expressao instanceof DefinirValor && expressao.objeto instanceof Isto && !citaObjeto(expressao.valor)) {
                if (expressao.nome.lexema === nomeCampo) return true;
                continue;
            }
            // Uma instrução que não alcança o objeto nem sai do construtor (`escreva(x)`).
            if (!citaObjeto(instrucao) && !contemSaidaDeBloco(instrucao, true)) continue;
            // `super(...)` roda o construtor efetivo da base, que pode ler a propriedade se
            // não lhe der valor no início.
            if (expressao instanceof Chamada && expressao.entidadeChamada instanceof Super && !citaObjeto(expressao.argumentos)) {
                const base = this.classes.get(efetivo.classe).superClasseNome;
                return Boolean(base) && this.construtorIniciaPropriedade(construtorEfetivo(base), nomeCampo, construtorEfetivo);
            }
            return false;
        }
        return false;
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

            const tipoPropriedade = normalizarTipo(propriedade.tipo || 'qualquer');
            if (tipoPropriedade === 'qualquer') {
                throw new ErroCompilador(`Propriedade '${nome}.${nomePropriedade}' requer tipo explícito nesta fase do compilador.`);
            }

            campos.set(nomePropriedade, {
                nome: nomePropriedade,
                tipoDelegua: tipoPropriedade,
                tipoCil: this.mapearTipoCil(tipoPropriedade),
                declarado: true,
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

            const parametros = this.registrarParametros(
                metodo,
                `Método '${nome}.${nomeMetodoOriginal}'`,
                nomeMetodoOriginal === 'construtor' ? `do construtor '${nome}'` : `do método '${nome}.${nomeMetodoOriginal}'`,
                nomeMetodoOriginal,
                nomeMetodoOriginal === 'construtor'
            );

            // O construtor do usuário vira o método de instância `'construtor'`, chamado
            // depois do `.ctor()` (ver `visitarDeclaracaoClasse`).
            const tipoRetornoDelegua = this.extrairTipoRetornoMetodoClasse(metodo);
            metodos.set(nomeMetodoOriginal, {
                nome: nomeMetodoOriginal,
                nomeCil: nomeMetodoOriginal === 'construtor' ? "'construtor'" : nomeMetodoOriginal,
                tipoRetornoDelegua,
                tipoRetornoCil: this.mapearTipoCil(tipoRetornoDelegua),
                parametros,
                eConstrutor: nomeMetodoOriginal === 'construtor',
            });
        }

        // Herança cíclica, inclusive de si mesma, é recusada depois do registro de todas as
        // classes (`verificarHerancaSemCiclo`).
        const superClasseNome = declaracao.superClasses?.[0]?.simbolo?.lexema || declaracao.superClasses?.[0]?.lexema || null;
        this.classes.set(nome, {
            nome,
            superClasseNome,
            metodos,
            campos,
        });
    }

    async visitarDeclaracaoVar(declaracao: Var | Const): Promise<any> {
        if (!declaracao.inicializador) {
            this.declararVariavelSemValor(declaracao);
            return;
        }

        // `declaracao.tipo` é preenchido pelo parser a partir do tipo do inicializador
        // quando não há anotação explícita — e sofre da mesma generalização de
        // 'número' descrita em `resolverTipoConstruto`. Só confia nele quando o
        // usuário anotou o tipo explicitamente (`var x: inteiro = 10`). `var x = nulo`
        // sem tipo compila como `var x: T = nulo`, com o tipo deduzido da primeira atribuição.
        const tipoDeclarado = this.ehDeclaracaoNulaSemTipo(declaracao)
            ? this.deduzirTipoDeVariavelNula(declaracao)
            : declaracao.tipoExplicito
              ? normalizarTipo(declaracao.tipo)
              : undefined;
        const tipoInicializador = tipoDeclarado
            ? this.resolverTipoParaDestino(declaracao.inicializador, tipoDeclarado)
            : this.resolverTipoConstruto(declaracao.inicializador);
        let tipoDelegua = tipoDeclarado ?? tipoInicializador;
        if (tipoDelegua === 'inteiro' && this.ehDeclaracaoAlargada(declaracao)) {
            tipoDelegua = 'numero';
        }
        if (tipoDelegua === 'nulo') {
            throw new ErroCompilador(
                `Variável '${declaracao.simbolo.lexema}' declarada com nulo requer tipo explícito nesta fase do compilador, ` +
                    `como em \`var ${declaracao.simbolo.lexema}: texto = nulo\`.`,
                declaracao.linha
            );
        }
        const nuloEmPresenca = tipoInicializador === 'nulo' && tipoGuardaNuloEmPresenca(tipoDelegua);
        // `var y: inteiro = 2.5` guarda `2`: o interpretador trunca o valor (`parseInt`).
        const truncar = tipoDelegua === 'inteiro' && tipoInicializador === 'numero' && this.declaracaoTruncaNumero(declaracao);
        if (!nuloEmPresenca && !truncar && !this.tipoAtribuivel(tipoInicializador, tipoDelegua)) {
            throw new ErroCompilador(
                `Variável '${declaracao.simbolo.lexema}' é '${tipoDelegua}', mas recebeu '${tipoInicializador}'.`,
                declaracao.linha
            );
        }

        const global = this.declaracoesGlobais.has(declaracao);
        // Uma redeclaração de topo reaproveita o campo (e o de presença) da anterior.
        const presencaGlobalAnterior = global ? this.globalRedeclarada(declaracao, tipoDelegua)?.presenca : undefined;
        const nome = declaracao.simbolo.lexema;
        const criarPresenca = () =>
            presencaGlobalAnterior ??
            (global ? this.criarCampoGlobal(`${nome}_presente`, 'logico') : this.reservarLocalTemporario('logico'));
        let presenca: VariavelLocal | undefined;

        // `var n: inteiro = nulo`: a variável começa com o valor padrão e a presença desligada.
        if (nuloEmPresenca) {
            presenca = criarPresenca();
            await this.emitirNuloSemValor(declaracao.inicializador);
            this.instrucoes.push('ldc.i4.0');
            this.emitirArmazenamentoVariavel(presenca);
            this.instrucoes.push(instrucaoValorPadrao(this.mapearTipoCil(tipoDelegua)));
            const variavelNula = this.declararVariavel(declaracao, tipoDelegua);
            variavelNula.presenca = presenca;
            this.emitirArmazenamentoVariavel(variavelNula);
            return;
        }

        const opcional = await this.emitirLeituraOpcional(declaracao.inicializador);
        if (opcional) {
            presenca = criarPresenca();
            this.emitirArmazenamentoVariavel(presenca);
            this.emitirCarregamentoVariavel(opcional);
            if (tipoDelegua === 'numero' && opcional.tipoDelegua === 'inteiro') {
                this.instrucoes.push('conv.r8');
            }
            if (truncar) this.instrucoes.push('conv.ovf.i4');
        } else {
            await this.emitirConstrutoParaTipoEsperado(declaracao.inicializador, tipoDelegua);
            if (truncar) this.instrucoes.push('conv.ovf.i4');
            presenca =
                presencaGlobalAnterior ??
                (tipoGuardaNuloEmPresenca(tipoDelegua) && this.nomesQueRecebemNulo.has(nome) ? criarPresenca() : undefined);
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
            variavel.tipoExplicito = declaracao.tipoExplicito;
            variavel.declaracao = declaracao;
            variavel.truncaNumero = tipoDelegua === 'inteiro' && this.declaracaoTruncaNumero(declaracao);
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
            tipoExplicito: declaracao.tipoExplicito,
            declaracao,
            truncaNumero: tipoDelegua === 'inteiro' && this.declaracaoTruncaNumero(declaracao),
        };
        this.declararLocal(nome, local);
        return local;
    }

    /**
     * Uma variável `inteiro` que recebe um `numero` o trunca, como no interpretador, quando
     * o tipo `inteiro` vem da declaração: anotado (`var y: inteiro = 1`) ou deduzido pelo
     * parser (`var c = inteiro("3")`, `var g = t.tamanho()`, `var d = f()` com `f` inteira),
     * que o interpretador guarda e usa para converter (`parseInt`). Nas demais, o parser
     * deduz `número`, e o interpretador guarda o real; aqui elas são alargadas para
     * `numero` (`AlargamentoDeVariavel`).
     */
    private declaracaoTruncaNumero(declaracao: Var | Const): boolean {
        return normalizarTipo(declaracao.tipo || 'qualquer') === 'inteiro';
    }

    // `var` alargada para `numero` numa tentativa anterior de `compilar()`. As redeclarações
    // de uma global compartilham o campo, e por isso são alargadas juntas.
    private ehDeclaracaoAlargada(declaracao: Var | Const): boolean {
        return (
            !this.declaracaoTruncaNumero(declaracao) &&
            (this.declaracoesAlargadas.has(declaracao) ||
                (this.declaracoesGlobais.has(declaracao) && this.globaisAlargadas.has(declaracao.simbolo.lexema)))
        );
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

    /**
     * Marca os nomes das variáveis que recebem `nulo` numa declaração ou atribuição, seja
     * o literal, seja outra variável marcada (`x = y`). Uma declaração sem valor
     * (`var n: inteiro`) também conta: como no interpretador, a variável começa nula. As
     * variáveis `inteiro`, `numero` e
     * `logico` com esses nomes ganham um local (ou campo) de presença: na declaração, ou no
     * início da função ou método, para parâmetros. A marcação é por nome, em todo o
     * programa: uma variável homônima em outro escopo também ganha a presença, sem efeito
     * no resultado. Os nomes que receberam uma leitura opcional numa tentativa anterior
     * (`PresencaDeVariavel`) entram marcados.
     */
    private marcarVariaveisQueRecebemNulo(declaracoes: Declaracao[]): void {
        this.nomesQueRecebemLeituraOpcional.forEach((nome) => this.nomesQueRecebemNulo.add(nome));
        const atribuicoes: Array<{ nome: string; valor: any }> = [];
        const visitados = new Set<any>();
        const coletar = (no: any): void => {
            if (!no || typeof no !== 'object' || visitados.has(no)) return;
            visitados.add(no);
            if ((no instanceof Var || no instanceof Const) && no.inicializador) {
                atribuicoes.push({ nome: no.simbolo.lexema, valor: no.inicializador });
            } else if (no instanceof Var || no instanceof Const) {
                this.nomesQueRecebemNulo.add(no.simbolo.lexema);
            }
            if (no instanceof Atribuir && no.alvo instanceof Variavel && !no.indice) {
                atribuicoes.push({ nome: no.alvo.simbolo.lexema, valor: no.valor });
            }
            for (const valor of Object.values(no)) {
                coletar(valor);
            }
        };
        declaracoes.forEach(coletar);

        for (let mudou = true; mudou;) {
            mudou = false;
            for (const { nome, valor } of atribuicoes) {
                let origem = valor;
                while (origem instanceof Agrupamento) origem = (origem as any).expressao;
                const recebeNulo =
                    (origem instanceof Literal && origem.valor === null) ||
                    (origem instanceof Variavel && this.nomesQueRecebemNulo.has(origem.simbolo.lexema));
                if (recebeNulo && !this.nomesQueRecebemNulo.has(nome)) {
                    this.nomesQueRecebemNulo.add(nome);
                    mudou = true;
                }
            }
        }
    }

    // `var x = nulo` (ou `const`) sem tipo explícito.
    private ehDeclaracaoNulaSemTipo(no: any): boolean {
        return (no instanceof Var || no instanceof Const) && !no.tipoExplicito && this.ehLiteralNulo(no.inicializador);
    }

    private ehLiteralNulo(construto: any): boolean {
        while (construto instanceof Agrupamento) construto = (construto as any).expressao;
        return construto instanceof Literal && construto.valor === null;
    }

    /**
     * Para cada `var x = nulo` sem tipo, acha a primeira atribuição de um valor (não nulo)
     * a `x` na ordem do código, entre as declarações seguintes do mesmo bloco, inclusive em
     * blocos aninhados e, para variável de topo, em funções e classes (as declaradas antes
     * dela entram por último). Uma redeclaração de `x` esconde a variável até o fim do
     * bloco, e um parâmetro ou variável de `para cada` chamado `x`, no corpo deles.
     */
    private marcarPrimeirasAtribuicoesDeNulo(declaracoes: Declaracao[]): void {
        const buscar = (no: any, nome: string, visitados: Set<any>): Atribuir | undefined => {
            if (!no || typeof no !== 'object' || visitados.has(no)) return undefined;
            visitados.add(no);
            if (Array.isArray(no)) {
                for (const item of no) {
                    const atribuicao = buscar(item, nome, visitados);
                    if (atribuicao) return atribuicao;
                    if ((item instanceof Var || item instanceof Const) && item.simbolo.lexema === nome) return undefined;
                }
                return undefined;
            }

            if (
                no instanceof Atribuir &&
                no.alvo instanceof Variavel &&
                no.alvo.simbolo.lexema === nome &&
                !no.indice &&
                !this.ehLiteralNulo(no.valor)
            ) {
                return no;
            }
            if (no instanceof FuncaoDeclaracao && no.funcao.parametros.some((parametro: any) => parametro.nome.lexema === nome)) {
                return undefined;
            }
            if (no instanceof ParaCada && nomesDeIteracao(no).includes(nome)) {
                return undefined;
            }

            for (const valor of Object.values(no)) {
                const atribuicao = buscar(valor, nome, visitados);
                if (atribuicao) return atribuicao;
            }
            return undefined;
        };

        const percorrer = (no: any, visitados: Set<any>): void => {
            if (!no || typeof no !== 'object' || visitados.has(no)) return;
            visitados.add(no);
            if (Array.isArray(no)) {
                no.forEach((item, posicao) => {
                    if (!this.ehDeclaracaoNulaSemTipo(item)) return;
                    const nome = item.simbolo.lexema;
                    const funcoesAnteriores =
                        no === declaracoes
                            ? no.slice(0, posicao).filter((anterior) => anterior instanceof FuncaoDeclaracao || anterior instanceof Classe)
                            : [];
                    const atribuicao = buscar(no.slice(posicao + 1), nome, new Set()) ?? buscar(funcoesAnteriores, nome, new Set());
                    if (atribuicao) this.primeiraAtribuicaoDeNulo.set(item, atribuicao);
                });
            }
            for (const valor of Object.values(no)) {
                percorrer(valor, visitados);
            }
        };
        percorrer(declaracoes, new Set());
    }

    /**
     * Tipo de uma `var x = nulo` sem tipo: como no interpretador, a variável assume o tipo
     * do primeiro valor atribuído a ela (`marcarPrimeirasAtribuicoesDeNulo`). O valor é
     * resolvido na declaração, com as variáveis visíveis nela (sem a própria `x`): se ele
     * usa uma variável declarada depois, um parâmetro ou a variável de um laço, é erro. A
     * redeclaração de uma global já tipada reaproveita o tipo dela.
     */
    private deduzirTipoDeVariavelNula(declaracao: Var | Const): string {
        const nome = declaracao.simbolo.lexema;
        const anterior = this.declaracoesGlobais.has(declaracao) ? this.globais.get(nome) : undefined;
        if (anterior) return anterior.tipoDelegua;

        const atribuicao = this.primeiraAtribuicaoDeNulo.get(declaracao);
        const exemplo = `declare o tipo, como em \`var ${nome}: texto = nulo\``;
        if (!atribuicao) {
            throw new ErroCompilador(
                `Variável '${nome}' recebe nulo sem tipo explícito e sem atribuição posterior que defina o tipo; ${exemplo}.`,
                declaracao.linha
            );
        }

        const escopo = this.variaveis;
        this.variaveis = new Map(escopo);
        this.variaveis.delete(nome);
        let tipo: string;
        try {
            tipo = this.resolverTipoConstruto(atribuicao.valor);
        } catch {
            tipo = undefined;
        } finally {
            this.variaveis = escopo;
        }
        if (!tipo || tipo === 'nulo' || tipo === 'vazio') {
            throw new ErroCompilador(
                `Não foi possível deduzir o tipo da variável '${nome}' pela atribuição da linha ${atribuicao.linha}; ${exemplo}.`,
                declaracao.linha
            );
        }
        return tipo;
    }

    // Parâmetros `inteiro`, `numero` e `logico` que recebem `nulo` no corpo ganham um local
    // de presença, ligado no início do método.
    private criarPresencaDeParametros(parametros: ParametroCompilado[]): void {
        for (const parametro of parametros) {
            if (!tipoGuardaNuloEmPresenca(parametro.tipoDelegua) || !this.nomesQueRecebemNulo.has(parametro.nome)) continue;
            const variavel = this.variaveis.get(parametro.nome);
            variavel.presenca = this.reservarLocalTemporario('logico');
            this.instrucoes.push('ldc.i4.1');
            this.emitirArmazenamentoVariavel(variavel.presenca);
        }
    }

    /**
     * `var n: inteiro` sem valor: como no interpretador, a variável começa nula, a cada vez
     * que a declaração executa (num laço, a cada volta; numa redeclaração de topo, no campo
     * compartilhado). Tipos de referência recebem `null`; `inteiro`, `numero` e `logico`
     * recebem o valor padrão, com a presença desligada (`marcarVariaveisQueRecebemNulo`
     * marca o nome, e a declaração cria a presença).
     */
    private declararVariavelSemValor(declaracao: Var | Const): void {
        const nome = declaracao.simbolo.lexema;
        const tipoDelegua = declaracao.tipoExplicito ? normalizarTipo(declaracao.tipo) : 'qualquer';
        if (tipoDelegua === 'qualquer') {
            throw new ErroCompilador(
                `Variável '${nome}' declarada sem valor inicial requer tipo explícito nesta fase do compilador.`,
                declaracao.linha
            );
        }

        const global = this.declaracoesGlobais.has(declaracao);
        const anterior = global ? this.globalRedeclarada(declaracao, tipoDelegua) : undefined;
        let presenca: VariavelLocal | undefined;
        if (tipoGuardaNuloEmPresenca(tipoDelegua)) {
            presenca =
                anterior?.presenca ??
                (global ? this.criarCampoGlobal(`${nome}_presente`, 'logico') : this.reservarLocalTemporario('logico'));
        }

        const variavel = this.declararVariavel(declaracao, tipoDelegua);
        this.instrucoes.push(instrucaoValorPadrao(variavel.tipoCil));
        this.emitirArmazenamentoVariavel(variavel);
        if (presenca) {
            variavel.presenca = presenca;
            this.instrucoes.push('ldc.i4.0');
            this.emitirArmazenamentoVariavel(presenca);
        }
    }

    // Comentários não geram código. Os que ficam dentro de literais de vetor e de
    // dicionário o parser já descarta de `elementos`, `chaves` e `valores`.
    async visitarDeclaracaoComentario(): Promise<any> {}

    async visitarDeclaracaoDeExpressao(declaracao: Expressao): Promise<any> {
        await this.emitirConstrutoComoDeclaracao(declaracao.expressao);
    }

    async visitarExpressaoBloco(declaracao: Bloco): Promise<any> {
        await this.emitirDeclaracoesEmNovoEscopo(declaracao.declaracoes);
    }

    /**
     * Compila declarações num escopo próprio, como o interpretador faz com blocos, casos
     * de `escolha` e os blocos de `tente`. Uma `var` interna sombreia a externa até o fim
     * do escopo; atribuições a variáveis externas continuam usando o local de fora.
     * `iniciarEscopo` roda já dentro do escopo novo, antes das declarações.
     */
    private async emitirDeclaracoesEmNovoEscopo(declaracoes: Declaracao[], iniciarEscopo?: () => void): Promise<void> {
        const escopoAnterior = this.variaveis;
        this.variaveis = new Map(escopoAnterior);
        try {
            iniciarEscopo?.();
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

        // Um valor primitivo que pode ser nulo leva a presença junto (`caso nulo`).
        const presencaEscolha =
            tipoGuardaNuloEmPresenca(tipoEscolha) && this.ehLeituraOpcional(declaracao.identificadorOuLiteral)
                ? this.reservarLocalTemporario('logico')
                : undefined;
        const localEscolha = this.reservarLocalTemporario(tipoEscolha);
        if (presencaEscolha) {
            const opcional = await this.emitirLeituraOpcional(declaracao.identificadorOuLiteral);
            this.emitirArmazenamentoVariavel(presencaEscolha);
            this.emitirCarregamentoVariavel(opcional);
            localEscolha.presenca = presencaEscolha;
        } else {
            await declaracao.identificadorOuLiteral.aceitar(this as any);
        }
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
            // O parser de Delégua 1.29.1 entrega `var` e `const` do `padrão` como uma lista
            // dentro da lista de declarações, que o interpretador também não executa.
            const lista: any = declaracao.caminhoPadrao.declaracoes.find((item: any) => Array.isArray(item));
            if (lista) {
                throw new ErroCompilador(
                    "Declaração de variável no bloco 'padrão' de 'escolha' não é suportada: o parser de Delégua a entrega num formato que nem o interpretador executa.",
                    lista[0]?.linha
                );
            }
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
        const metodoBase = classe.superClasseNome ? this.localizarMetodoClasse(classe.superClasseNome, metodo.nome) : null;
        if (!metodoBase) {
            return 'newslot virtual';
        }

        // O tipo de um parâmetro sem tipo vem das chamadas ao próprio método, e as duas
        // assinaturas poderiam divergir.
        if ([metodo, metodoBase.metodo].some((alvo) => alvo.parametros.some((parametro) => parametro.semTipo))) {
            throw new ErroCompilador(
                `Método '${classe.nome}.${metodo.nome}' sobrescreve '${metodoBase.classeDona.nome}.${metodo.nome}', e parâmetros sem tipo ` +
                    'explícito em métodos sobrescritos ainda não são suportados; declare os tipos dos parâmetros nos dois métodos.'
            );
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

    /**
     * Como no interpretador, as propriedades de texto declaradas na classe começam com o
     * texto vazio, e não com `nulo` (as numéricas e lógicas começam com zero e falso, que
     * já são os valores padrão do .NET).
     */
    private instrucoesIniciarCamposTexto(classe: ClasseCompilada): string[] {
        return [...classe.campos.values()]
            .filter((campo) => campo.declarado && campo.tipoDelegua === 'texto')
            .flatMap((campo) => ['ldarg 0', 'ldstr ""', `stfld string class ${classe.nome}::${campo.nome}`]);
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

        // Parâmetro sem tipo que nenhuma chamada definiu ainda (`recusarParametrosSemTipoIndefinidos`).
        if (metodoClasse.parametros.some((parametro) => parametro.tipoDelegua === undefined)) {
            return '';
        }

        // O construtor não é virtual: `super(...)` e a criação do objeto o chamam com `call`.
        const modificadores = metodoClasse.eConstrutor ? '' : `${modificadoresVirtuais} `;
        return this.compilarCorpoDeMetodo({
            corpo: declaracaoMetodo.funcao.corpo,
            parametros: metodoClasse.parametros,
            primeiroArgumento: 1,
            nomeParaMensagens: `${this.classeAtual.nome}.${metodoClasse.nome}`,
            tipoRetornoDelegua: metodoClasse.tipoRetornoDelegua,
            funcaoAtual: null,
            metodoClasseAtual: metodoClasse,
            cabecalho: () =>
                `.method public hidebysig ${modificadores}instance ${metodoClasse.tipoRetornoCil} ${metodoClasse.nomeCil}(${metodoClasse.parametros
                    .map((parametro) => `${parametro.tipoCil} ${parametro.nome}`)
                    .join(', ')}) cil managed`,
            recuoDasChaves: '  ',
        });
    }

    /**
     * Compila o corpo de uma função global ou de um método de classe e devolve o texto do
     * método CIL: estado próprio do método (restaurado no fim), parâmetros e suas presenças,
     * as declarações do corpo, o fim de corpo (com o `retornoProtegido`), `.maxstack` e
     * `.locals init`. O que difere entre os dois vem em `metodo`.
     */
    private async compilarCorpoDeMetodo(metodo: CorpoDeMetodo): Promise<string> {
        const estadoAnterior = this.capturarEstadoCompilacao();
        this.instrucoes = [];
        this.variaveis = new Map(this.globais);
        this.locaisDeclarados = [];
        this.locaisTemporarios = [];
        this.proximoIndiceLocal = 0;
        this.pilhaRotulosLoop = [];
        this.blocosProtegidos = [];
        this.retornoProtegido = null;
        this.funcaoAtual = metodo.funcaoAtual;
        this.metodoClasseAtual = metodo.metodoClasseAtual;

        try {
            for (let indice = 0; indice < metodo.parametros.length; indice++) {
                const parametro = metodo.parametros[indice];
                this.variaveis.set(parametro.nome, {
                    indice: indice + metodo.primeiroArgumento,
                    tipoCil: parametro.tipoCil,
                    tipoDelegua: parametro.tipoDelegua,
                    armazenamento: 'argumento',
                });
            }
            this.criarPresencaDeParametros(metodo.parametros);

            for (const item of metodo.corpo) {
                await item.aceitar(this as any);
            }

            this.emitirFimDeCorpo(metodo.nomeParaMensagens, metodo.tipoRetornoDelegua);

            const locaisOrdenados = [...this.locaisDeclarados, ...this.locaisTemporarios].sort((a, b) => a.indice - b.indice);
            const linhaLocais = locaisOrdenados.length
                ? `    .locals init (${locaisOrdenados.map((local) => `${local.tipoCil} V_${local.indice}`).join(', ')})\n`
                : '';
            const corpo = this.instrucoes.map((instrucao) => `    ${instrucao}`).join('\n');

            return (
                `${metodo.cabecalho()}\n` +
                `${metodo.recuoDasChaves}{\n` +
                `    .maxstack ${this.calcularLimitePilha()}\n` +
                linhaLocais +
                (corpo ? corpo + '\n' : '') +
                `${metodo.recuoDasChaves}}`
            );
        } finally {
            this.restaurarEstadoCompilacao(estadoAnterior);
        }
    }

    async visitarDeclaracaoClasse(declaracao: Classe): Promise<any> {
        // Só as classes de topo são registradas; uma homônima num bloco ou método seria
        // compilada de novo com os membros da de topo.
        if (!this.declaracoesDeTopo.has(declaracao)) {
            throw new ErroCompilador('Classes só podem ser declaradas no topo do programa nesta fase do compilador.');
        }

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

            // Toda classe tem um `.ctor()` sem parâmetros, que só chama o da base e dá às
            // propriedades de texto o valor inicial. O construtor do usuário é o método
            // `'construtor'`, que a criação do objeto chama depois do `.ctor()` (ver
            // `emitirChamadaConstrutor`). Assim, como no interpretador, o construtor da base
            // só executa por `super(...)`, em qualquer ponto e quantas vezes for chamado, e
            // a classe sem construtor usa o da base mais próxima que tiver um.
            const chamadaBase = classe.superClasseNome
                ? `call instance void class ${classe.superClasseNome}::.ctor()`
                : 'call instance void [mscorlib]System.Object::.ctor()';
            const metodosCompilados: string[] = [
                `.method public hidebysig specialname rtspecialname instance void .ctor() cil managed\n` +
                    `  {\n` +
                    `    .maxstack 8\n` +
                    `    ldarg 0\n` +
                    `    ${chamadaBase}\n` +
                    this.instrucoesIniciarCamposTexto(classe)
                        .map((instrucao) => `    ${instrucao}\n`)
                        .join('') +
                    `    ret\n` +
                    `  }`,
            ];

            for (const metodo of metodosOrdenados) {
                metodosCompilados.push(await this.compilarMetodoClasse(metodo));
            }

            const campos = [...classe.campos.values()]
                .map(
                    (campo) =>
                        `  .field public ${campo.tipoCil} ${campo.nome}` +
                        (campo.presenca ? `\n  .field public bool ${campo.presenca}` : '')
                )
                .join('\n');

            this.classesCompiladas.push({
                nome: classe.nome,
                texto:
                    `.class public auto ansi beforefieldinit ${classe.nome}\n` +
                    // Em `extends` o tipo base é nomeado sem o prefixo `class`; com ele, o ilasm
                    // gera um TypeSpec, e o runtime recusa carregar a classe derivada.
                    `       extends ${classe.superClasseNome || '[mscorlib]System.Object'}\n` +
                    `{\n` +
                    (campos ? `${campos}\n\n` : '') +
                    `${metodosCompilados.join('\n\n')}\n`,
            });
        } finally {
            this.restaurarEstadoCompilacao(estadoAnterior);
            this.classeAtual = null;
        }
    }

    async visitarDeclaracaoDefinicaoFuncao(declaracao: FuncaoDeclaracao): Promise<any> {
        if (this.funcaoAtual || this.metodoClasseAtual) {
            throw new ErroCompilador('Funções aninhadas ainda não são suportadas neste compilador.');
        }
        if (!this.declaracoesDeTopo.has(declaracao)) {
            throw new ErroCompilador('Funções só podem ser declaradas no topo do programa nesta fase do compilador.');
        }

        const funcao = this.funcoes.get(declaracao.simbolo.lexema);
        if (!funcao) {
            throw new ErroCompilador(`Função '${declaracao.simbolo.lexema}' não registrada.`);
        }

        // Parâmetro sem tipo que nenhuma chamada definiu ainda (`recusarParametrosSemTipoIndefinidos`).
        if (funcao.parametros.some((parametro) => parametro.tipoDelegua === undefined)) {
            return;
        }

        // Funções aninhadas são recusadas acima: aqui não há método de classe em compilação.
        this.metodosCompilados.push(
            await this.compilarCorpoDeMetodo({
                corpo: declaracao.funcao.corpo,
                parametros: funcao.parametros,
                primeiroArgumento: 0,
                nomeParaMensagens: funcao.nome,
                tipoRetornoDelegua: funcao.tipoRetornoDelegua,
                funcaoAtual: funcao,
                metodoClasseAtual: null,
                cabecalho: () =>
                    `.method public static ${funcao.tipoRetornoCil} ${funcao.nomeCil}(${funcao.parametros
                        .map((parametro) => `${parametro.tipoCil} '${parametro.nome}'`)
                        .join(', ')}) cil managed`,
                recuoDasChaves: '',
            })
        );
    }

    async visitarDeclaracaoEnquanto(declaracao: Enquanto): Promise<any> {
        const rotuloInicio = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        this.emitirRotulo(rotuloInicio);
        await this.emitirSaltoCondicional(declaracao.condicao, rotuloFim, false);

        this.empilharRotulosLoop(rotuloInicio, rotuloFim);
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
        const tipoColecao = this.resolverTipoConstruto(declaracao.vetorOuDicionario);
        if (declaracao.variavelIteracao instanceof Dupla) {
            if (!tipoEhDicionario(tipoColecao)) {
                throw new ErroCompilador(
                    `'para cada' com par chave-valor suportado apenas em dicionários, mas recebeu '${tipoColecao}'.`,
                    declaracao.linha
                );
            }
            await this.emitirParaCadaDicionario(declaracao, tipoColecao);
            return;
        }

        let tipoElemento: string;
        if (tipoEhVetor(tipoColecao)) {
            tipoElemento = obterTipoElementoVetor(tipoColecao);
        } else if (tipoEhTexto(tipoColecao)) {
            tipoElemento = 'texto';
        } else if (tipoEhDicionario(tipoColecao)) {
            // O interpretador dá a cada volta uma dupla `("chave", valor)`, que não se indexa e
            // é escrita com aspas; as tuplas do compilador não têm essa forma.
            throw new ErroCompilador(
                "'para cada' com uma só variável em dicionário não é suportado nesta fase do compilador; use 'para cada {chave, valor} em dicionario'.",
                declaracao.linha
            );
        } else {
            throw new ErroCompilador(
                `'para cada' suportado apenas em vetores, textos e dicionários nesta fase do compilador, mas recebeu '${tipoColecao}'.`,
                declaracao.linha
            );
        }

        const nome = (declaracao.variavelIteracao as Variavel).simbolo.lexema;
        const visivelAntes = this.variaveis.get(nome);
        const variavel = this.obterVariavelDeIteracao(nome, tipoElemento);

        const colecao = this.reservarLocalTemporario(tipoColecao);
        const indice = this.reservarLocalTemporario('inteiro');
        const rotuloInicio = this.gerarRotulo();
        const rotuloProximo = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        // A coleção é avaliada com a variável de fora, que ela pode citar (`para cada x em x`).
        if (visivelAntes) this.variaveis.set(nome, visivelAntes);
        await declaracao.vetorOuDicionario.aceitar(this as any);
        this.variaveis.set(nome, variavel);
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
        if (tipoEhTexto(tipoColecao)) {
            this.instrucoes.push('ldc.i4.1', 'callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
        } else {
            this.instrucoes.push(`callvirt instance !0 ${this.mapearTipoCil(tipoColecao)}::get_Item(int32)`);
        }
        this.emitirArmazenamentoVariavelDeIteracao(variavel);

        this.empilharRotulosLoop(rotuloProximo, rotuloFim);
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

    /**
     * A variável de iteração de `para cada`, que pertence ao escopo de fora, como no
     * interpretador: reaproveita uma variável já visível do mesmo tipo (que não seja
     * constante) e continua visível depois do laço com o último valor.
     */
    private obterVariavelDeIteracao(nome: string, tipo: string): VariavelLocal {
        let variavel = this.variaveis.get(nome);
        if (!variavel || variavel.tipoDelegua !== tipo || variavel.constante) {
            variavel = {
                indice: this.proximoIndiceLocal++,
                tipoCil: this.mapearTipoCil(tipo),
                tipoDelegua: tipo,
                armazenamento: 'local',
            };
            this.declararLocal(nome, variavel);
            if (tipoGuardaNuloEmPresenca(tipo) && this.nomesQueRecebemNulo.has(nome)) {
                variavel.presenca = this.reservarLocalTemporario('logico');
            }
        }
        return variavel;
    }

    private emitirArmazenamentoVariavelDeIteracao(variavel: VariavelLocal): void {
        this.emitirArmazenamentoVariavel(variavel);
        if (variavel.presenca) {
            this.instrucoes.push('ldc.i4.1');
            this.emitirArmazenamentoVariavel(variavel.presenca);
        }
    }

    /**
     * `para cada {chave, valor} em d`. Como no interpretador, que percorre um
     * `Object.entries` tirado no início do laço, a iteração anda por uma cópia do
     * dicionário, na ordem de `chaves()`: chaves e valores mudados no corpo não
     * aparecem no laço. A chave é sempre `texto`; as duas variáveis seguem as regras da
     * de `para cada` em vetor (escopo de fora, reaproveitamento por tipo).
     */
    private async emitirParaCadaDicionario(declaracao: ParaCada, tipoColecao: string): Promise<void> {
        const [nomeChave, nomeValor] = nomesDeIteracao(declaracao);
        if (nomeChave === nomeValor) {
            throw new ErroCompilador(
                `'para cada' com par chave-valor requer nomes diferentes para a chave e o valor, mas recebeu '${nomeChave}' nos dois.`,
                declaracao.linha
            );
        }

        const tipoDicionarioCil = this.mapearTipoCil(tipoColecao);
        const copia = this.reservarLocalTemporario(tipoColecao);
        const chaves = this.reservarLocalTemporario('texto()');
        const indice = this.reservarLocalTemporario('inteiro');
        const rotuloInicio = this.gerarRotulo();
        const rotuloProximo = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        await declaracao.vetorOuDicionario.aceitar(this as any);
        this.instrucoes.push(
            `newobj instance void ${tipoDicionarioCil}::.ctor(class [mscorlib]System.Collections.Generic.IDictionary\`2<!0, !1>)`,
            'dup'
        );
        this.emitirArmazenamentoVariavel(copia);
        this.emitirChavesOrdenadas(tipoDicionarioCil);
        this.emitirArmazenamentoVariavel(chaves);
        this.instrucoes.push('ldc.i4.0');
        this.emitirArmazenamentoVariavel(indice);

        // Declaradas depois da avaliação do dicionário, que pode citar uma variável
        // homônima de fora (`para cada {k, v} em v`).
        const chave = this.obterVariavelDeIteracao(nomeChave, 'texto');
        const valor = this.obterVariavelDeIteracao(nomeValor, obterTiposDicionario(tipoColecao).valor);

        this.emitirRotulo(rotuloInicio);
        this.emitirCarregamentoVariavel(indice);
        this.emitirCarregamentoVariavel(chaves);
        this.instrucoes.push('ldlen', 'conv.i4', `bge ${rotuloFim}`);

        this.emitirCarregamentoVariavel(chaves);
        this.emitirCarregamentoVariavel(indice);
        this.instrucoes.push('ldelem.ref');
        this.emitirArmazenamentoVariavelDeIteracao(chave);
        this.emitirCarregamentoVariavel(copia);
        this.emitirCarregamentoVariavel(chave);
        this.instrucoes.push(`callvirt instance !1 ${tipoDicionarioCil}::get_Item(!0)`);
        this.emitirArmazenamentoVariavelDeIteracao(valor);

        this.empilharRotulosLoop(rotuloProximo, rotuloFim);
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
        this.empilharRotulosLoop(rotuloCondicao, rotuloFim);
        try {
            await declaracao.caminhoFazer.aceitar(this as any);
        } finally {
            this.pilhaRotulosLoop.pop();
        }

        this.emitirRotulo(rotuloCondicao);
        await this.emitirSaltoCondicional(declaracao.condicaoEnquanto, rotuloInicio, true);
        this.emitirRotulo(rotuloFim);
    }

    /**
     * `tente`, com `pegue`, `senão` e `finalmente`. No CIL, um bloco protegido tem catch ou
     * finally, não os dois: com ambos, o try/catch fica dentro de um try/finally externo.
     * Como no interpretador, o `senão` roda depois do `tente` só quando ele termina sem
     * exceção (um `retorna`, `sustar` ou `continua` no `tente` salta por cima dele), antes do
     * `finalmente` e fora do alcance dos `pegue`: uma exceção no `senão` passa pelo
     * `finalmente` e segue adiante. Por isso ele fica depois do try/catch, ainda dentro do
     * try/finally; sem `pegue`, logo depois do corpo do `tente`.
     */
    async visitarDeclaracaoTente(declaracao: any): Promise<any> {
        const caminhoSenao: Declaracao[] | null = declaracao.caminhoSenao;
        const caminhoFinalmente: Declaracao[] | null = declaracao.caminhoFinalmente;
        if ((declaracao.caminhoPegue || []).length === 0 && !caminhoFinalmente && !caminhoSenao) {
            throw new ErroCompilador("'tente' requer ao menos um bloco 'pegue', 'senão' ou 'finalmente'.");
        }
        // Sem nenhum `pegue` que case, o `tente` compila como se não os tivesse: a exceção
        // passa pelo `finalmente` e segue adiante.
        const blocosPegue = (declaracao.caminhoPegue || []).filter((bloco: any) => this.peguePodeCasar(bloco));

        if (caminhoFinalmente && contemSaidaDeBloco(caminhoFinalmente, false)) {
            await this.emitirTenteComFinalmenteEmulado(declaracao.caminhoTente || [], blocosPegue, caminhoSenao, caminhoFinalmente);
            return;
        }

        const rotuloFim = this.gerarRotulo();
        // Sem `finalmente`, o `tente` sem `pegue` e o `senão` ficam fora de bloco protegido.
        const emitirBloco = (declaracoes: Declaracao[]) =>
            caminhoFinalmente ? this.emitirBlocoProtegido('tente', declaracoes) : this.emitirDeclaracoesEmNovoEscopo(declaracoes);
        if (caminhoFinalmente) {
            this.instrucoes.push('.try');
            this.instrucoes.push('{');
        }

        if (blocosPegue.length === 0) {
            await emitirBloco(declaracao.caminhoTente || []);
        } else {
            await this.emitirTenteComPegue(declaracao.caminhoTente || [], blocosPegue, rotuloFim, Boolean(caminhoSenao));
        }

        if (caminhoSenao) {
            await emitirBloco(caminhoSenao);
        }

        if (caminhoFinalmente) {
            this.instrucoes.push(`leave ${rotuloFim}`);
            this.instrucoes.push('}');
            this.instrucoes.push('finally');
            this.instrucoes.push('{');
            await this.emitirBlocoProtegido('finalmente', caminhoFinalmente);
            this.instrucoes.push('endfinally');
            this.instrucoes.push('}');
        }

        this.emitirRotulo(rotuloFim);
    }

    /**
     * `tente` cujo `finalmente` sai do bloco por `retorna`, `sustar` ou `continua`. O CIL não
     * permite saltar para fora de um `finally`, então o `finalmente` fica depois da região
     * protegida, que é um try/catch de qualquer exceção (`FinalmenteEmulado`). Toda saída da
     * região passa por ele: o fim normal (ação 0), a exceção (ação 1, guardada num local) e
     * cada `retorna`, `sustar` ou `continua` de dentro (ações 2 em diante, gravadas por
     * `emitirSaidaDeBloco`). Depois do `finalmente`, a ação pendente é retomada: a exceção é
     * lançada de novo, e a saída segue para o seu destino. Como no interpretador, um salto
     * do próprio `finalmente` a substitui, e uma exceção pendente é descartada.
     */
    private async emitirTenteComFinalmenteEmulado(
        caminhoTente: Declaracao[],
        blocosPegue: any[],
        caminhoSenao: Declaracao[] | null,
        caminhoFinalmente: Declaracao[]
    ): Promise<void> {
        const quadro: FinalmenteEmulado = {
            rotulo: this.gerarRotulo(),
            acao: this.reservarLocalTemporario('inteiro'),
            saidas: [],
        };
        // A exceção pendente, de tipo fixo: uma classe `Excecao` do programa não a esconde.
        const excecao: VariavelLocal = {
            indice: this.proximoIndiceLocal++,
            tipoCil: MAPA_TIPOS_CIL[TIPO_EXCECAO],
            tipoDelegua: TIPO_EXCECAO,
            armazenamento: 'local',
        };
        this.locaisTemporarios.push(excecao);
        const rotuloFim = this.gerarRotulo();

        this.instrucoes.push('ldc.i4.0');
        this.emitirArmazenamentoVariavel(quadro.acao);
        this.instrucoes.push('.try', '{');
        this.blocosProtegidos.push(quadro);
        try {
            if (blocosPegue.length === 0) {
                await this.emitirBlocoProtegido('tente', caminhoTente);
            } else {
                await this.emitirTenteComPegue(caminhoTente, blocosPegue, quadro.rotulo, Boolean(caminhoSenao));
            }

            if (caminhoSenao) {
                await this.emitirBlocoProtegido('tente', caminhoSenao);
            }
        } finally {
            this.blocosProtegidos.pop();
        }
        this.instrucoes.push(`leave ${quadro.rotulo}`, '}');
        this.instrucoes.push('catch [mscorlib]System.Exception', '{');
        this.emitirArmazenamentoVariavel(excecao);
        this.instrucoes.push('ldc.i4.1');
        this.emitirArmazenamentoVariavel(quadro.acao);
        this.instrucoes.push(`leave ${quadro.rotulo}`, '}');

        this.emitirRotulo(quadro.rotulo);
        await this.emitirDeclaracoesEmNovoEscopo(caminhoFinalmente);

        const rotuloExcecao = this.gerarRotulo();
        const rotulosSaidas = quadro.saidas.map(() => this.gerarRotulo());
        this.emitirCarregamentoVariavel(quadro.acao);
        this.instrucoes.push(`switch (${[rotuloFim, rotuloExcecao, ...rotulosSaidas].join(', ')})`, `br ${rotuloFim}`);
        this.emitirRotulo(rotuloExcecao);
        this.emitirCarregamentoVariavel(excecao);
        this.instrucoes.push('throw');
        for (const [posicao, saida] of quadro.saidas.entries()) {
            this.emitirRotulo(rotulosSaidas[posicao]);
            this.emitirSaidaDeBloco(saida, saida.tipo === 'retorna' ? 0 : saida.rotulos.profundidadeProtegida);
        }
        this.emitirRotulo(rotuloFim);
    }

    /**
     * Diz se um `pegue` pode capturar alguma exceção. Sem tipo, captura todas. Com tipo
     * (`pegue (erro: Excecao)`), o interpretador o escolhe quando o erro é instância do tipo,
     * comparando pelo nome as classes da linhagem do erro, sem conferir se o tipo existe.
     * Todo erro deste compilador é uma `Excecao` do interpretador (de `falhar`, que não aceita
     * objeto, ou do próprio .NET), cuja linhagem é `Excecao` e `Objeto`: com esses dois tipos
     * o `pegue` captura tudo, como um sem tipo, e com qualquer outro nunca é escolhido, e é
     * descartado sem ser compilado.
     */
    private peguePodeCasar(blocoPegue: any): boolean {
        const tipo: string | undefined = blocoPegue.tipoExcecao?.lexema;
        return !tipo || tipo === TIPO_EXCECAO || tipo === 'Objeto';
    }

    /**
     * O try/catch do corpo do `tente` e dos `pegue`. Os `pegue` saem para `rotuloFim`; o
     * corpo, com `senão`, para o rótulo logo depois do try/catch, onde ele começa.
     */
    private async emitirTenteComPegue(caminhoTente: Declaracao[], blocosPegue: any[], rotuloFim: string, comSenao: boolean): Promise<void> {
        const rotuloSenao = comSenao ? this.gerarRotulo() : rotuloFim;
        this.instrucoes.push('.try');
        this.instrucoes.push('{');
        await this.emitirBlocoProtegido('tente', caminhoTente);
        this.instrucoes.push(`leave ${rotuloSenao}`);
        this.instrucoes.push('}');

        for (const blocoPegue of blocosPegue) {
            // `pegue erro { }`: a exceção capturada fica numa variável do escopo do bloco, com
            // o tipo `Excecao` do interpretador. Sem parâmetro, é descartada.
            const nomeErro: string | undefined = blocoPegue.parametro?.lexema;
            if (nomeErro && this.classes.has(TIPO_EXCECAO)) {
                throw new ErroCompilador(
                    `O erro de 'pegue' tem o tipo '${TIPO_EXCECAO}', que a classe '${TIPO_EXCECAO}' do programa esconde; ` +
                        'isso ainda não é suportado neste compilador.',
                    blocoPegue.parametro.linha
                );
            }

            this.instrucoes.push('catch [mscorlib]System.Exception');
            this.instrucoes.push('{');
            if (!nomeErro) {
                this.instrucoes.push('pop');
            }
            await this.emitirBlocoProtegido('tente', blocoPegue.corpo || [], nomeErro);
            this.instrucoes.push(`leave ${rotuloFim}`);
            this.instrucoes.push('}');
        }

        if (comSenao) {
            this.emitirRotulo(rotuloSenao);
        }
    }

    /**
     * Emite um bloco de `tente`, `pegue` ou `finalmente`, para que `retorna`, `sustar` e
     * `continua` dentro dele saibam que estão num bloco protegido (ver `emitirRetorno`).
     * Com `nomeErro`, a exceção no topo da pilha (a entrada de um `catch`) vai para uma
     * variável desse nome, declarada no escopo do bloco.
     */
    private async emitirBlocoProtegido(tipo: BlocoProtegido, declaracoes: Declaracao[], nomeErro?: string): Promise<void> {
        this.blocosProtegidos.push(tipo);
        try {
            await this.emitirDeclaracoesEmNovoEscopo(declaracoes, () => {
                if (!nomeErro) return;
                const erro: VariavelLocal = {
                    indice: this.proximoIndiceLocal++,
                    tipoCil: this.mapearTipoCil(TIPO_EXCECAO),
                    tipoDelegua: TIPO_EXCECAO,
                    armazenamento: 'local',
                };
                this.declararLocal(nomeErro, erro);
                this.emitirArmazenamentoVariavel(erro);
            });
        } finally {
            this.blocosProtegidos.pop();
        }
    }

    async visitarDeclaracaoPara(declaracao: Para): Promise<any> {
        const inicializador = Array.isArray(declaracao.inicializador) ? declaracao.inicializador[0] : declaracao.inicializador;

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

        this.empilharRotulosLoop(rotuloIncremento, rotuloFim);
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
        this.emitirSaltoDeLaco('continua');
    }

    async visitarExpressaoSustar(): Promise<any> {
        this.emitirSaltoDeLaco('sustar');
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

            this.emitirRetorno('vazio');
            return;
        }

        if (!declaracao.valor) {
            throw new ErroCompilador(`'${escopoRetorno.nome}' deve retornar valor.`);
        }

        const tipoValor = this.resolverTipoParaDestino(declaracao.valor, escopoRetorno.tipoRetornoDelegua);
        const tipoCompativel = this.tipoAtribuivel(tipoValor, escopoRetorno.tipoRetornoDelegua);

        if (!tipoCompativel) {
            throw new ErroCompilador(`'${escopoRetorno.nome}' retorna '${escopoRetorno.tipoRetornoDelegua}', mas recebeu '${tipoValor}'.`);
        }

        await this.emitirConstrutoExigindoValor(declaracao.valor, escopoRetorno.tipoRetornoDelegua);

        this.emitirRetorno(escopoRetorno.tipoRetornoDelegua);
    }

    /**
     * `falhar valor`. Como no interpretador, a mensagem do erro é o texto que `escreva`
     * mostraria para o valor (`falhar 42` dá `42`; `falhar nulo`, `nulo`; um vetor,
     * `[1, 2]`). O erro de um `pegue` é lançado de novo como está (`falhar erro`); se for
     * nulo, vira um erro com a mensagem `nulo`. Objetos de classe não são suportados: no
     * interpretador, o próprio objeto passa a ser o erro capturado.
     */
    async visitarExpressaoFalhar(expressao: Falhar | any): Promise<any> {
        if (!expressao.explicacao) {
            throw new ErroCompilador("'falhar' requer uma explicação nesta fase do compilador.");
        }

        const explicacao = expressao.explicacao;
        const tipoExplicacao = this.resolverTipoConstruto(explicacao);
        if (tipoExplicacao === TIPO_EXCECAO) {
            await explicacao.aceitar(this as any);
            if (this.podeSerNulo(explicacao)) {
                const presente = this.gerarRotulo();
                this.instrucoes.push('dup', `brtrue ${presente}`, 'pop', 'ldstr "nulo"');
                this.instrucoes.push('newobj instance void [mscorlib]System.Exception::.ctor(string)');
                this.emitirRotulo(presente);
            }
            this.instrucoes.push('throw');
            return;
        }

        if (this.classes.has(tipoExplicacao)) {
            throw new ErroCompilador(`'falhar' com objeto da classe '${tipoExplicacao}' ainda não é suportado neste compilador.`);
        }

        await this.emitirArgumentoDeEscritaComoTexto(explicacao);
        this.instrucoes.push('newobj instance void [mscorlib]System.Exception::.ctor(string)');
        this.instrucoes.push('throw');
    }
}
