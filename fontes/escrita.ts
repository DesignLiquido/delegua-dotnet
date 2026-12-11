import { Escreva, FormatacaoEscrita, Isto, MicroAvaliadorSintatico, MicroLexador, Variavel } from '@designliquido/delegua';

import { CompiladorColecoes } from './colecoes';
import { ErroCompilador } from './erros/erro-compilador';
import {
    ClasseCompilada,
    MetodoClasseCompilado,
    TIPO_EXCECAO,
    instrucaoCarregarTexto,
    obterTipoElementoTupla,
    obterTipoElementoVetor,
    obterTiposDicionario,
    tipoEhColecaoEscrita,
    tipoEhDicionario,
    tipoEhNumerico,
    tipoEhPrimitivoSuportado,
    tipoEhTexto,
    tipoEhTupla,
    tipoEhVetor,
} from './tipos';

// A mesma expressão regular que o interpretador de Delégua usa para achar `${...}` em textos.
export const REGEX_INTERPOLACAO = /\${(.*?)}/;

// Troca uma referência de texto nula por `nulo`, que é o que o interpretador escreve.
// Anexado ao módulo só quando usado (`usaTextoOuNulo`).
export const TEXTO_OU_NULO_CIL = `
.method assembly static string 'texto_ou_nulo'(string valor) cil managed
{
    .maxstack 2
    ldarg 0
    dup
    brtrue presente
    pop
    ldstr "nulo"
presente:
    ret
}
`;

/**
 * `escreva`, interpolação de texto e a conversão de valores para o texto que o
 * interpretador escreve, inclusive os métodos auxiliares que escrevem vetores,
 * tuplas e dicionários.
 */
