import { AvaliadorSintatico, Const, Lexador, Var } from '@designliquido/delegua';

import { ErroCompilador } from './erros/erro-compilador';
import { TipoColecaoIntervalo } from './intervalo-cil';
import {
    BlocoProtegido,
    CampoClasseCompilado,
    ClasseCompilada,
    EstadoCompilacao,
    FinalmenteEmulado,
    FuncaoCompilada,
    MAPA_TIPOS_CIL,
    MetodoClasseCompilado,
    RetornoProtegido,
    RotulosLaco,
    SaidaDeBloco,
    TIPO_DICIONARIO_CIL,
    TIPO_EXCECAO,
    TIPO_LISTA_CIL,
    VariavelLocal,
    instrucaoCarregarTexto,
    obterTipoElementoTupla,
    obterTipoElementoVetor,
    obterTiposDicionario,
    tipoEhDicionario,
    tipoEhPrimitivoSuportado,
    tipoEhTexto,
    tipoEhTupla,
    tipoEhVetor,
} from './tipos';
import { VisitanteBaseNaoImplementado } from './visitante-base-nao-implementado';

/**
 * Dá a um `ErroCompilador` sem linha a linha do nó em que ele nasceu. Os construtos
 * criados pelo próprio compilador (como em `desdobrarAtribuicao`) herdam a linha do
 * original; nós sem linha válida não mudam o erro.
 */
export function anotarLinha(erro: unknown, no: any): unknown {
    const linha = Number(no?.linha);
    if (erro instanceof ErroCompilador && erro.linha === undefined && Number.isInteger(linha) && linha > 0) {
        erro.linha = linha;
    }
    return erro;
}

/**
 * Sinal interno, não um erro para o usuário: a geração do código descobriu o tipo de algo
 * que já foi (ou seria) compilado com outro tipo. `compilar()` aplica a descoberta, que
 * vale para as tentativas seguintes, e recomeça a geração do código.
 */
export abstract class Recompilacao extends Error {}

/**
 * Uma `var` sem tipo, inferida `inteiro`, recebeu um `numero`. No interpretador, essa
 * variável guarda números quaisquer; aqui ela passa a ser `numero` desde a declaração.
 */
export class AlargamentoDeVariavel extends Recompilacao {
    constructor(
        readonly declaracao: Var | Const,
        readonly global: boolean
    ) {
        super(`Variável '${declaracao.simbolo.lexema}' alargada para 'numero'.`);
        this.name = 'AlargamentoDeVariavel';
    }
}

/**
 * Uma variável `inteiro`, `numero` ou `logico` sem local de presença recebeu, numa
 * atribuição, uma leitura que pode estar nula (chave de dicionário, ou variável com
 * presença). No interpretador, ela passa a valer `nulo`; aqui as variáveis com esse nome
 * ganham a presença, como as que recebem `nulo` (`marcarVariaveisQueRecebemNulo`).
 */
export class PresencaDeVariavel extends Recompilacao {
    constructor(readonly nome: string) {
        super(`Variável '${nome}' recebe leitura opcional.`);
        this.name = 'PresencaDeVariavel';
    }
}

/**
 * Uma chamada definiu o tipo de um parâmetro sem tipo explícito (o primeiro argumento de
 * tipo conhecido) ou o alargou (`inteiro` para `numero`, subclasse para a classe base).
 */
export class TipoDeParametroInferido extends Recompilacao {
    constructor(
        readonly parametro: object,
        readonly tipo: string
    ) {
        super(`Parâmetro sem tipo inferido como '${tipo}'.`);
        this.name = 'TipoDeParametroInferido';
    }
}

/**
 * Base da cadeia de camadas do compilador: guarda todo o estado da instância
 * (instruções, locais, rótulos, funções e classes registradas) e as primitivas
 * de emissão sobre ele, como rótulos, locais, mapeamento de tipos para CIL e
 * conversão de valores primitivos para texto.
 */
export abstract class CompiladorBase extends VisitanteBaseNaoImplementado {
    lexador: Lexador;
    avaliadorSintatico: AvaliadorSintatico;

