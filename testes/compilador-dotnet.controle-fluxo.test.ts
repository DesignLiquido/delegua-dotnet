/// <reference types="jest" />
import { AtribuicaoMultipla, FormatacaoEscrita, Literal, Variavel } from '@designliquido/delegua';
import { CompiladorDotnet } from '../fontes/compilador-dotnet';
import { ErroCompilador } from '../fontes/erros/erro-compilador';
import { VisitanteBaseNaoImplementado } from '../fontes/visitante-base-nao-implementado';

const CHAMADA_NORMALIZAR_INDICE_COLECAO =
    "    call int32 'normalizar_indice_colecao'(class [mscorlib]System.Collections.ICollection, int32, string)";

// `ldstr` de um texto com acento, como `instrucaoCarregarTexto` emite (UTF-16LE).
function instrucaoTexto(texto: string): string {
    const bytes = Array.from(Buffer.from(texto, 'utf16le'), (byte) => byte.toString(16).toUpperCase().padStart(2, '0'));
    return `ldstr bytearray (${bytes.join(' ')})`;
}

describe('CompiladorDotnet - Controle de fluxo', () => {
    it('Se com comparação numérica', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = 0', 'se (x < 1) { escreva(42) }']);

        expect(resultado).toContain('ldloc 0');
        expect(resultado).toContain('ldc.i4 1');
        expect(resultado).toContain('clt');
        expect(resultado).toMatch(/brfalse IL_\d{4}/);
        expect(resultado).toContain('ldc.i4 42');
    });

    it('Se senao com operador lógico', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['se (verdadeiro e falso) { escreva(1) } senao { escreva(2) }']);

        expect(resultado).toContain('ldc.i4.1');
        expect(resultado).toContain('ldc.i4.0');
        expect(resultado).toMatch(/brfalse IL_\d{4}/);
        expect(resultado).toContain('ldc.i4 1');
        expect(resultado).toContain('ldc.i4 2');
    });

    it('Atribuição em bloco de se', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = 0', 'se (verdadeiro) { x = x + 1 }', 'escreva(x)']);

        expect(resultado).toContain('stloc 0');
        expect(resultado).toContain('ldloc 0');
        expect(resultado).toContain('add');
        expect(resultado.match(/stloc 0/g)?.length).toBeGreaterThanOrEqual(2);
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Enquanto reavalia a condição e atualiza variável', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = 0', 'enquanto (x < 3) { x = x + 1 }', 'escreva(x)']);

        expect(resultado).toMatch(/IL_\d{4}:/);
        expect(resultado).toContain('clt');
        expect(resultado).toMatch(/brfalse IL_\d{4}/);
        expect(resultado).toMatch(/br IL_\d{4}/);
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Para executa inicializador, condição e incremento', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['para (var i = 0; i < 3; i = i + 1) { escreva(i) }']);

        expect(resultado).toContain('.locals init (int32 V_0)');
        expect(resultado).toContain('ldc.i4 0');
        expect(resultado).toContain('stloc 0');
        expect(resultado).toContain('clt');
        expect(resultado).toContain('add');
        expect(resultado).toMatch(/brfalse IL_\d{4}/);
        expect(resultado).toMatch(/br IL_\d{4}/);
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Para aceita inicializador e incremento omitidos', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = 0', 'para (; x < 2; ) { x = x + 1 }', 'escreva(x)']);

        expect(resultado).toContain('stloc 0');
        expect(resultado).toContain('clt');
        expect(resultado).toMatch(/brfalse IL_\d{4}/);
        expect(resultado.match(/stloc 0/g)?.length).toBeGreaterThanOrEqual(2);
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Continua em enquanto salta para a próxima iteração', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = 0', 'enquanto (x < 5) { x = x + 1; se (x == 2) { continua } escreva(x) }']);

        expect(resultado).toContain('ceq');
        expect(resultado).toMatch(/br IL_\d{4}/);
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Sustar em para salta para o fim do laço', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var x = 0',
            'para (; x < 5; x = x + 1) { se (x == 3) { sustar } escreva(x) }',
            'escreva(x)',
        ]);

        expect(resultado).toContain('ceq');
        expect(resultado).toMatch(/brfalse IL_\d{4}/);
        expect(resultado.match(/call void \[mscorlib\]System\.Console::WriteLine\(int32\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('Escolha com casos inteiros usa a primeira correspondência', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var x = 2',
            'escolha x {',
            'caso 1:',
            '  escreva(1)',
            'caso 2:',
            '  escreva(2)',
            'padrao:',
            '  escreva(0)',
            '}',
        ]);

        expect(resultado).toContain('.locals init (int32 V_0, int32 V_1)');
        expect(resultado).toContain('ldloc 1');
        expect(resultado).toContain('ceq');
        expect(resultado).toContain('ldc.i4 2');
        expect(resultado).toContain('ldc.i4 0');
    });

    it('Escolha aceita múltiplos caso para o mesmo bloco', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var x = 3',
            'escolha x {',
            'caso 1:',
            'caso 3:',
            '  escreva(13)',
            'padrao:',
            '  escreva(0)',
            '}',
        ]);

        expect(resultado.match(/brtrue IL_\d{4}/g)?.length).toBeGreaterThanOrEqual(2);
        expect(resultado).toContain('ldc.i4 13');
    });

    it('Escolha compara textos', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var nome = "delegua"',
            'escolha nome {',
            'caso "java":',
            '  escreva(1)',
            'caso "delegua":',
            '  escreva(2)',
            'padrao:',
            '  escreva(0)',
            '}',
        ]);

        expect(resultado).toContain('call bool [mscorlib]System.String::op_Equality(string, string)');
        expect(resultado).toContain('ldc.i4 2');
    });

    it('Escolha usa padrao quando nenhum caso corresponde', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var x = 9',
            'escolha x {',
            'caso 1:',
            '  escreva(1)',
            'padrao:',
            '  escreva(99)',
            '}',
        ]);

        expect(resultado).toContain('ldc.i4 99');
        expect(resultado).toMatch(/br IL_\d{4}/);
    });

    it('Escolha com caso de tipo incompatível falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['var x = "texto"', 'escolha x {', 'caso 1:', '  escreva(1)', '}'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
        });
    });

    it('Funcao com retorno explícito compila para método estático e chamada', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'funcao soma(a: inteiro, b: inteiro): inteiro { retorna a + b }',
            'escreva(soma(1, 2))',
        ]);

        expect(resultado).toContain(".method public static int32 'funcao_soma'(int32 'a', int32 'b') cil managed");
        expect(resultado).toContain('ldarg 0');
        expect(resultado).toContain('ldarg 1');
        expect(resultado).toContain("call int32 'funcao_soma'(int32, int32)");
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Funcao pode declarar variáveis locais e usá-las no retorno', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'funcao dobro(a: inteiro): inteiro { var resultado = a + a retorna resultado }',
            'escreva(dobro(3))',
        ]);

        expect(resultado).toContain(".method public static int32 'funcao_dobro'(int32 'a') cil managed");
        expect(resultado).toContain('.locals init (int32 V_0)');
        expect(resultado).toContain('stloc 0');
        expect(resultado).toContain('ldloc 0');
    });

    it('Funcao sem parâmetros compila chamada direta', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['funcao valor(): inteiro { retorna 1 }', 'escreva(valor())']);

        expect(resultado).toContain(".method public static int32 'funcao_valor'() cil managed");
        expect(resultado).toContain("call int32 'funcao_valor'()");
    });

    it('Funcao vazia pode ser chamada como expressão', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['funcao nada(): vazio { retorna }', 'nada()']);

        expect(resultado).toContain(".method public static void 'funcao_nada'() cil managed");
        expect(resultado).toContain("call void 'funcao_nada'()\n    ret");
    });

    it('Funcao numero aceita argumentos inteiros com promoção', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'funcao media(a: numero, b: numero): numero { retorna a + b }',
            'escreva(media(1, 2))',
        ]);

        expect(resultado).toContain(".method public static float64 'funcao_media'(float64 'a', float64 'b') cil managed");
        expect(resultado).toContain('conv.r8');
        expect(resultado).toContain("call float64 'funcao_media'(float64, float64)");
        expect(resultado).toContain('box float64');
    });

    it('Funcao recursiva pode chamar a si mesma', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'funcao fib(n: inteiro): inteiro { se (n <= 1) { retorna n } retorna fib(n - 1) + fib(n - 2) }',
            'escreva(fib(3))',
        ]);

        expect(resultado).toContain(".method public static int32 'funcao_fib'(int32 'n') cil managed");
        expect(resultado.match(/call int32 'funcao_fib'\(int32\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('Funções podem encadear chamadas entre si', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'funcao dobro(x: inteiro): inteiro { retorna x + x }',
            'funcao somaDobro(x: inteiro): inteiro { retorna dobro(x) + dobro(x) }',
            'escreva(somaDobro(2))',
        ]);

        expect(resultado).toContain(".method public static int32 'funcao_dobro'(int32 'x') cil managed");
        expect(resultado).toContain(".method public static int32 'funcao_somaDobro'(int32 'x') cil managed");
        expect(resultado.match(/call int32 'funcao_dobro'\(int32\)/g)?.length).toBeGreaterThanOrEqual(2);
        expect(resultado).toContain("call int32 'funcao_somaDobro'(int32)");
    });

    it('Funcao aninhada falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(
            compilador.compilar([
                'funcao externa(a: inteiro): inteiro {',
                '  funcao interna(b: inteiro): inteiro { retorna b }',
                '  retorna interna(a)',
                '}',
            ])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 2 });
    });

    const ERRO_FUNCAO_FORA_DO_TOPO = 'Funções só podem ser declaradas no topo do programa nesta fase do compilador.';
    const ERRO_CLASSE_FORA_DO_TOPO = 'Classes só podem ser declaradas no topo do programa nesta fase do compilador.';
    it.each([
        // Antes, a homônima de uma de topo era compilada de novo, com o corpo da de topo.
        [['funcao g() { }', 'se (verdadeiro) {', '    funcao g() { escreva(1) }', '}', 'g()'], 3, ERRO_FUNCAO_FORA_DO_TOPO],
        [['se (verdadeiro) {', '    funcao h() { }', '}'], 2, ERRO_FUNCAO_FORA_DO_TOPO],
        [['classe A { }', 'se (verdadeiro) {', '    classe A { }', '}'], 3, ERRO_CLASSE_FORA_DO_TOPO],
        [['funcao f() {', '    classe B { }', '}'], 2, ERRO_CLASSE_FORA_DO_TOPO],
        // Antes, `TypeError` ao compilar de novo a classe de fora dentro do próprio método.
        [['classe A {', '    m() {', '        classe A { }', '    }', '}'], 3, ERRO_CLASSE_FORA_DO_TOPO],
    ])('Declaração fora do topo em %j falha na compilação com a linha', async (codigo, linha, message) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({ name: 'ErroCompilador', linha, message });
    });

    it('Variável declarada no padrão de escolha compila num local do escopo do padrão', async () => {
        // Até o Delégua 1.29.1, o parser entregava a `var` do `padrão` dentro de uma lista.
        const resultado = await new CompiladorDotnet().compilar([
            'escolha (2) {',
            '    caso 1:',
            '        escreva("a")',
            '    padrao:',
            '        var z = 3',
            '        escreva(z)',
            '}',
            'var z = "fora"',
        ]);

        expect(resultado).toContain('.locals init (int32 V_0, int32 V_1, string V_2)');
        expect(resultado).toMatch(/ldc\.i4 3\s+stloc 1\s+ldloc 1\s+call void \[mscorlib\]System\.Console::WriteLine\(int32\)/);
    });

    it('Retorna sem valor em função não-vazia falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['funcao soma(a: inteiro, b: inteiro): inteiro { retorna }'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 1,
        });
    });

    it('Retorna com tipo incompatível falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['funcao soma(): inteiro { retorna "texto" }'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 1,
        });
    });

    it('Chamada com tipo de argumento incompatível falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(
            compilador.compilar(['funcao soma(a: inteiro, b: inteiro): inteiro { retorna a + b }', 'escreva(soma("1", 2))'])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 2 });
    });

    it('Parâmetro sem tipo recebe o tipo dos argumentos das chamadas', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao soma(a, b): inteiro { retorna a + b }',
            'escreva(soma(1, 2))',
            'funcao fala(t) { escreva(t) }',
            'fala(nulo)',
            'fala("oi")',
            'funcao primeiro(v, rotulo: texto) { escreva(rotulo, v[0]) }',
            'primeiro([], "a")',
            'primeiro([1.5], "b")',
        ]);

        expect(resultado).toContain(".method public static int32 'funcao_soma'(int32 'a', int32 'b') cil managed");
        expect(resultado).toContain("call int32 'funcao_soma'(int32, int32)");
        expect(resultado).toContain(".method public static void 'funcao_fala'(string 't') cil managed");
        expect(resultado).toContain(
            ".method public static void 'funcao_primeiro'(class [mscorlib]System.Collections.Generic.List`1<float64> 'v', string 'rotulo') cil managed"
        );
    });

    it('Argumento numero alarga o parâmetro sem tipo inferido inteiro, também em chamadas de outras funções', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao media(a, b): numero { retorna (a + b) / 2 }',
            'escreva(media(1, 2))',
            'funcao usa() { escreva(media(1.5, 2)) }',
            'usa()',
            'funcao interna(y) { escreva(y) }',
            'funcao externa(x) { interna(x) }',
            'externa(verdadeiro)',
        ]);

        expect(resultado).toContain(".method public static float64 'funcao_media'(float64 'a', int32 'b') cil managed");
        expect(resultado).toContain("ldc.i4 1\n    conv.r8\n    ldc.i4 2\n    call float64 'funcao_media'(float64, int32)");
        expect(resultado).toContain(".method public static void 'funcao_interna'(bool 'y') cil managed");
        expect(resultado).toContain(".method public static void 'funcao_externa'(bool 'x') cil managed");
    });

    it('Parâmetro sem tipo em métodos e construtores recebe o tipo dos argumentos, e a base alarga a subclasse', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe Animal {',
            '    construtor(nome) { escreva(nome) }',
            '    soma(a, b): inteiro { retorna a + b }',
            '}',
            'classe Cachorro herda Animal {',
            '    construtor(nome) { super(nome) }',
            '}',
            'funcao apresenta(a) { escreva(a.soma(1, 2)) }',
            'apresenta(Cachorro("Rex"))',
            'apresenta(Animal("Mimi"))',
            'funcao mostra(d) { escreva(d["a"]) }',
            'mostra({"a": 1})',
        ]);

        expect(resultado).toContain("instance void 'construtor'(string nome) cil managed");
        expect(resultado).toContain('newslot virtual instance int32 soma(int32 a, int32 b) cil managed');
        expect(resultado).toContain(".method public static void 'funcao_apresenta'(class Animal 'a') cil managed");
        expect(resultado).toContain(
            ".method public static void 'funcao_mostra'(class [mscorlib]System.Collections.Generic.Dictionary`2<string, int32> 'd') cil managed"
        );
    });

    it.each([
        [
            ['funcao f(x) { escreva(x) }', 'escreva(1)'],
            1,
            "Parâmetro 'x' da função 'f' não tem tipo explícito, e nenhuma chamada passa a ele um valor de tipo conhecido; declare o tipo, como em `x: texto`.",
        ],
        [
            ['funcao f(x) {', '  se (x > 0) { f(x - 1) }', '}'],
            1,
            "Parâmetro 'x' da função 'f' não tem tipo explícito, e nenhuma chamada passa a ele um valor de tipo conhecido; declare o tipo, como em `x: texto`.",
        ],
        [
            ['escreva(1)', 'classe P {', '  construtor(x) { }', '}', 'var p = P(nulo)'],
            3,
            "Parâmetro 'x' do construtor 'P' não tem tipo explícito, e as chamadas só passam a ele valores sem tipo próprio (nulo, [] ou {}); declare o tipo, como em `x: texto`.",
        ],
        [
            ['funcao fala(t) { escreva(t) }', 'fala("oi")', 'fala(3)'],
            3,
            "Argumento 1 da função 'fala' é 'inteiro', mas o parâmetro 't' não tem tipo explícito e recebe 'texto' em outra chamada; declare o tipo do parâmetro.",
        ],
        [
            ['funcao f(x) { escreva(x) }', 'f(1)', 'f(nulo)'],
            3,
            "Nulo como valor do tipo 'inteiro' só é suportado em variáveis nesta fase do compilador.",
        ],
        [['funcao v() { }', 'funcao f(x) { escreva(x) }', 'f(v())'], 3, "Argumento 1 da função 'f' não tem valor (recebeu 'vazio')."],
        [
            ['escreva(1)', 'funcao dobro(x) {', '  retorna x * 2', '}', 'escreva(dobro(2))'],
            2,
            "Função 'dobro' tem parâmetro sem tipo explícito ('x') e devolve valor sem tipo de retorno explícito; declare o tipo do parâmetro, como em `x: inteiro`, ou o de retorno, como em `funcao dobro(x): inteiro`.",
        ],
        [
            ['classe P {', '  g(t) { retorna t }', '}', 'escreva(P().g(1))'],
            2,
            "Método 'P.g' tem parâmetro sem tipo explícito ('t') e devolve valor sem tipo de retorno explícito; declare o tipo do parâmetro, como em `t: inteiro`, ou o de retorno, como em `g(t): inteiro`.",
        ],
        [
            ['classe A { m(x: inteiro) { escreva(x) } }', 'classe B herda A { m(x) { escreva(x) } }', 'B().m(1)'],
            2,
            "Método 'B.m' sobrescreve 'A.m', e parâmetros sem tipo explícito em métodos sobrescritos ainda não são suportados; declare os tipos dos parâmetros nos dois métodos.",
        ],
    ])('Parâmetro sem tipo que não pode ser inferido falha com a linha: %j', async (codigo, linha, message) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({ name: 'ErroCompilador', linha, message });
    });

    it('Vetor literal compila para List com leituras por índice', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var itens = [1, 2, 3]', 'escreva(itens[1])']);

        expect(resultado).toContain('System.Collections.Generic.List`1<int32>');
        expect(resultado).toContain('newobj instance void class [mscorlib]System.Collections.Generic.List`1<int32>::.ctor()');
        expect(resultado).toContain('callvirt instance void class [mscorlib]System.Collections.Generic.List`1<int32>::Add(!0)');
        expect(resultado).toContain('callvirt instance !0 class [mscorlib]System.Collections.Generic.List`1<int32>::get_Item(int32)');
    });

    it('Atribuição por índice em vetor atualiza elemento', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var itens = [1, 2, 3]', 'itens[1] = 9', 'escreva(itens[1])']);

        expect(resultado).toContain('callvirt instance void class [mscorlib]System.Collections.Generic.List`1<int32>::set_Item(int32, !0)');
        expect(resultado).toContain('ldc.i4 9');
    });

    it('Atribuição de tipo incompatível em vetor falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['var itens = [1, 2, 3]', 'itens[1] = "texto"'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
        });
    });

    it('Vetor numérico misto promove para float64', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var numeros = [1, 2.5, 3]', 'escreva(numeros[1])']);

        expect(resultado).toContain('System.Collections.Generic.List`1<float64>');
        expect(resultado).toContain('conv.r8');
        expect(resultado).toContain('callvirt instance !0 class [mscorlib]System.Collections.Generic.List`1<float64>::get_Item(int32)');
    });

    it('Vetor de textos compila', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var textos = ["a", "b"]', 'escreva(textos[1])']);

        expect(resultado).toContain('System.Collections.Generic.List`1<string>');
        expect(resultado).toContain('callvirt instance !0 class [mscorlib]System.Collections.Generic.List`1<string>::get_Item(int32)');
    });

    it('Vetor de lógicos compila', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var logicos = [verdadeiro, falso]', 'escreva(logicos[0])']);

        expect(resultado).toContain('System.Collections.Generic.List`1<bool>');
        expect(resultado).toContain('callvirt instance !0 class [mscorlib]System.Collections.Generic.List`1<bool>::get_Item(int32)');
    });

    it('Tamanho de vetor funciona como método e propriedade', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var v = [1, 2, 3]', 'escreva(v.tamanho())', 'escreva(v.tamanho)']);

        expect(resultado.match(/get_Count\(\)/g)?.length).toBeGreaterThanOrEqual(2);
        expect(resultado.match(/WriteLine\(int32\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('Adicionar em vetor chama Add e preserva a coleção', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var v = [1, 2]', 'v.adicionar(3)', 'escreva(v.tamanho())']);

        expect(resultado).toContain('callvirt instance void class [mscorlib]System.Collections.Generic.List`1<int32>::Add(!0)');
        expect(resultado).toContain('dup');
    });

    it.each([
        ['var v = [1, 2]', 'escreva(v.valores().tamanho())', "Primitiva 'valores' não existe."],
        ['funcao g(): inteiro[] { retorna [1] }', 'escreva(g().valores())', "Método 'valores' não implementado para 'inteiro[]'."],
        ['classe P { v: inteiro[] }', 'var w = P().v.valores()', "Método 'valores' não implementado para 'inteiro[]'."],
        ['funcao g(): inteiro[] { retorna [1] }', 'escreva(g().valores)', "Acesso 'valores' não implementado para 'inteiro[]'."],
    ])('Valores de vetor, que o interpretador não tem, falha na compilação: %s e %s', async (declaracao, acesso, message) => {
        // O parser recusa quando sabe que o objeto é vetor; o compilador, nos demais casos.
        await expect(new CompiladorDotnet().compilar([declaracao, acesso])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message,
        });
    });

    it('Dicionário literal compila para Dictionary com leitura por chave', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var mapa = { "a": 1, "b": 2 }', 'escreva(mapa["b"])']);

        expect(resultado).toContain('System.Collections.Generic.Dictionary`2<string, int32>');
        expect(resultado).toContain('newobj instance void class [mscorlib]System.Collections.Generic.Dictionary`2<string, int32>::.ctor()');
        expect(resultado).toContain(
            'callvirt instance void class [mscorlib]System.Collections.Generic.Dictionary`2<string, int32>::set_Item(!0, !1)'
        );
        expect(resultado).toContain(
            'callvirt instance bool class [mscorlib]System.Collections.Generic.Dictionary`2<string, int32>::TryGetValue(!0, !1&)'
        );
    });

    it('Tupla literal de inteiros compila para array fixo', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = (1, 2, 3)', 'escreva(t)']);

        expect(resultado).toContain('.locals init (int32[] V_0)');
        expect(resultado).toContain('newarr int32');
        expect(resultado).toContain('stelem.i4');
        expect(resultado).toContain("call string 'texto_de_colecao_0'(int32[])\n    call void [mscorlib]System.Console::WriteLine(string)");
    });

    it('Escrever vetores gera um método auxiliar por tipo, inclusive para o vetor aninhado', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [[1, 2], [3]]', 'escreva(v)', 'escreva(v)', 'escreva(v[0])']);
        const vetorDeInteiros = 'class [mscorlib]System.Collections.Generic.List`1<int32>';
        const vetorDeVetores = `class [mscorlib]System.Collections.Generic.List\`1<${vetorDeInteiros}>`;

        expect(resultado.match(/^\.method assembly static string 'texto_de_colecao_\d+'/gm)).toHaveLength(2);
        expect(resultado).toContain(`.method assembly static string 'texto_de_colecao_0'(${vetorDeVetores} colecao) cil managed`);
        expect(resultado).toContain(`.method assembly static string 'texto_de_colecao_1'(${vetorDeInteiros} colecao) cil managed`);
        expect(resultado).toContain(`call string 'texto_de_colecao_1'(${vetorDeInteiros})`);
        expect(resultado).not.toContain("'texto_json'");
    });

    it('Escrever vetor e tupla de textos põe cada texto entre aspas duplas', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva(["a"])', 'escreva(("a", "b"))']);
        const aspas =
            '    ldloc 0\n    ldstr "\\""\n    callvirt instance class [mscorlib]System.Text.StringBuilder [mscorlib]System.Text.StringBuilder::Append(string)';

        expect(resultado.match(new RegExp(aspas.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))).toHaveLength(4);
        expect(resultado).not.toContain(`ldstr "'"`);
    });

    it('Escrever tupla escreve lógicos como no interpretador e o texto nulo como nulo', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'escreva((verdadeiro, falso))',
            'var s: texto = nulo',
            'escreva(("a", s))',
        ]);

        expect(resultado).toContain('ldstr "verdadeiro"');
        expect(resultado).not.toContain('ldstr "true"');
        expect(resultado).toMatch(/brtrue elemento_presente\s+ldloc 0\s+ldstr "nulo"/);
    });

    it('Escrever dicionário ordena as chaves e escapa textos como JSON', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva({"a": "x"})']);

        expect(resultado).toContain("call void 'ordenar_chaves_dicionario'(string[])");
        expect(resultado).toContain(".method assembly static string 'texto_json'(string valor) cil managed");
        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::Replace(string, string)');
    });

    it('Métodos auxiliares globais são visíveis aos métodos de classe', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe A { f(): texto { var d = {"a": 1}',
            ' escreva(d)',
            ' retorna d.chaves()[-1] } }',
        ]);
        const auxiliares = resultado.match(
            /^\.method \w+ static \w+(\[\])? '(ordenar_chaves_dicionario|texto_de_colecao_0|texto_json|normalizar_indice\w*)'/gm
        );

        expect(auxiliares).toHaveLength(5);
        expect(auxiliares.every((linha) => linha.startsWith('.method assembly static'))).toBe(true);
    });

    it('Escreva com vários argumentos concatena os textos separados por espaço numa linha', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva(1, verdadeiro)']);

        expect(resultado).toContain('ldstr " "');
        expect(resultado).toContain(
            'call string [mscorlib]System.String::Concat(string, string, string)\n    call void [mscorlib]System.Console::WriteLine(string)'
        );
        expect(resultado.match(/System\.Console::WriteLine/g)).toHaveLength(1);
    });

    it('Escreva sem argumentos escreve uma linha vazia', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva()']);

        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine()');
    });

    it('Escreva de objeto chama o ToString que cada classe ganha, com o texto do interpretador', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe A { x: inteiro',
            '    f() { } }',
            'classe B herda A { y: texto',
            '    g() { }',
            '    construtor() { } }',
            'var a: A = B()',
            'escreva(a)',
            'escreva(B(), 1)',
            'escreva("b=" + B())',
        ]);

        const texto = instrucaoTexto;
        expect(resultado).toContain(
            '.method public hidebysig virtual instance string ToString() cil managed\n  {\n    .maxstack 8\n' +
                `    ${texto('<[ A métodos=[f] propriedades=[x] ]>')}\n    ret\n  }\n}`
        );
        expect(resultado).toContain(`    ${texto('<[ B métodos=[g, construtor] propriedades=[x, y] ]>')}\n    ret\n  }\n}`);
        // A variável pode ser nula; o objeto recém-criado, não.
        expect(resultado).toMatch(
            /ldloc 0\s+dup\s+brtrue (IL_\d+)\s+pop\s+ldstr "nulo"\s+br (IL_\d+)\s+\1:\s+callvirt instance string \[mscorlib\]System\.Object::ToString\(\)\s+\2:\s+call void \[mscorlib\]System\.Console::WriteLine\(string\)/
        );
        expect(resultado).toMatch(
            /newobj instance void class B::\.ctor\(\)\s+dup\s+call instance void class B::'construtor'\(\)\s+callvirt instance string \[mscorlib\]System\.Object::ToString\(\)\s+ldstr " "/
        );
        expect(resultado).toMatch(
            /ldstr "b="\s+newobj[^\n]*\s+dup\s+call[^\n]*\s+callvirt instance string \[mscorlib\]System\.Object::ToString\(\)\s+call string \[mscorlib\]System\.String::Concat\(string, string\)/
        );
    });

    it('Classe de programa que não escreve objetos não ganha ToString', async () => {
        const resultado = await new CompiladorDotnet().compilar(['classe A { x: inteiro }', 'escreva(A().x)']);

        expect(resultado).not.toContain('ToString()');
    });

    it('ToString de classe que declara ou herda paraTexto chama o paraTexto virtual', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe A { }',
            'classe B herda A { paraTexto(): texto { retorna "b" } }',
            'classe C herda B { }',
            'classe D { paraTexto() { retorna 1.5 } }',
            'classe E { paraTexto() { escreva(1) } }',
            'var a: A = C()',
            'escreva("${a}", D(), E())',
        ]);
        const chamadaParaTexto =
            "ldarg 0\n    callvirt instance string class B::paraTexto()\n    call string 'texto_ou_nulo'(string)\n    ret\n  }\n}";

        expect(resultado.match(new RegExp(chamadaParaTexto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))).toHaveLength(2);
        expect(resultado).toContain(`    ${instrucaoTexto('<[ A métodos=[] propriedades=[] ]>')}\n    ret\n  }\n}`);
        expect(resultado).toContain(
            "ldarg 0\n    callvirt instance float64 class D::paraTexto()\n    call string 'texto_de_numero'(float64)\n    ret"
        );
        expect(resultado).toContain('ldarg 0\n    callvirt instance void class E::paraTexto()\n    ldstr "nulo"\n    ret');
    });

    it('ToString de classe com paraTexto com parâmetros usa o texto padrão, como o interpretador', async () => {
        const resultado = await new CompiladorDotnet().compilar(['classe W { paraTexto(x: texto): texto { retorna x } }', 'escreva(W())']);

        expect(resultado).toContain(`    ${instrucaoTexto('<[ W métodos=[paraTexto] propriedades=[] ]>')}\n    ret\n  }\n}`);
    });

    it('Escrever objeto de classe cujo paraTexto devolve objeto falha na compilação com a linha', async () => {
        await expect(
            new CompiladorDotnet().compilar(['classe P { }', 'classe Z {', '    paraTexto(): P { retorna P() }', '}', 'escreva(Z())'])
        ).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 3,
            message:
                "Método 'paraTexto' da classe 'Z' devolve 'P', e escrever o objeto com ele ainda não é suportado nesta fase do compilador.",
        });
    });

    it.each([['vetor de objetos', ['classe P { n: inteiro }', 'var v = [P()]', 'escreva(1, v)'], 'P[]']])(
        'Escrever %s falha na compilação com a linha',
        async (_nome, codigo, tipo) => {
            await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({
                name: 'ErroCompilador',
                linha: codigo.length,
                message: `Não sabe como escrever valor de tipo '${tipo}'.`,
            });
        }
    );

    it('Tupla numérica mista promove para float64[]', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = (1, 2.5)', 'escreva(t)']);

        expect(resultado).toContain('.locals init (float64[] V_0)');
        expect(resultado).toContain('newarr float64');
        expect(resultado).toContain('conv.r8');
        expect(resultado).toContain('stelem.r8');
    });

    it('Acesso por índice em tupla carrega elemento', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = (1, 2, 3)', 'escreva(t[1])']);

        expect(resultado).toContain('ldelem.i4');
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Tamanho de tupla funciona como método e propriedade', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = (1, 2, 3)', 'escreva(t.tamanho())', 'escreva(t.tamanho)']);

        expect(resultado.match(/ldlen/g)?.length).toBeGreaterThanOrEqual(2);
        expect(resultado.match(/conv\.i4/g)?.length).toBeGreaterThanOrEqual(2);
        expect(resultado.match(/WriteLine\(int32\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it.each([
        [['var t = (1, 2, 3)', 't[1] = 9'], 2],
        [['var t = (1, 2, 3)', 't[1] = "texto"'], 2],
        [['var t = (1, 2, 3)', 'escreva("antes")', 'se (verdadeiro) {', '    t[-1] = 0', '}'], 4],
        [['var t = (1, 2, 3)', 'var w = t[0] = 5'], 2],
        [['var d = {"a": (1, 2)}', 'd["a"][0] = 3'], 2],
        [['funcao f(t) {', '    t[0] = 1', '}', 'f((1, 2))'], 2],
    ])('Atribuição por índice em tupla em %j falha na compilação, porque a tupla é imutável', async (codigo, linha) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha,
            message: 'Não é possível modificar uma tupla. As tuplas são estruturas de dados imutáveis.',
        });
    });

    it('Tupla com tipos incompatíveis falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['var t = (1, "a")'])).rejects.toMatchObject({ name: 'ErroCompilador', linha: 1 });
    });

    it('Dicionário com chaves inteiras compila', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var mapa = { 1: "a", 2: "b" }', 'escreva(mapa[2])']);

        expect(resultado).toContain('System.Collections.Generic.Dictionary`2<string, string>');
        expect(resultado).toContain(
            'callvirt instance void class [mscorlib]System.Collections.Generic.Dictionary`2<string, string>::set_Item(!0, !1)'
        );
        expect(resultado).toContain(
            'callvirt instance bool class [mscorlib]System.Collections.Generic.Dictionary`2<string, string>::TryGetValue(!0, !1&)'
        );
    });

    it('Dicionário com chaves lógicas compila', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var mapa = { verdadeiro: 1, falso: 2 }', 'escreva(mapa[verdadeiro])']);

        expect(resultado).toContain('System.Collections.Generic.Dictionary`2<string, int32>');
        expect(resultado).toContain(
            'callvirt instance void class [mscorlib]System.Collections.Generic.Dictionary`2<string, int32>::set_Item(!0, !1)'
        );
        expect(resultado).toContain(
            'callvirt instance bool class [mscorlib]System.Collections.Generic.Dictionary`2<string, int32>::TryGetValue(!0, !1&)'
        );
    });

    it('Tamanho de dicionário funciona como método e propriedade', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var mapa = { "a": 1, "b": 2 }', 'escreva(mapa.tamanho())', 'escreva(mapa.tamanho)']);

        expect(resultado.match(/Dictionary`2<string, int32>::get_Count\(\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('Chaves de dicionário retornam vetor de texto', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var mapa = { 1: "a", 2: "b" }',
            'var chaves = mapa.chaves()',
            'escreva(chaves[0].tamanho())',
        ]);

        expect(resultado).toContain(
            'Dictionary`2/KeyCollection<!0, !1> class [mscorlib]System.Collections.Generic.Dictionary`2<string, string>::get_Keys()'
        );
        expect(resultado).toContain('List`1<string>::.ctor(class [mscorlib]System.Collections.Generic.IEnumerable`1<!0>)');
    });

    it('Valores de dicionário retornam vetor do tipo do valor', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var mapa = { "a": 1, "b": 2 }', 'escreva(mapa.valores().tamanho())']);

        expect(resultado).toContain('Dictionary`2<string, int32>::get_Item(!0)');
        expect(resultado).toContain('List`1<int32>::Add(!0)');
    });

    it('Atribuição por chave em dicionário atualiza valor', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var mapa = { "a": 1, "b": 2 }', 'mapa["b"] = 9', 'escreva(mapa["b"])']);

        expect(resultado).toContain(
            'callvirt instance void class [mscorlib]System.Collections.Generic.Dictionary`2<string, int32>::set_Item(!0, !1)'
        );
        expect(resultado).toContain('ldstr "b"');
        expect(resultado).toContain('ldc.i4 9');
    });

    it('Atribuição de tipo incompatível em dicionário falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['var mapa = { "a": 1 }', 'mapa["a"] = "texto"'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
        });
    });

    const DICIONARIO_DE_VETORES =
        'class [mscorlib]System.Collections.Generic.Dictionary`2<string, class [mscorlib]System.Collections.Generic.List`1<int32>>';

    it('Dicionário com valores vetor compila para Dictionary de List', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var d = {"a": [1], "b": nulo}',
            'var dd = {"x": {"y": 1}}',
            'dd["z"] = {}',
            'escreva(d["a"][0])',
        ]);

        expect(resultado).toContain('.locals init (' + DICIONARIO_DE_VETORES + ' V_0');
        expect(resultado).toMatch(
            /ldstr "b"\s+ldnull\s+callvirt instance void class \[mscorlib\]System\.Collections\.Generic\.Dictionary`2<string, class \[mscorlib\]System\.Collections\.Generic\.List`1<int32>>::set_Item\(!0, !1\)/
        );
        expect(resultado).toMatch(
            /ldloc 1\s+ldstr "z"\s+newobj instance void class \[mscorlib\]System\.Collections\.Generic\.Dictionary`2<string, int32>::\.ctor\(\)\s+callvirt instance void class \[mscorlib\]System\.Collections\.Generic\.Dictionary`2<string, class \[mscorlib\]System\.Collections\.Generic\.Dictionary`2<string, int32>>::set_Item/
        );
        expect(resultado).toContain(`callvirt instance bool ${DICIONARIO_DE_VETORES}::TryGetValue(!0, !1&)`);
    });

    it('Escrever dicionário de vetores escreve os valores em JSON por um auxiliar próprio', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var d = {"a": ["x"]}', 'escreva(d)']);
        const auxiliarJson = resultado.slice(resultado.indexOf(".method assembly static string 'texto_de_colecao_1'"));

        expect(resultado).toContain("call string 'texto_de_colecao_1'(class [mscorlib]System.Collections.Generic.List`1<string>)");
        expect(auxiliarJson).toMatch(/ldarg 0\s+brtrue nao_nulo\s+ldstr "null"\s+ret/);
        expect(auxiliarJson).toMatch(/ldloc 0\s+ldstr ","\s+callvirt/);
        expect(auxiliarJson).toMatch(/get_Item\(int32\)\s+call string 'texto_json'\(string\)/);
        expect(auxiliarJson).not.toContain(`ldstr "'"`);
    });

    it.each([
        ['escreva({"a": [1], "b": 2})', 'dicionário com tipos incompatíveis não é suportado nesta fase do compilador.'],
        ['funcao f(x: dicionario) { }', "Tipo 'dicionário' sem os tipos da chave e do valor não é suportado nesta fase do compilador."],
        [
            'funcao f(): dicionário { retorna {"a": 1} }',
            "Tipo 'dicionário' sem os tipos da chave e do valor não é suportado nesta fase do compilador.",
        ],
        ['classe C { d: dicionário }', "Tipo 'dicionário' sem os tipos da chave e do valor não é suportado nesta fase do compilador."],
        ['var d: dicionario', "Tipo 'dicionário' sem os tipos da chave e do valor não é suportado nesta fase do compilador."],
        ['var d: dicionario = nulo', "Tipo 'dicionário' sem os tipos da chave e do valor não é suportado nesta fase do compilador."],
        ['var d: dicionario = {}', 'Não foi possível deduzir o tipo de dicionário vazio.'],
        ['var d: dicionario<inteiro[], texto> = {}', "Chave de dicionário deve ser de tipo primitivo, mas é 'inteiro[]'."],
        [
            'var d: dicionario<texto, inteiro> = {"a": "x"}',
            "Variável 'd' é 'dicionario<texto,inteiro>', mas recebeu 'dicionario<texto,texto>'.",
        ],
        [
            'var d: dicionario<texto, inteiro> = {"a": 2.5}',
            "Variável 'd' é 'dicionario<texto,inteiro>', mas recebeu 'dicionario<texto,numero>'.",
        ],
        [
            'var d: dicionario<texto, inteiro> = {1: 2}',
            "Variável 'd' é 'dicionario<texto,inteiro>', mas recebeu 'dicionario<inteiro,inteiro>'.",
        ],
        [
            'var d: dicionario<texto, inteiro> = {"a": nulo}',
            "Nulo como valor do tipo 'inteiro' só é suportado em variáveis nesta fase do compilador.",
        ],
        [
            'funcao f(d: dicionario<texto, inteiro>) { } f({"a": "x"})',
            "Argumento 1 da função 'f' deve ser 'dicionario<texto,inteiro>', mas recebeu 'dicionario<texto,texto>'.",
        ],
        [
            'funcao f(d: dicionario<texto, número>) { } var x = {"a": 1} f(x)',
            "Argumento 1 da função 'f' deve ser 'dicionario<texto,numero>', mas recebeu 'dicionario<texto,inteiro>'.",
        ],
        [
            'funcao g(): dicionario<texto, inteiro> { retorna {"a": "x"} }',
            "'g' retorna 'dicionario<texto,inteiro>', mas recebeu 'dicionario<texto,texto>'.",
        ],
        [
            'var d: dicionario<texto, inteiro> = {"a": 1} d = {"b": "x"}',
            "Não pode atribuir valor do tipo 'dicionario<texto,texto>' à variável 'd' do tipo 'dicionario<texto,inteiro>'.",
        ],
        [
            'var d: dicionario<texto, inteiro> = {"a": 1} d["b"] = "x"',
            "Não pode atribuir valor do tipo 'texto' a dicionário de valores 'inteiro'.",
        ],
    ])('Dicionário sem suporte ou de tipo incompatível: %s', async (codigo, message) => {
        await expect(new CompiladorDotnet().compilar(['escreva(0)', codigo])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message,
        });
    });

    const DICIONARIO_TEXTO_INTEIRO = 'class [mscorlib]System.Collections.Generic.Dictionary`2<string, int32>';
    const DICIONARIO_TEXTO_NUMERO = 'class [mscorlib]System.Collections.Generic.Dictionary`2<string, float64>';

    it('Dicionário anotado com os tipos compila em variável, com vazio, nulo e sem valor', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var a: dicionario<texto, inteiro> = {"a": 1}',
            'var b: dicionário< texto , número > = {"b": 2}',
            'var c: dicionario<texto,inteiro> = {}',
            'var n: dicionario<texto, inteiro> = nulo',
            'var s: dicionario<texto, inteiro>',
            'escreva(a, b, c, n, s)',
        ]);

        expect(resultado).toContain(
            `.locals init (${DICIONARIO_TEXTO_INTEIRO} V_0, ${DICIONARIO_TEXTO_NUMERO} V_1, ${DICIONARIO_TEXTO_INTEIRO} V_2`
        );
        // O valor `inteiro` do literal é promovido no dicionário de `numero`.
        expect(resultado).toMatch(/ldstr "b"\s+ldc.i4 2\s+conv.r8\s+callvirt instance void [^\n]*<string, float64>::set_Item/);
        expect(resultado).toMatch(/ldnull\s+stloc 3\s+ldnull\s+stloc 4/);
    });

    it('Dicionário anotado compila em parâmetro, retorno e propriedade', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(d: dicionario<texto, número>): dicionario<texto, inteiro[]> { retorna {"a": [1]} }',
            'classe C { d: dicionario<inteiro, texto> }',
            'escreva(f({"x": 1}), C().d)',
        ]);

        expect(resultado).toContain(
            `class [mscorlib]System.Collections.Generic.Dictionary\`2<string, class [mscorlib]System.Collections.Generic.List\`1<int32>> 'funcao_f'(${DICIONARIO_TEXTO_NUMERO} 'd')`
        );
        expect(resultado).toContain(`.field public class [mscorlib]System.Collections.Generic.Dictionary\`2<string, string> d`);
        expect(resultado).toMatch(/ldstr "x"\s+ldc.i4 1\s+conv.r8/);
    });

    it('Dicionário de dicionários anotado cria o interno vazio com o tipo do destino', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var d: dicionario<texto, dicionario<texto, número>> = {"x": {}, "y": {"a": 1}}',
            'escreva(d)',
        ]);

        expect(resultado).toMatch(/ldstr "x"\s+newobj instance void [^\n]*Dictionary`2<string, float64>::\.ctor\(\)/);
        expect(resultado).toMatch(/ldstr "a"\s+ldc.i4 1\s+conv.r8/);
    });

    it('Dicionário inferido passa por variável a parâmetro anotado com os mesmos tipos', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(d: dicionario<texto, inteiro>): inteiro { retorna d["a"] }',
            'var x = {"a": 5}',
            'escreva(f(x))',
        ]);

        expect(resultado).toMatch(/ldloc 0\s+call int32 'funcao_f'/);
    });

    it('Anotação dicionario sem os tipos fica com os do valor na declaração', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var d: dicionario = {"a": 1}', 'escreva(d)']);

        expect(resultado).toContain(`.locals init (${DICIONARIO_TEXTO_INTEIRO} V_0`);
    });

    it('Texto maiusculo e minusculo compilam para ToUpper/ToLower', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "DeLeGuA"', 'escreva(t.maiusculo())', 'escreva(t.minusculo())']);

        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::ToUpper()');
        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::ToLower()');
        expect(resultado.match(/WriteLine\(string\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('Texto substituir troca só a primeira ocorrência, como o interpretador', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "Delegua"', 'escreva(t.substituir("gua", "dotnet"))']);

        expect(resultado).toMatch(/ldstr "gua"\s+ldstr "dotnet"\s+call string 'substituir_primeira'\(string, string, string\)/);
        expect(resultado).toContain(
            ".method assembly static string 'substituir_primeira'(string texto, string antigo, string novo) cil managed"
        );
        expect(resultado).toContain('IndexOf(string, valuetype [mscorlib]System.StringComparison)');
        expect(resultado).not.toContain('String::Replace(string, string)');
    });

    it('Texto dividir usa o auxiliar dividir_texto e retorna vetor de texto', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "a,b,c"', 'escreva(t.dividir(",")[1])', 'var v = t.dividir("--")']);
        const lista = 'class [mscorlib]System.Collections.Generic.List`1<string>';

        expect(resultado).toContain(`ldstr ","\n    ldc.i4.0\n    call ${lista} 'dividir_texto'(string, string, int32)`);
        expect(resultado).toContain(`callvirt instance !0 ${lista}::get_Item(int32)`);
        expect(resultado).toContain(`.locals init (string V_0, ${lista} V_1)`);
        expect(resultado).toContain('String::Split(string[], valuetype [mscorlib]System.StringSplitOptions)');
        expect(resultado).not.toContain('Split(char[]');
    });

    it('Texto substituir com argumentos não-texto falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['var t = "Delegua"', 'escreva(t.substituir(1, "x"))'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
        });
    });

    it('FormatacaoEscrita aplica casas decimais e espaços', async () => {
        const compilador: any = new CompiladorDotnet();
        compilador.instrucoes = [];
        compilador.variaveis = new Map();
        compilador.locaisTemporarios = [];
        compilador.proximoIndiceLocal = 0;
        compilador.proximoRotulo = 0;
        compilador.pilhaRotulosLoop = [];
        compilador.funcoes = new Map();
        compilador.classes = new Map();
        compilador.metodosCompilados = [];
        compilador.classesCompiladas = [];
        compilador.funcaoAtual = null;
        compilador.classeAtual = null;
        compilador.metodoClasseAtual = null;

        const expressao = new FormatacaoEscrita(-1, 1, new Literal(-1, 1, 12.345, 'número'), 2, 2);
        const tipo = await compilador.visitarExpressaoFormatacaoEscrita(expressao);

        expect(tipo).toBe('texto');
        const il = compilador.instrucoes.join('\n');
        expect(il).toContain('ldstr "F2"');
        expect(il).toContain('System.Double::ToString(string)');
        expect(il).toContain('ldstr "  "');
        expect(il).toContain('System.String::Concat(string, string)');
    });

    it('Tamanho de texto funciona como método e propriedade', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "abc"', 'escreva(t.tamanho())', 'escreva(t.tamanho)']);

        expect(resultado.match(/System\.String::get_Length\(\)/g)?.length).toBeGreaterThanOrEqual(2);
        expect(resultado.match(/WriteLine\(int32\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('Texto contem/contém/terminaCom compilam para bool', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var t = "Delegua"',
            'escreva(t.contem("leg"))',
            'escreva(t.contém("De"))',
            'escreva(t.terminaCom("gua"))',
        ]);

        expect(resultado.match(/callvirt instance bool \[mscorlib\]System\.String::Contains\(string\)/g)).toHaveLength(2);
        expect(resultado).toContain('callvirt instance bool [mscorlib]System.String::EndsWith(string)');
        expect(resultado.match(/ldstr "verdadeiro"/g)?.length).toBeGreaterThanOrEqual(3);
    });

    it.each([
        ['t.divida(",")', "Primitiva 'divida' não existe."],
        ['t.iniciaCom("De")', "Primitiva 'iniciaCom' não existe."],
        ['p.t.iniciaCom("De")', "Primitiva 'iniciaCom' não existe."],
        ['h().divida(",")', "Método 'divida' não implementado para 'texto'."],
        ['h().iniciaCom("De")', "Método 'iniciaCom' não implementado para 'texto'."],
    ])('Texto %s, que o interpretador não tem, falha na compilação com a linha', async (chamada, message) => {
        // O parser recusa quando sabe que o objeto é texto; o compilador, nos demais casos.
        const inicio = ['var t = "Delegua"', 'funcao h(): texto { retorna "a" }', 'classe P { t: texto }', 'var p = P()'];
        await expect(new CompiladorDotnet().compilar([...inicio, `escreva(${chamada})`])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 5,
            message,
        });
    });

    it('Texto inclui compila como alias de Contains', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "Delegua"', 'escreva(t.inclui("leg"))']);

        expect(resultado).toContain('callvirt instance bool [mscorlib]System.String::Contains(string)');
        expect(resultado).toContain('ldstr "verdadeiro"');
    });

    it('Texto encontrar usa o auxiliar ordinal com e sem índice inicial', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "abcabc"', 'escreva(t.encontrar("bc"))', 'escreva(t.encontrar("bc", 3))']);

        expect(resultado).toMatch(/ldstr "bc"\s+ldc\.i4\.0\s+call int32 'encontrar_em_texto'\(string, string, int32\)/);
        expect(resultado).toMatch(/ldstr "bc"\s+ldc\.i4 3\s+call int32 'encontrar_em_texto'\(string, string, int32\)/);
        expect(resultado).toContain('IndexOf(string, int32, valuetype [mscorlib]System.StringComparison)');
        expect(resultado.match(/WriteLine\(int32\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('Texto dividir aceita delimitador e limite opcional', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "a,b,c"', 'escreva(t.dividir(",")[1])', 'escreva(t.dividir(",", 2)[1])']);

        expect(resultado).toMatch(/ldstr ","\s+ldc\.i4\.0\s+call class \S+List`1<string> 'dividir_texto'\(string, string, int32\)/);
        expect(resultado).toMatch(/ldstr ","\s+ldc\.i4 2\s+call class \S+List`1<string> 'dividir_texto'\(string, string, int32\)/);
        expect(resultado.match(/^\.method assembly static .* 'dividir_texto'/gm)).toHaveLength(1);
    });

    it('Texto apararInicio e apararFim compilam para TrimStart/TrimEnd', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "  Delegua  "', 'escreva(t.apararInicio())', 'escreva(t.apararFim())']);

        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::TrimStart()');
        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::TrimEnd()');
    });

    it('Texto apararInício com acento em variável compila para TrimStart', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t: texto = "  Delegua  "', 'escreva(t.apararInício())']);

        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::TrimStart()');
    });

    it('Texto minúsculo com acento no retorno de função compila para ToLower', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['funcao f(): texto { retorna "DeLeGuA" }', 'escreva(f().minúsculo())']);

        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::ToLower()');
    });

    it('Método desconhecido com argumentos no retorno de função falha como não implementado', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['funcao f(): texto { retorna "a" }', 'f().foo(1)'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Método 'foo' não implementado para 'texto'.",
        });
    });

    it('Texto concatenar compila para String.Concat em cadeia', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "ab"', 'escreva(t.concatenar("cd", "ef"))']);

        expect(resultado.match(/System\.String::Concat\(string, string\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('Soma com texto concatena convertendo o outro operando', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "n=" + 1']);

        expect(resultado).toContain('.locals init (string V_0)');
        expect(resultado).toMatch(
            /ldstr "n="\s+ldc\.i4 1\s+box int32\s+call class .*CultureInfo::get_InvariantCulture\(\)\s+call string \[mscorlib\]System\.Convert::ToString\(object, class \[mscorlib\]System\.IFormatProvider\)\s+call string \[mscorlib\]System\.String::Concat\(string, string\)/
        );
        expect(resultado).not.toMatch(/^\s+add$/m);
    });

    it.each([
        ['"a" - 1', "Operador '-' requer operandos numéricos, mas recebeu 'texto' e 'inteiro'."],
        ['verdadeiro + 1', "Operador '+' requer operandos numéricos, mas recebeu 'logico' e 'inteiro'."],
        ['[1] + [2]', "Operador '+' requer operandos numéricos, mas recebeu 'inteiro[]' e 'inteiro[]'."],
        ['[1] + 1', "Operador '+' requer operandos numéricos, mas recebeu 'inteiro[]' e 'inteiro'."],
    ])('Expressão %s falha na compilação com a linha', async (expressao, mensagem) => {
        const compilador = new CompiladorDotnet();
        await expect(compilador.compilar(['escreva(1)', `escreva(${expressao})`])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: mensagem,
        });
    });

    it('Interpolação concatena trechos fixos e expressões convertidas', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var n = 1', 'var t = "a${n}b"']);

        expect(resultado).not.toContain('${');
        expect(resultado).toMatch(
            /ldstr "a"\s+ldloc 0\s+box int32[\s\S]*?Convert::ToString[^\n]*\s+call string \[mscorlib\]System\.String::Concat\(string, string\)\s+ldstr "b"\s+call string \[mscorlib\]System\.String::Concat\(string, string\)/
        );
    });

    it('Escrever dicionário de tuplas escreve as tuplas na forma de escreva', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva({"t": (1, 2)})', 'escreva({"d": {"t": (1, 2)}})']);

        expect(resultado.match(/call string 'texto_de_colecao_1'\(int32\[\]\)/g)).toHaveLength(2);
        expect(resultado).toMatch(/brtrue elemento_presente\s+ldloc 0\s+ldstr "null"/);
    });

    it('Concatenação e interpolação de coleção usam o texto de escreva, com as aspas duplas', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var v = [1]',
            'var d = {"a": 1}',
            'escreva("a" + v)',
            'escreva(d + "b")',
            'escreva("${d}")',
        ]);

        const metodos = resultado.match(/^\.method assembly static string 'texto_de_colecao_\d+'/gm);
        expect(metodos).toHaveLength(2);
        expect(resultado).toMatch(
            /ldstr "a"\s+ldloc 0\s+call string 'texto_de_colecao_0'\(class \[mscorlib\]System\.Collections\.Generic\.List`1<int32>\)\s+call string \[mscorlib\]System\.String::Concat\(string, string\)/
        );
        expect(resultado).toMatch(
            /ldloc 1\s+call string 'texto_de_colecao_1'\([^)]*\)\s+ldstr "b"\s+call string \[mscorlib\]System\.String::Concat\(string, string\)/
        );
        expect(resultado).not.toMatch(/ldstr "\\""\s+ldstr ""/);
    });

    it.each([
        ['"${x +}"', "Expressão inválida na interpolação: '${x +}'."],
        ['"${o}"', "Não sabe como escrever valor de tipo 'P[]'."],
        ['"a" + o', "Não sabe como escrever valor de tipo 'P[]'."],
        // O micro-lexador numera as linhas da expressão interpolada a partir de 1.
        ['"a ${y} b"', "Variável 'y' não declarada."],
    ])('Interpolação ou concatenação %s falha na compilação com a linha', async (texto, mensagem) => {
        const compilador = new CompiladorDotnet();
        await expect(compilador.compilar(['var x = 1', 'classe P {}', 'var o = [P()]', `escreva(${texto})`])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 4,
            message: mensagem,
        });
    });

    it('Interpolação de isto em método lê o objeto', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe P {',
            '    t: texto',
            '    m() { escreva("${isto.t}") }',
            '}',
            'P().m()',
        ]);

        expect(resultado).toMatch(/ldarg 0\s+ldfld string class P::t\s+call string 'texto_ou_nulo'\(string\)/);
    });

    it('Texto fatiar e subtexto usam o auxiliar com as posições do slice do JavaScript', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var t = "abcdef"',
            'escreva(t.fatiar(1, 4))',
            'escreva(t.subtexto(2, 5))',
            'escreva(t.fatiar(-2))',
        ]);

        expect(resultado).toMatch(/ldc\.i4 1\s+ldc\.i4 4\s+call string 'fatiar_texto'\(string, int32, int32\)/);
        expect(resultado).toMatch(/ldc\.i4 2\s+ldc\.i4 5\s+call string 'fatiar_texto'\(string, int32, int32\)/);
        expect(resultado).toMatch(/ldc\.i4 2\s+neg\s+ldc\.i4 2147483647\s+call string 'fatiar_texto'\(string, int32, int32\)/);
        expect(resultado.match(/^\.method assembly static string 'fatiar_texto'/gm)).toHaveLength(1);
        expect(resultado).toContain(".method assembly static int32 'posicao_de_fatia'(int32 posicao, int32 tamanho) cil managed");
    });

    it('Texto inverter compila para reverse de char array e novo string', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "abc"', 'escreva(t.inverter())']);

        expect(resultado).toContain('callvirt instance char[] [mscorlib]System.String::ToCharArray()');
        expect(resultado).toContain('call void [mscorlib]System.Array::Reverse(class [mscorlib]System.Array)');
        expect(resultado).toContain('newobj instance void [mscorlib]System.String::.ctor(char[])');
    });

    it('Texto tudoMaiusculo e tudoMinusculo compilam para comparação com ToUpper/ToLower', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var a = "ABC"',
            'var b = "abc"',
            'escreva(a.tudoMaiusculo())',
            'escreva(b.tudoMinusculo())',
        ]);

        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::ToUpper()');
        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::ToLower()');
        expect(resultado).toContain('call bool [mscorlib]System.String::op_Equality(string, string)');
    });

    it.each([
        ['t.tudoMaiusculo(1)', 'tudoMaiusculo'],
        ['t.tudoMaiúsculo(1)', 'tudoMaiúsculo'],
        ['t.tudoMinusculo("a")', 'tudoMinusculo'],
        ['t.tudoMinúsculo(1)', 'tudoMinúsculo'],
        ['f().tudoMaiusculo(1)', 'tudoMaiusculo'],
        ['f().tudoMaiúsculo(1)', 'tudoMaiúsculo'],
        ['f().tudoMinusculo(1)', 'tudoMinusculo'],
        ['f().tudoMinúsculo(1)', 'tudoMinúsculo'],
    ])('Texto %s com argumento falha na compilação, em declaração e em var', async (chamada, nome) => {
        const inicio = ['var t = "AB"', 'funcao f(): texto { retorna "x" }'];
        const erro = {
            name: 'ErroCompilador',
            linha: 3,
            message: `Método '${nome}' não aceita argumentos nesta fase do compilador.`,
        };

        await expect(new CompiladorDotnet().compilar([...inicio, chamada])).rejects.toMatchObject(erro);
        await expect(new CompiladorDotnet().compilar([...inicio, `var r = ${chamada}`])).rejects.toMatchObject(erro);
        await expect(new CompiladorDotnet().compilar([...inicio, `escreva(${chamada})`])).rejects.toMatchObject(erro);
    });

    it.each([
        // Desde o Delégua 1.30, o parser recusa a primitiva inexistente quando conhece o
        // tipo do objeto; a chamada de função esconde o tipo e exercita a mensagem do compilador.
        ['s.tamanho()', "Primitiva 'tamanho' não existe."],
        ['f().tamanho()', "Método 'tamanho' não implementado para 'inteiro'."],
        ['s.chaves()', "Primitiva 'chaves' não existe."],
        ['v.chaves()', "Primitiva 'chaves' não existe."],
        ['f().chaves()', "Método 'chaves' não implementado para 'inteiro'."],
        ['g().chaves()', "Método 'chaves' não implementado para 'inteiro[]'."],
        ['x.valores()', "Primitiva 'valores' não existe."],
        ['f().valores()', "Método 'valores' não implementado para 'inteiro'."],
        ['h().valores()', "Método 'valores' não implementado para 'texto'."],
        ['s.tamanho(1)', "Primitiva 'tamanho' não existe."],
        ['f().tamanho(1)', "Método 'tamanho' não implementado para 'inteiro'."],
        ['v.tamanho(1)', "Método 'tamanho' não aceita argumentos nesta fase do compilador."],
        ['s.tamanho', "Acesso 'tamanho' não implementado para 'inteiro'."],
        ['s.chaves', "Acesso 'chaves' não implementado para 'inteiro'."],
        ['x.valores', "Acesso 'valores' não implementado para 'texto'."],
    ])('%s dá o mesmo erro em declaração, em var e em escreva', async (acesso, message) => {
        const inicio = [
            'var s = 1',
            'var v = [1]',
            'var x = "ab"',
            'funcao f(): inteiro { retorna 1 }',
            'funcao g(): inteiro[] { retorna [1] }',
            'funcao h(): texto { retorna "a" }',
        ];
        const erro = { name: 'ErroCompilador', linha: 7, message };

        await expect(new CompiladorDotnet().compilar([...inicio, acesso])).rejects.toMatchObject(erro);
        await expect(new CompiladorDotnet().compilar([...inicio, `var r = ${acesso}`])).rejects.toMatchObject(erro);
        await expect(new CompiladorDotnet().compilar([...inicio, `escreva(${acesso})`])).rejects.toMatchObject(erro);
    });

    it.each([
        ['var d = { "a": 1 }', 'escreva(d[verdadeiro])', "Índice de dicionário deve ser 'texto', mas recebeu 'logico'."],
        ['var d = { "a": 1 }', 'd[verdadeiro] = 2', "Índice de dicionário deve ser 'texto', mas recebeu 'logico'."],
        ['var d = { 1: "a" }', 'escreva(d[verdadeiro])', "Índice de dicionário deve ser 'inteiro' ou 'texto', mas recebeu 'logico'."],
    ])('Índice de dicionário de tipo errado: %s e %s', async (declaracao, acesso, message) => {
        await expect(new CompiladorDotnet().compilar(['escreva(1)', declaracao, acesso])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 3,
            message,
        });
    });

    it('Texto particao e partição retornam três partes indexáveis', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "a,b,c"', 'escreva(t.particao(",")[1])', 'escreva(t.partição(",")[2])']);

        expect(resultado).toContain('newarr string');
        expect(resultado).toContain('System.String::IndexOf(string)');
        expect(resultado.match(/stelem\.ref/g)?.length).toBeGreaterThanOrEqual(6);
        expect(resultado.match(/ldelem\.ref/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('Texto encontrar com índice não inteiro falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['var t = "abcabc"', 'escreva(t.encontrar("bc", 1.5))'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
        });
    });

    it('Texto aparar compila para String.Trim', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t = "  Delegua  "', 'escreva(t.aparar())']);

        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::Trim()');
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(string)');
    });

    it('Texto contem com argumento não-texto falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['var t = "Delegua"', 'escreva(t.contem(1))'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
        });
    });

    it('Tente com falhar e pegue compila para try/catch', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['tente { falhar("erro") } pegue { escreva("recuperado") }']);

        expect(resultado).toContain('.try');
        expect(resultado).toContain('newobj instance void [mscorlib]System.Exception::.ctor(string)');
        expect(resultado).toContain('throw');
        expect(resultado).toContain('catch [mscorlib]System.Exception');
        expect(resultado).toContain('ldstr "recuperado"');
    });

    it('Tente com finalmente compila para bloco finally', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'tente { falhar("erro") } pegue { escreva("recuperado") } finalmente { escreva("fim") }',
        ]);

        expect(resultado).toContain('finally');
        expect(resultado).toContain('endfinally');
        expect(resultado).toContain('ldstr "fim"');
    });

    it('Tente com pegue e finalmente aninha o try/catch dentro do try/finally', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['tente { escreva("a") } pegue { escreva("b") } finalmente { escreva("c") }']);

        const linhas = resultado.split('\n').map((linha) => linha.trim());
        const tryExterno = linhas.indexOf('.try');
        const tryInterno = linhas.indexOf('.try', tryExterno + 1);
        const catchInterno = linhas.indexOf('catch [mscorlib]System.Exception');
        const finallyExterno = linhas.indexOf('finally');

        expect(tryInterno).toBe(tryExterno + 2);
        expect(catchInterno).toBeGreaterThan(tryInterno);
        expect(finallyExterno).toBeGreaterThan(catchInterno);
        expect(linhas.filter((linha) => linha === '.try')).toHaveLength(2);
    });

    it('Sustar e continua dentro de tente e pegue saem do bloco por leave', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'enquanto (verdadeiro) {',
            '    tente { continua } pegue { sustar }',
            '    sustar',
            '}',
        ]);

        expect(resultado).toMatch(/IL_0000:\s+ldc\.i4\.1\s+brfalse IL_0001\s+\.try\s+\{\s+leave IL_0000\s+leave IL_0002/);
        expect(resultado).toMatch(/catch \[mscorlib\]System\.Exception\s+\{\s+pop\s+leave IL_0001\s+leave IL_0002/);
        expect(resultado).toMatch(/IL_0002:\s+br IL_0001\s+br IL_0000\s+IL_0001:/);
    });

    it('Retorna dentro de tente guarda o valor e sai por leave até o fim do método', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(n: inteiro): inteiro {',
            '    tente { retorna n } finalmente { escreva("f") }',
            '    retorna 0',
            '}',
            'funcao g() {',
            '    tente { retorna } pegue { }',
            '}',
        ]);

        expect(resultado).toMatch(/\.try\s+\{\s+ldarg 0\s+stloc 0\s+leave (IL_\d+)\s+leave IL_\d+\s+\}\s+finally/);
        expect(resultado).toMatch(
            /ldc\.i4 0\s+ret\s+ldstr "'f' terminou sem retornar um valor\."\s+newobj instance void \[mscorlib\]System\.Exception::\.ctor\(string\)\s+throw\s+IL_\d+:\s+ldloc 0\s+ret/
        );
        expect(resultado).toContain('.locals init (int32 V_0)');
        expect(resultado).toMatch(
            /\.try\s+\{\s+leave (IL_\d+)\s+leave IL_\d+\s+\}\s+catch \[mscorlib\]System\.Exception\s+\{\s+pop\s+leave IL_\d+\s+\}\s+IL_\d+:\s+ret\s+\1:\s+ret/
        );
    });

    it('Retorna dentro de finalmente põe o finalmente depois de um try/catch que guarda a saída pendente', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(n: inteiro): inteiro {',
            '    tente {',
            '        retorna n',
            '    } finalmente {',
            '        se (n > 0) {',
            '            retorna 1',
            '        }',
            '    }',
            '    retorna 0',
            '}',
        ]);

        expect(resultado).toContain('.locals init (int32 V_0, class [mscorlib]System.Exception V_1, int32 V_2)');
        expect(resultado).not.toContain('finally');
        expect(resultado).toMatch(
            /ldc\.i4\.0\s+stloc 0\s+\.try\s+\{\s+ldarg 0\s+stloc 2\s+ldc\.i4 2\s+stloc 0\s+leave IL_0000\s+leave IL_0000\s+\}\s+catch \[mscorlib\]System\.Exception\s+\{\s+stloc 1\s+ldc\.i4\.1\s+stloc 0\s+leave IL_0000\s+\}\s+IL_0000:/
        );
        expect(resultado).toMatch(/brfalse IL_0004\s+ldc\.i4 1\s+ret/);
        expect(resultado).toMatch(
            /ldloc 0\s+switch \(IL_0001, IL_0005, IL_0006\)\s+br IL_0001\s+IL_0005:\s+ldloc 1\s+throw\s+IL_0006:\s+br IL_0002\s+IL_0001:/
        );
        expect(resultado).toMatch(/IL_0002:\s+ldloc 2\s+ret\s+\}/);
    });

    it('Sustar e continua dentro de finalmente saltam do finalmente e retomam os saltos pendentes', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'para cada x em [1, 2] {',
            '    tente {',
            '        continua',
            '    } finalmente {',
            '        se (x == 2) {',
            '            sustar',
            '        }',
            '    }',
            '}',
        ]);

        // O laço usa IL_0000 a IL_0002 (`continua` vai para IL_0001; `sustar`, para IL_0002).
        expect(resultado).toMatch(/\.try\s+\{\s+ldc\.i4 2\s+stloc 3\s+leave IL_0003\s+leave IL_0003\s+\}/);
        expect(resultado).toMatch(/IL_0003:\s+ldloc 0\s+ldc\.i4 2\s+ceq\s+brfalse IL_\d+\s+br IL_0002/);
        expect(resultado).toMatch(
            /ldloc 3\s+switch \(IL_0004, (IL_\d+), (IL_\d+)\)\s+br IL_0004\s+\1:\s+ldloc 4\s+throw\s+\2:\s+br IL_0001\s+IL_0004:/
        );
    });

    it('Retorna em finalmente aninhado sai pelo finalmente emulado de fora', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(): inteiro {',
            '    tente {',
            '        tente { retorna 1 } finalmente { retorna 2 }',
            '    } finalmente {',
            '        retorna 3',
            '    }',
            '}',
        ]);

        expect(resultado).not.toContain('finally');
        expect(resultado.match(/switch \(/g)).toHaveLength(2);
        // O `retorna 2` do finalmente de dentro ainda está na região protegida do de fora.
        expect(resultado).toMatch(/ldc\.i4 2\s+stloc \d+\s+ldc\.i4 2\s+stloc 0\s+leave IL_0000/);
    });

    it('Laço dentro de finalmente usa br para os próprios sustar e continua', async () => {
        const resultado = await new CompiladorDotnet().compilar(['tente { } finalmente {', '    enquanto (verdadeiro) { sustar }', '}']);

        expect(resultado).toMatch(
            /finally\s+\{\s+IL_0001:\s+ldc\.i4\.1\s+brfalse IL_0002\s+br IL_0002\s+br IL_0001\s+IL_0002:\s+endfinally/
        );
    });

    it('Senão de tente com pegue e finalmente fica depois do try/catch, dentro do try/finally', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'tente { escreva(1) } pegue { escreva(2) } senão { escreva(3) } finalmente { escreva(4) }',
        ]);

        expect(resultado).toMatch(
            /\.try\s+\{\s+\.try\s+\{\s+ldc\.i4 1\s+call void \[mscorlib\]System\.Console::WriteLine\(int32\)\s+leave IL_0001\s+\}\s+catch \[mscorlib\]System\.Exception\s+\{\s+pop\s+ldc\.i4 2\s+call void \[mscorlib\]System\.Console::WriteLine\(int32\)\s+leave IL_0000\s+\}\s+IL_0001:\s+ldc\.i4 3\s+call void \[mscorlib\]System\.Console::WriteLine\(int32\)\s+leave IL_0000\s+\}\s+finally\s+\{\s+ldc\.i4 4\s+call void \[mscorlib\]System\.Console::WriteLine\(int32\)\s+endfinally\s+\}\s+IL_0000:/
        );
    });

    it('Senão de tente sem finalmente fica fora de bloco protegido', async () => {
        const comPegue = await new CompiladorDotnet().compilar([
            'funcao f(): inteiro {',
            '    tente { escreva(1) } pegue { escreva(2) } senão { retorna 3 }',
            '    retorna 4',
            '}',
        ]);
        const semPegue = await new CompiladorDotnet().compilar(['tente { escreva(1) } senão { escreva(3) }']);

        expect(comPegue).toMatch(/leave IL_0000\s+\}\s+IL_0001:\s+ldc\.i4 3\s+ret\s+IL_0000:\s+ldc\.i4 4\s+ret/);
        expect(semPegue).not.toContain('.try');
        expect(semPegue).toMatch(/ldc\.i4 1\s+call void \[mscorlib\]System\.Console::WriteLine\(int32\)\s+ldc\.i4 3/);
    });

    it('Senão de tente com finalmente e sem pegue segue o corpo do tente no try/finally', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(): inteiro {',
            '    tente { escreva(1) } senão { retorna 3 } finalmente { escreva(4) }',
            '    retorna 5',
            '}',
        ]);

        expect(resultado).toMatch(
            /\.try\s+\{\s+ldc\.i4 1\s+call void \[mscorlib\]System\.Console::WriteLine\(int32\)\s+ldc\.i4 3\s+stloc 0\s+leave IL_0001\s+leave IL_0000\s+\}\s+finally/
        );
    });

    it('Tente sem pegue, senão nem finalmente falha na compilação', async () => {
        await expect(new CompiladorDotnet().compilar(['escreva(0)', 'tente { escreva(1) }'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "'tente' requer ao menos um bloco 'pegue', 'senão' ou 'finalmente'.",
        });
    });

    it('Pegue com parâmetro guarda a exceção num local e lê a mensagem', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'tente {',
            '    falhar "a"',
            '} pegue (erro) {',
            '    escreva(erro.mensagem)',
            '    escreva(erro.paraTexto())',
            '}',
        ]);

        expect(resultado).toContain('.locals init (class [mscorlib]System.Exception V_0)');
        expect(resultado).toMatch(
            /catch \[mscorlib\]System\.Exception\s+\{\s+stloc 0\s+ldloc 0\s+callvirt instance string \[mscorlib\]System\.Exception::get_Message\(\)/
        );
        expect(resultado.match(/get_Message\(\)/g)).toHaveLength(2);
    });

    it('Erro de pegue escreve a mensagem em escreva, na concatenação e na interpolação', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'tente { falhar "a" } pegue erro {',
            '    escreva("c" + erro)',
            '    escreva("${erro}")',
            '    escreva(erro)',
            '}',
        ]);

        expect(resultado).not.toContain('<[ Excecao');
        expect(resultado.match(/get_Message\(\)/g)).toHaveLength(3);
        expect(resultado).toMatch(
            /ldloc 0\s+dup\s+brtrue IL_0002\s+pop\s+ldstr "nulo"\s+br IL_0001\s+IL_0002:\s+callvirt instance string \[mscorlib\]System\.Exception::get_Message\(\)\s+IL_0001:\s+call string \[mscorlib\]System\.String::Concat\(string, string\)/
        );
        expect(resultado).toMatch(
            /ldloc 0\s+dup\s+brtrue IL_0004\s+pop\s+ldstr "nulo"\s+br IL_0003\s+IL_0004:\s+callvirt instance string \[mscorlib\]System\.Exception::get_Message\(\)\s+IL_0003:/
        );
    });

    it('Variável do erro de pegue só existe no bloco', async () => {
        await expect(
            new CompiladorDotnet().compilar([
                'tente {',
                '    falhar "a"',
                '} pegue erro {',
                '    escreva(1)',
                '}',
                'escreva(erro.mensagem)',
            ])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 6, message: "Variável 'erro' não declarada." });
    });

    it('Erro de pegue só tem mensagem e paraTexto', async () => {
        await expect(
            new CompiladorDotnet().compilar(['tente {', '    falhar "a"', '} pegue erro {', '    escreva(erro.codigo)', '}'])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 4, message: "Acesso 'codigo' não implementado para 'Excecao'." });
    });

    it('Pegue tipado com tipo que não é Excecao nem Objeto é descartado', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'tente {',
            '    falhar "a"',
            '} pegue (erro: MeuErro) {',
            '    escreva(1)',
            '}',
        ]);
        expect(resultado).not.toContain('.try');
        expect(resultado).not.toContain('catch');
        expect(resultado).not.toContain('WriteLine');
        expect(resultado).toMatch(/newobj instance void \[mscorlib\]System\.Exception::\.ctor\(string\)\s+throw/);
    });

    it('Pegue tipado descartado não é compilado, nem com erro no corpo', async () => {
        await expect(
            new CompiladorDotnet().compilar([
                'tente {',
                '    falhar "a"',
                '} pegue (erro: MeuErro) {',
                '    escreva(erro.codigo)',
                '} finalmente {',
                '    escreva(2)',
                '}',
            ])
        ).resolves.toContain('finally');
    });

    it.each(['Excecao', 'Objeto'])('Pegue tipado com %s captura como o pegue sem tipo', async (tipo) => {
        const tipado = await new CompiladorDotnet().compilar([
            'tente {',
            '    falhar "a"',
            `} pegue (erro: MeuErro) {`,
            '    escreva(0)',
            `} pegue (erro: ${tipo}) {`,
            '    escreva(erro.mensagem)',
            '}',
        ]);
        const semTipo = await new CompiladorDotnet().compilar([
            'tente {',
            '    falhar "a"',
            '} pegue erro {',
            '    escreva(erro.mensagem)',
            '}',
        ]);
        expect(tipado).toBe(semTipo);
    });

    it('Pegue com parâmetro num programa com classe Excecao falha na compilação', async () => {
        await expect(
            new CompiladorDotnet().compilar(['classe Excecao { }', 'tente {', '    falhar "a"', '} pegue erro {', '    escreva(1)', '}'])
        ).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 4,
            message:
                "O erro de 'pegue' tem o tipo 'Excecao', que a classe 'Excecao' do programa esconde; isso ainda não é suportado neste compilador.",
        });
    });

    it('Função com retorno termina lançando exceção se a execução passar do fim', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'funcao sinal(n: inteiro): inteiro { se (n > 0) { retorna 1 } senao { retorna -1 } }',
        ]);

        const corpo = resultado.slice(resultado.indexOf("'funcao_sinal'(int32 'n')"));
        expect(corpo).toMatch(
            /ldstr "'sinal' terminou sem retornar um valor\."\s+newobj instance void \[mscorlib\]System\.Exception::\.ctor\(string\)\s+throw\s+\}/
        );
    });

    it('Função e método de tipo de referência terminam devolvendo nulo se a execução passar do fim', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(n: inteiro): texto { se (n > 0) { retorna "a" } }',
            'funcao g(n: inteiro): inteiro[] {',
            '    tente { retorna [n] } finalmente { escreva("f") }',
            '}',
            'classe C { m(): C { escreva("m") } }',
        ]);

        const corpoF = resultado.slice(resultado.indexOf("'funcao_f'(int32 'n')"), resultado.indexOf("'funcao_g'"));
        expect(corpoF).toMatch(/ldnull\s+ret\s+\}/);
        expect(corpoF).not.toContain('terminou sem retornar');
        const corpoG = resultado.slice(resultado.indexOf("'funcao_g'(int32 'n')"));
        expect(corpoG).toMatch(/\}\s+finally\s+\{[^}]*\}\s+IL_\d+:\s+ldnull\s+ret\s+IL_\d+:\s+ldloc \d+\s+ret\s+\}/);
        const corpoM = resultado.slice(resultado.indexOf(' m()'));
        expect(corpoM).toMatch(/ldnull\s+ret\s+\}/);
        expect(resultado).not.toContain('terminou sem retornar');
    });

    it('Função vazia continua terminando em ret', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['funcao ola(): vazio { escreva("ola") }']);

        const corpo = resultado.slice(resultado.indexOf("'funcao_ola'()"));
        expect(corpo).toMatch(/ret\s+\}/);
        expect(corpo).not.toContain('terminou sem retornar');
    });

    it('Falhar com valor que não é texto usa o texto de escreva como mensagem', async () => {
        const resultado = await new CompiladorDotnet().compilar(['falhar(1)', 'falhar [verdadeiro]']);

        expect(resultado).toMatch(
            /ldc\.i4 1\s+box int32\s+call class \[mscorlib\]System\.Globalization\.CultureInfo \[mscorlib\]System\.Globalization\.CultureInfo::get_InvariantCulture\(\)\s+call string \[mscorlib\]System\.Convert::ToString\(object, class \[mscorlib\]System\.IFormatProvider\)\s+newobj instance void \[mscorlib\]System\.Exception::\.ctor\(string\)\s+throw/
        );
        expect(resultado).toMatch(
            /call string 'texto_de_colecao_0'\(class \[mscorlib\]System\.Collections\.Generic\.List`1<bool>\)\s+newobj instance void \[mscorlib\]System\.Exception::\.ctor\(string\)\s+throw/
        );
    });

    it('Falhar com o erro de pegue lança a mesma exceção, ou nulo se ela for nula', async () => {
        const resultado = await new CompiladorDotnet().compilar(['tente { falhar "a" } pegue erro { falhar erro }']);

        expect(resultado).toMatch(
            /stloc 0\s+ldloc 0\s+dup\s+brtrue IL_0001\s+pop\s+ldstr "nulo"\s+newobj instance void \[mscorlib\]System\.Exception::\.ctor\(string\)\s+IL_0001:\s+throw/
        );
    });

    it('Falhar com objeto de classe falha na compilação', async () => {
        await expect(new CompiladorDotnet().compilar(['classe P { }', 'var p = P()', 'falhar p'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 3,
            message: "'falhar' com objeto da classe 'P' ainda não é suportado neste compilador.",
        });
    });

    it('Classe com construtor e método de instância compila', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'classe Pessoa {',
            '  construtor(nome: texto) { isto.nome = nome }',
            '  falar(): texto { retorna isto.nome }',
            '}',
            'var p = Pessoa("Ada")',
            'escreva(p.falar())',
        ]);

        expect(resultado).toContain('.class public auto ansi beforefieldinit Pessoa');
        expect(resultado).toContain('.field public string nome');
        expect(resultado).toContain('.method public hidebysig specialname rtspecialname instance void .ctor() cil managed');
        expect(resultado).toContain(".method public hidebysig instance void 'construtor'(string nome) cil managed");
        expect(resultado).toMatch(
            /newobj instance void class Pessoa::\.ctor\(\)\s+dup\s+ldstr "Ada"\s+call instance void class Pessoa::'construtor'\(string\)/
        );
        expect(resultado).toContain('callvirt instance string class Pessoa::falar()');
    });

    it('Classe com propriedade declarada tipada compila campo e acesso', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'classe Pessoa {',
            '  nome: texto',
            '  construtor(nome: texto) { isto.nome = nome }',
            '}',
            'var p = Pessoa("Ada")',
            'escreva(p.nome)',
        ]);

        expect(resultado).toContain('.field public string nome');
        expect(resultado).toContain("call instance void class Pessoa::'construtor'(string)");
        expect(resultado).toContain('ldfld string class Pessoa::nome');
    });

    it('Método de instância aceita parâmetros tipados', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'classe Pessoa {',
            '  construtor(nome: texto) { isto.nome = nome }',
            '  falarCom(sufixo: texto): texto { retorna sufixo }',
            '}',
            'var p = Pessoa("Ada")',
            'escreva(p.falarCom("!"))',
        ]);

        expect(resultado).toContain('.method public hidebysig newslot virtual instance string falarCom(string sufixo) cil managed');
        expect(resultado).toContain('callvirt instance string class Pessoa::falarCom(string)');
    });

    it('Acesso a propriedade inexistente em classe falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(
            compilador.compilar([
                'classe Pessoa {',
                '  construtor(nome: texto) { isto.nome = nome }',
                '}',
                'var p = Pessoa("Ada")',
                'escreva(p.sobrenome)',
            ])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 5 });
    });

    it('Construtor com aridade inválida falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(
            compilador.compilar(['classe Pessoa {', '  construtor(nome: texto) { isto.nome = nome }', '}', 'var p = Pessoa()'])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 4 });
    });

    it('Construtor com tipo de argumento inválido falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(
            compilador.compilar(['classe Pessoa {', '  construtor(nome: texto) { isto.nome = nome }', '}', 'var p = Pessoa(1)'])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 4 });
    });

    it('Método de instância com aridade inválida falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(
            compilador.compilar([
                'classe Pessoa {',
                '  construtor(nome: texto) { isto.nome = nome }',
                '  falarCom(sufixo: texto): texto { retorna sufixo }',
                '}',
                'var p = Pessoa("Ada")',
                'escreva(p.falarCom())',
            ])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 6 });
    });

    it('Método de instância com tipo de argumento inválido falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(
            compilador.compilar([
                'classe Pessoa {',
                '  construtor(nome: texto) { isto.nome = nome }',
                '  falarCom(sufixo: texto): texto { retorna sufixo }',
                '}',
                'var p = Pessoa("Ada")',
                'escreva(p.falarCom(1))',
            ])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 6 });
    });

    it('Reatribuição de campo com tipo incompatível falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(
            compilador.compilar([
                'classe Pessoa {',
                '  construtor(nome: texto) { isto.nome = nome }',
                '  quebrar(): vazio { isto.nome = 1 }',
                '}',
            ])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 3 });
    });

    it('Classe sem construtor explícito gera construtor padrão', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['classe Vazia {}', 'var v = Vazia()']);

        expect(resultado).toContain('.method public hidebysig specialname rtspecialname instance void .ctor() cil managed');
        expect(resultado).toContain('call instance void [mscorlib]System.Object::.ctor()');
        expect(resultado).toContain('newobj instance void class Vazia::.ctor()');
    });

    it('Assinaturas e propriedades citam a própria classe e classes declaradas depois', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao valor(n: No): inteiro { retorna n.v }',
            'classe A { b: B }',
            'classe B { }',
            'classe No {',
            '    v: inteiro',
            '    proximo: No',
            '    copiar(outro: No): No { retorna outro }',
            '}',
        ]);

        expect(resultado).toContain(".method public static int32 'funcao_valor'(class No 'n') cil managed");
        expect(resultado).toContain('.field public class B b');
        expect(resultado).toContain('.field public class No proximo');
        expect(resultado).toMatch(/instance class No copiar\(class No '?outro'?\) cil managed/);
    });

    it('Herança simples permite chamar método da classe base', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'classe Base {',
            '  construtor() {}',
            '  falar(): texto { retorna "ok" }',
            '}',
            'classe Derivada herda Base {}',
            'var d = Derivada()',
            'escreva(d.falar())',
        ]);

        expect(resultado).toContain('.class public auto ansi beforefieldinit Derivada');
        expect(resultado).toContain('extends Base\n');
        expect(resultado).toContain('newobj instance void class Derivada::.ctor()');
        expect(resultado).toContain('callvirt instance string class Base::falar()');
    });

    it('super.falar() resolve chamada para implementação da classe base', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'classe Base {',
            '  construtor() {}',
            '  valor(): inteiro { retorna 1 }',
            '}',
            'classe Derivada herda Base {',
            '  valor(): inteiro { retorna 2 }',
            '  valorBase(): inteiro { retorna super.valor() }',
            '}',
            'var d = Derivada()',
            'escreva(d.valorBase())',
        ]);

        expect(resultado).toContain('call instance int32 class Base::valor()');
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('super().metodo() funciona como alias para instância base tipada', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'classe Base {',
            '  construtor() {}',
            '  valor(): inteiro { retorna 7 }',
            '}',
            'classe Derivada herda Base {',
            '  valorBase(): inteiro { retorna super().valor() }',
            '}',
            'var d = Derivada()',
            'escreva(d.valorBase())',
        ]);

        expect(resultado).toContain('call instance int32 class Base::valor()');
    });

    it('Sobrescrita reaproveita a entrada virtual da base', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'classe A { f(): inteiro { retorna 1 } }',
            'classe B herda A { f(): inteiro { retorna 2 }',
            ' g(): inteiro { retorna 3 } }',
        ]);

        const classeB = resultado.slice(resultado.indexOf('.class public auto ansi beforefieldinit B'));
        expect(resultado).toContain('.method public hidebysig newslot virtual instance int32 f() cil managed');
        expect(classeB).toContain('.method public hidebysig virtual instance int32 f() cil managed');
        expect(classeB).toContain('.method public hidebysig newslot virtual instance int32 g() cil managed');
    });

    it('Sobrescrita com outra assinatura falha na compilação', async () => {
        const compilador = new CompiladorDotnet();
        await expect(
            compilador.compilar(['classe A { f(): inteiro { retorna 1 } }', 'classe B herda A { f(n: inteiro): inteiro { retorna n } }'])
        ).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Método 'B.f' sobrescreve 'A.f' com outra assinatura, o que ainda não é suportado.",
        });
    });

    it('Classe que herda de si mesma falha na compilação', async () => {
        await expect(new CompiladorDotnet().compilar(['escreva(1)', 'classe A herda A { }'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Classe 'A' não pode herdar de si mesma.",
        });
    });

    it('Herança cíclica entre duas classes falha na compilação, mesmo sem uso de membros', async () => {
        await expect(new CompiladorDotnet().compilar(['escreva(1)', 'classe A herda B { }', 'classe B herda A { }'])).rejects.toMatchObject(
            {
                name: 'ErroCompilador',
                linha: 2,
                message: "Ciclo de herança detectado na classe 'A': A herda B e B herda A.",
            }
        );
    });

    it('Herança cíclica entre três classes acusa a primeira classe do ciclo', async () => {
        await expect(
            new CompiladorDotnet().compilar([
                'classe D herda A { }',
                'classe A herda C {',
                '  f(): inteiro { retorna 1 }',
                '}',
                'classe B herda A { }',
                'classe C herda B { }',
                'escreva(D().f())',
            ])
        ).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Ciclo de herança detectado na classe 'A': A herda C, C herda B e B herda A.",
        });
    });

    it('Argumento de classe sem relação de herança falha na compilação', async () => {
        const compilador = new CompiladorDotnet();
        await expect(compilador.compilar(['classe A { }', 'classe B { }', 'funcao f(a: A): vazio { }', 'f(B())'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 4,
            message: "Argumento 1 da função 'f' deve ser 'A', mas recebeu 'B'.",
        });
    });

    it('super() com mais argumentos que o construtor da base falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(
            compilador.compilar([
                'classe Base {',
                '  construtor() {}',
                '  valor(): inteiro { retorna 1 }',
                '}',
                'classe Derivada herda Base {',
                '  valorBase(): inteiro { retorna super(1).valor() }',
                '}',
            ])
        ).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 6,
            message: "Construtor 'Base' espera 0 argumento(s), mas recebeu 1.",
        });
    });

    it('super() sem construtor na cadeia da base não aceita argumentos', async () => {
        await expect(
            new CompiladorDotnet().compilar([
                'classe Base { }',
                'classe Derivada herda Base {',
                '  construtor() {',
                '    super(2)',
                '  }',
                '}',
            ])
        ).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 4,
            message: "Construtor 'Base' espera 0 argumento(s), mas recebeu 1.",
        });
    });

    it('super() com argumento de tipo errado falha na compilação', async () => {
        await expect(
            new CompiladorDotnet().compilar([
                'classe Base {',
                '  construtor(n: inteiro) { }',
                '}',
                'classe Derivada herda Base {',
                '  construtor(t: texto) {',
                '    escreva(t)',
                '    super(t)',
                '  }',
                '}',
            ])
        ).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 7,
            message: "Argumento 1 do construtor 'Base' deve ser 'inteiro', mas recebeu 'texto'.",
        });
    });

    it('Classe derivada sem construtor recebe os argumentos do construtor da base', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe Base {',
            '  nome: texto',
            '  construtor(nome: texto) { isto.nome = nome }',
            '}',
            'classe Derivada herda Base {}',
            'var d = Derivada("a")',
        ]);

        expect(resultado).toMatch(
            /newobj instance void class Derivada::\.ctor\(\)\s+dup\s+ldstr "a"\s+call instance void class Base::'construtor'\(string\)/
        );
        expect(resultado).toMatch(
            /instance void \.ctor\(\) cil managed\s+\{\s+\.maxstack 8\s+ldarg 0\s+call instance void class Base::\.ctor\(\)\s+ret/
        );
    });

    it('Derivada sem construtor exige os argumentos do construtor da base', async () => {
        await expect(
            new CompiladorDotnet().compilar([
                'classe Base {',
                '  construtor(nome: texto) { }',
                '}',
                'classe Derivada herda Base {}',
                'var d = Derivada()',
            ])
        ).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 5,
            message: "Construtor 'Derivada' espera 1 argumento(s), mas recebeu 0.",
        });
    });

    it('super(...) com argumentos chama o construtor da base sobre isto, com promoção de inteiro para numero', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe Base {',
            '  construtor(n: numero) { }',
            '}',
            'classe Derivada herda Base {',
            '  construtor(i: inteiro) {',
            '    escreva(i)',
            '    super(i)',
            '  }',
            '}',
        ]);

        expect(resultado).toMatch(/ldarg 0\s+dup\s+ldarg 1\s+conv\.r8\s+call instance void class Base::'construtor'\(float64\)\s+pop/);
        // O construtor do usuário não chama o `.ctor` da base: só `super(...)` executa o da base.
        const construtor = resultado.slice(resultado.indexOf(".method public hidebysig instance void 'construtor'(int32 i)"));
        expect(construtor.slice(0, construtor.indexOf('}'))).not.toContain('.ctor');
    });

    it('Implementação de interface ainda não é suportada', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['interface ITeste {}', 'classe Pessoa implementa ITeste {}'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
        });
    });

    it('Classe abstrata ainda não é suportada', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['classe abstrata Pessoa {}'])).rejects.toMatchObject({ name: 'ErroCompilador', linha: 1 });
    });

    it('Classe estatica ainda não é suportada', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['classe estatica Util {}'])).rejects.toMatchObject({ name: 'ErroCompilador', linha: 1 });
    });

    it('Nao lógico inverte condição booleana', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['se (nao falso) { escreva(7) }']);

        expect(resultado).toContain('ldc.i4.0');
        expect(resultado).toContain('ceq');
        expect(resultado).toContain('ldc.i4 7');
    });

    it('Intervalo [1:3] em vetor chama o auxiliar genérico com os limites e o passo 1', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var v = [1, 2, 3, 4, 5]',
            'var intervalo = v[1:3]',
            'escreva(intervalo.tamanho())',
        ]);

        expect(resultado).toContain(
            'ldloc 0\n    ldc.i4 1\n    ldc.i4 3\n    ldc.i4.1\n    ldc.i4.0\n' +
                "    call class [mscorlib]System.Collections.Generic.List`1<!!0> 'fatiar_vetor'<int32>(class [mscorlib]System.Collections.Generic.List`1<!!0>, int32, int32, int32, int32)"
        );
        expect(resultado).toContain(
            ".method assembly static class [mscorlib]System.Collections.Generic.List`1<!!T> 'fatiar_vetor'<T>(class [mscorlib]System.Collections.Generic.List`1<!!T> colecao, int32 inicio, int32 fim, int32 passo, int32 omitidos) cil managed"
        );
        expect(resultado).toContain("'indices_intervalo'(int32 tamanho, int32 inicio, int32 fim, int32 passo, int32 omitidos) cil managed");
        expect(resultado).not.toContain("'fatiar_tupla'");
        expect(resultado).not.toContain("'fatiar_texto_intervalo'");
    });

    it.each([
        ['[:3]', 'ldc.i4.0\n    ldc.i4 3\n    ldc.i4.1\n    ldc.i4.1'],
        ['[1:]', 'ldc.i4 1\n    ldc.i4.0\n    ldc.i4.1\n    ldc.i4.2'],
        ['[:]', 'ldc.i4.0\n    ldc.i4.0\n    ldc.i4.1\n    ldc.i4.3'],
        ['[::-1]', 'ldc.i4.0\n    ldc.i4.0\n    ldc.i4 1\n    neg\n    ldc.i4.3'],
        ['[0:4:2]', 'ldc.i4 0\n    ldc.i4 4\n    ldc.i4 2\n    ldc.i4.0'],
    ])('Intervalo %s passa os limites omitidos como bits', async (intervalo, argumentos) => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1, 2, 3, 4, 5]', `var recorte = v${intervalo}`]);

        expect(resultado).toContain(
            `ldloc 0\n    ${argumentos}\n    call class [mscorlib]System.Collections.Generic.List\`1<!!0> 'fatiar_vetor'<int32>`
        );
    });

    it('Intervalo em texto e em tupla devolve texto e tupla', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var t = (1.5, 2.5, 3.5)',
            'var r = t[1:]',
            'var s = "abc"[::2]',
            'escreva(s)',
            'escreva(r[0])',
        ]);

        expect(resultado).toContain("call !!0[] 'fatiar_tupla'<float64>(!!0[], int32, int32, int32, int32)\n    stloc 1");
        expect(resultado).toContain("call string 'fatiar_texto_intervalo'(string, int32, int32, int32, int32)\n    stloc 2");
        expect(resultado).toContain('.locals init (float64[] V_0, float64[] V_1, string V_2)');
        expect(resultado).not.toContain("'fatiar_vetor'");
    });

    it('Intervalo em vetor de objetos e de vetores passa o tipo do elemento ao auxiliar', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe P { }',
            'var ps = [P()]',
            'var vv = [[1], [2]]',
            'var a = ps[1:]',
            'var b = vv[1:]',
        ]);

        expect(resultado).toContain("'fatiar_vetor'<class P>(");
        expect(resultado).toContain("'fatiar_vetor'<class [mscorlib]System.Collections.Generic.List`1<int32>>(");
    });

    it('Intervalo com limite de variável nula exige o valor', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'var n: inteiro = nulo', 'escreva(v[n:])']);

        expect(resultado).toMatch(
            /ldloc 0\s+ldloc 1\s+ldstr "inteiro"\s+call void 'exigir_presenca'\(bool, string\)\s+ldloc 2\s+ldc\.i4\.0\s+ldc\.i4\.1\s+ldc\.i4\.2/
        );
    });

    it.each(['[1.5:3]', '[1:3.5]', '["1":3]', '[1:verdadeiro]'])('Intervalo %s exige limites inteiros', async (intervalo) => {
        const compilador = new CompiladorDotnet();
        await expect(compilador.compilar(['var v = [1, 2, 3]', `var recorte = v${intervalo}`])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: 'Índice de intervalo deve ser inteiro.',
        });
    });

    it('Intervalo com passo que não é inteiro falha na compilação', async () => {
        await expect(new CompiladorDotnet().compilar(['var v = [1, 2, 3]', 'var recorte = v[0:3:0.5]'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: 'Passo de intervalo deve ser inteiro.',
        });
    });

    it('Intervalo em vetor de texto compila com tipo correto', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var palavras = ["a", "b", "c", "d"]',
            'var subLista = palavras[1:3]',
            'escreva(subLista[0])',
        ]);

        expect(resultado).toContain("'fatiar_vetor'<string>(");
        expect(resultado).toContain('callvirt instance !0 class [mscorlib]System.Collections.Generic.List`1<string>::get_Item(int32)');
    });

    it('Intervalo não suportado para dicionários falha na compilação', async () => {
        const compilador = new CompiladorDotnet();

        await expect(compilador.compilar(['var mapa = { 1: "a", 2: "b" }', 'var intervalo = mapa[1:2]'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Acesso por intervalo suportado apenas em vetores, tuplas e textos, mas recebeu 'dicionario<inteiro,texto>'.",
        });
    });

    it('Intervalo em vetor numérico misto funciona com promoção', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var numeros = [1, 2.5, 3, 4.5, 5]',
            'var intervalo = numeros[1:3]',
            'escreva(intervalo[0])',
        ]);

        expect(resultado).toContain("'fatiar_vetor'<float64>(");
        expect(resultado).toContain('callvirt instance !0 class [mscorlib]System.Collections.Generic.List`1<float64>::get_Item(int32)');
    });

    it('Comentários não alteram o CIL gerado', async () => {
        const semComentarios = await new CompiladorDotnet().compilar([
            'var x = 1',
            'var v = [1, 2]',
            'var d = { "a": 1, "b": 2 }',
            'funcao f(): inteiro {',
            '    retorna 2',
            '}',
            'se (x == 1) { escreva(f()) }',
            'escreva(v[1] + d["b"])',
        ]);
        const comComentarios = await new CompiladorDotnet().compilar([
            '// em linha própria',
            'var x = 1 // no fim da linha',
            '/* bloco',
            '   de várias linhas */',
            'var v = [1, // dentro do vetor',
            '  2]',
            'var d = { "a": 1, "b": 2 } /* depois do dicionário */',
            'funcao f(): inteiro {',
            '    // dentro de função',
            '    retorna 2 /* depois do retorno */',
            '}',
            'se (x == 1) { // no se',
            '    escreva(f()) }',
            'escreva(v[1] + d["b"]) // fim',
        ]);

        expect(comComentarios).toBe(semComentarios);
    });

    it('Comentários em classes e em casos de escolha são aceitos', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe A {',
            '    // dentro de classe',
            '    g(): inteiro { /* no método */ retorna 3 }',
            '}',
            'escolha (1) {',
            '    caso 1: // no caso',
            '        escreva(A().g())',
            '    padrao: /* no padrão */',
            '}',
        ]);

        expect(resultado).toContain('callvirt instance int32 class A::g()');
    });

    it('Incremento pós-fixo em declaração duplica o valor antigo e o descarta', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = 1', 'x++']);

        expect(resultado).toContain('    ldloc 0\n    dup\n    ldc.i4.1\n    add\n    stloc 0\n    pop');
    });

    it('Decremento prefixo deixa o valor novo na pilha', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = 1', 'escreva(--x)']);

        expect(resultado).toContain(
            '    ldloc 0\n    ldc.i4.1\n    sub\n    dup\n    stloc 0\n    call void [mscorlib]System.Console::WriteLine(int32)'
        );
    });

    it('Incremento de numero soma 1.0', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = 1.5', 'x++']);

        expect(resultado).toContain('ldc.r8 1.0');
    });

    it('Incremento de variável de topo dentro de função usa o campo estático', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var contador = 0', 'funcao contar(): vazio { contador++ }']);

        expect(resultado).toContain(
            "    ldsfld int32 'global_contador'\n    dup\n    ldc.i4.1\n    add\n    stsfld int32 'global_contador'"
        );
    });

    it('Incremento de parâmetro usa starg', async () => {
        const resultado = await new CompiladorDotnet().compilar(['funcao f(n: inteiro): inteiro { ++n', ' retorna n }']);

        expect(resultado).toContain('starg 0');
    });

    it('Incremento pós-fixo em elemento de vetor guarda o valor antigo e grava o novo', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1]', 'v[0]++']);

        expect(resultado).toContain('    ldloc 0\n    stloc 1\n    ldloc 1\n    ldc.i4 0\n    ldstr');
        expect(resultado).toContain(`${CHAMADA_NORMALIZAR_INDICE_COLECAO}\n    stloc 2\n`);
        expect(resultado).toContain(
            '    stloc 2\n    ldloc 1\n    ldloc 2\n    ldloc 1\n    ldloc 2\n' +
                '    callvirt instance !0 class [mscorlib]System.Collections.Generic.List`1<int32>::get_Item(int32)\n' +
                '    dup\n    stloc 3\n    ldc.i4.1\n    add\n' +
                '    callvirt instance void class [mscorlib]System.Collections.Generic.List`1<int32>::set_Item(int32, !0)\n' +
                '    ldloc 3\n    pop'
        );
    });

    it('Decremento prefixo em elemento de dicionário lê com TryGetValue, exige a chave e deixa o valor novo', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var d = {"a": 1.5}', 'escreva(--d["a"])']);

        expect(resultado).toContain(
            '    ldloca 3\n' +
                '    callvirt instance bool class [mscorlib]System.Collections.Generic.Dictionary`2<string, float64>::TryGetValue(!0, !1&)\n' +
                '    ldstr "--"\n    ldc.i4.0\n    call void \'exigir_operando\'(bool, string, bool)\n    ldloc 3\n    ldc.r8 1.0\n    sub\n    dup\n    stloc 3\n' +
                '    callvirt instance void class [mscorlib]System.Collections.Generic.Dictionary`2<string, float64>::set_Item(!0, !1)\n' +
                '    ldloc 3'
        );
    });

    it('Incremento em elemento avalia o índice uma vez só', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var v = [1, 2]',
            'funcao p(): inteiro { retorna 1 }',
            'v[p()]++',
            'var d = {"a": 1}',
            'funcao k(): texto { retorna "a" }',
            '++d[k()]',
        ]);

        expect(resultado.match(/call int32 'funcao_p'\(\)/g)).toHaveLength(1);
        expect(resultado.match(/call string 'funcao_k'\(\)/g)).toHaveLength(1);
    });

    it.each([
        // Desde o Delégua 1.30, o parser recusa o incremento em elemento de tupla.
        [
            'elemento de tupla',
            ['var t = (1, 2)', 't[0]++'],
            'Não é possível modificar uma tupla. As tuplas são estruturas de dados imutáveis.',
        ],
        [
            'propriedade de texto',
            ['classe P { s: texto }', 'var p = P()', '++p.s'],
            "Operador '++' requer propriedade numérica, mas 's' é 'texto'.",
        ],
    ])('Incremento em %s falha na compilação com a linha', async (_nome, codigo, message) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: codigo.length,
            message,
        });
    });

    it('Decremento em elemento de vetor de textos falha na compilação com a linha', async () => {
        await expect(new CompiladorDotnet().compilar(['var v = ["a"]', 'v[0]--'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Operador '--' requer elemento numérico, mas o elemento é 'texto'.",
        });
    });

    it('Incremento de texto falha na compilação', async () => {
        await expect(new CompiladorDotnet().compilar(['var t = "a"', 't++'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Operador '++' requer variável numérica, mas 't' é 'texto'.",
        });
    });

    it('Atribuição composta em variável reaproveita a atribuição simples', async () => {
        const composta = await new CompiladorDotnet().compilar(['var x = 1', 'x += 2', 'x *= 3', 'x %= 4', 'x -= 1']);
        const simples = await new CompiladorDotnet().compilar(['var x = 1', 'x = x + 2', 'x = x * 3', 'x = x % 4', 'x = x - 1']);

        expect(composta).toBe(simples);
    });

    it('Atribuição composta em índice e propriedade reaproveita a atribuição simples', async () => {
        const composta = await new CompiladorDotnet().compilar([
            'var v = [1, 2]',
            'v[0] += 2',
            'var d = { "a": 1.5 }',
            'd["a"] /= 2',
            'classe C { n: inteiro }',
            'var c = C()',
            'c.n \\= 2',
        ]);
        const simples = await new CompiladorDotnet().compilar([
            'var v = [1, 2]',
            'v[0] = v[0] + 2',
            'var d = { "a": 1.5 }',
            'd["a"] = d["a"] / 2',
            'classe C { n: inteiro }',
            'var c = C()',
            'c.n = c.n \\ 2',
        ]);

        // Só muda o lexema do operador na mensagem de operando nulo da leitura do dicionário.
        expect(composta).toBe(simples.replace('ldstr "/"', 'ldstr "/="'));
    });

    it.each([
        [
            'no corpo de função',
            ['funcao f(): inteiro {', '    var a = 1', '    retorna a * "x"', '}'],
            3,
            "Operador '*' requer operandos numéricos, mas recebeu 'inteiro' e 'texto'.",
        ],
        [
            'em método de classe',
            ['escreva(1)', 'classe A {', '  m(): vazio {', '    escreva(isto.z)', '  }', '}'],
            4,
            "Propriedade 'z' não definida na classe 'A'.",
        ],
        [
            'em construto sem suporte',
            ['escreva(1)', 'var n = nulo'],
            2,
            "Variável 'n' recebe nulo sem tipo explícito e sem atribuição posterior que defina o tipo; declare o tipo, como em `var n: texto = nulo`.",
        ],
    ])('Erro do gerador %s sai com a linha do construto', async (_onde, codigo, linha, mensagem) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha,
            message: mensagem,
        });
    });

    it('Condição com número é falsa só quando ele vale zero', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var i = 1',
            'var r = 0.5',
            'se (i) { escreva("i") }',
            'se (r) { escreva("r") }',
            'escreva("a" ? 1 : 2)',
        ]);
        expect(resultado).toMatch(/ldloc 0\s+ldc\.i4\.0\s+cgt\.un\s+brfalse IL_\d{4}/);
        expect(resultado).toMatch(
            /ldloc 1\s+call float64 \[mscorlib\]System\.Math::Abs\(float64\)\s+ldc\.r8 0\.0\s+cgt\s+brfalse IL_\d{4}/
        );
        expect(resultado).toMatch(/ldstr "a"\s+pop\s+ldc\.i4\.1\s+brfalse IL_\d{4}/);
    });

    it('Atribuição usada como valor duplica o valor antes de guardar', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = 0', 'var r: numero = 0.5', 'var y = x = 1', 'var s = r = 3']);

        expect(resultado).toMatch(/ldc\.i4 1\s+dup\s+stloc 0\s+stloc 2/);
        expect(resultado).toMatch(/ldc\.i4 3\s+conv\.r8\s+dup\s+stloc 1\s+stloc 3/);
    });

    it('Atribuição em declaração não deixa valor na pilha', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = 0', 'x = 1', 'x += 2']);

        expect(resultado).not.toContain('dup');
        expect(resultado).not.toMatch(/^\s+pop$/m);
    });

    it('Propriedade primitiva sem valor inicial começa com o valor padrão do .NET e é lida direto do campo', async () => {
        const resultado = await new CompiladorDotnet().compilar(['classe P { n: inteiro }', 'var p = P()', 'escreva(p.n)']);

        expect(resultado).toContain('.field public int32 n\n');
        expect(resultado).toContain('    ldloc 0\n    ldfld int32 class P::n\n    call void [mscorlib]System.Console::WriteLine(int32)');
        expect(resultado).not.toContain('$presente');
    });

    it.each([
        ['classe sem construtor', ['classe A { a: inteiro', 'r: real', 'l: lógico }', 'escreva(A().a, A().r, A().l)']],
        [
            'derivada cujo construtor não chama super',
            [
                'classe A {',
                '    a: inteiro',
                '    construtor() { isto.a = 1 }',
                '}',
                'classe B herda A {',
                '    construtor() { }',
                '}',
                'escreva(B().a)',
            ],
        ],
        [
            'construtor que lê o objeto antes de dar valor',
            [
                'classe A {',
                '    a: inteiro',
                '    construtor() {',
                '        escreva(isto.a)',
                '        isto.a = 1',
                '    }',
                '}',
                'escreva(A().a)',
            ],
        ],
        [
            'construtor que pode sair antes',
            [
                'classe A {',
                '    a: inteiro',
                '    construtor(x: inteiro) {',
                '        se (x > 0) { retorna }',
                '        isto.a = 1',
                '    }',
                '}',
                'escreva(A(1).a)',
            ],
        ],
    ])('Propriedade primitiva sem campo de presença em %s', async (_nome, codigo) => {
        const resultado = await new CompiladorDotnet().compilar(codigo);

        expect(resultado).not.toContain('$presente');
    });

    it('Propriedade atribuída como valor sai de um temporário', async () => {
        const resultado = await new CompiladorDotnet().compilar(['classe P { n: inteiro }', 'var p = P()', 'var q = p.n = 4']);

        expect(resultado).toMatch(/ldloc 0\s+ldc\.i4 4\s+dup\s+stloc 1\s+stfld int32 class P::n\s+ldloc 1\s+stloc 2/);
    });

    it('Atribuição por índice em vetor usada como valor deixa o valor guardado no temporário', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'var w = v[0] = 9']);

        expect(resultado).toContain(
            '    ldloc 1\n    ldloc 2\n    ldloc 3\n' +
                '    callvirt instance void class [mscorlib]System.Collections.Generic.List`1<int32>::set_Item(int32, !0)\n' +
                '    ldloc 3\n    stloc 4\n'
        );
    });

    it('Atribuição por índice em dicionário usada como valor sai de um temporário', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var d = {"a": 1}', 'var w = d["b"] = 5']);

        expect(resultado).toContain(
            '    ldloc 0\n    ldstr "b"\n    ldc.i4 5\n    dup\n    stloc 1\n' +
                '    callvirt instance void class [mscorlib]System.Collections.Generic.Dictionary`2<string, int32>::set_Item(!0, !1)\n' +
                '    ldloc 1\n    stloc 2\n'
        );
    });

    it('Atribuição por índice como valor tem o tipo do elemento e aceita a forma composta', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var v = [1.5, 2.5]',
            'var w = v[0] = 3',
            'var m = [[1, 2]]',
            'var z = m[0][1] += 1',
            'var d = {"a": 1}',
            'var x = (d["a"] *= 3) + 1',
        ]);

        expect(resultado).toMatch(/\.locals init \([^)]*float64 V_\d+[^)]*\)/);
        expect(resultado).toContain('    ldc.i4 3\n    conv.r8\n');
        expect(resultado.match(/Dictionary`2<string, int32>::set_Item\(!0, !1\)\n\s+ldloc \d+\n\s+ldc\.i4 1\n\s+add/g)).toHaveLength(1);
    });

    it('Atribuição por índice em tupla usada como valor falha na compilação com a linha', async () => {
        await expect(new CompiladorDotnet().compilar(['var t = (1, 2)', 'var w = t[0] = 3'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: 'Não é possível modificar uma tupla. As tuplas são estruturas de dados imutáveis.',
        });
    });

    it('Atribuição composta com potência usa Math::Pow, alarga a variável inferida e trunca a anotada inteiro', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = 2', 'x **= 3', 'var y: inteiro = 2', 'y **= 0.5']);

        expect(resultado).toContain('.locals init (float64 V_0, int32 V_1)');
        expect(resultado).toContain(
            '    ldloc 0\n    ldc.i4 3\n    conv.r8\n    call float64 [mscorlib]System.Math::Pow(float64, float64)\n    stloc 0'
        );
        expect(resultado).toContain(
            '    ldloc 1\n    conv.r8\n    ldc.r8 0.5\n    call float64 [mscorlib]System.Math::Pow(float64, float64)\n    conv.ovf.i4\n    stloc 1'
        );
    });

    it('Atribuição composta com potência compila em elemento, propriedade e como valor', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe P { x: numero }',
            'var p = P()',
            'p.x **= 2',
            'var v = [1.5]',
            'v[0] **= 2',
            'var d = {"a": 2.5}',
            'd["a"] **= 2',
            'var z = 1.5',
            'var q = (z **= 2)',
        ]);

        expect(resultado.match(/call float64 \[mscorlib\]System\.Math::Pow\(float64, float64\)/g)).toHaveLength(4);
    });

    it.each([
        [['var t = "a"', 't **= 2'], 2, "Operador '**=' não pode ser aplicado a um texto."],
        [['var v = [1, 2]', 'v[0] **= 2'], 2, "Não pode atribuir valor do tipo 'numero' a vetor de elementos 'inteiro'."],
        [['classe P { n: inteiro }', 'var p = P()', 'p.n **= 2'], 3, "Propriedade 'P.n' é 'inteiro', mas recebeu 'numero'."],
    ])('Potência composta inválida em %j falha na compilação com a linha', async (codigo, linha, message) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({ name: 'ErroCompilador', linha, message });
    });

    it('Incremento em propriedade avalia o objeto uma vez e devolve o valor de antes ou o de depois', async () => {
        const resultado = await new CompiladorDotnet().compilar(['classe P { n: inteiro }', 'var p = P()', 'p.n++', 'var a = ++p.n']);

        expect(resultado).toContain(
            '    ldloc 0\n    dup\n    ldfld int32 class P::n\n    dup\n    stloc 1\n    ldc.i4.1\n    add\n' +
                '    stfld int32 class P::n\n    ldloc 1\n    pop\n'
        );
        expect(resultado).toContain(
            '    ldloc 0\n    dup\n    ldfld int32 class P::n\n    ldc.i4.1\n    add\n    dup\n    stloc 2\n' +
                '    stfld int32 class P::n\n    ldloc 2\n    stloc 3\n'
        );
    });

    it('Decremento em propriedade numero de isto subtrai 1.0', async () => {
        const resultado = await new CompiladorDotnet().compilar(['classe P {', '    x: numero', '    m() { isto.x-- }', '}']);

        expect(resultado).toContain('    ldarg 0\n    dup\n    ldfld float64 class P::x\n    dup\n    stloc 0\n    ldc.r8 1.0\n    sub\n');
    });

    it('Atribuição composta e incremento em elemento de elemento avaliam cada parte uma vez', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(): inteiro { retorna 0 }',
            'funcao g(): inteiro { retorna 1 }',
            'var m = [[1, 2], [3, 4]]',
            'm[f()][g()] += 5',
            'm[f()][g()]++',
            'var d = {"a": [1, 2]}',
            'd["a"][0] += 1',
            'classe P { v: inteiro[] }',
            'var p = P()',
            'p.v[0] += 1',
        ]);

        expect(resultado.match(/call int32 'funcao_f'\(\)/g)).toHaveLength(2);
        expect(resultado.match(/call int32 'funcao_g'\(\)/g)).toHaveLength(2);
    });

    it('Atribuição composta em elemento e em propriedade avalia o índice e o objeto uma vez', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var v = [1, 2]',
            'funcao p(): inteiro { retorna 1 }',
            'v[p()] += 10',
            'classe Q { n: inteiro }',
            'var q = Q()',
            'funcao g(): Q { retorna q }',
            'g().n += 1',
        ]);

        expect(resultado.match(/call int32 'funcao_p'\(\)/g)).toHaveLength(1);
        expect(resultado.match(/call class Q 'funcao_g'\(\)/g)).toHaveLength(1);
    });

    it('Índice local alterado pelo lado direito da atribuição composta é guardado antes', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1, 2, 3]', 'var i = 0', 'v[i] += (i = 2)']);

        expect(resultado).toContain('    ldloc 1\n    stloc 2\n');
    });

    it('Atribuição múltipla avalia todos os valores antes de atribuir', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var a = 1', 'var b = 2', 'a, b = b, a', 'a, b = 10, 20']);

        expect(resultado).toContain(
            '    ldloc 1\n    stloc 2\n    ldloc 0\n    stloc 3\n    ldloc 2\n    stloc 0\n    ldloc 3\n    stloc 1\n' +
                '    ldc.i4 10\n    stloc 0\n    ldc.i4 20\n    stloc 1\n'
        );
    });

    it('Atribuição múltipla com chave de dicionário leva a presença para a variável', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var d = {"a": 1}',
            'var a = 0',
            'var b = 0',
            'a, b = d["z"], 2',
            'escreva(a)',
        ]);

        // O valor e a presença da leitura vão para temporários (4 e 5), e deles para `a` (2 e 1).
        expect(resultado).toContain('    stloc 5\n    ldloc 6\n    stloc 4\n    ldloc 5\n    stloc 1\n    ldloc 4\n    stloc 2\n');
        expect(resultado).toContain('    ldloc 1\n    brtrue IL_0000\n    ldstr "nulo"');
    });

    it('Atribuição múltipla visitada como valor lança ErroCompilador, também no visitante base', async () => {
        const simbolo: any = { tipo: 'IDENTIFICADOR', lexema: 'a', literal: null, linha: 1, hashArquivo: -1 };
        const no = new AtribuicaoMultipla(-1, [new Variavel(-1, simbolo)], [new Literal(-1, 1, 1)], simbolo);

        await expect(Promise.resolve().then(() => no.aceitar(new CompiladorDotnet() as any))).rejects.toMatchObject({
            name: 'ErroCompilador',
            message: 'Atribuição múltipla só pode ser usada como declaração.',
        });
        expect(() => no.aceitar(new VisitanteBaseNaoImplementado() as any)).toThrow(ErroCompilador);
    });

    it('Atribuição múltipla com tipo incompatível falha na compilação com a linha', async () => {
        await expect(new CompiladorDotnet().compilar(['var a = 1', 'var s = "x"', 'a, s = "y", 2'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 3,
            message: "Não pode atribuir valor do tipo 'texto' à variável 'a' do tipo 'inteiro'.",
        });
    });

    it('Variável com tipo explícito recebe nulo depois da declaração', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var t: texto = "a"', 't = nulo', 'var n: inteiro = 3', 'n = nulo']);

        expect(resultado).toContain('    ldstr "a"\n    stloc 0\n    ldnull\n    stloc 0\n');
        expect(resultado).toContain('    ldc.i4.0\n    stloc 1\n    ldc.i4.0\n    stloc 2\n');
    });

    it('Atribuição composta de texto concatena', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var t = "a"', 't += "b"']);

        expect(resultado).toContain('call string [mscorlib]System.String::Concat(string, string)');
    });

    it('Atribuição composta de texto com número falha como no interpretador', async () => {
        const erro = await new CompiladorDotnet().compilar(['var t = "a"', 't += 1']).catch((e) => e);

        expect(erro).toBeInstanceOf(ErroCompilador);
        expect(erro.message).toBe("Operador '+=' não pode concatenar texto com 'inteiro'. Use conversão explícita.");
        expect(erro.linha).toBe(2);
    });

    it('Outras atribuições compostas em texto falham na compilação', async () => {
        await expect(new CompiladorDotnet().compilar(['var t = "a"', 't *= "b"'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Operador '*=' não pode ser aplicado a um texto.",
        });
    });

    it('Divisão composta alarga para numero a variável sem tipo inferida inteira', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = 7', 'x /= 2']);
        expect(resultado).toContain('.locals init (float64 V_0)');
        expect(resultado).toMatch(/ldc\.i4 7\s+conv\.r8\s+stloc 0\s+ldloc 0\s+ldc\.i4 2\s+conv\.r8\s+div\s+stloc 0/);
    });

    it('Variável sem tipo que recebe numero é numero desde a declaração, e as que a copiam também', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var b = 1', 'var c = b', 'escreva(c)', 'b = 0.5', 'c = b']);
        expect(resultado).toContain('.locals init (float64 V_0, float64 V_1)');
        expect(resultado).not.toContain('WriteLine(int32)');
    });

    it('Alarga só a variável atribuída, não a homônima de outro escopo', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var k = 1',
            'se (k == 1) {',
            '    var k = 2',
            '    k = k / 4',
            '}',
            'k = k + 1',
        ]);
        expect(resultado).toContain('.locals init (int32 V_0, float64 V_1)');
    });

    it('Global sem tipo alargada vira campo numero, inclusive nas redeclarações', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var g = 1', 'funcao usa() { g = g / 4 }', 'var g = 2']);
        expect(resultado).toContain(".field public static float64 'global_g'");
        expect(resultado).not.toContain("int32 'global_g'");
    });

    it.each([
        ['tipo declarado', ['var y: inteiro = 1', 'y = 2.7']],
        ['atribuição composta', ['var y: inteiro = 7', 'y /= 2']],
        ['tipo declarado, já no valor inicial', ['var y: inteiro = 2.7']],
    ])('Variável inteira por %s trunca o numero recebido', async (_caso, codigo) => {
        const resultado = await new CompiladorDotnet().compilar(codigo);
        expect(resultado).toMatch(/conv\.ovf\.i4\s+stloc 0/);
        expect(resultado).not.toContain('float64 V_0');
    });

    it.each([
        ['conversão inteiro()', ['var y = inteiro("1")', 'y = 2.7']],
        ['tamanho de texto', ['var y = "abc".tamanho()', 'y = 2.7']],
        ['função de retorno inteiro', ['funcao h(): inteiro { retorna 1 }', 'var y = h()', 'y = 2.7']],
    ])('Variável de tipo deduzido inteiro pelo parser (%s) é alargada para numero, sem truncar', async (_caso, codigo) => {
        const resultado = await new CompiladorDotnet().compilar(codigo);
        expect(resultado).toContain('.locals init (float64 V_0)');
        expect(resultado).not.toMatch(/conv\.ovf\.i4\s+stloc 0/);
    });

    it('Parâmetro inteiro trunca o numero que recebe no corpo', async () => {
        const resultado = await new CompiladorDotnet().compilar(['funcao f(a: inteiro) {', '    a = 2.5', '}']);

        expect(resultado).toContain('    ldc.r8 2.5\n    conv.ovf.i4\n    starg 0');
    });

    it.each([
        ['função', ['funcao f(a: inteiro) { }', 'f(2.5)'], "call void 'funcao_f'(int32)"],
        ['método', ['classe A { m(a: inteiro) { } }', 'A().m(2.5)'], 'callvirt instance void class A::m(int32)'],
        ['construtor', ['classe A { construtor(a: inteiro) { } }', 'A(2.5)'], "call instance void class A::'construtor'(int32)"],
    ])('Argumento numero para parâmetro inteiro de %s é truncado', async (_caso, codigo, chamada) => {
        const resultado = await new CompiladorDotnet().compilar(codigo);

        expect(resultado).toContain(`    ldc.r8 2.5\n    conv.ovf.i4\n    ${chamada}`);
    });

    it('Retorno anotado inteiro trunca o numero devolvido', async () => {
        const resultado = await new CompiladorDotnet().compilar(['funcao h(x: numero): inteiro { retorna x * 2 }', 'escreva(h(1.3))']);

        expect(resultado).toMatch(/mul\s+conv\.ovf\.i4\s+ret/);
    });

    it('Parâmetro sem tipo inferido inteiro não recebe numero', async () => {
        await expect(new CompiladorDotnet().compilar(['funcao f(a) {', '    a = 2.5', '}', 'f(1)'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Não pode atribuir valor do tipo 'numero' à variável 'a' do tipo 'inteiro'.",
        });
    });

    it('Var numero com valor inteiro converte para float64', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var r: numero = 7']);

        expect(resultado).toContain('    ldc.i4 7\n    conv.r8\n    stloc 0');
    });

    it('Var com valor incompatível com o tipo declarado falha na compilação', async () => {
        const erro = await new CompiladorDotnet().compilar(['var x: inteiro = "a"']).catch((e) => e);

        expect(erro).toBeInstanceOf(ErroCompilador);
        expect(erro.message).toBe("Variável 'x' é 'inteiro', mas recebeu 'texto'.");
        expect(erro.linha).toBe(1);
    });

    it('Const, constante e fixo compilam como var', async () => {
        const comConst = await new CompiladorDotnet().compilar([
            'const a = 1',
            'constante b: numero = 2',
            'fixo c = "x"',
            'escreva(a + b)',
        ]);
        const comVar = await new CompiladorDotnet().compilar(['var a = 1', 'var b: numero = 2', 'var c = "x"', 'escreva(a + b)']);

        expect(comConst).toBe(comVar);
    });

    it('Const de topo usada em função vira campo estático', async () => {
        const resultado = await new CompiladorDotnet().compilar(['const limite = 3', 'funcao f(): inteiro { retorna limite }']);

        expect(resultado).toContain(".field public static int32 'global_limite'");
        expect(resultado).toContain("ldsfld int32 'global_limite'");
    });

    it.each([
        ['atribuição', 'a = 2'],
        ['atribuição composta', 'a += 2'],
        ['incremento', 'a++'],
        ['decremento prefixo', '--a'],
    ])('Constante não aceita %s', async (_nome, linha) => {
        const erro = await new CompiladorDotnet().compilar(['const a = 1', linha]).catch((e) => e);

        expect(erro).toBeInstanceOf(ErroCompilador);
        expect(erro.message).toBe("Constante 'a' não pode receber novos valores.");
        expect(erro.linha).toBe(2);
    });

    it('Constante de topo não aceita atribuição dentro de função', async () => {
        await expect(new CompiladorDotnet().compilar(['const a = 1', 'funcao f(): vazio { a = 2 }'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Constante 'a' não pode receber novos valores.",
        });
    });

    it('Elemento de vetor constante pode ser alterado', async () => {
        const resultado = await new CompiladorDotnet().compilar(['const v = [1]', 'v[0] = 5', 'v[0] += 1']);

        expect(resultado).toContain('set_Item(int32, !0)');
    });

    it('Var em bloco sombreia a constante e aceita atribuição', async () => {
        const resultado = await new CompiladorDotnet().compilar(['const a = 1', 'se (verdadeiro) { var a = 2', ' a = 3 }', 'const a = 4']);

        expect(resultado).toContain('stloc 1');
    });

    it('Fazer enquanto testa a condição depois do corpo e volta com brtrue', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var i = 0', 'fazer { i++ } enquanto (i < 3)']);

        expect(resultado).toMatch(
            /(IL_\d{4}):\n {4}ldloc 0\n {4}dup\n {4}ldc\.i4\.1\n {4}add\n {4}stloc 0\n {4}pop\n {4}IL_\d{4}:\n {4}ldloc 0\n {4}ldc\.i4 3\n {4}clt\n {4}brtrue \1\n/
        );
    });

    it('Continua em fazer salta para a condição e sustar para o fim', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var i = 0',
            'fazer { i++',
            ' se (i == 2) { continua }',
            ' se (i == 4) { sustar } } enquanto (i < 10)',
        ]);
        const rotulos = [...resultado.matchAll(/ {4}(IL_\d{4}):/g)].map((m) => m[1]);
        const [inicio] = rotulos;
        const condicao = resultado.match(/ {4}(IL_\d{4}):\n {4}ldloc 0\n {4}ldc\.i4 10/)?.[1];
        const fim = rotulos[rotulos.length - 1];

        expect(resultado).toContain(`brtrue ${inicio}`);
        expect(resultado).toContain(`br ${condicao}`);
        expect(resultado).toContain(`br ${fim}`);
    });

    it('Para cada em vetor anda por índice relendo o tamanho', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'para cada x em v { escreva(x) }']);
        const lista = 'class [mscorlib]System.Collections.Generic.List`1<int32>';

        expect(resultado).toContain(`.locals init (${lista} V_0, int32 V_1, ${lista} V_2, int32 V_3)`);
        expect(resultado).toMatch(
            new RegExp(
                ' {4}(IL_\\d{4}):\\n {4}ldloc 3\\n {4}ldloc 2\\n {4}callvirt instance int32 .+::get_Count\\(\\)\\n {4}bge (IL_\\d{4})\\n' +
                    ' {4}ldloc 2\\n {4}ldloc 3\\n {4}callvirt instance !0 .+::get_Item\\(int32\\)\\n {4}stloc 1\\n'
            )
        );
    });

    it('Para cada em texto lê um caractere por vez com Substring', async () => {
        const resultado = await new CompiladorDotnet().compilar(['para cada c de "abc" { escreva(c) }']);

        expect(resultado).toContain('callvirt instance int32 [mscorlib]System.String::get_Length()');
        expect(resultado).toContain('ldc.i4.1\n    callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
    });

    it('Para cada reaproveita variável externa do mesmo tipo', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = 0', 'para cada x em [1] { }', 'escreva(x)']);

        expect(resultado).toContain('.locals init (int32 V_0, class [mscorlib]System.Collections.Generic.List`1<int32> V_1, int32 V_2)');
        expect(resultado).toContain('stloc 0\n    IL_');
    });

    it('Para cada avalia o vetor com a variável de fora de mesmo nome', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = [1, 2]', 'para cada x em x { escreva(x) }']);

        // `x` de fora é o local 0; a variável de iteração, o 1.
        expect(resultado).toContain('ldloc 0\n    stloc 2\n    ldc.i4.0\n    stloc 3');
    });

    it('Para cada declara variável nova quando a externa tem outro tipo ou é constante', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var x = "a"',
            'const y = 1',
            'para cada x em [1] { }',
            'para cada y em [1] { }',
        ]);

        expect(resultado).toMatch(/\.locals init \(string V_0, int32 V_1, int32 V_2, .+, int32 V_5, .+\)/);
    });

    it('Para cada com uma só variável em dicionário falha na compilação com a linha', async () => {
        // O interpretador dá a cada volta uma dupla `("a", 1)`, que as tuplas do compilador não representam.
        await expect(new CompiladorDotnet().compilar(['var d = { "a": 1 }', 'para cada k em d { escreva(k) }'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message:
                "'para cada' com uma só variável em dicionário não é suportado nesta fase do compilador; use 'para cada {chave, valor} em dicionario'.",
        });
    });

    it('Para cada em número falha na compilação', async () => {
        // Com uma variável numérica, o próprio parser de Delégua recusa o laço.
        await expect(
            new CompiladorDotnet().compilar(['funcao n(): inteiro { retorna 3 }', 'para cada k em n() { }'])
        ).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message:
                "'para cada' suportado apenas em vetores, tuplas, textos e dicionários nesta fase do compilador, mas recebeu 'inteiro'.",
        });
    });

    it('Para cada com par chave-valor percorre uma cópia do dicionário na ordem das chaves', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var d = {"a": 1.5}', 'para cada {k, v} em d { escreva(k, v) }']);
        const dicionario = 'class [mscorlib]System.Collections.Generic.Dictionary`2<string, float64>';

        expect(resultado).toContain(
            `.locals init (${dicionario} V_0, ${dicionario} V_1, string[] V_2, int32 V_3, string V_4, float64 V_5)`
        );
        expect(resultado).toContain(
            `ldloc 0\n    newobj instance void ${dicionario}::.ctor(class [mscorlib]System.Collections.Generic.IDictionary\`2<!0, !1>)\n    dup\n    stloc 1\n`
        );
        expect(resultado).toContain("call void 'ordenar_chaves_dicionario'(string[])\n    stloc 2");
        expect(resultado).toMatch(
            / {4}ldloc 2\n {4}ldloc 3\n {4}ldelem\.ref\n {4}stloc 4\n {4}ldloc 1\n {4}ldloc 4\n {4}callvirt instance !1 .+::get_Item\(!0\)\n {4}stloc 5\n/
        );
    });

    it('Para cada com par chave-valor reaproveita variáveis externas do mesmo tipo', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var k = "x"',
            'var v = 0',
            'para cada {k, v} em {"a": 1} { }',
            'escreva(k, v)',
        ]);

        expect(resultado).toMatch(/\.locals init \(string V_0, int32 V_1, .+ V_2, string\[\] V_3, int32 V_4\)/);
        expect(resultado).toContain('ldelem.ref\n    stloc 0\n    ldloc 2\n    ldloc 0\n');
    });

    it.each([
        [
            ['var d = {"a": 1}', 'para cada {k, k} em d { }'],
            2,
            "'para cada' com par chave-valor requer nomes diferentes para a chave e o valor, mas recebeu 'k' nos dois.",
        ],
        [
            ['funcao f(): inteiro[] { retorna [1] }', 'para cada {a, b} em f() { }'],
            2,
            "'para cada' com par chave-valor suportado apenas em dicionários, mas recebeu 'inteiro[]'.",
        ],
        [
            ['var d = {"a": 1}', 'para cada {k, v} em d {', '    v = "t"', '}'],
            3,
            "Não pode atribuir valor do tipo 'texto' à variável 'v' do tipo 'inteiro'.",
        ],
    ])('Para cada com par chave-valor em %j falha na compilação com a linha', async (codigo, linha, message) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({ name: 'ErroCompilador', linha, message });
    });

    it('Ternário salta para o senão e junta os ramos com um valor na pilha', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = 1', 'escreva(x > 0 ? "s" : "n")']);

        expect(resultado).toMatch(
            /cgt\n {4}brfalse (IL_\d{4})\n {4}ldstr "s"\n {4}br (IL_\d{4})\n {4}\1:\n {4}ldstr "n"\n {4}\2:\n {4}call void \[mscorlib\]System\.Console::WriteLine\(string\)/
        );
    });

    it('Ternário com inteiro e numero converte o ramo inteiro', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var r = verdadeiro ? 1 : 2.5']);

        expect(resultado).toContain('ldc.i4 1\n    conv.r8\n    br');
        expect(resultado).toContain('.locals init (float64 V_0)');
    });

    it('Ternário com subclasse e base tem o tipo da base', async () => {
        const resultado = await new CompiladorDotnet().compilar(['classe A { }', 'classe B herda A { }', 'var a = verdadeiro ? B() : A()']);

        expect(resultado).toContain('.locals init (class A V_0)');
    });

    it('Vetor com subclasse e base tem elementos do tipo da base', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe A { }',
            'classe B herda A { }',
            'classe C herda B { }',
            'var v = [C(), B(), A()]',
            'var w: A[] = [A(), C()]',
        ]);

        expect(resultado).toContain(
            '.locals init (class [mscorlib]System.Collections.Generic.List`1<class A> V_0, class [mscorlib]System.Collections.Generic.List`1<class A> V_1)'
        );
        expect(resultado).toMatch(
            /newobj instance void class C::\.ctor\(\)\s+callvirt instance void class \[mscorlib\]System\.Collections\.Generic\.List`1<class A>::Add\(!0\)/
        );
    });

    it('Vetor com classes sem relação de herança falha na compilação com a linha', async () => {
        await expect(new CompiladorDotnet().compilar(['classe A { }', 'classe B { }', 'var v = [A(), B()]'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 3,
            message: 'Vetor com elementos de tipos incompatíveis não é suportado nesta fase do compilador.',
        });
    });

    it('Ternário com ramos incompatíveis falha na compilação com a linha', async () => {
        const erro = await new CompiladorDotnet().compilar(['var x = 1', 'escreva(x > 0 ? 1 : "a")']).catch((e) => e);

        expect(erro).toBeInstanceOf(ErroCompilador);
        expect(erro.message).toBe("Os ramos do operador ternário têm tipos incompatíveis: 'inteiro' e 'texto'.");
        expect(erro.linha).toBe(2);
    });

    it('Ternário com ramos vazios falha na compilação', async () => {
        await expect(new CompiladorDotnet().compilar(['funcao f(): vazio { }', 'verdadeiro ? f() : f()'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Os ramos do operador ternário têm tipos incompatíveis: 'vazio' e 'vazio'.",
        });
    });

    it('Vetor vazio tipado cria a lista do tipo declarado', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v: numero[] = []']);
        const lista = 'class [mscorlib]System.Collections.Generic.List`1<float64>';

        expect(resultado).toContain(`newobj instance void ${lista}::.ctor()\n    stloc 0`);
        expect(resultado).toContain(`.locals init (${lista} V_0)`);
    });

    it('Vetor vazio assume o tipo em atribuição, argumento, retorno, propriedade, índice e ternário', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var v: inteiro[] = [1]',
            'v = []',
            // O parser de Delégua não reconhece o tipo `logico[]`.
            'funcao f(itens: texto[]): inteiro[] { retorna [] }',
            'f([])',
            'classe C { itens: numero[] }',
            'var c = C()',
            'c.itens = []',
            'var listas = [[1]]',
            'listas[0] = []',
            'var w = verdadeiro ? [] : [2.5]',
        ]);

        for (const tipo of ['int32', 'string', 'float64']) {
            expect(resultado).toContain(`newobj instance void class [mscorlib]System.Collections.Generic.List\`1<${tipo}>::.ctor()`);
        }
    });

    it('Vetor vazio sem tipo conhecido falha na compilação com a linha', async () => {
        const erro = await new CompiladorDotnet().compilar(['var a = 1', 'var v = []']).catch((e) => e);

        expect(erro).toBeInstanceOf(ErroCompilador);
        expect(erro.message).toBe('Vetor vazio requer um tipo conhecido nesta fase do compilador, como em `var v: inteiro[] = []`.');
        expect(erro.linha).toBe(2);
    });

    it('Vetor vazio onde se espera um não vetor falha na compilação', async () => {
        await expect(new CompiladorDotnet().compilar(['var x: inteiro = []'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 1,
            message: 'Vetor vazio requer um tipo conhecido nesta fase do compilador, como em `var v: inteiro[] = []`.',
        });
    });

    it.each([
        ['<', 'clt'],
        ['>', 'cgt'],
        ['<=', 'cgt\n    ldc.i4.0\n    ceq'],
        ['>=', 'clt\n    ldc.i4.0\n    ceq'],
    ])('Comparação %s entre textos usa String.CompareOrdinal', async (operador, instrucoes) => {
        const resultado = await new CompiladorDotnet().compilar([`escreva("a" ${operador} "b")`]);

        expect(resultado).toContain(
            `ldstr "a"\n    ldstr "b"\n    call int32 [mscorlib]System.String::CompareOrdinal(string, string)\n    ldc.i4.0\n    ${instrucoes}\n`
        );
    });

    it('Comparação de ordem entre texto e número falha na compilação', async () => {
        // Com um literal numérico, o próprio parser de Delégua recusa a comparação.
        await expect(new CompiladorDotnet().compilar(['funcao n(): inteiro { retorna 1 }', 'escreva("a" < n())'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Comparação '<' não implementada para 'texto' e 'inteiro'.",
        });
    });

    it('Índice em texto passa pela normalização do interpretador e usa Substring', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var s = "abc"', 'escreva(s[-1])']);

        expect(resultado).toContain('.locals init (string V_0)');
        expect(resultado).toContain(
            '    ldloc 0\n    dup\n    callvirt instance int32 [mscorlib]System.String::get_Length()\n    ldc.i4 1\n    neg\n    ldstr'
        );
        expect(resultado).toContain(
            "    call int32 'normalizar_indice'(int32, int32, string)\n    ldc.i4.1\n" +
                '    callvirt instance string [mscorlib]System.String::Substring(int32, int32)'
        );
        expect(resultado).toContain(".method assembly static int32 'normalizar_indice'(int32 tamanho, int32 indice, string mensagem)");
    });

    it('Leitura de vetor e de tupla normaliza o índice antes de acessar o elemento', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1]', 'var t = (1, 2)', 'escreva(v[-1] + t[-1])']);

        expect(resultado).toContain(
            `    ldloc 0\n    dup\n    ldc.i4 1\n    neg\n    ${instrucaoTexto('Índice do vetor fora do intervalo.')}\n` +
                `${CHAMADA_NORMALIZAR_INDICE_COLECAO}\n` +
                '    callvirt instance !0 class [mscorlib]System.Collections.Generic.List`1<int32>::get_Item(int32)'
        );
        expect(resultado).toContain(
            `    ${instrucaoTexto('Índice da tupla fora de intervalo.')}\n${CHAMADA_NORMALIZAR_INDICE_COLECAO}\n    ldelem.i4`
        );
    });

    it('Escrita em vetor normaliza o índice como a leitura e grava com set_Item, sem acrescentar', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1]', 'v[1] = 2']);

        expect(resultado).toContain(
            `    ldloc 1\n    ldloc 2\n    ${instrucaoTexto('Índice do vetor fora do intervalo.')}\n${CHAMADA_NORMALIZAR_INDICE_COLECAO}\n` +
                '    stloc 2\n    ldloc 1\n    ldloc 2\n    ldloc 3\n' +
                '    callvirt instance void class [mscorlib]System.Collections.Generic.List`1<int32>::set_Item(int32, !0)'
        );
        expect(resultado).not.toContain('List`1<int32>::get_Count()');
    });

    it('Programa sem acesso por índice não recebe os métodos de normalização', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1]', 'escreva(v.tamanho())']);

        expect(resultado).not.toContain('normalizar_indice');
    });

    it('Índice em texto com numero falha na compilação com a linha', async () => {
        const erro = await new CompiladorDotnet().compilar(['var s = "abc"', 'var r = 1.5', 'escreva(s[r])']).catch((e) => e);

        expect(erro).toBeInstanceOf(ErroCompilador);
        expect(erro.message).toBe('Índice de texto deve ser inteiro.');
        expect(erro.linha).toBe(3);
    });

    it('Atribuição por índice em texto falha na compilação', async () => {
        await expect(new CompiladorDotnet().compilar(['var s = "abc"', 's[0] = "x"'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: 'Atribuição por índice suportada apenas para vetores, tuplas e dicionários nesta fase do compilador.',
        });
    });

    it('Texto() de lógico escreve true e false como o interpretador', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva(texto(verdadeiro))']);

        expect(resultado).toMatch(
            /ldc\.i4\.1\n {4}brfalse (IL_\d{4})\n {4}ldstr "true"\n {4}br (IL_\d{4})\n {4}\1:\n {4}ldstr "false"\n {4}\2:/
        );
    });

    it('Texto() de número usa a cultura invariante', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var t = texto(2.5)']);

        expect(resultado).toContain('call string [mscorlib]System.Convert::ToString(object, class [mscorlib]System.IFormatProvider)');
        expect(resultado).toContain('.locals init (string V_0)');
    });

    it('Inteiro() de texto lê com Double.Parse e converte com verificação de faixa', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var n = inteiro("3.9")']);

        expect(resultado).toContain(
            'ldstr "3.9"\n    ldc.i4 36\n' +
                '    call class [mscorlib]System.Globalization.CultureInfo [mscorlib]System.Globalization.CultureInfo::get_InvariantCulture()\n' +
                '    call float64 [mscorlib]System.Double::Parse(string, valuetype [mscorlib]System.Globalization.NumberStyles, class [mscorlib]System.IFormatProvider)\n' +
                '    conv.ovf.i4\n    stloc 0'
        );
    });

    it('Inteiro() de numero trunca com conv.ovf.i4 e numero() de inteiro usa conv.r8', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var a = inteiro(2.5)', 'var b = numero(2)', 'var c = número("1")']);

        expect(resultado).toContain('ldc.r8 2.5\n    conv.ovf.i4\n    stloc 0');
        expect(resultado).toContain('ldc.i4 2\n    conv.r8\n    stloc 1');
        expect(resultado).toContain('.locals init (int32 V_0, float64 V_1, float64 V_2)');
    });

    it('Função do usuário com nome de conversão tem precedência', async () => {
        const resultado = await new CompiladorDotnet().compilar(['funcao texto(n: inteiro): inteiro { retorna n }', 'escreva(texto(1))']);

        expect(resultado).toContain("call int32 'funcao_texto'(int32)");
    });

    it.each([
        ['inteiro(verdadeiro)', "Não é possível converter 'logico' com 'inteiro()'."],
        ['numero([1])', "Não é possível converter 'inteiro[]' com 'numero()'."],
        ['texto([1])', "Não é possível converter 'inteiro[]' com 'texto()'."],
        ['inteiro(1, 2)', "Função 'inteiro' espera 1 argumento."],
    ])('Conversão %s falha na compilação com a linha', async (expressao, mensagem) => {
        const erro = await new CompiladorDotnet().compilar(['var a = 1', `escreva(${expressao})`]).catch((e) => e);

        expect(erro).toBeInstanceOf(ErroCompilador);
        expect(erro.message).toBe(mensagem);
        expect(erro.linha).toBe(2);
    });

    const LISTA_INT = 'class [mscorlib]System.Collections.Generic.List`1<int32>';

    it('Inclui em vetor usa List.Contains com promoção do argumento', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1.5]', 'escreva(v.inclui(2))']);

        expect(resultado).toContain(
            'ldc.i4 2\n    conv.r8\n    callvirt instance bool class [mscorlib]System.Collections.Generic.List`1<float64>::Contains(!0)'
        );
    });

    it('Ordenar devolve o próprio vetor e usa comparação ordinal para textos', async () => {
        const numeros = await new CompiladorDotnet().compilar(['var v = [2, 1]', 'v.ordenar()']);
        const textos = await new CompiladorDotnet().compilar(['var v = ["b", "a"]', 'v.ordenar()']);

        expect(numeros).toContain(`ldloc 0\n    dup\n    callvirt instance void ${LISTA_INT}::Sort()\n    pop`);
        expect(textos).toContain(
            'call class [mscorlib]System.StringComparer [mscorlib]System.StringComparer::get_Ordinal()\n' +
                '    callvirt instance void class [mscorlib]System.Collections.Generic.List`1<string>::Sort(class [mscorlib]System.Collections.Generic.IComparer`1<!0>)'
        );
    });

    it('Juntar converte cada elemento e usa vírgula como separador padrão', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [verdadeiro]', 'escreva(v.juntar())']);

        expect(resultado).toContain('ldstr "true"');
        expect(resultado).toContain('ldstr ","\n    ldloc 2\n    call string [mscorlib]System.String::Join(string, string[])');
    });

    it('RemoverUltimo lê e remove o último elemento', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'var u = v.removerÚltimo()']);

        expect(resultado).toContain(
            `ldloc 1\n    ldloc 1\n    callvirt instance int32 ${LISTA_INT}::get_Count()\n    ldc.i4.1\n    sub\n    callvirt instance !0 ${LISTA_INT}::get_Item(int32)\n` +
                `    ldloc 1\n    ldloc 1\n    callvirt instance int32 ${LISTA_INT}::get_Count()\n    ldc.i4.1\n    sub\n    callvirt instance void ${LISTA_INT}::RemoveAt(int32)\n` +
                '    stloc 2'
        );
    });

    it('Métodos de vetor funcionam em propriedade de classe e em vetor de vetores', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe C { itens: inteiro[] }',
            'var c = C()',
            'c.itens.adicionar(1)',
            'var m = [[1]]',
            'm.adicionar([])',
            'm[0].ordenar()',
        ]);

        expect(resultado).toContain(`callvirt instance void ${LISTA_INT}::Add(!0)`);
        expect(resultado).toContain(`callvirt instance void class [mscorlib]System.Collections.Generic.List\`1<${LISTA_INT}>::Add(!0)`);
        expect(resultado).toContain(`callvirt instance void ${LISTA_INT}::Sort()`);
    });

    it('Remover, empilhar, inverter e contem alteram ou consultam o próprio vetor', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var v = [1, 2]',
            'v.remover(2)',
            'v.empilhar(3)',
            'v.inverter()',
            'escreva(v.contém(3))',
        ]);

        expect(resultado).toContain(
            `ldloc 0\n    dup\n    ldc.i4 2\n    callvirt instance bool ${LISTA_INT}::Remove(!0)\n    pop\n    pop`
        );
        expect(resultado).toContain(`ldloc 0\n    dup\n    ldc.i4 3\n    callvirt instance void ${LISTA_INT}::Add(!0)\n    pop`);
        expect(resultado).toContain(`ldloc 0\n    dup\n    callvirt instance void ${LISTA_INT}::Reverse()\n    pop`);
        expect(resultado).toContain(`callvirt instance bool ${LISTA_INT}::Contains(!0)`);
    });

    it('RemoverPrimeiro lê e remove o primeiro elemento', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'var u = v.removerPrimeiro()']);

        expect(resultado).toContain(
            `ldloc 1\n    ldc.i4.0\n    callvirt instance !0 ${LISTA_INT}::get_Item(int32)\n` +
                `    ldloc 1\n    ldc.i4.0\n    callvirt instance void ${LISTA_INT}::RemoveAt(int32)\n` +
                '    stloc 2'
        );
    });

    it('Fatiar usa o auxiliar de intervalo com passo 1 e marca os limites omitidos', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'escreva(v.fatiar(1))', 'escreva(v.fatiar())']);
        const chamada = `call ${LISTA_INT.replace('<int32>', '<!!0>')} 'fatiar_vetor'<int32>`;

        expect(resultado).toContain(`ldloc 0\n    ldc.i4 1\n    ldc.i4.0\n    ldc.i4.1\n    ldc.i4.2\n    ${chamada}`);
        expect(resultado).toContain(`ldloc 0\n    ldc.i4.0\n    ldc.i4.0\n    ldc.i4.1\n    ldc.i4.3\n    ${chamada}`);
        expect(resultado.match(/\.method assembly static .* 'fatiar_vetor'/g)).toHaveLength(1);
    });

    it('Concatenar copia o vetor e acrescenta o outro', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1]', 'var c = v.concatenar([2])']);

        expect(resultado).toContain(
            `ldloc 0\n    newobj instance void ${LISTA_INT}::.ctor(class [mscorlib]System.Collections.Generic.IEnumerable\`1<!0>)\n    dup`
        );
        expect(resultado).toContain(
            `callvirt instance void ${LISTA_INT}::AddRange(class [mscorlib]System.Collections.Generic.IEnumerable\`1<!0>)\n    stloc 1`
        );
    });

    it('Encaixar passa os itens numa lista ao auxiliar, anexado só quando usado, e sem argumentos não o chama', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1.5, 2]', 'var r = v.encaixar(0, 1, 3)', 'v.encaixar()']);
        const semEncaixar = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'v.inverter()']);
        const lista = 'class [mscorlib]System.Collections.Generic.List`1<!!0>';

        expect(resultado).toContain(
            'ldloc 0\n    ldc.i4 0\n    ldc.i4 1\n    ldc.i4.0\n' +
                '    newobj instance void class [mscorlib]System.Collections.Generic.List`1<float64>::.ctor()\n' +
                '    dup\n    ldc.i4 3\n    conv.r8\n    callvirt instance void class [mscorlib]System.Collections.Generic.List`1<float64>::Add(!0)\n' +
                `    call ${lista} 'encaixar_vetor'<float64>(${lista}, int32, int32, int32, ${lista})\n    stloc 1`
        );
        // Sem argumentos, devolve o próprio vetor, sem chamar o auxiliar.
        expect(resultado).toContain('stloc 1\n    ldloc 0\n    pop\n');
        expect(resultado.match(/\.method assembly static .* 'encaixar_vetor'/g)).toHaveLength(1);
        expect(semEncaixar).not.toContain('encaixar_vetor');
    });

    it('Somar acumula a partir de zero no tipo do elemento', async () => {
        const inteiros = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'var s = v.somar()']);
        const reais = await new CompiladorDotnet().compilar(['var v = [1.5]', 'var s = v.somar()']);

        expect(inteiros).toMatch(/ldc\.i4\.0\s+stloc 2\s+ldc\.i4\.0\s+stloc 3/);
        expect(inteiros).toContain(`callvirt instance !0 ${LISTA_INT}::get_Item(int32)\n    add\n    stloc 2`);
        expect(inteiros).toMatch(/ldloc 2\s+stloc 4/);
        expect(inteiros).toContain('int32 V_2, int32 V_3, int32 V_4)');
        expect(reais).toMatch(/ldc\.r8 0\.0\s+stloc 2/);
        expect(reais).toContain('float64 V_2, int32 V_3, float64 V_4)');
    });

    it('ParaTupla confere o tamanho e copia o vetor num arranjo', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'var t = v.paraTupla()', 'escreva(t[0])']);

        expect(resultado).toContain(`callvirt instance int32 ${LISTA_INT}::get_Count()\n    ldc.i4.2\n    bge`);
        expect(resultado).toContain('newobj instance void [mscorlib]System.Exception::.ctor(string)\n    throw');
        expect(resultado).toContain(`callvirt instance !0[] ${LISTA_INT}::ToArray()\n    stloc 2`);
        expect(resultado).toContain('int32[] V_2');
    });

    it.each([
        ['v.inclui("a")', "Método 'inclui' requer 'inteiro', mas recebeu 'texto'."],
        ['v.adicionar()', "Método 'adicionar' espera 1 argumento(s), mas recebeu 0."],
        ['v.juntar(1)', "Método 'juntar' requer separador de texto."],
        ['v.juntar(",", ";")', "Método 'juntar' espera de 0 a 1 argumento(s), mas recebeu 2."],
        ['v.removerUltimo(1)', "Método 'removerUltimo' espera 0 argumento(s), mas recebeu 1."],
        [
            'm.ordenar()',
            "Método 'ordenar' suportado apenas em vetores de tipos primitivos nesta fase do compilador, mas recebeu 'inteiro[][]'.",
        ],
        [
            'm.juntar()',
            "Método 'juntar' suportado apenas em vetores de tipos primitivos nesta fase do compilador, mas recebeu 'inteiro[][]'.",
        ],
        ['v.remover("a")', "Método 'remover' requer 'inteiro', mas recebeu 'texto'."],
        ['v.empilhar()', "Método 'empilhar' espera 1 argumento(s), mas recebeu 0."],
        ['v.contem("a")', "Método 'contem' requer 'inteiro', mas recebeu 'texto'."],
        ['v.removerPrimeiro(1)', "Método 'removerPrimeiro' espera 0 argumento(s), mas recebeu 1."],
        ['v.inverter(1)', "Método 'inverter' espera 0 argumento(s), mas recebeu 1."],
        ['v.fatiar(1.5)', "Método 'fatiar' requer posições inteiras, mas recebeu 'numero'."],
        ['v.fatiar(1, 2, 3)', "Método 'fatiar' espera de 0 a 2 argumento(s), mas recebeu 3."],
        ['v.concatenar(["a"])', "Método 'concatenar' requer 'inteiro[]' ou 'inteiro', mas recebeu 'texto[]'."],
        ['v.concatenar([1], "a")', "Método 'concatenar' requer 'inteiro[]' ou 'inteiro', mas recebeu 'texto'."],
        ['v.concatenar(nulo)', "Método 'concatenar' requer 'inteiro[]' ou 'inteiro', mas recebeu 'nulo'."],
        [
            'm.concatenar([2])',
            "Método 'concatenar' espalha os elementos do vetor 'inteiro[]', que não cabem em 'inteiro[][]'; para acrescentá-lo como um elemento, passe-o dentro de um vetor.",
        ],
        ['v.encaixar("a")', "Método 'encaixar' requer posições inteiras, mas recebeu 'texto'."],
        ['v.encaixar(0, 1, "a")', "Método 'encaixar' requer 'inteiro', mas recebeu 'texto'."],
        ['m.somar()', "Método 'somar' suportado apenas em vetores de números, lógicos e textos, mas recebeu 'inteiro[][]'."],
        ['v.somar(1)', "Método 'somar' espera 0 argumento(s), mas recebeu 1."],
        [
            'm.paraTupla()',
            "Método 'paraTupla' suportado apenas em vetores de tipos primitivos nesta fase do compilador, mas recebeu 'inteiro[][]'.",
        ],
        ['v.mapear(1)', "Método 'mapear' não implementado para 'inteiro[]'."],
        ['v.filtrarPor(1)', "Método 'filtrarPor' não implementado para 'inteiro[]'."],
    ])('Método de vetor %s falha na compilação com a linha', async (chamada, mensagem) => {
        const erro = await new CompiladorDotnet().compilar(['var v = [1]', 'var m = [[1]]', `escreva(${chamada})`]).catch((e) => e);

        expect(erro).toBeInstanceOf(ErroCompilador);
        expect(erro.message).toBe(mensagem);
        expect(erro.linha).toBe(3);
    });

    it('Nulo em texto usa ldnull, compara a referência e é falso numa condição', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var t: texto = nulo', 'escreva(t == nulo)', 'se (t) { escreva("a") }']);

        expect(resultado).toMatch(/ldnull\s+stloc 0/);
        expect(resultado).toMatch(/ldloc 0\s+ldnull\s+ceq/);
        expect(resultado).toMatch(/ldloc 0\s+ldnull\s+cgt\.un\s+brfalse/);
    });

    it('Condição com texto que não pode ser nulo dispensa o teste da referência', async () => {
        const resultado = await new CompiladorDotnet().compilar(['se ("a" + "b") { escreva(1) }']);

        expect(resultado).toMatch(/Concat\(string, string\)\s+pop\s+ldc\.i4\.1\s+brfalse/);
        expect(resultado).not.toContain('cgt.un');
    });

    it('Escreva de texto que pode ser nulo passa por texto_ou_nulo', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(): texto { retorna nulo }',
            'escreva(f())',
            'escreva("a" + "b")',
            'escreva(nulo)',
        ]);

        expect(resultado).toMatch(
            /call string 'funcao_f'\(\)\s+call string 'texto_ou_nulo'\(string\)\s+call void \[mscorlib\]System\.Console::WriteLine\(string\)/
        );
        expect(resultado).toMatch(/Concat\(string, string\)\s+call void \[mscorlib\]System\.Console::WriteLine\(string\)/);
        expect(resultado).toMatch(/ldnull\s+pop\s+ldstr "nulo"\s+call void \[mscorlib\]System\.Console::WriteLine\(string\)/);
        expect(resultado).toContain(".method assembly static string 'texto_ou_nulo'(string valor) cil managed");
    });

    it('Programa sem texto que possa ser nulo não anexa texto_ou_nulo', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva("a")', 'escreva(1)']);

        expect(resultado).not.toContain('texto_ou_nulo');
    });

    it('Escrita de coleção escreve nulo para a coleção e null para o elemento nulo', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = ["a", nulo]', 'escreva(v)']);

        expect(resultado).toMatch(
            /ldnull\s+callvirt instance void class \[mscorlib\]System\.Collections\.Generic\.List`1<string>::Add\(!0\)/
        );
        expect(resultado).toMatch(/ldarg 0\s+brtrue nao_nulo\s+ldstr "nulo"\s+ret\s+nao_nulo:/);
        expect(resultado).toMatch(/brtrue elemento_presente\s+ldloc 0\s+ldstr "null"/);
    });

    it('Vetor só com nulo assume o tipo do destino', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v: texto[] = [nulo]']);

        expect(resultado).toMatch(
            /newobj instance void class \[mscorlib\]System\.Collections\.Generic\.List`1<string>::\.ctor\(\)\s+dup\s+ldnull\s+callvirt instance void class \[mscorlib\]System\.Collections\.Generic\.List`1<string>::Add\(!0\)\s+stloc 0/
        );
    });

    it('Concatenação com nulo escreve o texto nulo', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var t: texto = nulo', 'escreva("a" + nulo + t)']);

        expect(resultado).toMatch(
            /ldstr "a"\s+ldnull\s+pop\s+ldstr "nulo"\s+call string \[mscorlib\]System\.String::Concat\(string, string\)/
        );
        expect(resultado).toMatch(
            /ldloc 0\s+call string 'texto_ou_nulo'\(string\)\s+call string \[mscorlib\]System\.String::Concat\(string, string\)/
        );
    });

    it('Variável primitiva declarada com nulo desliga a presença e guarda o valor padrão', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var n: inteiro = nulo', 'escreva(n == nulo)', 'n = 5']);

        expect(resultado).toContain('.locals init (bool V_0, int32 V_1)');
        expect(resultado).toMatch(/saida_configurada:\s+ldc\.i4\.0\s+stloc 0\s+ldc\.i4\.0\s+stloc 1\s+ldloc 0\s+ldc\.i4\.0\s+ceq/);
        expect(resultado).toMatch(/ldc\.i4 5\s+ldc\.i4\.1\s+stloc 0\s+stloc 1/);
    });

    it('Variável primitiva que recebe nulo depois ganha presença ligada na declaração', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var m = 2', 'm = nulo', 'var k = 3']);

        expect(resultado).toContain('.locals init (bool V_0, int32 V_1, int32 V_2)');
        expect(resultado).toMatch(
            /ldc\.i4 2\s+ldc\.i4\.1\s+stloc 0\s+stloc 1\s+ldc\.i4\.0\s+stloc 0\s+ldc\.i4\.0\s+stloc 1\s+ldc\.i4 3\s+stloc 2/
        );
    });

    it('Variável primitiva que recebe chave de dicionário depois ganha presença ligada na declaração', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var d = {"a": 1}', 'var x = 5', 'x = d["z"]']);

        expect(resultado).toContain(
            '.locals init (class [mscorlib]System.Collections.Generic.Dictionary`2<string, int32> V_0, bool V_1, int32 V_2, int32 V_3)'
        );
        expect(resultado).toMatch(/ldc\.i4 5\s+ldc\.i4\.1\s+stloc 1\s+stloc 2/);
        expect(resultado).toMatch(/ldloca 3\s+callvirt instance bool [^\n]*TryGetValue\(!0, !1&\)\s+stloc 1\s+ldloc 3\s+stloc 2/);
    });

    it('Variável primitiva que recebe outra com presença ganha presença, e a que recebe elemento de vetor não', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var d = {"a": 1}',
            'var x = d["z"]',
            'var r = 7',
            'r = x',
            'var v = [1]',
            'var w = 2',
            'w = v[0]',
        ]);

        expect(resultado).toMatch(/ldc\.i4 7\s+ldc\.i4\.1\s+stloc 4\s+stloc 5\s+ldloc 2\s+stloc 4\s+ldloc 3\s+stloc 5/);
        expect(resultado).toMatch(/ldc\.i4 2\s+stloc 7\s+ldloc 6/);
        expect(resultado.match(/ \bbool V_\d+/g)).toHaveLength(2);
    });

    it('Pós-incremento de variável com presença exige a presença antes da conta, e o de variável sem presença não muda', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var k: inteiro = nulo', 'var m = k++', 'var i = 0', 'var j = i++']);

        expect(resultado).toContain('.locals init (bool V_0, int32 V_1, int32 V_2, int32 V_3, int32 V_4)');
        expect(resultado).toMatch(
            /ldloc 0\s+ldstr "\+\+"\s+ldc\.i4\.0\s+call void 'exigir_operando'\(bool, string, bool\)\s+ldloc 1\s+dup\s+ldc\.i4\.1\s+add\s+stloc 1\s+stloc 2\s/
        );
        expect(resultado).toMatch(/ldc\.i4 0\s+stloc 3\s+ldloc 3\s+dup\s+ldc\.i4\.1\s+add\s+stloc 3\s+stloc 4\s+ret/);
        expect(resultado).toContain(".method assembly static void 'exigir_operando'(bool presente, string operador, bool comparacao)");
    });

    it('Conta e comparação de ordem com operando que pode ser nulo exigem o operando', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(): inteiro { retorna 1 }',
            'var n: inteiro = nulo',
            'var t: texto = nulo',
            'escreva(n + 1)',
            'escreva(n * f())',
            'escreva(t < "a")',
        ]);

        // Com a direita sem efeitos, o teste vem logo depois da esquerda.
        expect(resultado).toMatch(
            /ldloc 0\s+ldstr "\+"\s+ldc\.i4\.0\s+call void 'exigir_operando'\(bool, string, bool\)\s+ldloc 1\s+ldc\.i4 1\s+add/
        );
        // Com uma chamada à direita, a presença da esquerda espera num temporário.
        expect(resultado).toMatch(
            /ldloc 0\s+stloc 3\s+ldloc 1\s+call int32 'funcao_f'\(\)\s+ldloc 3\s+ldstr "\*"\s+ldc\.i4\.0\s+call void 'exigir_operando'\(bool, string, bool\)\s+mul/
        );
        // Texto que pode ser nulo: o teste é a referência.
        expect(resultado).toMatch(
            /ldloc 2\s+dup\s+ldnull\s+cgt\.un\s+ldstr "<"\s+ldc\.i4\.1\s+call void 'exigir_operando'\(bool, string, bool\)\s+ldstr "a"/
        );
    });

    it('Conta sem operando que possa ser nulo não usa o auxiliar de operando nulo', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var n = 2',
            'var t = "b"',
            'escreva(n + 1, n < 3, -n, t.maiusculo() < "a")',
            'n++',
        ]);

        expect(resultado).not.toContain('exigir_operando');
    });

    it('Igualdade entre primitivos com presença compara valores e presenças', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var n: inteiro = nulo', 'var m = 2', 'escreva(n == m)']);

        expect(resultado).toMatch(
            /ldloc 0\s+stloc 3\s+ldloc 1\s+stloc 4\s+ldloc 2\s+stloc 5\s+ldloc 4\s+ldloc 5\s+ceq\s+ldloc 3\s+ldc\.i4\.1\s+ceq\s+and/
        );
    });

    it('Parâmetro primitivo que recebe nulo ganha presença ligada no início da função', async () => {
        const resultado = await new CompiladorDotnet().compilar(['funcao p(n: inteiro) {', '    n = nulo', '}']);

        expect(resultado).toMatch(/\.locals init \(bool V_0\)\s+ldc\.i4\.1\s+stloc 0\s+ldc\.i4\.0\s+stloc 0\s+ldc\.i4\.0\s+starg 0\s+ret/);
    });

    it('Variável primitiva com presença entregue como argumento ou retorno exige a presença', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(x: numero): numero { retorna x }',
            'funcao g(): inteiro { var m: inteiro = nulo',
            ' retorna m }',
            'var n: inteiro = nulo',
            'var k = 3',
            'escreva(f(n))',
            'escreva(f(k))',
        ]);

        expect(resultado).toMatch(
            /ldloc 0\s+ldstr "inteiro"\s+call void 'exigir_presenca'\(bool, string\)\s+ldloc 1\s+conv\.r8\s+call float64 'funcao_f'\(float64\)/
        );
        expect(resultado).toMatch(/ldc\.i4 3\s+stloc 2\s+[\s\S]*?ldloc 2\s+conv\.r8\s+call float64 'funcao_f'\(float64\)/);
        expect(resultado).toMatch(/ldloc 0\s+ldstr "inteiro"\s+call void 'exigir_presenca'\(bool, string\)\s+ldloc 1\s+ret/);
        expect(resultado).toContain(".method assembly static void 'exigir_presenca'(bool presente, string tipo) cil managed");
        expect(resultado.match(/'exigir_presenca'\(bool, string\)/g)).toHaveLength(2);
    });

    it('Chave ausente de dicionário primitivo entregue como argumento exige a presença', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(x: logico): logico { retorna x }',
            'var d = {"a": verdadeiro}',
            'escreva(f(d["z"]))',
        ]);

        expect(resultado).toMatch(
            /TryGetValue\(!0, !1&\)\s+ldstr "logico"\s+call void 'exigir_presenca'\(bool, string\)\s+ldloc 1\s+call bool 'funcao_f'\(bool\)/
        );
    });

    it('Variável primitiva com presença em propriedade, elemento e ternário exige a presença', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe P { x: inteiro }',
            'var n: inteiro = nulo',
            'var p = P()',
            'p.x = n',
            'var v = [n]',
            'v.adicionar(n)',
            'v[0] = n',
            'var d = {"a": n}',
            'd["a"] = n',
            'var t = (n, 1)',
            'var c = verdadeiro ? n : 1',
        ]);

        expect(resultado.match(/ldloc 0\s+ldstr "inteiro"\s+call void 'exigir_presenca'\(bool, string\)\s+ldloc 1/g)).toHaveLength(8);
    });

    it('Variável primitiva com presença copiada, escrita ou usada em conta não exige a presença', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var n: inteiro = nulo',
            'var m: inteiro = n',
            'var o = 1',
            'o = n',
            'escreva(n)',
            'escreva(n + 1)',
            'escreva(n == nulo)',
            'escreva("a" + n, "${n}")',
            'var d = {"a": 1}',
            'var x = d["z"]',
        ]);

        expect(resultado).not.toContain('exigir_presenca');
    });

    it('Escolha com caso nulo sobre variável primitiva testa a presença', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var n: inteiro = nulo',
            'escolha (n) {',
            '    caso 0:',
            '        escreva("zero")',
            '    caso nulo:',
            '        escreva("nulo")',
            '}',
        ]);

        expect(resultado).toMatch(/ldloc 0\s+stloc 2\s+ldloc 1\s+stloc 3/);
        expect(resultado).toMatch(/ldloc 3\s+ldc\.i4 0\s+ceq\s+ldloc 2\s+and\s+brtrue/);
        expect(resultado).toMatch(/ldloc 2\s+ldc\.i4\.0\s+ceq\s+brtrue/);
    });

    it('Variável declarada com nulo sem tipo assume o tipo da primeira atribuição', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = nulo', 'escreva(x)', 'x = 5', 'var t = nulo', 't = "a"']);

        expect(resultado).toContain('.locals init (bool V_0, int32 V_1, string V_2)');
        expect(resultado).toMatch(/saida_configurada:\s+ldc\.i4\.0\s+stloc 0\s+ldc\.i4\.0\s+stloc 1\s+ldloc 0\s+brtrue/);
        expect(resultado).toMatch(/ldc\.i4 5\s+ldc\.i4\.1\s+stloc 0\s+stloc 1\s+ldnull\s+stloc 2\s+ldstr "a"\s+stloc 2/);
        expect(resultado).not.toContain('// nulo');
    });

    it('Variável global declarada com nulo sem tipo assume o tipo da atribuição numa função', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var x = nulo', 'funcao f() {', '    x = "oi"', '}', 'escreva(x)']);

        expect(resultado).toContain(".field public static string 'global_x'");
        expect(resultado).toMatch(/ldnull\s+stsfld string 'global_x'/);
        expect(resultado).toMatch(/ldstr "oi"\s+stsfld string 'global_x'/);
    });

    it('Variável declarada com nulo sem tipo deduz o tipo com variável declarada antes dela', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var a = 2', 'var x = nulo', 'se (verdadeiro) {', '    x = a * 1.5', '}']);

        expect(resultado).toContain('.locals init (int32 V_0, bool V_1, float64 V_2)');
        expect(resultado).toMatch(/ldc\.i4\.0\s+stloc 1\s+ldc\.r8 0\.0\s+stloc 2/);
    });

    it('Propriedade de texto declarada começa com o texto vazio no construtor', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe P { nome: texto',
            ' n: inteiro }',
            'classe Q { nome: texto',
            ' construtor() { } }',
        ]);

        expect(resultado).toMatch(
            /call instance void \[mscorlib\]System\.Object::\.ctor\(\)\s+ldarg 0\s+ldstr ""\s+stfld string class P::nome\s+ret/
        );
        expect(resultado).toMatch(
            /call instance void \[mscorlib\]System\.Object::\.ctor\(\)\s+ldarg 0\s+ldstr ""\s+stfld string class Q::nome/
        );
        expect(resultado).not.toContain('::n\n');
    });

    it.each([
        [
            ['funcao f(n: inteiro) { escreva(n) }', 'f(nulo)'],
            2,
            "Nulo como valor do tipo 'inteiro' só é suportado em variáveis nesta fase do compilador.",
        ],
        [
            ['funcao f(): numero {', '    retorna nulo', '}'],
            2,
            "Nulo como valor do tipo 'numero' só é suportado em variáveis nesta fase do compilador.",
        ],
        [
            ['classe P { b: logico }', 'var p = P()', 'p.b = nulo'],
            3,
            "Nulo como valor do tipo 'logico' só é suportado em variáveis nesta fase do compilador.",
        ],
        [['var v = [1, nulo]'], 1, "Nulo como valor do tipo 'inteiro' só é suportado em variáveis nesta fase do compilador."],
        [['var d = {"a": 1.5, "b": nulo}'], 1, "Nulo como valor do tipo 'numero' só é suportado em variáveis nesta fase do compilador."],
        [['var x = verdadeiro ? 1 : nulo'], 1, "Nulo como valor do tipo 'inteiro' só é suportado em variáveis nesta fase do compilador."],
        [
            ['classe P { }', 'var p = P()', 'p.x = nulo'],
            3,
            "Propriedade 'P.x' recebe nulo e requer tipo declarado na classe nesta fase do compilador.",
        ],
        [
            ['escreva(1)', 'var v = [nulo]'],
            2,
            'Vetor só com nulo requer um tipo conhecido nesta fase do compilador, como em `var v: texto[] = [nulo]`.',
        ],
        [['var t = (nulo, nulo)'], 1, 'Não foi possível deduzir o tipo de uma tupla só com nulo.'],
        [['var d = {"a": nulo}'], 1, 'Não foi possível deduzir o tipo de dicionário só com nulo.'],
        [['var n = 1', 'var m = n = nulo'], 2, "Nulo como valor do tipo 'inteiro' só é suportado em variáveis nesta fase do compilador."],
        [['escreva(nulo + 1)'], 1, "Operando nulo em operação aritmética '+'."],
        [['var n = 2', 'escreva(n * nulo)'], 2, "Operando nulo em operação aritmética '*'."],
        [['var n = 2', 'n += nulo'], 2, "Operando nulo em operação aritmética '+='."],
        [['escreva(-nulo)'], 1, "Operando nulo em operação aritmética '-'."],
        [['var n = 2', 'escreva(n < nulo)'], 2, "Operando nulo em comparação '<'."],
        [['var t = "a"', 'escreva(nulo >= t)'], 2, "Operando nulo em comparação '>='."],
        [
            ['escreva(1)', 'var x = nulo', 'escreva(x)'],
            2,
            "Variável 'x' recebe nulo sem tipo explícito e sem atribuição posterior que defina o tipo; declare o tipo, como em `var x: texto = nulo`.",
        ],
        [['var x = nulo', 'x = 5', 'x = "a"'], 3, "Não pode atribuir valor do tipo 'texto' à variável 'x' do tipo 'inteiro'."],
        [
            ['var y = nulo', 'funcao f(s: texto) {', '    y = s', '}', 'escreva(y)'],
            1,
            "Não foi possível deduzir o tipo da variável 'y' pela atribuição da linha 3; declare o tipo, como em `var y: texto = nulo`.",
        ],
        [
            ['var z = nulo', 'funcao f() {', '    var s = "a"', '    z = s', '}'],
            1,
            "Não foi possível deduzir o tipo da variável 'z' pela atribuição da linha 4; declare o tipo, como em `var z: texto = nulo`.",
        ],
        [
            ['var r = nulo', 'escreva(r)', 'para (var i = 0; i < 2; i++) {', '    r = i', '}'],
            1,
            "Não foi possível deduzir o tipo da variável 'r' pela atribuição da linha 4; declare o tipo, como em `var r: texto = nulo`.",
        ],
        [
            ['escreva(1)', 'var ultimo = nulo', 'para (var i = 0; i < 3; i++) {', '    ultimo = i * 1.5', '}'],
            2,
            "Não foi possível deduzir o tipo da variável 'ultimo' pela atribuição da linha 4; declare o tipo, como em `var ultimo: texto = nulo`.",
        ],
        [
            ['var maior = nulo', 'para cada n em [3, 9, 4] {', '    se (maior == nulo ou n > maior) {', '        maior = n', '    }', '}'],
            1,
            "Não foi possível deduzir o tipo da variável 'maior' pela atribuição da linha 4; declare o tipo, como em `var maior: texto = nulo`.",
        ],
        [
            ['var x = nulo', 'var y = 2', 'x = y'],
            1,
            "Não foi possível deduzir o tipo da variável 'x' pela atribuição da linha 3; declare o tipo, como em `var x: texto = nulo`.",
        ],
        [
            ['var x = nulo', 'x = [x]'],
            1,
            "Não foi possível deduzir o tipo da variável 'x' pela atribuição da linha 2; declare o tipo, como em `var x: texto = nulo`.",
        ],
        [
            ['var x = 1', 'se (verdadeiro) {', '    var x = nulo', '    x = x + 1', '}'],
            3,
            "Não foi possível deduzir o tipo da variável 'x' pela atribuição da linha 4; declare o tipo, como em `var x: texto = nulo`.",
        ],
        [
            ['var a = verdadeiro ? nulo : nulo'],
            1,
            "Variável 'a' declarada com nulo requer tipo explícito nesta fase do compilador, como em `var a: texto = nulo`.",
        ],
    ])('Nulo sem suporte em %j falha na compilação com a linha', async (codigo, linha, mensagem) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha,
            message: mensagem,
        });
    });

    it('Literal caractere e índice de texto são caracteres, escritos em vetor com aspas simples', async () => {
        const resultado = await new CompiladorDotnet().compilar(["var c = 'a'", 'var s = "olá"', 'escreva([c, s[0]])']);

        expect(resultado).toContain('ldstr "a"');
        expect(resultado).toContain(`ldstr "'"`);
        expect(resultado).not.toContain('ldstr "\\""');
        expect(resultado).toContain('class [mscorlib]System.Collections.Generic.List`1<string>');
    });

    it('Vetor e tupla de caracteres anotados são escritos com aspas simples, e os de texto com aspas duplas', async () => {
        const caracteres = await new CompiladorDotnet().compilar(["var v: caractere[] = ['a', 'b']", "escreva(v, ('x', 'y'))"]);
        expect(caracteres).toContain(`ldstr "'"`);
        expect(caracteres).not.toContain('ldstr "\\""');

        const textos = await new CompiladorDotnet().compilar(['escreva(["ab"], ("ab", "cd"))']);
        expect(textos).toContain('ldstr "\\""');
        expect(textos).not.toContain(`ldstr "'"`);
    });

    it('Vetor com caractere e texto é um vetor de textos, escrito com aspas duplas', async () => {
        const resultado = await new CompiladorDotnet().compilar([`escreva(['a', "bc"])`]);

        expect(resultado).toContain('ldstr "\\""');
        expect(resultado).not.toContain(`ldstr "'"`);
    });

    it('Caractere é comparado com texto como texto, inclusive em escolha', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var s = "abc"',
            `escreva(s[0] == 'a', 'a' == "a", 'a' < s[1])`,
            'escolha (s[0]) { caso "a": escreva(1) padrao: escreva(2) }',
        ]);

        expect(resultado).toContain('call bool [mscorlib]System.String::op_Equality(string, string)');
        expect(resultado).toContain('call int32 [mscorlib]System.String::CompareOrdinal(string, string)');
    });

    it('Concatenação e += de texto com caractere compilam como concatenação', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var s = "abc"',
            'var x = ""',
            'para (var i = 0; i < s.tamanho(); i++) { x += s[i] }',
            "escreva(x + 'z')",
        ]);

        expect(resultado).toContain('call string [mscorlib]System.String::Concat(string, string)');
    });

    it('Para cada sobre texto dá caracteres, escritos em vetor com aspas simples', async () => {
        const resultado = await new CompiladorDotnet().compilar(['para cada c em "ab" { escreva([c]) }']);

        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
        expect(resultado).toContain(`ldstr "'"`);
    });

    it('Variável inferida caractere que recebe texto é alargada para texto', async () => {
        const resultado = await new CompiladorDotnet().compilar(["var c = 'a'", 'c = "xyz"', 'escreva([c])']);

        expect(resultado).toContain('ldstr "\\""');
        expect(resultado).not.toContain(`ldstr "'"`);
    });

    it('Variável anotada caractere aceita texto literal de uma letra e nulo', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var c: caractere = "q"',
            "c = 'r'",
            'var n: caractere = nulo',
            'escreva([c], n)',
        ]);

        expect(resultado).toContain('ldstr "q"');
        expect(resultado).toContain('ldnull');
        expect(resultado).toContain(`ldstr "'"`);
    });

    it('Conversão caractere() confere em execução que o texto tem uma letra só', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva([caractere(5)])']);

        expect(resultado).toContain('callvirt instance int32 [mscorlib]System.String::get_Length()');
        expect(resultado).toContain(instrucaoTexto("Não é possível converter o texto '"));
    });

    it.each([
        [["var c: caractere = 'a'", 'c = "xyz"'], 2, "Não pode atribuir valor do tipo 'texto' à variável 'c' do tipo 'caractere'."],
        [['var c: caractere = "xyz"'], 1, "Variável 'c' é 'caractere', mas recebeu 'texto'."],
        [["var v = ['a']", 'var t = "bc"', 'v.adicionar(t)'], 3, "Método 'adicionar' requer 'caractere', mas recebeu 'texto'."],
    ])('Texto em lugar de caractere em %j falha na compilação com a linha', async (codigo, linha, mensagem) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha,
            message: mensagem,
        });
    });

    it('Conversão logico() de texto apara os espaços e compara com falso', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var s = "a"', 'escreva(logico(s), lógico(0))']);

        expect(resultado).toContain('callvirt instance string [mscorlib]System.String::Trim()');
        expect(resultado).toContain('ldstr "falso"');
        expect(resultado).toContain('call bool [mscorlib]System.String::op_Equality(string, string)');
        expect(resultado).toContain('cgt.un');
    });

    it('Conversão logico() com mais de um argumento falha na compilação com a linha', async () => {
        await expect(new CompiladorDotnet().compilar(['var a = 1', 'escreva(logico(a, 2))'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Função 'logico' espera 1 argumento.",
        });
    });

    it('Para cada sobre tupla lê os elementos do arranjo por índice', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var t = (1.5, 2)', 'para cada x em t { escreva(x) }']);

        expect(resultado).toContain('ldlen');
        expect(resultado).toContain('ldelem.r8');
    });

    it('Para com várias variáveis no inicializador declara todas antes do laço', async () => {
        const resultado = await new CompiladorDotnet().compilar(['para (var i, j = 0, 1.5; i < 2; i++) { escreva(i, j) }']);

        expect(resultado).toContain('ldc.i4 0');
        expect(resultado).toContain('ldc.r8 1.5');
        expect(resultado).toMatch(/\.locals init \([^)]*int32[^)]*float64/);
    });

    it('Valor padrão de parâmetro é calculado no chamado, pelo argumento dos omitidos', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao f(a: inteiro, b: inteiro = a * 2): inteiro { retorna a + b }',
            'escreva(f(1))',
            'escreva(f(1, 5))',
        ]);

        expect(resultado).toContain(".method public static int32 'funcao_f'(int32 'a', int32 'b', int32 '$omitidos') cil managed");
        expect(resultado).toContain("call int32 'funcao_f'(int32, int32, int32)");
        expect(resultado).toContain('ldarg 2');
        expect(resultado).toContain('ldc.i4 2');
        expect(resultado).toContain('starg 1');
    });

    it('Valor padrão em método e construtor acrescenta o argumento dos omitidos à assinatura', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'classe C {',
            '    k: inteiro',
            '    construtor(k: inteiro = 3) { isto.k = k }',
            '    m(x: inteiro = 7): inteiro { retorna x + isto.k }',
            '}',
            'escreva(C().m())',
        ]);

        expect(resultado).toContain("instance void 'construtor'(int32 k, int32 '$omitidos') cil managed");
        expect(resultado).toContain('callvirt instance int32 class C::m(int32, int32)');
    });

    it('Argumento nulo de chamada para parâmetro com valor padrão é testado em execução', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'funcao nada(): texto { retorna nulo }',
            'funcao g(s: texto = "oi") { escreva(s) }',
            'g(nada())',
        ]);

        expect(resultado).toMatch(/call string 'funcao_nada'\(\)\s+dup\s+ldnull\s+ceq/);
    });

    it.each([
        [['funcao f(a: inteiro, b: inteiro = 2) { escreva(a + b) }', 'f()'], 2, "Função 'f' espera de 1 a 2 argumento(s), mas recebeu 0."],
        [
            ['funcao m(a: inteiro = 1, b: texto) { escreva(a, b) }', 'm(5)'],
            2,
            "Argumento 2 da função 'm' ('b') não tem valor padrão e não pode faltar.",
        ],
        [
            ['funcao m(a: inteiro,', '  b: inteiro = "x") { escreva(a) }', 'm(1)'],
            2,
            "Valor padrão do parâmetro 'b' da função 'm' deve ser 'inteiro', mas recebeu 'texto'.",
        ],
        [
            ['classe A { m(x: inteiro = 1): inteiro { retorna x } }', 'classe B herda A { m(x: inteiro): inteiro { retorna x } }'],
            2,
            "Método 'B.m' sobrescreve 'A.m', e só um dos dois tem parâmetros com valor padrão, o que ainda não é suportado.",
        ],
    ])('Valor padrão de parâmetro em %j falha na compilação com a linha', async (codigo, linha, mensagem) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha,
            message: mensagem,
        });
    });

    it('Literal de vetor assume o tipo do destino e promove os elementos', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var v: número[] = [1]',
            'var d: dicionario<texto, número[]> = {"a": [1]}',
            'var m: número[][] = [[], [2]]',
            'escreva(v, d, m)',
        ]);

        expect(resultado).toMatch(
            /newobj instance void class \[mscorlib\]System\.Collections\.Generic\.List`1<float64>::\.ctor\(\)\s+dup\s+ldc\.i4 1\s+conv\.r8/
        );
        expect(resultado).not.toContain('List`1<int32>::.ctor()');
    });

    it('Ternário com ramos literais assume o tipo de vetor do destino', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var q = verdadeiro', 'var t: número[] = q ? [1] : [2]', 'escreva(t)']);

        expect(resultado).not.toContain('List`1<int32>::.ctor()');
        expect(resultado).toContain('conv.r8');
    });

    it.each([
        [['var v = [1]', 'var w: número[] = v'], 2, "Variável 'w' é 'numero[]', mas recebeu 'inteiro[]'."],
        [['var w: inteiro[] = [1, 2.5]'], 1, "Variável 'w' é 'inteiro[]', mas recebeu 'numero[]'."],
    ])('Vetor que não cabe no destino em %j falha na compilação com a linha', async (codigo, linha, mensagem) => {
        await expect(new CompiladorDotnet().compilar(codigo)).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha,
            message: mensagem,
        });
    });

    it('Elemento nomeado de tupla confere o tamanho e lê a posição', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var t = (1.5, 2)', 'escreva(t.segundo, t.décimo)']);

        expect(resultado).toContain('ldlen');
        expect(resultado).toMatch(/ldc\.i4 1\s+ldelem\.r8/);
        expect(resultado).toMatch(/ldc\.i4 9\s+ldelem\.r8/);
        expect(resultado).toContain(instrucaoTexto(" elementos e não tem o elemento 'décimo'."));
    });

    it('Elemento nomeado de tupla com parênteses falha na compilação com a linha', async () => {
        await expect(new CompiladorDotnet().compilar(['var t = (1, 2)', 'escreva(t.primeiro())'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Elemento 'primeiro' de tupla não é método; use '.primeiro', sem parênteses.",
        });
    });

    it('Concatenar aceita vários vetores e elementos soltos', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'escreva(v.concatenar([], 3, [4, 5]))']);

        expect(resultado.match(/::AddRange\(/g)).toHaveLength(2);
        expect(resultado).toMatch(
            /ldc\.i4 3\s+callvirt instance void class \[mscorlib\]System\.Collections\.Generic\.List`1<int32>::Add\(!0\)/
        );
    });

    it('Somar concatena vetores de texto e conta os lógicos', async () => {
        const textos = await new CompiladorDotnet().compilar(['var v = ["a", "b"]', 'var s: texto = v.somar()', 'escreva(s)']);
        const logicos = await new CompiladorDotnet().compilar(['var v = [verdadeiro, falso]', 'var s: inteiro = v.somar()', 'escreva(s)']);

        expect(textos).toContain("call string 'texto_ou_nulo'(string)");
        expect(textos).toContain('call string [mscorlib]System.String::Concat(string, string)');
        expect(textos).toContain('ldstr "0"');
        expect(logicos).toMatch(/List`1<bool>::get_Item\(int32\)\s+add/);
    });
});
