import {
    Agrupamento,
    Atribuir,
    AvaliadorSintatico,
    Bloco,
    Classe,
    Const,
    Declaracao,
    Enquanto,
    ErroAvaliadorSintatico,
    Escolha,
    Expressao,
    Falhar,
    Fazer,
    FuncaoDeclaracao,
    Lexador,
    Literal,
    Para,
    ParaCada,
    Retorna,
    Se,
    Var,
    Variavel,
} from '@designliquido/delegua';

import { anotarLinha } from './compilador-base';
import { ErroCompilador } from './erros/erro-compilador';
import { TEXTO_OU_NULO_CIL } from './escrita';
import { CompiladorExpressoes } from './expressoes';
import { NORMALIZAR_INDICE_CIL } from './indice-cil';
import { ORDENAR_CHAVES_CIL } from './ordenacao-chaves-cil';
import {
    CampoClasseCompilado,
    ClasseCompilada,
    MetodoClasseCompilado,
    ParametroCompilado,
    VariavelLocal,
    instrucaoValorPadrao,
    normalizarTipo,
    obterTipoElementoVetor,
    tipoEhNumerico,
    tipoEhTexto,
    tipoEhVetor,
    tipoGuardaNuloEmPresenca,
} from './tipos';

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
    private proximoMarcadorNulo: number;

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
        this.usaTextoOuNulo = false;
        this.usaNormalizacaoIndice = false;
        this.funcaoAtual = null;
        this.classeAtual = null;
        this.metodoClasseAtual = null;
        this.declaracoesGlobais = new Set();
        this.globais = new Map();
        this.camposGlobais = [];
        this.nomesQueRecebemNulo = new Set();
        this.primeiraAtribuicaoDeNulo = new Map();
        this.proximoMarcadorNulo = 0;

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
        this.marcarVariaveisQueRecebemNulo(declaracoes);
        this.marcarPrimeirasAtribuicoesDeNulo(declaracoes);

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
            (this.usaTextoOuNulo ? TEXTO_OU_NULO_CIL : '') +
            (this.usaNormalizacaoIndice ? NORMALIZAR_INDICE_CIL : '')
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

    private registrarAssinaturaFuncao(declaracao: FuncaoDeclaracao): void {
        const nome = declaracao.simbolo.lexema;
        if (this.funcoes.has(nome)) {
            throw new ErroCompilador(`Função '${nome}' já declarada.`);
        }

        const parametros = declaracao.funcao.parametros.map((parametro: any) => {
            const tipoDelegua = normalizarTipo(parametro.tipoDado || 'qualquer');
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
            return normalizarTipo(tipoExplicito);
        }

        for (const item of metodo.funcao.corpo) {
            if (item instanceof Retorna) {
                return normalizarTipo(item.tipo || 'vazio');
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

            const parametros = metodo.funcao.parametros.map((parametro: any) => {
                const tipoDelegua = normalizarTipo(parametro.tipoDado || 'qualquer');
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

    async visitarDeclaracaoVar(declaracao: Var | Const): Promise<any> {
        if (!declaracao.inicializador) {
            this.declararVariavelSemValor(declaracao);
            return;
        }

        if (this.ehDeclaracaoNulaSemTipo(declaracao)) {
            this.declararVariavelNulaSemTipo(declaracao);
            return;
        }

        // `declaracao.tipo` é preenchido pelo parser a partir do tipo do inicializador
        // quando não há anotação explícita — e sofre da mesma generalização de
        // 'número' descrita em `resolverTipoConstruto`. Só confia nele quando o
        // usuário anotou o tipo explicitamente (`var x: inteiro = 10`).
        const tipoInicializador = declaracao.tipoExplicito
            ? this.resolverTipoParaDestino(declaracao.inicializador, normalizarTipo(declaracao.tipo))
            : this.resolverTipoConstruto(declaracao.inicializador);
        const tipoDelegua = declaracao.tipoExplicito ? normalizarTipo(declaracao.tipo) : tipoInicializador;
        if (tipoDelegua === 'nulo') {
            throw new ErroCompilador(
                `Variável '${declaracao.simbolo.lexema}' declarada com nulo requer tipo explícito nesta fase do compilador, ` +
                    `como em \`var ${declaracao.simbolo.lexema}: texto = nulo\`.`,
                declaracao.linha
            );
        }
        const nuloEmPresenca = tipoInicializador === 'nulo' && tipoGuardaNuloEmPresenca(tipoDelegua);
        if (!nuloEmPresenca && !this.tipoAtribuivel(tipoInicializador, tipoDelegua)) {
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
        } else {
            await this.emitirConstrutoParaTipoEsperado(declaracao.inicializador, tipoDelegua);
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
        };
        this.declararLocal(nome, local);
        return local;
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
     * o literal, seja outra variável marcada (`x = y`). As variáveis `inteiro`, `numero` e
     * `logico` com esses nomes ganham um local (ou campo) de presença: na declaração, ou no
     * início da função ou método, para parâmetros. A marcação é por nome, em todo o
     * programa: uma variável homônima em outro escopo também ganha a presença, sem efeito
     * no resultado.
     */
    private marcarVariaveisQueRecebemNulo(declaracoes: Declaracao[]): void {
        const atribuicoes: Array<{ nome: string; valor: any }> = [];
        const visitados = new Set<any>();
        const coletar = (no: any): void => {
            if (!no || typeof no !== 'object' || visitados.has(no)) return;
            visitados.add(no);
            if ((no instanceof Var || no instanceof Const) && no.inicializador) {
                atribuicoes.push({ nome: no.simbolo.lexema, valor: no.inicializador });
            }
            if (no instanceof Atribuir && no.alvo instanceof Variavel && !no.indice) {
                atribuicoes.push({ nome: no.alvo.simbolo.lexema, valor: no.valor });
            }
            for (const valor of Object.values(no)) {
                coletar(valor);
            }
        };
        declaracoes.forEach(coletar);

        for (let mudou = true; mudou; ) {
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

            if (no instanceof Atribuir && no.alvo instanceof Variavel && no.alvo.simbolo.lexema === nome && !no.indice && !this.ehLiteralNulo(no.valor)) {
                return no;
            }
            if (no instanceof FuncaoDeclaracao && no.funcao.parametros.some((parametro: any) => parametro.nome.lexema === nome)) {
                return undefined;
            }
            if (no instanceof ParaCada && (no.variavelIteracao as any)?.simbolo?.lexema === nome) {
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
                    const funcoesAnteriores = no === declaracoes
                        ? no.slice(0, posicao).filter((anterior) => anterior instanceof FuncaoDeclaracao || anterior instanceof Classe)
                        : [];
                    const atribuicao =
                        buscar(no.slice(posicao + 1), nome, new Set()) ?? buscar(funcoesAnteriores, nome, new Set());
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
     * `var x = nulo` sem tipo: como no interpretador, a variável assume o tipo do primeiro
     * valor atribuído a ela (`marcarPrimeirasAtribuicoesDeNulo`). O tipo é deduzido no
     * primeiro uso da variável que o exige (em geral, essa atribuição), com o escopo desse
     * ponto: por isso a atribuição pode usar variáveis declaradas depois de `x`. Até lá, a
     * declaração deixa um marcador nas instruções, trocado depois pelo valor nulo do tipo
     * (`ldnull`, ou o valor padrão com a presença desligada).
     */
    private declararVariavelNulaSemTipo(declaracao: Var | Const): void {
        const nome = declaracao.simbolo.lexema;
        const atribuicao = this.primeiraAtribuicaoDeNulo.get(declaracao);
        const exemplo = `declare o tipo, como em \`var ${nome}: texto = nulo\``;
        const global = this.declaracoesGlobais.has(declaracao);
        const anterior = global ? this.globais.get(nome) : undefined;
        if (!atribuicao && !anterior) {
            throw new ErroCompilador(
                `Variável '${nome}' recebe nulo sem tipo explícito e sem atribuição posterior que defina o tipo; ${exemplo}.`,
                declaracao.linha
            );
        }

        const local = (anterior ?? {
            indice: global ? -1 : this.proximoIndiceLocal++,
            armazenamento: global ? 'global' : 'local',
        }) as VariavelLocal;
        local.constante = declaracao instanceof Const;
        local.tipoExplicito = false;
        if (global) {
            this.globais.set(nome, local);
            this.variaveis.set(nome, local);
        } else {
            this.declararLocal(nome, local);
        }

        const marcador = `// nulo de '${nome}' (${this.proximoMarcadorNulo++})`;
        const instrucoesDeclaracao = this.instrucoes;
        instrucoesDeclaracao.push(marcador);

        // A redeclaração de uma global já tipada só precisa do valor nulo.
        const trocarMarcador = () => {
            const instrucoes = [instrucaoValorPadrao(local.tipoCil), this.instrucaoArmazenamentoVariavel(local)];
            if (local.presenca) {
                instrucoes.push('ldc.i4.0', this.instrucaoArmazenamentoVariavel(local.presenca));
            }
            instrucoesDeclaracao.splice(instrucoesDeclaracao.indexOf(marcador), 1, ...instrucoes);
        };
        if (anterior) {
            if (tipoGuardaNuloEmPresenca(anterior.tipoDelegua) && !anterior.presenca) {
                anterior.presenca = this.criarCampoGlobal(`${nome}_presente`, 'logico');
            }
            trocarMarcador();
            return;
        }

        let deduzindo = false;
        const fixarTipo = (): void => {
            if (deduzindo) {
                throw new ErroCompilador(
                    `Não foi possível deduzir o tipo da variável '${nome}' pela atribuição da linha ${atribuicao.linha}; ${exemplo}.`
                );
            }

            deduzindo = true;
            let tipo: string;
            try {
                tipo = this.resolverTipoConstruto(atribuicao.valor);
            } catch {
                tipo = undefined;
            } finally {
                deduzindo = false;
            }
            if (!tipo || tipo === 'nulo' || tipo === 'vazio') {
                throw new ErroCompilador(
                    `Não foi possível deduzir o tipo da variável '${nome}' pela atribuição da linha ${atribuicao.linha}; ${exemplo}.`
                );
            }

            const tipoCil = this.mapearTipoCil(tipo);
            if (global) {
                local.nomeCampo = this.criarCampoGlobal(nome, tipo).nomeCampo;
                this.camposGlobais[this.camposGlobais.length - 1] = local;
            }
            const presenca = tipoGuardaNuloEmPresenca(tipo)
                ? global
                    ? this.criarCampoGlobal(`${nome}_presente`, 'logico')
                    : this.reservarLocalTemporario('logico')
                : undefined;
            for (const [campo, valor] of [['tipoDelegua', tipo], ['tipoCil', tipoCil], ['presenca', presenca]] as const) {
                Object.defineProperty(local, campo, { value: valor, writable: true, enumerable: true, configurable: true });
            }
            trocarMarcador();
        };

        for (const campo of ['tipoDelegua', 'tipoCil', 'presenca']) {
            Object.defineProperty(local, campo, {
                get: () => {
                    fixarTipo();
                    return (local as any)[campo];
                },
                enumerable: true,
                configurable: true,
            });
        }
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

    // O `.locals init` zera o local, e o campo estático também começa zerado:
    // a variável começa com o valor padrão do tipo no .NET. A redeclaração de uma
    // global reaproveita o campo, que então é zerado aqui.
    private declararVariavelSemValor(declaracao: Var | Const): void {
        const nome = declaracao.simbolo.lexema;
        const tipoDelegua = declaracao.tipoExplicito ? normalizarTipo(declaracao.tipo) : 'qualquer';
        if (tipoDelegua === 'qualquer') {
            throw new ErroCompilador(
                `Variável '${nome}' declarada sem valor inicial requer tipo explícito nesta fase do compilador.`,
                declaracao.linha
            );
        }

        const redeclarada = this.declaracoesGlobais.has(declaracao) && this.globalRedeclarada(declaracao, tipoDelegua);
        const variavel = this.declararVariavel(declaracao, tipoDelegua);
        if (redeclarada) {
            this.instrucoes.push(instrucaoValorPadrao(variavel.tipoCil));
            this.emitirArmazenamentoVariavel(variavel);
            if (variavel.presenca) {
                this.instrucoes.push('ldc.i4.1');
                this.emitirArmazenamentoVariavel(variavel.presenca);
            }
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

        // Um valor primitivo que pode ser nulo leva a presença junto (`caso nulo`).
        const presencaEscolha = tipoGuardaNuloEmPresenca(tipoEscolha) && this.ehLeituraOpcional(declaracao.identificadorOuLiteral)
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
            this.criarPresencaDeParametros(metodoClasse.parametros);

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
                this.instrucoes.push(...this.instrucoesIniciarCamposTexto(this.classeAtual));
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
                        this.instrucoesIniciarCamposTexto(classe).map((instrucao) => `    ${instrucao}\n`).join('') +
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
            this.criarPresencaDeParametros(funcao.parametros);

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
        if (tipoEhVetor(tipoColecao)) {
            tipoElemento = obterTipoElementoVetor(tipoColecao);
        } else if (tipoEhTexto(tipoColecao)) {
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
            if (tipoGuardaNuloEmPresenca(tipoElemento) && this.nomesQueRecebemNulo.has(nome)) {
                variavel.presenca = this.reservarLocalTemporario('logico');
            }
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
        if (tipoEhTexto(tipoColecao)) {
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

}