export abstract class CompiladorEscrita extends CompiladorColecoes {
    /**
     * Emite um texto com `${expressão}` como concatenação dos trechos fixos com cada
     * expressão convertida para texto. Segue o interpretador de Delégua, que delimita
     * as expressões com a mesma expressão regular e as analisa com o micro-avaliador.
     */
    protected async emitirTextoInterpolado(texto: string, linha: number): Promise<void> {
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
                this.instrucoes.push(instrucaoCarregarTexto(parte.fixo));
            } else {
                const construto = this.analisarExpressaoInterpolada(parte.expressao, linha);
                if (!construto) continue;

                const tipo = this.resolverTipoConstruto(construto);
                if (
                    !tipoEhPrimitivoSuportado(tipo) &&
                    !tipoEhColecaoEscrita(tipo) &&
                    !this.classes.has(tipo) &&
                    tipo !== 'nulo' &&
                    tipo !== TIPO_EXCECAO
                ) {
                    throw new ErroCompilador(`Interpolação de valor do tipo '${tipo}' não é suportada nesta fase do compilador.`, linha);
                }

                // O interpretador interpola o valor com o mesmo texto de `escreva`.
                await this.emitirArgumentoDeEscritaComoTexto(construto);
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

    /**
     * Troca o erro de `pegue` do topo da pilha pelo texto que o interpretador escreve para
     * ele em `escreva`, na concatenação e na interpolação: a `mensagem`. Nulo, vira `nulo`.
     */
    private emitirTextoDeExcecao(podeSerNulo: boolean): void {
        const fim = podeSerNulo ? this.gerarRotulo() : undefined;
        if (fim) {
            const presente = this.gerarRotulo();
            this.instrucoes.push('dup', `brtrue ${presente}`, 'pop', 'ldstr "nulo"', `br ${fim}`);
            this.emitirRotulo(presente);
        }

        this.instrucoes.push('callvirt instance string [mscorlib]System.Exception::get_Message()');
        if (fim) this.emitirRotulo(fim);
    }

    // Troca a referência de texto do topo da pilha por `nulo` quando ela é nula.
    protected emitirTextoOuNulo(): void {
        this.usaTextoOuNulo = true;
        this.instrucoes.push("call string 'texto_ou_nulo'(string)");
    }

    private analisarExpressaoInterpolada(expressao: string, linha: number): any {
        try {
            const retorno = new MicroAvaliadorSintatico().analisar(new MicroLexador().mapear(expressao), linha);
            if (retorno.erros.length === 0) {
                return this.ajustarExpressaoInterpolada(retorno.declaracoes[0], linha, new Set());
            }
        } catch {
            // O micro-avaliador lança erros internos em expressões incompletas.
        }

        throw new ErroCompilador(`Expressão inválida na interpolação: '\${${expressao}}'.`, linha);
    }

    /**
     * O micro-lexador numera as linhas a partir de 1 dentro da própria expressão, e o
     * micro-avaliador lê `isto` como uma variável (o interpretador a acha no ambiente do
     * método). Dá a todos os nós e símbolos a linha do texto interpolado, para os erros, e
     * troca a variável `isto` pelo construto `Isto`.
     */
    private ajustarExpressaoInterpolada(no: any, linha: number, visitados: Set<any>): any {
        if (!no || typeof no !== 'object' || visitados.has(no)) return no;
        visitados.add(no);
        if (no instanceof Variavel && no.simbolo.lexema === 'isto') {
            return new Isto(no.hashArquivo, linha, no.simbolo);
        }

        if (typeof no.linha === 'number' || typeof no.linha === 'string') no.linha = linha;
        for (const [chave, valor] of Object.entries(no)) {
            if (Array.isArray(valor)) {
                valor.forEach((item, posicao) => (valor[posicao] = this.ajustarExpressaoInterpolada(item, linha, visitados)));
            } else if (valor && typeof valor === 'object') {
                no[chave] = this.ajustarExpressaoInterpolada(valor, linha, visitados);
            }
        }
        return no;
    }

    async visitarExpressaoFormatacaoEscrita(expressao: FormatacaoEscrita): Promise<string> {
        const tipoConteudo = this.resolverTipoConstruto(expressao.expressao);
        await expressao.expressao.aceitar(this as any);

        if (tipoEhNumerico(tipoConteudo) && expressao.casasDecimais > 0) {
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
                this.emitirEscritaDeValor(opcional.tipoDelegua, true);
                this.emitirRotulo(fim);
                continue;
            }

            const tipo: string = await (argumento as any).aceitar(this as any);
            this.emitirEscritaDeValor(tipo, this.podeSerNulo(argumento));
        }
    }

    /**
     * Empilha o texto que `escreva` mostra para um valor, com `nulo` para a chave ausente e
     * a variável primitiva nula. Como no interpretador, é também o texto do valor numa
     * concatenação, numa interpolação e na mensagem de `falhar`.
     */
    protected async emitirArgumentoDeEscritaComoTexto(argumento: any): Promise<void> {
        const opcional = await this.emitirLeituraOpcional(argumento);
        if (!opcional) {
            const tipo: string = await argumento.aceitar(this as any);
            this.emitirConversaoParaTextoDeEscrita(tipo, this.podeSerNulo(argumento));
            return;
        }

        const presente = this.gerarRotulo();
        const fim = this.gerarRotulo();
        this.instrucoes.push(`brtrue ${presente}`, 'ldstr "nulo"', `br ${fim}`);
        this.emitirRotulo(presente);
        this.emitirCarregamentoVariavel(opcional);
        this.emitirConversaoParaTextoDeEscrita(opcional.tipoDelegua, true);
        this.emitirRotulo(fim);
    }

    // `podeSerNulo`: o texto do topo da pilha pode ser uma referência nula, escrita como `nulo`.
    private emitirEscritaDeValor(tipo: string, podeSerNulo: boolean): void {
        switch (tipo) {
            case 'inteiro':
                this.instrucoes.push('call void [mscorlib]System.Console::WriteLine(int32)');
                break;
            case 'texto':
            case 'caractere':
                if (podeSerNulo) this.emitirTextoOuNulo();
                this.instrucoes.push('call void [mscorlib]System.Console::WriteLine(string)');
                break;
            default:
                this.emitirConversaoParaTextoDeEscrita(tipo, podeSerNulo);
                this.instrucoes.push('call void [mscorlib]System.Console::WriteLine(string)');
        }
    }