    protected instrucoes: string[];
    // Nomes visíveis no escopo atual. Cada bloco trabalha numa cópia (`emitirEmNovoEscopo`).
    protected variaveis: Map<string, VariavelLocal>;
    // Todos os locais declarados no método em compilação, inclusive os de escopos já fechados.
    protected locaisDeclarados: VariavelLocal[];
    protected locaisTemporarios: VariavelLocal[];
    protected proximoIndiceLocal: number;
    protected proximoRotulo: number;
    protected pilhaRotulosLoop: RotulosLaco[];
    // Blocos de `tente`, `pegue` e `finalmente` abertos no método em compilação, do mais
    // externo ao mais interno, e os `tente` com `finalmente` emulado (ver `FinalmenteEmulado`).
    protected blocosProtegidos: (BlocoProtegido | FinalmenteEmulado)[];
    // Criado no primeiro `retorna` dentro de um bloco protegido do método.
    protected retornoProtegido: RetornoProtegido | null;
    protected funcoes: Map<string, FuncaoCompilada>;
    protected classes: Map<string, ClasseCompilada>;
    // Nomes de todas as classes do programa, conhecidos antes do registro de cada uma, para
    // que assinaturas e propriedades citem a própria classe ou uma declarada depois.
    protected nomesDeClasses: Set<string>;
    // As declarações de topo do programa: só as funções e classes daqui são registradas.
    protected declaracoesDeTopo: Set<object>;
    protected metodosCompilados: string[];
    // O texto de cada classe compilada sem o `}` final, para que `montarModulo` acrescente
    // os membros que dependem do programa inteiro (`usaTextoDeObjeto`).
    protected classesCompiladas: { nome: string; texto: string }[];
    // `escreva`, concatenação ou interpolação de objeto: cada classe ganha um `ToString()`
    // com o texto que o interpretador mostra.
    protected usaTextoDeObjeto: boolean;
    protected usaOrdenacaoChaves: boolean;
    // Métodos auxiliares que escrevem coleções como texto, um por tipo Delégua.
    protected metodosTextoDeColecao: Map<string, { nome: string; corpo: string }>;
    protected usaTextoJson: boolean;
    protected usaTextoOuNulo: boolean;
    protected usaExigenciaPresenca: boolean;
    // Operando nulo em conta ou comparação de ordem, pelo auxiliar `'exigir_operando'`.
    protected usaExigenciaOperando: boolean;
    protected usaNormalizacaoIndice: boolean;
    // Conversão de `numero` para texto, pelo auxiliar `'texto_de_numero'`.
    protected usaTextoDeNumero: boolean;
    // Nomes dos auxiliares de `AUXILIARES_DE_TEXTO_CIL` em uso, na ordem do primeiro uso.
    protected auxiliaresDeTexto: Set<string>;
    // Coleções fatiadas por intervalo (`v[1:3]`), cada uma com o seu auxiliar.
    protected auxiliaresDeIntervalo: Set<TipoColecaoIntervalo>;
    // `v.encaixar(...)` em uso: anexa o auxiliar `'encaixar_vetor'`.
    protected usaEncaixarVetor: boolean;
    protected funcaoAtual: FuncaoCompilada | null;
    protected classeAtual: ClasseCompilada | null;
    protected metodoClasseAtual: MetodoClasseCompilado | null;
    // `var` de topo que viram campos estáticos (ver `marcarVariaveisGlobais`).
    protected declaracoesGlobais: Set<Var | Const>;
    // Variáveis globais visíveis por nome no início de funções e métodos.
    protected globais: Map<string, VariavelLocal>;
    // Todos os campos estáticos do módulo, na ordem de criação.
    protected camposGlobais: VariavelLocal[];
    // Nomes de variáveis que recebem `nulo` em algum lugar (ver `marcarVariaveisQueRecebemNulo`).
    protected nomesQueRecebemNulo: Set<string>;
    // `var` sem tipo, inferidas `inteiro`, que recebem `numero` em algum ponto e por isso
    // são compiladas como `numero`, e os nomes das globais nessa situação. Ao contrário do
    // resto do estado, valem para todas as tentativas de um mesmo `compilar()` (ver
    // `AlargamentoDeVariavel`).
    protected declaracoesAlargadas: Set<Var | Const>;
    protected globaisAlargadas: Set<string>;
    // Tipos dos parâmetros sem tipo explícito, definidos pelos argumentos das chamadas e
    // indexados pelo parâmetro na árvore do parser. Também valem para todas as tentativas
    // de um `compilar()` (ver `TipoDeParametroInferido`).
    protected tiposDeParametros: Map<object, string>;
    // Nomes das variáveis que recebem numa atribuição uma leitura que pode estar nula, e
    // por isso ganham presença. Também valem para todas as tentativas de um `compilar()`
    // (ver `PresencaDeVariavel`).
    protected nomesQueRecebemLeituraOpcional: Set<string>;
    // Parâmetros sem tipo que receberam, na tentativa atual, um argumento sem tipo próprio
    // (`nulo`, `[]`, `{}`), para a mensagem de erro quando nenhuma chamada define o tipo.
    protected parametrosComArgumentoSemTipo: Set<object>;
    // Literais de dicionário e de vetor emitidos com o tipo do lugar que os recebe
    // (`emitirConstrutoParaTipoEsperado`), como `{"a": 1}` em `dicionario<texto,numero>` e
    // `[1]` em `numero[]`.
    protected tiposDeLiteralNoDestino: Map<object, string>;

    protected calcularLimitePilha(): number {
        // Cada instrução que aumenta a pilha acrescenta no máximo um valor.
        // A entrada de um bloco catch também pode colocar uma exceção na pilha.
        const carregamentos = this.instrucoes.filter((instrucao) => /^(ld|dup$|call |newobj )/.test(instrucao)).length;
        const limite = 1 + carregamentos;
        return Math.min(0xffff, Math.max(8, limite));
    }

    protected mapearTipoElementoCil(tipoDelegua: string): string {
        return this.mapearTipoCil(tipoDelegua);
    }

    protected mapearTipoVetorCil(tipoElementoDelegua: string): string {
        return `${TIPO_LISTA_CIL}<${this.mapearTipoElementoCil(tipoElementoDelegua)}>`;
    }

    private mapearTipoTuplaCil(tipoElementoDelegua: string): string {
        return `${this.mapearTipoElementoCil(tipoElementoDelegua)}[]`;
    }

    private mapearTipoDicionarioCil(tipoValorDelegua: string): string {
        return `${TIPO_DICIONARIO_CIL}<string, ${this.mapearTipoElementoCil(tipoValorDelegua)}>`;
    }

    protected emitirCarregamentoVariavel(local: VariavelLocal): void {
        if (local.armazenamento === 'global') {
            this.instrucoes.push(`ldsfld ${local.tipoCil} ${local.nomeCampo}`);
            return;
        }

        this.instrucoes.push(`${local.armazenamento === 'argumento' ? 'ldarg' : 'ldloc'} ${local.indice}`);
    }

    protected emitirArmazenamentoVariavel(local: VariavelLocal): void {
        if (local.armazenamento === 'global') {
            this.instrucoes.push(`stsfld ${local.tipoCil} ${local.nomeCampo}`);
            return;
        }

        this.instrucoes.push(`${local.armazenamento === 'argumento' ? 'starg' : 'stloc'} ${local.indice}`);
    }

    /**
     * Troca o valor no topo da pilha pelo texto que o interpretador de Delégua produz
     * para ele: lógicos viram `verdadeiro`/`falso`, e números usam a cultura invariante;
     * os reais, com `-0` escrito como `0` e a notação científica do JavaScript.
     */
    protected emitirConversaoParaTexto(tipoDelegua: string): void {
        switch (tipoDelegua) {
            case 'texto':
            case 'caractere':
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
            case 'numero':
                // `-0` como `0` e a notação científica do JavaScript (`TEXTO_DE_NUMERO_CIL`).
                this.usaTextoDeNumero = true;
                this.instrucoes.push("call string 'texto_de_numero'(float64)");
                return;
            case 'inteiro':
                this.instrucoes.push(`box ${this.mapearTipoCil(tipoDelegua)}`);
                this.instrucoes.push(
                    'call class [mscorlib]System.Globalization.CultureInfo [mscorlib]System.Globalization.CultureInfo::get_InvariantCulture()'
                );
                this.instrucoes.push('call string [mscorlib]System.Convert::ToString(object, class [mscorlib]System.IFormatProvider)');
                return;
            default:
                this.instrucoes.push('callvirt instance string [mscorlib]System.Object::ToString()');
        }
    }