    /**
     * Troca o valor do topo da pilha pelo texto que `escreva` mostra no interpretador.
     * Primitivos passam por `emitirConversaoParaTexto`; vetores, tuplas e dicionários
     * chamam um método auxiliar gerado uma vez por tipo (`obterMetodoTextoDeColecao`),
     * que escreve `nulo` quando a coleção é nula. Com `podeSerNulo`, um texto nulo
     * também vira `nulo`.
     */
    private emitirConversaoParaTextoDeEscrita(tipo: string, podeSerNulo = false): void {
        if (tipo === 'nulo') {
            this.instrucoes.push('pop', 'ldstr "nulo"');
            return;
        }

        if (tipoEhPrimitivoSuportado(tipo)) {
            this.emitirConversaoParaTexto(tipo);
            if (tipoEhTexto(tipo) && podeSerNulo) this.emitirTextoOuNulo();
            return;
        }

        if (tipo === TIPO_EXCECAO) {
            this.emitirTextoDeExcecao(podeSerNulo);
            return;
        }

        if (this.classes.has(tipo)) {
            this.emitirTextoDeObjeto(podeSerNulo);
            return;
        }

        const nome = this.obterMetodoTextoDeColecao(tipo);
        this.instrucoes.push(`call string ${nome}(${this.mapearTipoCil(tipo)})`);
    }

    /**
     * Troca o objeto do topo da pilha pelo texto que o interpretador mostra para ele, pelo
     * `ToString()` que cada classe ganha em `montarModulo` (`montarMetodoTextoDeObjeto`); o
     * texto segue a classe do objeto em execução. Com `podeSerNulo`, o objeto nulo vira `nulo`.
     */
    private emitirTextoDeObjeto(podeSerNulo: boolean): void {
        this.usaTextoDeObjeto = true;
        const fim = podeSerNulo ? this.gerarRotulo() : undefined;
        if (fim) {
            const presente = this.gerarRotulo();
            this.instrucoes.push('dup', `brtrue ${presente}`, 'pop', 'ldstr "nulo"', `br ${fim}`);
            this.emitirRotulo(presente);
        }

        this.instrucoes.push('callvirt instance string [mscorlib]System.Object::ToString()');
        if (fim) this.emitirRotulo(fim);
    }

    /**
     * O `ToString()` de uma classe, com o texto que o interpretador escreve para os objetos
     * dela. Se a classe declara ou herda um `paraTexto()` sem parâmetros, é o valor que ele
     * devolve, com o texto de `escreva` (`nulo`, se o método não devolve valor). Senão, é o
     * texto padrão, `<[ Nome métodos=[...] propriedades=[...] ]>`, com os métodos declarados
     * na própria classe (o construtor incluído), na ordem da declaração, e as propriedades de
     * toda a cadeia de herança, da base para a derivada; o interpretador também usa esse texto
     * quando o `paraTexto` tem parâmetros. Sobrescreve o de `System.Object`, para que o texto
     * siga o tipo do objeto em execução.
     */
    protected montarMetodoTextoDeObjeto(nomeClasse: string): string {
        const paraTexto = this.localizarMetodoClasse(nomeClasse, 'paraTexto');
        let instrucoes: string[];
        if (paraTexto && paraTexto.metodo.parametros.length === 0) {
            instrucoes = this.instrucoesTextoDeParaTexto(paraTexto.classeDona, paraTexto.metodo);
        } else {
            const cadeia: ClasseCompilada[] = [];
            for (let classe = this.classes.get(nomeClasse); classe; classe = this.classes.get(classe.superClasseNome)) {
                cadeia.unshift(classe);
            }

            const metodos = [...this.classes.get(nomeClasse).metodos.keys()];
            const propriedades = [...new Set(cadeia.flatMap((classe) => [...classe.campos.keys()]))];
            const texto = `<[ ${nomeClasse} métodos=[${metodos.join(', ')}] propriedades=[${propriedades.join(', ')}] ]>`;
            instrucoes = [instrucaoCarregarTexto(texto), 'ret'];
        }

        return (
            `.method public hidebysig virtual instance string ToString() cil managed\n` +
            `  {\n` +
            `    .maxstack 8\n` +
            instrucoes.map((instrucao) => `    ${instrucao}\n`).join('') +
            `  }`
        );
    }