    protected gerarRotulo(): string {
        const sufixo = this.proximoRotulo.toString().padStart(4, '0');
        this.proximoRotulo += 1;
        return `IL_${sufixo}`;
    }

    protected emitirRotulo(rotulo: string): void {
        this.instrucoes.push(`${rotulo}:`);
    }

    protected reservarLocalTemporario(tipoDelegua: string): VariavelLocal {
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
     * Diz se o tipo é de referência no CIL (texto, vetor, tupla, dicionário ou classe) e
     * por isso guarda `nulo` como `ldnull`. `inteiro`, `numero` e `logico` não aceitam.
     */
    protected tipoAceitaNulo(tipo: string): boolean {
        return (
            tipo === 'nulo' ||
            tipoEhTexto(tipo) ||
            tipoEhVetor(tipo) ||
            tipoEhTupla(tipo) ||
            tipoEhDicionario(tipo) ||
            tipo === TIPO_EXCECAO ||
            this.classes.has(tipo)
        );
    }

    /**
     * Encerra o corpo de uma função ou método. Os vazios terminam em `ret`. Os de tipo de
     * referência devolvem `nulo`, como o interpretador faz com a função que chega ao fim
     * sem `retorna`. Os de tipo primitivo terminam lançando uma exceção: o CIL não admite
     * que a execução passe do fim do método, o que acontece, por exemplo, quando o corpo
     * termina num `se`/`senão` que retorna nos dois ramos e deixa um rótulo como última
     * instrução.
     */
    protected emitirFimDeCorpo(nome: string, tipoRetornoDelegua: string): void {
        if (tipoRetornoDelegua === 'vazio') {
            this.instrucoes.push('ret');
        } else if (this.tipoAceitaNulo(tipoRetornoDelegua)) {
            this.instrucoes.push('ldnull');
            this.instrucoes.push('ret');
        } else {
            this.instrucoes.push(instrucaoCarregarTexto(`'${nome}' terminou sem retornar um valor.`));
            this.instrucoes.push('newobj instance void [mscorlib]System.Exception::.ctor(string)');
            this.instrucoes.push('throw');
        }

        // Os `retorna` de dentro de blocos protegidos chegam aqui por `leave`, depois dos
        // `finalmente` que estiverem no caminho.
        if (this.retornoProtegido) {
            this.emitirRotulo(this.retornoProtegido.rotulo);
            if (this.retornoProtegido.valor) {
                this.emitirCarregamentoVariavel(this.retornoProtegido.valor);
            }
            this.instrucoes.push('ret');
        }
    }

    /**
     * Sai do método com o valor do topo da pilha (ou sem valor, em `vazio`). Dentro de um
     * bloco protegido, o CIL não admite `ret`: o valor vai para um local e a saída é por
     * `leave` até o fim do método (`emitirFimDeCorpo`), ou até o `finalmente` emulado no
     * caminho (`emitirSaidaDeBloco`).
     */
    protected emitirRetorno(tipoRetornoDelegua: string): void {
        if (!this.blocosProtegidos.length) {
            this.instrucoes.push('ret');
            return;
        }

        if (!this.retornoProtegido) {
            this.retornoProtegido = {
                rotulo: this.gerarRotulo(),
                valor: tipoRetornoDelegua === 'vazio' ? undefined : this.reservarLocalTemporario(tipoRetornoDelegua),
            };
        }

        if (this.retornoProtegido.valor) {
            this.emitirArmazenamentoVariavel(this.retornoProtegido.valor);
        }
        this.emitirSaidaDeBloco({ tipo: 'retorna' }, 0);
    }

    /**
     * Salta para o destino de uma saída (o fim do método, num `retorna` cujo valor já está
     * guardado, ou um rótulo do laço), atravessando os blocos protegidos a partir da posição
     * `profundidade` da pilha. Se entre eles houver um `finalmente` emulado, a saída fica
     * pendente nele: grava o número dela em `acao` e salta para o `finalmente`, que a
     * retoma depois (ver `visitarDeclaracaoTente`). Senão, sai por `leave` (que executa os
     * `finalmente` do CIL no caminho) ou, sem blocos no caminho, por `br`. De dentro de um
     * `finalmente` do CIL não há saída por salto.
     */
    protected emitirSaidaDeBloco(saida: SaidaDeBloco, profundidade: number): void {
        const atravessados = this.blocosProtegidos.slice(profundidade);
        for (let posicao = atravessados.length - 1; posicao >= 0; posicao--) {
            const bloco = atravessados[posicao];
            if (bloco === 'finalmente') {
                throw new ErroCompilador(`\`${saida.tipo}\` dentro de \`finalmente\` ainda não é suportado neste compilador.`);
            }

            if (typeof bloco === 'object') {
                let numero = bloco.saidas.findIndex(
                    (pendente) =>
                        pendente.tipo === saida.tipo && (pendente.tipo === 'retorna' || pendente.rotulos === (saida as any).rotulos)
                );
                if (numero < 0) numero = bloco.saidas.push(saida) - 1;
                this.instrucoes.push(`ldc.i4 ${numero + 2}`);
                this.emitirArmazenamentoVariavel(bloco.acao);
                this.instrucoes.push(`leave ${bloco.rotulo}`);
                return;
            }
        }

        const destino = saida.tipo === 'retorna' ? this.retornoProtegido.rotulo : saida.rotulos[saida.tipo];
        this.instrucoes.push(`${atravessados.length ? 'leave' : 'br'} ${destino}`);
    }

    // Abre um laço: `continua` e `sustar` dentro dele saltam para estes rótulos.
    protected empilharRotulosLoop(continua: string, sustar: string): void {
        this.pilhaRotulosLoop.push({ continua, sustar, profundidadeProtegida: this.blocosProtegidos.length });
    }

    /**
     * Salta para o `continua` ou o `sustar` do laço mais interno, atravessando os blocos
     * protegidos abertos dentro dele (`emitirSaidaDeBloco`).
     */
    protected emitirSaltoDeLaco(destino: 'continua' | 'sustar'): void {
        const rotulos = this.pilhaRotulosLoop[this.pilhaRotulosLoop.length - 1];
        if (!rotulos) {
            throw new ErroCompilador('`continua` e `sustar` só podem ser usados dentro de laços de repetição.');
        }

        this.emitirSaidaDeBloco({ tipo: destino, rotulos }, rotulos.profundidadeProtegida);
    }

    protected mapearTipoCil(tipoDelegua: string): string {
        if (this.classes.has(tipoDelegua) || this.nomesDeClasses?.has(tipoDelegua)) {
            return `class ${tipoDelegua}`;
        }

        if (tipoEhTupla(tipoDelegua)) {
            return this.mapearTipoTuplaCil(obterTipoElementoTupla(tipoDelegua));
        }

        if (tipoEhVetor(tipoDelegua)) {
            return this.mapearTipoVetorCil(obterTipoElementoVetor(tipoDelegua));
        }

        if (tipoEhDicionario(tipoDelegua)) {
            // As chaves são primitivas e viram texto no CIL (`Dictionary<string, V>`).
            const tipos = obterTiposDicionario(tipoDelegua);
            if (!tipoEhPrimitivoSuportado(tipos.chave)) {
                throw new ErroCompilador(`Chave de dicionário deve ser de tipo primitivo, mas é '${tipos.chave}'.`);
            }
            return this.mapearTipoDicionarioCil(tipos.valor);
        }

        // A anotação `dicionario`, sem `<chave, valor>`, não diz os tipos da chave e do valor.
        if (tipoDelegua === 'dicionario' || tipoDelegua === 'dicionário') {
            throw new ErroCompilador("Tipo 'dicionário' sem os tipos da chave e do valor não é suportado nesta fase do compilador.");
        }

        const tipoCil = MAPA_TIPOS_CIL[tipoDelegua];
        if (!tipoCil) {
            throw new ErroCompilador(`Tipo '${tipoDelegua}' não implementado para .NET.`);
        }
        return tipoCil;
    }

    protected capturarEstadoCompilacao(): EstadoCompilacao {
        return {
            instrucoes: this.instrucoes,
            variaveis: this.variaveis,
            locaisDeclarados: this.locaisDeclarados,
            locaisTemporarios: this.locaisTemporarios,
            proximoIndiceLocal: this.proximoIndiceLocal,
            pilhaRotulosLoop: this.pilhaRotulosLoop,
            blocosProtegidos: this.blocosProtegidos,
            retornoProtegido: this.retornoProtegido,
            funcaoAtual: this.funcaoAtual,
            classeAtual: this.classeAtual,
            metodoClasseAtual: this.metodoClasseAtual,
        };
    }

    /**
     * Recusa uma classe que, subindo pelas classes base, volta a si mesma. Roda depois do
     * registro de todas as classes, porque a base pode ser declarada depois da derivada.
     * Uma classe que só herda de um ciclo sem fazer parte dele passa: o erro sai na
     * classe do ciclo. Com o ciclo recusado aqui, as buscas de membros pela cadeia de
     * herança sempre terminam.
     */
    protected verificarHerancaSemCiclo(nomeClasse: string): void {
        const cadeia: string[] = [];
        let classeAtual = this.classes.get(nomeClasse);
        while (classeAtual?.superClasseNome && !cadeia.includes(classeAtual.nome)) {
            cadeia.push(classeAtual.nome);
            if (classeAtual.superClasseNome === nomeClasse) {
                if (cadeia.length === 1) {
                    throw new ErroCompilador(`Classe '${nomeClasse}' não pode herdar de si mesma.`);
                }

                const passos = cadeia.map((nome, posicao) => `${nome} herda ${cadeia[posicao + 1] ?? nomeClasse}`);
                throw new ErroCompilador(
                    `Ciclo de herança detectado na classe '${nomeClasse}': ${passos.slice(0, -1).join(', ')} e ${passos[passos.length - 1]}.`
                );
            }

            classeAtual = this.classes.get(classeAtual.superClasseNome);
        }
    }

    protected localizarMetodoClasse(
        nomeClasse: string,
        nomeMetodo: string
    ): { classeDona: ClasseCompilada; metodo: MetodoClasseCompilado } | null {
        let classeAtual = this.classes.get(nomeClasse);

        while (classeAtual) {
            const metodo = classeAtual.metodos.get(nomeMetodo);
            if (metodo) {
                return { classeDona: classeAtual, metodo };
            }

            classeAtual = classeAtual.superClasseNome ? this.classes.get(classeAtual.superClasseNome) : undefined;
        }

        return null;
    }

    protected localizarCampoClasse(
        nomeClasse: string,
        nomeCampo: string
    ): { classeDona: ClasseCompilada; campo: CampoClasseCompilado } | null {
        let classeAtual = this.classes.get(nomeClasse);

        while (classeAtual) {
            const campo = classeAtual.campos.get(nomeCampo);
            if (campo) {
                return { classeDona: classeAtual, campo };
            }

            classeAtual = classeAtual.superClasseNome ? this.classes.get(classeAtual.superClasseNome) : undefined;
        }

        return null;
    }

    protected restaurarEstadoCompilacao(estado: EstadoCompilacao): void {
        this.instrucoes = estado.instrucoes;
        this.variaveis = estado.variaveis;
        this.locaisDeclarados = estado.locaisDeclarados;
        this.locaisTemporarios = estado.locaisTemporarios;
        this.proximoIndiceLocal = estado.proximoIndiceLocal;
        this.pilhaRotulosLoop = estado.pilhaRotulosLoop;
        this.blocosProtegidos = estado.blocosProtegidos;
        this.retornoProtegido = estado.retornoProtegido;
        this.funcaoAtual = estado.funcaoAtual;
        this.classeAtual = estado.classeAtual;
        this.metodoClasseAtual = estado.metodoClasseAtual;
    }

    // Como `emitirConversaoParaTexto`, mas com lógicos em `true`/`false`, que é o que o
    // JavaScript produz em `${x}` e em `Array.join` (usados por `texto()` e `juntar()`).
    protected emitirConversaoParaTextoComoJavaScript(tipo: string): void {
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

    protected declararLocal(nome: string, local: VariavelLocal): void {
        this.locaisDeclarados.push(local);
        this.variaveis.set(nome, local);
    }
}