    /**
     * Instruções do `ToString()` que chama o `paraTexto()` (virtual) e troca o valor
     * devolvido pelo texto de `escreva`. Objetos devolvidos pelo `paraTexto` são recusados:
     * o interpretador escreve o texto padrão deles, sem chamar o `paraTexto` da classe deles.
     */
    private instrucoesTextoDeParaTexto(classeDona: ClasseCompilada, metodo: MetodoClasseCompilado): string[] {
        const tipo = metodo.tipoRetornoDelegua;
        if (tipo !== 'vazio' && !tipoEhPrimitivoSuportado(tipo) && !tipoEhColecaoEscrita(tipo)) {
            throw new ErroCompilador(
                `Método 'paraTexto' da classe '${classeDona.nome}' devolve '${tipo}', e escrever o objeto com ele ainda não é suportado nesta fase do compilador.`,
                metodo.linha
            );
        }

        const instrucoesAnteriores = this.instrucoes;
        this.instrucoes = ['ldarg 0', `callvirt instance ${metodo.tipoRetornoCil} class ${classeDona.nome}::${metodo.nomeCil}()`];
        try {
            if (tipo === 'vazio') {
                this.instrucoes.push('ldstr "nulo"');
            } else {
                this.emitirConversaoParaTextoDeEscrita(tipo, true);
            }
            this.instrucoes.push('ret');
            return this.instrucoes;
        } finally {
            this.instrucoes = instrucoesAnteriores;
        }
    }

    /**
     * O delimitador com que `escreva` cerca um elemento de vetor ou de tupla do tipo
     * `tipoElemento` (no interpretador, os textos entre aspas duplas e os caracteres entre
     * aspas simples, sem escape), ou `undefined` para os elementos escritos sem delimitador.
     */
    private delimitadorDeElementoDeColecao(tipoElemento: string): string | undefined {
        return tipoElemento === 'texto' ? '"' : tipoElemento === 'caractere' ? "'" : undefined;
    }

    /**
     * Gera (uma vez por tipo) o método estático que monta o texto de uma coleção como o
     * interpretador: vetor `[1, "a", verdadeiro]`, com textos entre aspas duplas
     * (`delimitadorDeElementoDeColecao`) e vetores aninhados, e o elemento nulo como
     * `null`; tupla `(1.5, "a", verdadeiro)`, com os mesmos delimitadores e o elemento nulo
     * como `nulo`; dicionário em JSON (`{"a":1,"b":"verdadeiro"}`), com as chaves na ordem
     * de `chaves()`, lógicos como texto e tuplas na forma de `escreva`. Valores vetor ou
     * dicionário de um dicionário, e dicionários dentro de vetores, saem em JSON puro
     * (`[1,2]`, `{"b":true}`), por um auxiliar próprio do tipo (`json`, que escreve a
     * coleção nula como `null`). Os locais são fixos: 0 é o `StringBuilder`, 1 a posição e
     * 2 as chaves do dicionário; o argumento 0 é a coleção.
     */
    private obterMetodoTextoDeColecao(tipo: string, json = false): string {
        const chave = json ? `json:${tipo}` : tipo;
        const existente = this.metodosTextoDeColecao.get(chave);
        if (existente) return existente.nome;

        const ehVetor = tipoEhVetor(tipo);
        const ehTupla = tipoEhTupla(tipo) && !json;
        const ehDicionario = tipoEhDicionario(tipo);
        const tipoElemento = ehVetor
            ? obterTipoElementoVetor(tipo)
            : ehTupla
              ? obterTipoElementoTupla(tipo)
              : ehDicionario
                ? obterTiposDicionario(tipo).valor
                : undefined;
        // Vetores e dicionários dentro de dicionários, e dicionários dentro de vetores, saem
        // em JSON (`elementoEmJson`), como o `JSON.stringify` que o interpretador usa.
        const elementoEmJson =
            tipoElemento !== undefined && (tipoEhDicionario(tipoElemento) || ((json || ehDicionario) && tipoEhVetor(tipoElemento)));
        const elementoAceito =
            tipoElemento !== undefined &&
            (tipoEhPrimitivoSuportado(tipoElemento) ||
                (ehVetor && tipoEhVetor(tipoElemento)) ||
                (!ehTupla && elementoEmJson) ||
                (ehDicionario && tipoEhTupla(tipoElemento)));
        if (!elementoAceito) {
            throw new ErroCompilador(`Não sabe como escrever valor de tipo '${tipo}'.`);
        }

        const metodo = { nome: `'texto_de_colecao_${this.metodosTextoDeColecao.size}'`, corpo: '' };
        this.metodosTextoDeColecao.set(chave, metodo);
        const tipoCil = this.mapearTipoCil(tipo);
        const instrucoesAnteriores = this.instrucoes;
        this.instrucoes = [];
        try {
            const acrescentar = (...carregar: string[]) => {
                this.instrucoes.push('ldloc 0', ...carregar);
                this.instrucoes.push(
                    'callvirt instance class [mscorlib]System.Text.StringBuilder [mscorlib]System.Text.StringBuilder::Append(string)',
                    'pop'
                );
            };
            const [abre, fecha, separador] = ehVetor ? ['[', ']', json ? ',' : ', '] : ehTupla ? ['(', ')', ', '] : ['{', '}', ','];
            const corpoLaco = this.gerarRotulo();
            const testarPosicao = this.gerarRotulo();
            const semSeparador = this.gerarRotulo();
            // Elemento nulo sai como `null` (`nulo` na tupla), como no interpretador. Os
            // rótulos têm nome fixo, que vale só dentro do método, para não renumerar os demais.
            const elementoPodeSerNulo = this.tipoAceitaNulo(tipoElemento);
            const abrirTesteElementoNulo = (...carregar: string[]) => {
                if (!elementoPodeSerNulo) return;
                this.instrucoes.push(...carregar, 'brtrue elemento_presente');
                acrescentar(ehTupla ? 'ldstr "nulo"' : 'ldstr "null"');
                this.instrucoes.push('br elemento_escrito', 'elemento_presente:');
            };
            const fecharTesteElementoNulo = () => {
                if (elementoPodeSerNulo) this.instrucoes.push('elemento_escrito:');
            };

            // A coleção nula é escrita como `nulo` (em JSON, `null`).
            this.instrucoes.push('ldarg 0', 'brtrue nao_nulo', json ? 'ldstr "null"' : 'ldstr "nulo"', 'ret', 'nao_nulo:');
            this.instrucoes.push('newobj instance void [mscorlib]System.Text.StringBuilder::.ctor()', 'stloc 0');
            acrescentar(instrucaoCarregarTexto(abre));
            if (ehDicionario) {
                this.instrucoes.push('ldarg 0');
                this.emitirChavesOrdenadas(tipoCil);
                this.instrucoes.push('stloc 2');
            }
            this.instrucoes.push('ldc.i4.0', 'stloc 1', `br ${testarPosicao}`);

            this.emitirRotulo(corpoLaco);
            this.instrucoes.push('ldloc 1', `brfalse ${semSeparador}`);
            acrescentar(instrucaoCarregarTexto(separador));
            this.emitirRotulo(semSeparador);
            if (ehVetor || ehTupla) {
                const carregarElemento = [
                    'ldarg 0',
                    'ldloc 1',
                    ehVetor ? `callvirt instance !0 ${tipoCil}::get_Item(int32)` : this.instrucaoCarregarElementoTupla(tipoElemento),
                ];
                abrirTesteElementoNulo(...carregarElemento);
                const delimitador = json ? undefined : this.delimitadorDeElementoDeColecao(tipoElemento);
                if (delimitador) acrescentar(instrucaoCarregarTexto(delimitador));
                this.instrucoes.push('ldloc 0', ...carregarElemento);
                if (json || elementoEmJson) {
                    this.emitirValorJson(tipoElemento);
                } else {
                    this.emitirConversaoParaTextoDeEscrita(tipoElemento);
                }
                this.instrucoes.push(
                    'callvirt instance class [mscorlib]System.Text.StringBuilder [mscorlib]System.Text.StringBuilder::Append(string)',
                    'pop'
                );
                if (delimitador) acrescentar(instrucaoCarregarTexto(delimitador));
                fecharTesteElementoNulo();
            } else {
                this.usaTextoJson = true;
                acrescentar('ldloc 2', 'ldloc 1', 'ldelem.ref', "call string 'texto_json'(string)");
                acrescentar('ldstr ":"');
                const carregarElemento = ['ldarg 0', 'ldloc 2', 'ldloc 1', 'ldelem.ref', `callvirt instance !1 ${tipoCil}::get_Item(!0)`];
                abrirTesteElementoNulo(...carregarElemento);
                this.instrucoes.push('ldloc 0', ...carregarElemento);
                if (json || elementoEmJson || tipoEhTupla(tipoElemento)) {
                    this.emitirValorJson(tipoElemento);
                } else {
                    // No primeiro nível, o interpretador escreve os lógicos como texto.
                    this.emitirConversaoParaTexto(tipoElemento);
                    if (tipoEhTexto(tipoElemento) || tipoElemento === 'logico') {
                        this.instrucoes.push("call string 'texto_json'(string)");
                    }
                }
                this.instrucoes.push(
                    'callvirt instance class [mscorlib]System.Text.StringBuilder [mscorlib]System.Text.StringBuilder::Append(string)',
                    'pop'
                );
                fecharTesteElementoNulo();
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
            acrescentar(instrucaoCarregarTexto(fecha));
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

    /**
     * Troca o valor (não nulo) do topo da pilha pelo seu texto em JSON, como o
     * `JSON.stringify` do JavaScript: lógicos como `true`/`false`, textos entre aspas duplas
     * e com escapes, vetores sem espaço depois da vírgula e dicionários como objetos. As
     * tuplas, como no interpretador, saem na forma de `escreva`, `(1, "a")`.
     */
    private emitirValorJson(tipo: string): void {
        if (tipoEhTexto(tipo)) {
            this.usaTextoJson = true;
            this.instrucoes.push("call string 'texto_json'(string)");
        } else if (tipoEhTupla(tipo)) {
            const nome = this.obterMetodoTextoDeColecao(tipo);
            this.instrucoes.push(`call string ${nome}(${this.mapearTipoCil(tipo)})`);
        } else if (tipoEhVetor(tipo) || tipoEhDicionario(tipo)) {
            const nome = this.obterMetodoTextoDeColecao(tipo, true);
            this.instrucoes.push(`call string ${nome}(${this.mapearTipoCil(tipo)})`);
        } else if (tipoEhPrimitivoSuportado(tipo)) {
            this.emitirConversaoParaTextoComoJavaScript(tipo);
        } else {
            throw new ErroCompilador(`Não sabe como escrever valor de tipo '${tipo}'.`);
        }
    }

    // Texto entre aspas duplas com os escapes de `JSON.stringify` para os caracteres comuns.
    protected montarMetodoTextoJson(): string {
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
                instrucaoCarregarTexto(de),
                instrucaoCarregarTexto(para),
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
