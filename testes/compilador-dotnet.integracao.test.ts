import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AvaliadorSintatico, Interpretador, Lexador } from '@designliquido/delegua';

import { CompiladorDotnet } from '../fontes/compilador-dotnet';

const ilasm = process.env.ILASM;
const testarComIlasm = ilasm ? it : it.skip;

async function interpretar(codigo: string[]): Promise<string[]> {
    const saida: string[] = [];
    const interpretador = new Interpretador(process.cwd(), false, (texto: string) => saida.push(texto));
    const retornoLexador = new Lexador().mapear(codigo, -1);
    const retornoAvaliador = await new AvaliadorSintatico().analisar(retornoLexador, -1);
    if (retornoAvaliador.erros.length > 0) {
        throw retornoAvaliador.erros[0];
    }

    const resultado = await interpretador.interpretar(retornoAvaliador.declaracoes, true);
    if (resultado.erros.length > 0) {
        throw new Error(`O interpretador falhou: ${JSON.stringify(resultado.erros[0])}`);
    }

    return saida.flatMap((linha) => linha.split(/\r?\n/));
}

// Compara a saída do programa compilado com a do interpretador de Delégua.
async function compararComInterpretador(codigo: string[]): Promise<void> {
    const esperado = await interpretar(codigo);
    expect(await executar(codigo)).toEqual(esperado);
}

let versaoRuntime: string | undefined;

// Compara `maior.menor.patch`; com o mesmo número, a versão estável vem depois da prévia.
function compararVersoes(a: string, b: string): number {
    const [na, nb] = [a, b].map((versao) => versao.split('-')[0].split('.').map(Number));
    for (let i = 0; i < 3; i++) {
        if (na[i] !== nb[i]) return na[i] - nb[i];
    }
    return Number(!a.includes('-')) - Number(!b.includes('-'));
}

/**
 * O runtime `Microsoft.NETCore.App` em que os programas rodam: o mais novo instalado ou,
 * com `RUNTIME_DOTNET` definida (por exemplo `8.0` ou `8`), o mais novo dessa linha.
 */
function obterVersaoRuntime(): string {
    if (versaoRuntime) return versaoRuntime;

    const runtimes = execFileSync('dotnet', ['--list-runtimes'], { encoding: 'utf8', timeout: 10000 });
    const versoes = [...runtimes.matchAll(/^Microsoft\.NETCore\.App (\S+)/gm)].map((linha) => linha[1]);
    const prefixo = process.env.RUNTIME_DOTNET;
    const candidatas = prefixo ? versoes.filter((versao) => versao === prefixo || versao.startsWith(`${prefixo}.`)) : versoes;
    versaoRuntime = candidatas.sort(compararVersoes).pop();
    if (!versaoRuntime) {
        throw new Error(
            `Nenhum runtime Microsoft.NETCore.App ${prefixo ? `${prefixo} ` : ''}encontrado. Instalados: ${versoes.join(', ') || 'nenhum'}.`
        );
    }
    return versaoRuntime;
}

async function executar(codigo: string[]): Promise<string[]> {
    const cil = await new CompiladorDotnet().compilar(codigo);
    const versao = obterVersaoRuntime();

    const diretorio = mkdtempSync(join(tmpdir(), 'delegua-dotnet-'));
    const opcoes = { cwd: diretorio, encoding: 'utf8' as const, timeout: 10000, stdio: 'pipe' as const };
    try {
        writeFileSync(join(diretorio, 'programa.il'), cil);
        writeFileSync(join(diretorio, 'programa.runtimeconfig.json'), JSON.stringify({
            runtimeOptions: {
                framework: { name: 'Microsoft.NETCore.App', version: versao },
                configProperties: { 'System.Globalization.Invariant': true },
            },
        }));
        // Opções com `-`: o `ilasm` do Linux não aceita a forma com `/`.
        execFileSync(ilasm, ['programa.il', '-exe', '-output=programa.exe'], opcoes);
        const saida = execFileSync('dotnet', ['programa.exe'], opcoes);
        return saida.trim().split(/\r?\n/);
    } finally {
        rmSync(diretorio, { recursive: true, force: true });
    }
}

testarComIlasm('Executa intervalos de vetor e preserva o vetor original', async () => {
    const casos: [string, number[]][] = [
        ['[1:3]', [20, 30]],
        ['[:3]', [10, 20, 30]],
        ['[1:]', [20, 30, 40, 50]],
        ['[:]', [10, 20, 30, 40, 50]],
        ['[5:]', []],
    ];
    const codigo = ['var v = [10, 20, 30, 40, 50]'];
    const esperado: string[] = [];

    for (const [indice, [intervalo, elementos]] of casos.entries()) {
        const recorte = `recorte${indice}`;
        codigo.push(`var ${recorte} = v${intervalo}`, `escreva(${recorte}.tamanho())`);
        esperado.push(String(elementos.length));
        for (const [posicao, elemento] of elementos.entries()) {
            codigo.push(`escreva(${recorte}[${posicao}])`);
            esperado.push(String(elemento));
        }
    }

    codigo.push('var copia = v[:]', 'copia[0] = 99', 'escreva(copia[0])', 'escreva(v[0])');
    esperado.push('99', '10');

    expect(await executar(codigo)).toEqual(esperado);
});

const exemplos: [string, string[]][] = [
    ['funcao-controle.delegua', ['5']],
    ['funcao-vetor.delegua', ['1']],
    ['colecoes-tamanho.delegua', ['3', '3', '2', '2', 'b']],
    ['metodos-colecoes.delegua', ['3', '2', '2']],
    ['recursao-colecoes.delegua', ['2.5', '2']],
    ['teste.delegua', ['12.5', 'ola mundo', '2.5']],
    ['classe-pessoa.delegua', ['Ada']],
];

testarComIlasm.each(exemplos)('Executa o exemplo %s no .NET', async (arquivo, esperado) => {
    const codigo = readFileSync(join(__dirname, '..', 'exemplos', arquivo), 'utf8').split(/\r?\n/);
    expect(await executar(codigo)).toEqual(esperado);
});

testarComIlasm('Lê chaves e valores de um dicionário com chaves lógicas', async () => {
    const codigo = [
        'var mapa = { verdadeiro: 4 }',
        'var chaves = mapa.chaves()',
        'var valores = mapa.valores()',
        'mapa[falso] = 8',
        'escreva(mapa[falso])',
        'escreva(chaves[0])',
        'escreva(valores[0])',
        'escreva(chaves.tamanho())',
        'escreva(valores.tamanho())',
    ];
    expect(await executar(codigo)).toEqual(['8', 'verdadeiro', '4', '1', '1']);
});

testarComIlasm('Preserva a última ocorrência de uma chave em um literal de dicionário', async () => {
    const codigo = [
        'var mapa = { "a": 1, "a": 2 }',
        'escreva(mapa["a"])',
        'escreva(mapa.tamanho())',
    ];
    expect(await executar(codigo)).toEqual(['2', '1']);
});

testarComIlasm('Enumera índices antes das outras chaves e mantém os valores correspondentes', async () => {
    const codigo = [
        'var mapa = { "z": 10, "2": 20, "01": 30, "4294967295": 40, "4294967294": 50, "a": 60 }',
        'mapa["1"] = 70',
        'mapa["z"] = 80',
        'var chaves = mapa.chaves()',
        'var valores = mapa.valores()',
        ...Array.from({ length: 7 }, (_, i) => [`escreva(chaves[${i}])`, `escreva(valores[${i}])`]).flat(),
        'var numeros = { 2.0: "dois", 1: "um", 1.5: "fracionário" }',
        'var chavesNumericas = numeros.chaves()',
        'var valoresNumericos = numeros.valores()',
        'escreva(chavesNumericas[0].tamanho())',
        'escreva(valoresNumericos[0])',
        'escreva(numeros[2])',
        'escreva(numeros[chavesNumericas[0]])',
        'numeros[chavesNumericas[0]] = "atualizado"',
        'escreva(numeros[1])',
    ];
    expect(await executar(codigo)).toEqual([
        '1', '70', '2', '20', '4294967294', '50', 'z', '80', '01', '30', '4294967295', '40', 'a', '60',
        '1', 'um', 'dois', 'um', 'atualizado',
    ]);
});

testarComIlasm('Escreve nulo para chave ausente sem entrar no pegue', async () => {
    const codigo = [
        'var numeros = { "a": 0 }',
        'var textos = { "a": "" }',
        'var logicos = { "a": falso }',
        'tente {',
        '    escreva(numeros["b"])',
        '    escreva((textos["b"]))',
        '    escreva(logicos["b"])',
        '    escreva(numeros["a"])',
        '    escreva(logicos["a"])',
        '    var leitura = numeros["b"]',
        '    var copia = leitura',
        '    escreva(copia)',
        '    leitura = numeros["a"]',
        '    escreva(leitura)',
        '    leitura = numeros["b"]',
        '    escreva(leitura)',
        '    leitura = 3',
        '    escreva(leitura)',
        '} pegue { escreva("capturado") }',
    ];
    expect(await executar(codigo)).toEqual(['nulo', 'nulo', 'nulo', '0', 'falso', 'nulo', '0', 'nulo', '3']);
});

testarComIlasm('Executa funções globais com nomes reservados no CIL', async () => {
    const codigo = [
        'funcao ret(): inteiro { retorna 1 }',
        'funcao identidade(add: inteiro): inteiro { retorna add }',
        'funcao Main(): vazio { escreva(identidade(ret())) }',
        'funcao funcao_Main(): inteiro { retorna 2 }',
        'Main()',
        'escreva(funcao_Main())',
    ];
    expect(await executar(codigo)).toEqual(['1', '2']);
});

testarComIlasm('Executa chamadas que exigem mais de oito posições na pilha', async () => {
    const parametros = Array.from({ length: 9 }, (_, indice) => `p${indice + 1}: inteiro`).join(', ');
    const chamada = 'nono(1, 2, 3, 4, 5, 6, 7, 8, 9)';
    const codigo = [
        `funcao nono(${parametros}): inteiro { retorna p9 }`,
        `funcao calcular(): inteiro { retorna 2 + ${chamada} }`,
        `classe Calculadora { valor(): inteiro { retorna 3 + ${chamada} } }`,
        'var calculadora = Calculadora()',
        `escreva(1 + ${chamada})`,
        'escreva(calcular())',
        'escreva(calculadora.valor())',
    ];
    expect(await executar(codigo)).toEqual(['10', '11', '12']);
});

const casosComparadosComInterpretador: [string, string[]][] = [
    [
        'Herança chama métodos da classe base e da derivada',
        [
            'classe A { f(): inteiro { retorna 1 } }',
            'classe B herda A { g(): inteiro { retorna 2 } }',
            'var b = B()',
            'escreva(b.f())',
            'escreva(b.g())',
        ],
    ],
    [
        'Herança resolve super.metodo() para a classe base',
        [
            'classe A { f(): inteiro { retorna 1 } }',
            'classe B herda A { f(): inteiro { retorna super.f() + 1 } }',
            'escreva(B().f())',
        ],
    ],
    [
        'Tente com pegue e finalmente executa os dois blocos',
        ['tente { falhar "x" } pegue { escreva("pegue") } finalmente { escreva("finalmente") }'],
    ],
    [
        'Tente com pegue e finalmente sem erro executa só o finalmente',
        ['tente { escreva("tente") } pegue { escreva("pegue") } finalmente { escreva("finalmente") }'],
    ],
    [
        'Função termina em se e senão que retornam nos dois ramos',
        [
            'funcao sinal(n: inteiro): inteiro { se (n > 0) { retorna 1 } senao { retorna -1 } }',
            'escreva(sinal(5))',
            'escreva(sinal(-5))',
        ],
    ],
    [
        'Método termina em se e senão que retornam nos dois ramos',
        [
            'classe C { sinal(n: inteiro): texto { se (n > 0) { retorna "positivo" } senao { retorna "negativo" } } }',
            'escreva(C().sinal(1))',
        ],
    ],
    ['Variável tipada declarada sem valor inicial', ['var x: inteiro', 'x = 7', 'escreva(x)']],
    ['Texto com acentos e cedilha', ['escreva("olá, ação, você")', 'var t = "pão"', 'escreva(t.maiusculo())']],
    [
        'Concatenação de texto com textos, números e lógicos',
        [
            'escreva("a" + "b")',
            'escreva("a" + 1 + 2)',
            'escreva(1 + 2 + "a")',
            'escreva("n=" + -0.0)',
            'escreva("x" + (0.1 + 0.2))',
            'escreva("v" + 1.0)',
            'escreva("" + falso + verdadeiro)',
            'var nome = "Ada"',
            'var saudacao = "olá, " + nome',
            'escreva(saudacao)',
        ],
    ],
    [
        'Interpolação de variáveis, expressões, chamadas e acessos',
        [
            'var nome = "Ada"',
            'var idade = 36',
            'var altura = 1.65',
            'var ativo = verdadeiro',
            'var v = [10, 20]',
            'funcao dobro(n: inteiro): inteiro { retorna n * 2 }',
            'escreva("oi ${nome}")',
            'escreva("${nome} tem ${idade} anos e ${altura} m")',
            'escreva("ativo: ${ativo}, ano que vem: ${idade + 1}")',
            'escreva("${dobro(idade)} ${v[1]} ${nome.maiusculo()}")',
            'escreva("sem interpolação")',
            'var frase = "olá, ${nome}!"',
            'escreva(frase + " fim")',
        ],
    ],
    [
        'Var em bloco sombreia a externa até o fim do bloco',
        ['var x = 1', 'se (verdadeiro) { var x = 2', ' escreva(x) }', 'escreva(x)', '{ var x = 3', ' escreva(x) }', 'escreva(x)'],
    ],
    ['Atribuição em bloco altera a variável externa', ['var x = 1', 'se (verdadeiro) { x = 2 }', 'escreva(x)']],
    [
        'Mesmo nome declarado em blocos irmãos com tipos diferentes',
        ['se (verdadeiro) { var y = 1', ' escreva(y) }', 'se (verdadeiro) { var y = "a"', ' escreva(y) }'],
    ],
    ['Redeclaração no mesmo escopo substitui a variável', ['var x = 1', 'var x = 2', 'escreva(x)']],
    [
        'Variável do inicializador do para continua visível depois do laço',
        [
            'para (var i = 0; i < 2; i = i + 1) { escreva(i) }',
            'escreva(i)',
            'para (var i = 5; i < 6; i = i + 1) { escreva(i) }',
            'var j = 9',
            'para (var j = 0; j < 2; j = j + 1) { }',
            'escreva(j)',
        ],
    ],
    [
        'Var declarada dentro de laço a cada iteração',
        ['var n = 0', 'enquanto (n < 3) { var t = n * 10', ' escreva(t)', ' n = n + 1 }'],
    ],
    [
        'Casos de escolha e blocos de tente têm escopo próprio',
        [
            'escolha (2) { caso 1: var z = 3',
            ' escreva(z) caso 2: var z = "b"',
            ' escreva(z) }',
            'tente { var w = 1',
            ' escreva(w) } pegue { var w = 2',
            ' escreva(w) } finalmente { var w = "f"',
            ' escreva(w) }',
        ],
    ],
    [
        'Var local de função não altera a variável de topo',
        ['var x = 1', 'funcao f(): inteiro { var x = 2', ' retorna x }', 'escreva(f())', 'escreva(x)'],
    ],
    [
        'Função lê o valor atual de uma variável de topo',
        ['var x = 1', 'funcao f(): vazio { escreva(x) }', 'f()', 'x = 5', 'f()'],
    ],
    [
        'Função altera uma variável de topo',
        [
            'var contador = 0',
            'funcao incrementar(): vazio { contador = contador + 1 }',
            'incrementar()',
            'incrementar()',
            'escreva(contador)',
        ],
    ],
    [
        'Método de classe usa variáveis de topo de vários tipos',
        [
            'var prefixo = "Sr. "',
            'var taxa = 1.5',
            'var nomes = ["Ada", "Alan"]',
            'classe Saudacao { ola(i: inteiro): texto { retorna prefixo + nomes[i] + " " + taxa } }',
            'escreva(Saudacao().ola(1))',
        ],
    ],
    [
        'Parâmetro e var local de função sombreiam a variável de topo',
        [
            'var x = 1',
            'var y = 10',
            'funcao f(x: inteiro): inteiro { var y = 20', ' retorna x + y }',
            'escreva(f(5))',
            'escreva(x)',
            'escreva(y)',
        ],
    ],
    [
        'Variável de topo lida de chave ausente continua escrevendo nulo em função',
        [
            'var numeros = { "a": 1 }',
            'var leitura = numeros["b"]',
            'funcao mostrar(): vazio { escreva(leitura) }',
            'mostrar()',
            'leitura = numeros["a"]',
            'mostrar()',
        ],
    ],
    [
        'Função vê a última redeclaração da variável de topo',
        ['var x = 1', 'var x = 2', 'funcao f(): inteiro { retorna x }', 'escreva(f())'],
    ],
    [
        'Função chamada antes de uma redeclaração da variável de topo lê o valor da época',
        [
            'var a = 1',
            'funcao f(): inteiro { retorna a }',
            'escreva(f())',
            'var a = 10',
            'escreva(f())',
            'const c = "x"',
            'funcao g(): texto { retorna c }',
            'escreva(g())',
            'const c = "y"',
            'escreva(g())',
            'var d = { "k": 1 }',
            'var b = d["k"]',
            'funcao h() { escreva(b) }',
            'h()',
            'var b = d["z"]',
            'h()',
            'var b = 5',
            'h()',
        ],
    ],
    [
        'Subclasse passada onde se espera a base executa a sobrescrita',
        [
            'classe Animal { som(): texto { retorna "..." } }',
            'classe Gato herda Animal { som(): texto { retorna "miau" } }',
            'funcao falar(a: Animal): texto { retorna a.som() }',
            'escreva(falar(Animal()))',
            'escreva(falar(Gato()))',
        ],
    ],
    [
        'Variável tipada como base guarda instância da subclasse',
        [
            'classe A { f(): inteiro { retorna 1 } }',
            'classe B herda A { f(): inteiro { retorna 2 } }',
            'var a: A = B()',
            'escreva(a.f())',
        ],
    ],
    [
        'Método da base chama a sobrescrita por isto',
        [
            'classe Forma { nome(): texto { retorna "forma" }',
            ' descrever(): texto { retorna "sou " + isto.nome() } }',
            'classe Circulo herda Forma { nome(): texto { retorna "círculo" } }',
            'escreva(Circulo().descrever())',
            'escreva(Forma().descrever())',
        ],
    ],
    [
        'Sobrescrita chama a versão da base por super em três níveis',
        [
            'classe A { f(): inteiro { retorna 1 } }',
            'classe B herda A { f(): inteiro { retorna super.f() + 10 } }',
            'classe C herda B { f(): inteiro { retorna super.f() + 100 } }',
            'funcao valor(a: A): inteiro { retorna a.f() }',
            'escreva(valor(C()))',
            'escreva(valor(B()))',
        ],
    ],
    [
        'Função com retorno da base devolve instância da subclasse',
        [
            'classe A { f(): inteiro { retorna 1 } }',
            'classe B herda A { f(): inteiro { retorna 2 } }',
            'funcao criar(): A { retorna B() }',
            'escreva(criar().f())',
        ],
    ],
    [
        'Escreva números e lógicos como o interpretador',
        [
            'escreva(verdadeiro)',
            'escreva(1 < 2)',
            'escreva(-0.0)',
            'escreva(0.1 + 0.2)',
            'escreva(5 / 2)',
            'escreva(4 / 2)',
            'escreva(-3)',
            'escreva(1 / 3)',
        ],
    ],
    [
        'Comentários de linha e de bloco são ignorados',
        [
            '// comentário em linha própria',
            'var x = 1 // no fim da linha',
            '/* bloco',
            '   de várias linhas */',
            'escreva(x) /* depois */',
            'var v = [1, // dentro do vetor',
            '  2]',
            'escreva(v[1])',
            'funcao f(): inteiro {',
            '    // dentro de função',
            '    retorna 2 // depois do retorno',
            '}',
            'classe A {',
            '    // dentro de classe',
            '    g(): inteiro { /* no método */ retorna 3 }',
            '}',
            'se (x == 1) { // no se',
            '    escreva(f())',
            '} senao { /* no senão */ }',
            'escreva(A().g())',
        ],
    ],
    [
        'Resto, potência e divisão inteira',
        [
            'escreva(7 % 3)',
            'escreva(-7 % 3)',
            'escreva(7 % -3)',
            'escreva(7.5 % 2)',
            'escreva(7.5 % 0)',
            'escreva(2 ** 10)',
            'escreva(2 ** -1)',
            'escreva(2.5 ** 2)',
            'escreva(2 ** 3 ** 2)',
            'escreva(2 ** 31)',
            'escreva(7 \\ 2)',
            'escreva(-7 \\ 2)',
            'escreva(7 \\ -2)',
            'escreva(-8 \\ 2)',
            'escreva(7.5 \\ 2)',
            'escreva(-7.5 \\ 2)',
            'escreva(10 \\ 3 * 2)',
            'escreva(2 * 3 % 4)',
            'var n = 17',
            'escreva(n % 5 + n \\ 5)',
            'escreva("r=" + n % 5)',
            'var v = [10, 20, 30]',
            'escreva(v[n % 3])',
        ],
    ],
    [
        'Incremento e decremento antes e depois da variável',
        [
            'var x = 1',
            'x++',
            'escreva(x)',
            'x--',
            'x--',
            'escreva(x)',
            '++x',
            'escreva(x)',
            'escreva(x++)',
            'escreva(x)',
            'escreva(++x)',
            'escreva(--x)',
            'escreva(x--)',
            'escreva(x)',
            'x = x++',
            'escreva(x)',
            'escreva(x++ + x++)',
            'var r = 1.5',
            'r++',
            'escreva(r)',
            'para (var i = 0; i < 3; i++) { escreva(i) }',
            'var c = 3',
            'enquanto (c > 0) { c-- }',
            'escreva(c)',
        ],
    ],
    [
        'Atribuição composta em variáveis, vetores, dicionários e propriedades',
        [
            'var x = 10',
            'x += 5',
            'x -= 3',
            'x *= 2',
            'escreva(x)',
            'x %= 7',
            'escreva(x)',
            'x \\= 2',
            'escreva(x)',
            'var r: numero = 7',
            'r /= 2',
            'escreva(r)',
            'r += 1',
            'escreva(r)',
            'var t = "a"',
            't += "b"',
            'escreva(t)',
            'var v = [1, 2, 3]',
            'v[0] += 10',
            'v[2] *= v[1]',
            'escreva(v[0])',
            'escreva(v[2])',
            'var d = { "a": 1 }',
            'd["a"] -= 5',
            'escreva(d["a"])',
            'classe C { n: inteiro }',
            'var c = C()',
            'c.n = 1',
            'c.n += 2',
            'escreva(c.n)',
            'para (var i = 0; i < 6; i += 2) { escreva(i) }',
        ],
    ],
    [
        'Incremento e atribuição composta em variável de topo dentro de função e em parâmetro',
        [
            'var contador = 0',
            'var nomes = { "a": 1 }',
            'var lido = nomes["a"]',
            'funcao contar(passo: inteiro): inteiro { contador++',
            ' contador += passo',
            ' passo *= 10',
            ' lido += 1',
            ' retorna passo }',
            'escreva(contar(2))',
            'escreva(contar(3))',
            'escreva(contador)',
            'escreva(lido)',
        ],
    ],
    [
        'Constantes de topo, em bloco e em função',
        [
            'const a = 1',
            'constante nome: texto = "Ada"',
            'fixo taxa = 2.5',
            'const v = [1, 2]',
            'v[0] = 5',
            'escreva(a + taxa)',
            'escreva(nome)',
            'escreva(v[0])',
            'funcao f(): inteiro { const k = 3',
            ' retorna a + k }',
            'escreva(f())',
            'se (verdadeiro) { var a = 2',
            ' escreva(a) }',
            'escreva(a)',
            'const b = 1',
            'const b = 10',
            'escreva(b)',
        ],
    ],
    [
        'Fazer enquanto executa o corpo antes de testar a condição',
        [
            'var i = 5',
            'fazer { escreva(i)',
            ' i++ } enquanto (i < 3)',
            'i = 0',
            'fazer { i++',
            ' se (i == 2) { continua }',
            ' se (i == 4) { sustar }',
            ' escreva(i) } enquanto (i < 10)',
            'escreva(i)',
            'var n = 0',
            'fazer { var t = n * 2',
            ' escreva(t)',
            ' n += 1 } enquanto (n < 2 e verdadeiro)',
            'funcao contar(limite: inteiro): inteiro { var total = 0',
            ' fazer { total += limite',
            '  limite-- } enquanto (limite > 0)',
            ' retorna total }',
            'escreva(contar(3))',
        ],
    ],
    [
        'Para cada percorre vetores e textos',
        [
            'var v = [1, 2, 3]',
            'para cada x em v { escreva(x * 10) }',
            'para cada y de [1.5, 2] { escreva(y) }',
            'para cada c em "olá" { escreva(c) }',
            'para cada nome em ["Ada", "Alan"] { escreva("oi " + nome) }',
            'para cada n em [1, 2, 3, 4] { se (n == 2) { continua }',
            ' se (n == 4) { sustar }',
            ' escreva(n) }',
            'escreva(n)',
            'var x = 7',
            'para cada x em [8, 9] { }',
            'escreva(x)',
            'var w = [1, 2]',
            'para cada item em w { w.adicionar(item + 10)',
            ' escreva(item)',
            ' se (w.tamanho() > 4) { sustar } }',
            'para cada linha em [[1, 2], [3]] { para cada k em linha { escreva(k) } }',
            'funcao soma(valores: inteiro[]): inteiro { var total = 0',
            ' para cada valor em valores { total += valor }',
            ' retorna total }',
            'escreva(soma([4, 5, 6]))',
        ],
    ],
    [
        'Operador ternário escolhe um dos ramos',
        [
            'var x = 3',
            'escreva(x > 0 ? "pos" : "neg")',
            'escreva(x < 0 ? "pos" : "neg")',
            'escreva(verdadeiro ? 1 : 2.5)',
            'escreva(falso ? 1 : 2.5)',
            'escreva(x > 2 ? x > 5 ? "a" : "b" : "c")',
            'escreva(0 ? "s" : "n")',
            'var y = x == 3 e verdadeiro ? x * 2 : 0',
            'escreva(y + 1)',
            'escreva("valor: " + (x > 1 ? "grande" : "pequeno"))',
            'funcao sinal(n: inteiro): inteiro { retorna n >= 0 ? 1 : -1 }',
            'escreva(sinal(-4))',
            'classe A { f(): inteiro { retorna 1 } }',
            'classe B herda A { f(): inteiro { retorna 2 } }',
            'var a: A = x > 1 ? B() : A()',
            'escreva(a.f())',
        ],
    ],
    [
        'Vetor vazio recebe o tipo do destino',
        [
            'var v: inteiro[] = []',
            'escreva(v.tamanho())',
            'v.adicionar(3)',
            'v.adicionar(4)',
            'escreva(v[1])',
            'var nomes: texto[] = []',
            'nomes.adicionar("Ada")',
            'escreva(nomes[0])',
            'funcao vazio_de(n: inteiro): inteiro[] { var r: inteiro[] = []',
            ' para (var i = 0; i < n; i++) { r.adicionar(i) }',
            ' retorna r }',
            'escreva(vazio_de(3).tamanho())',
            'funcao contar(itens: numero[]): inteiro { retorna itens.tamanho() }',
            'escreva(contar([]))',
            'funcao nada(): texto[] { retorna [] }',
            'escreva(nada().tamanho())',
            'classe Caixa { itens: inteiro[] }',
            'var caixa = Caixa()',
            'caixa.itens = []',
            'escreva(caixa.itens.tamanho())',
        ],
    ],
    [
        'Comparação de ordem entre textos',
        [
            'escreva("a" < "b")',
            'escreva("b" <= "a")',
            'escreva("abc" > "abd")',
            'escreva("Z" < "a")',
            'escreva("á" > "b")',
            'escreva("10" < "9")',
            'escreva("a" >= "a")',
            'escreva("ab" > "a")',
            'escreva("" < "a")',
            'var nomes = ["Carla", "ana", "Bruno"]',
            'var menor = nomes[0]',
            'para cada nome em nomes { se (nome < menor) { menor = nome } }',
            'escreva(menor)',
        ],
    ],
    [
        'Índice em texto, inclusive negativo',
        [
            'var s = "olá"',
            'escreva(s[0])',
            'escreva(s[2])',
            'escreva(s[-1])',
            'escreva(s[-3])',
            'escreva("abc"[1])',
            'var i = 1',
            'escreva(s[i + 1] + s[0])',
            'var invertido = ""',
            'para (var j = s.tamanho() - 1; j >= 0; j--) { invertido += s[j] }',
            'escreva(invertido)',
            'escreva(s[0] == "o")',
        ],
    ],
    [
        'Conversões texto(), inteiro() e numero()',
        [
            'escreva(texto(12))',
            'escreva(texto(2.5))',
            'escreva(texto(-0.0))',
            'escreva(texto(verdadeiro))',
            'escreva(texto(1 < 0))',
            'escreva(texto("a"))',
            'escreva(texto(7) + texto(8))',
            'escreva(inteiro("42"))',
            'escreva(inteiro("-17"))',
            'escreva(inteiro("3.9"))',
            'escreva(inteiro(3.9))',
            'escreva(inteiro(-3.9))',
            'escreva(inteiro(5))',
            'escreva(inteiro("2") + 1)',
            'escreva(numero("2.5"))',
            'escreva(numero("-0.25") * 2)',
            'escreva(numero(3))',
            'escreva(número("10") / 4)',
            'escreva(numero(1.5))',
            'var v = [10, 20, 30]',
            'escreva(v[inteiro("1")])',
            'var entrada = "8"',
            'escreva(texto(inteiro(entrada) * 2) + "!")',
        ],
    ],
    [
        'Métodos de vetor inclui, ordenar, juntar e removerUltimo',
        [
            'var v = [3, 1, 2]',
            'escreva(v.inclui(1))',
            'escreva(v.inclui(5))',
            'var r = v.ordenar()',
            'escreva(v[0])',
            'escreva(r[2])',
            'escreva(v.juntar("-"))',
            'escreva(v.juntar())',
            'var u = v.removerUltimo()',
            'escreva(u)',
            'escreva(v.tamanho())',
            'escreva(v.removerÚltimo() + 10)',
            'var n = [10, 9, 100, 1.5]',
            'n.ordenar()',
            'escreva(n.juntar(","))',
            'escreva(n.inclui(9))',
            'var t = ["b", "B", "a", "á"]',
            't.ordenar()',
            'escreva(t.juntar(","))',
            'escreva(t.inclui("á"))',
            'var l = [verdadeiro, falso]',
            'escreva(l.juntar(", "))',
            'l.ordenar()',
            'escreva(l.juntar(""))',
            'escreva([3, 1].ordenar().juntar(","))',
            'escreva([0.1 + 0.2, -0.0].juntar(" "))',
            'classe Caixa { itens: inteiro[] }',
            'var caixa = Caixa()',
            'caixa.itens = [5]',
            'caixa.itens.adicionar(4)',
            'caixa.itens.ordenar()',
            'escreva(caixa.itens.juntar("+"))',
            'escreva(caixa.itens.inclui(4))',
            'escreva(caixa.itens.removerUltimo())',
            'var listas = [[2, 1]]',
            'listas.adicionar([])',
            'listas[1].adicionar(9)',
            'escreva(listas[0].ordenar().juntar(","))',
            'escreva(listas[1].juntar(","))',
        ],
    ],
    [
        'Resto com o sinal do divisor, como a divisão arredondada para baixo',
        [
            'escreva(-7 % 3)',
            'escreva(7 % -3)',
            'escreva(-7 % -3)',
            'escreva(-6 % 3)',
            'escreva(0 % -3)',
            'escreva(-1 % 5)',
            'escreva(-7.5 % 2)',
            'escreva(7.5 % -2)',
            'escreva(-0.5 % 1)',
            'escreva(7.5 % 0)',
            'var x = -7',
            'x %= 3',
            'escreva(x)',
        ],
    ],
    [
        'Número em condição é falso só quando vale zero',
        [
            'escreva(0 ? "s" : "n")',
            'escreva(1 ? "s" : "n")',
            'escreva(-1 ? "s" : "n")',
            'escreva(0.0 ? "s" : "n")',
            'escreva(0.5 ? "s" : "n")',
            'escreva("" ? "s" : "n")',
            'var w: inteiro[] = []',
            'escreva(w ? "s" : "n")',
            'se (0) { escreva("se") } senao { escreva("senao") }',
            'var i = 2',
            'enquanto (i) {',
            '    escreva(i)',
            '    i = i - 1',
            '}',
            'var r = 1.5',
            'enquanto (r) {',
            '    escreva(r)',
            '    r = r - 0.5',
            '}',
        ],
    ],
    [
        'Vetor de lógicos e comentário em dicionário, aceitos pelo parser desde o Delégua 1.29.1',
        [
            'var v: logico[] = [verdadeiro, falso]',
            'escreva(v[1])',
            'funcao f(): lógico[] { retorna [falso] }',
            'escreva(f()[0])',
            'var d = {',
            '    // comentário',
            '    "a": 1, /* outro */ "b": 2',
            '}',
            'escreva(d["b"])',
        ],
    ],
    [
        'Tipos real e decimal compilam como numero',
        [
            'var x: real = 1',
            'escreva(x / 2)',
            'var y: decimal = 2',
            'escreva(y)',
            'var v: real[] = [1.5, 2]',
            'escreva(v[1])',
            'funcao f(a: real): real { retorna a * 2 }',
            'escreva(f(3))',
            'escreva(real(3) / 2)',
            'escreva(real("2.5") + 1)',
        ],
    ],
    [
        'Literal com ponto decimal e parte fracionária zero é numero',
        [
            'var r = 7.0',
            'r /= 2',
            'escreva(r)',
            'var k = 0.0',
            'escreva(k)',
            'escreva(7.0)',
            'escreva(10.00 + 1)',
            'var v = [1.0, 2]',
            'v[0] = v[0] / 4',
            'escreva(v[0])',
            'var d = { "a": 3.0 }',
            'd["a"] /= 2',
            'escreva(d["a"])',
            'escreva(-5.0 / 2)',
        ],
    ],
    [
        'Atribuição usada como valor devolve o valor atribuído',
        [
            'var x = 0',
            'var y = x = 1',
            'escreva(y)',
            'var z = x += 5',
            'escreva(z)',
            'escreva(x)',
            'var r: numero = 0.5',
            'var s = r = 3',
            'escreva(s / 2)',
            'classe P { n: inteiro }',
            'var p = P()',
            'var q = p.n = 4',
            'escreva(q)',
            'escreva(p.n)',
            'var t = "a"',
            'var u = t += "b"',
            'escreva(u)',
            'var h = verdadeiro',
            'var i = h = falso',
            'escreva(i)',
            'funcao g(): inteiro {',
            '    var k = 0',
            '    var m = k += 3',
            '    retorna m + k',
            '}',
            'escreva(g())',
            'para (var j = 0; j < 2; j = j + 1) { escreva(j) }',
        ],
    ],
    [
        'Incremento e decremento em elementos de vetor e dicionário',
        [
            'var v = [1, 2]',
            'var a = v[0]++',
            'var b = ++v[1]',
            'escreva(a)',
            'escreva(b)',
            'escreva(v[0])',
            'escreva(v[1])',
            'v[0]--',
            '--v[1]',
            'escreva(v[0])',
            'escreva(v[1])',
            'var w = [1.5]',
            'escreva(w[0]--)',
            'escreva(w[0])',
            'var i = 1',
            'escreva(++v[i])',
            'var d = {"x": 1, "y": 0.5}',
            'var c = d["x"]++',
            'escreva(c)',
            'escreva(d["x"])',
            'escreva(--d["y"])',
            'escreva(d["y"])',
            'para (var j = 0; j < 3; v[0]++) { j = j + 1 }',
            'escreva(v[0])',
            'funcao f(u: inteiro[]): inteiro { retorna u[0]++ }',
            'escreva(f(v))',
            'escreva(v[0])',
        ],
    ],
    [
        'Escreva vetores, tuplas e dicionários como o interpretador',
        [
            'var v = [1, 2]',
            'escreva(v)',
            'escreva(["a", "b c", "d\\"e"])',
            'escreva([1.5, 2, -0.0, 0.1 + 0.2, 1 / 3])',
            'escreva([verdadeiro, falso])',
            'var z: inteiro[] = []',
            'escreva(z)',
            'escreva([[1, 2], [3]])',
            'var t: texto[] = []',
            'escreva([["a"], t])',
            'escreva((1, 2))',
            'escreva(("a", "b"))',
            'escreva((1.5, -0.0))',
            'escreva((verdadeiro, falso))',
            'escreva({"a": 1, "b": 2})',
            'escreva({"b": "x", "a": "y\\"z"})',
            'escreva({"a": 1.5, "b": 0.1 + 0.2})',
            'escreva({"a": verdadeiro, "b": falso})',
            'escreva({"x": 2, "1": 3})',
            'classe P { w: inteiro[] }',
            'var p = P()',
            'p.w = [4]',
            'escreva(p.w)',
            'funcao f(): numero[] { retorna [2.5] }',
            'escreva(f())',
        ],
    ],
    [
        'Escreva com vários argumentos escreve uma linha separada por espaços',
        [
            'escreva(1, 2)',
            'var x = 1',
            'escreva("a", x + 1, verdadeiro, 2.5)',
            'escreva([1], (2, 3), {"a": 4})',
            'var d = {"a": 1}',
            'escreva(d["a"], d["b"])',
            'escreva()',
            'escreva("fim")',
        ],
    ],
    [
        'Índice negativo conta do fim e índice fora do limite lança erro capturável',
        [
            'var v = [1, 2, 3]',
            'escreva(v[-1])',
            'escreva(v[-3])',
            'v[-1] = 9',
            'escreva(v)',
            'v[3] = 4',
            'escreva(v)',
            'escreva(v[-1]++)',
            'escreva(--v[-2])',
            'escreva(v)',
            'var t = (5, 6)',
            'escreva(t[-1])',
            'tente { escreva(v[4]) } pegue { escreva("vetor acima") }',
            'tente { escreva(v[-5]) } pegue { escreva("vetor abaixo") }',
            'tente { escreva(t[2]) } pegue { escreva("tupla") }',
            'tente { escreva("ab"[-3]) } pegue { escreva("texto") }',
            'escreva(v)',
        ],
    ],
    [
        'Índices e escrita de coleções dentro de métodos de classe e funções',
        [
            'classe A {',
            '    f(v: inteiro[]): inteiro {',
            '        v[-1] = 7',
            '        escreva(v, ("a", "b"), {"c": falso})',
            '        tente { escreva(v[9]) } pegue { escreva("fora") }',
            '        retorna v[-2] + "xy"[-1].tamanho()',
            '    }',
            '}',
            'funcao g(t: texto): texto { retorna t[-1] }',
            'escreva(A().f([1, 2, 3]))',
            'escreva(g("ab"))',
        ],
    ],
    [
        'Chaves e valores de dicionário dentro de método de classe',
        [
            'classe A {',
            '    f(): texto[] {',
            '        var d = {"b": 1, "2": 3, "a": 2}',
            '        escreva(d.valores())',
            '        retorna d.chaves()',
            '    }',
            '}',
            'escreva(A().f())',
        ],
    ],
    [
        'apararInício com acento em variável de texto',
        ['var t: texto = "  a  "', 'escreva("[" + t.apararInício() + "]")'],
    ],
    [
        'minúsculo com acento no retorno de função',
        ['funcao f(): texto { retorna "AbC" }', 'escreva(f().minúsculo())'],
    ],
    [
        'Nulo em variáveis de texto e vetor',
        [
            'var t: texto = nulo',
            'escreva(t)',
            'escreva(t == nulo)',
            'escreva(t != nulo)',
            'escreva(nulo == t)',
            'var s = "a"',
            's = nulo',
            'escreva(s)',
            'escreva(s == nulo)',
            's = "b"',
            'escreva(s == nulo)',
            'escreva(s)',
            'escreva(t == s)',
            'var r: texto = nulo',
            'escreva(t == r)',
            'var v: inteiro[] = nulo',
            'escreva(v)',
            'escreva(v == nulo)',
            'var w = [1, 2]',
            'escreva(w != nulo)',
            'w = nulo',
            'escreva(w)',
            'escreva(nulo == nulo)',
            'escreva(nulo != nulo)',
            'escreva("" == nulo)',
        ],
    ],
    [
        'Nulo em objetos e propriedades',
        [
            'classe P {',
            '    nome: texto',
            '    v: inteiro[]',
            '}',
            'var p: P = nulo',
            'escreva(p == nulo)',
            'var q = P()',
            'escreva(q == nulo)',
            'escreva(q != nulo)',
            'escreva(q.nome)',
            'escreva(q.nome == nulo)',
            'escreva(q.nome.tamanho())',
            'q.nome = "a"',
            'q.nome = nulo',
            'escreva(q.nome)',
            'escreva(q.nome == nulo)',
            'q.v = [1]',
            'q.v = nulo',
            'escreva(q.v)',
            'q = nulo',
            'escreva(q == nulo)',
        ],
    ],
    [
        'Nulo em argumentos, retornos e coleções',
        [
            'funcao eco(t: texto): texto {',
            '    retorna t',
            '}',
            'funcao nada(): texto {',
            '    retorna nulo',
            '}',
            'funcao trocar(t: texto) {',
            '    t = nulo',
            '    escreva(t)',
            '}',
            'escreva(eco(nulo))',
            'escreva(eco(nulo) == nulo)',
            'escreva(nada())',
            'escreva(nada() == nulo)',
            'trocar("a")',
            'var v: texto[] = ["a", nulo]',
            'escreva(v)',
            'escreva(v[1])',
            'escreva(v[1] == nulo)',
            'v.adicionar(nulo)',
            'v[0] = nulo',
            'escreva(v)',
            'var x = [nulo, "b"]',
            'escreva(x)',
            'var y: texto[] = [nulo]',
            'escreva(y)',
            'var d = {"a": "x", "b": nulo}',
            'escreva(d)',
            'escreva(d["b"])',
            'd["a"] = nulo',
            'escreva(d)',
            'var u = ("a", nulo)',
            'escreva(u)',
            'var m = [[1], nulo]',
            'escreva(m)',
            'escreva(m[1] == nulo)',
        ],
    ],
    [
        'Nulo em condições',
        [
            'var t: texto = nulo',
            'se (t) { escreva("v") } senao { escreva("f") }',
            'se (nao t) { escreva("nao") }',
            'se (nulo) { escreva("v") } senao { escreva("f") }',
            'var i = 0',
            'enquanto (t) { i = i + 1 }',
            'escreva(i)',
            'escreva(t ? "s" : "n")',
            'se (t e verdadeiro) { escreva("v") } senao { escreva("f") }',
            'se (t ou verdadeiro) { escreva("v") } senao { escreva("f") }',
            'var v = [1]',
            'v = nulo',
            'se (v) { escreva("v") } senao { escreva("f") }',
            'v = [1]',
            'se (v) { escreva("v") } senao { escreva("f") }',
            'var s = "x"',
            'se (s) { escreva("v") } senao { escreva("f") }',
        ],
    ],
    [
        'Nulo no ternário',
        [
            'var c = falso',
            'var a = c ? "a" : nulo',
            'escreva(a)',
            'var b = c ? nulo : "b"',
            'escreva(b)',
            'escreva(verdadeiro ? nulo : "b")',
            'escreva(a == nulo)',
        ],
    ],
    [
        'Nulo em concatenação, interpolação e escreva com vários valores',
        [
            'var t: texto = nulo',
            'escreva("a" + nulo)',
            'escreva(nulo + "a")',
            'escreva("a" + t)',
            'escreva(t + "a")',
            'escreva("x${t}y")',
            'escreva(t, 1)',
            'escreva(1, t)',
            'escreva(nulo, 2)',
            'var v: inteiro[] = nulo',
            'escreva(v, 3)',
        ],
    ],
    [
        'Nulo em escolha',
        [
            'var t: texto = nulo',
            'escolha (t) {',
            '    caso "a":',
            '        escreva("a")',
            '    caso nulo:',
            '        escreva("nulo")',
            '    padrao:',
            '        escreva("padrao")',
            '}',
            't = "a"',
            'escolha (t) {',
            '    caso nulo:',
            '        escreva("nulo")',
            '    padrao:',
            '        escreva("padrao")',
            '}',
        ],
    ],
    [
        'Nulo em texto global',
        [
            'var g = "a"',
            'funcao f() {',
            '    g = nulo',
            '}',
            'f()',
            'escreva(g)',
            'escreva(g == nulo)',
        ],
    ],
    [
        'Nulo em variáveis inteiras, reais e lógicas',
        [
            'var n: inteiro = nulo',
            'escreva(n)',
            'escreva(n == nulo)',
            'escreva(n != nulo)',
            'escreva(nulo == n)',
            'escreva(n + 1)',
            'escreva(n * 2)',
            'escreva(n < 1)',
            'escreva(n == 0)',
            'n = 5',
            'escreva(n == nulo)',
            'escreva(n)',
            'var m = 3',
            'm = nulo',
            'escreva(m)',
            'escreva(m == nulo)',
            'm += 1',
            'escreva(m)',
            'var r: numero = nulo',
            'escreva(r)',
            'escreva(r + 1.5)',
            'var b: logico = nulo',
            'escreva(b)',
            'escreva(b == nulo)',
            'escreva(b == falso)',
            'se (b) { escreva("v") } senao { escreva("f") }',
            'escreva(nao b)',
            'var k: inteiro = nulo',
            'k++',
            'escreva(k)',
        ],
    ],
    [
        'Comparação entre variáveis primitivas nulas',
        [
            'var n: inteiro = nulo',
            'var m: inteiro = nulo',
            'var k = 0',
            'escreva(n == m)',
            'escreva(n == k)',
            'escreva(k != n)',
            'escreva(n != m)',
            'k = nulo',
            'escreva(n == k)',
            'var x: numero = nulo',
            'escreva(x == n)',
            'escreva(1 == nulo)',
        ],
    ],
    [
        'Nulo primitivo em concatenação, interpolação e escreva com vários valores',
        [
            'var n: inteiro = nulo',
            'var b: logico = nulo',
            'escreva("a" + n)',
            'escreva(n + "a")',
            'escreva("x${n}y")',
            'escreva(n, 1)',
            'escreva(1, b)',
            'var c = n',
            'escreva(c)',
        ],
    ],
    [
        'Nulo primitivo em escolha',
        [
            'var n: inteiro = nulo',
            'escolha (n) {',
            '    caso 0:',
            '        escreva("zero")',
            '    caso nulo:',
            '        escreva("nulo")',
            '}',
            'n = 0',
            'escolha (n) {',
            '    caso nulo:',
            '        escreva("nulo")',
            '    caso 0:',
            '        escreva("zero")',
            '}',
            'var i = 2',
            'escolha (i) {',
            '    caso nulo:',
            '        escreva("nulo")',
            '    padrao:',
            '        escreva("padrao")',
            '}',
        ],
    ],
    [
        'Nulo em variável primitiva global e parâmetro',
        [
            'var g: inteiro = nulo',
            'funcao mudar() {',
            '    escreva(g)',
            '    g = 4',
            '}',
            'mudar()',
            'escreva(g)',
            'var h = 1',
            'funcao zerar() {',
            '    h = nulo',
            '}',
            'zerar()',
            'escreva(h)',
            'funcao p(n: inteiro) {',
            '    escreva(n)',
            '    n = nulo',
            '    escreva(n)',
            '    escreva(n == nulo)',
            '}',
            'p(7)',
            'classe C {',
            '    m(n: numero) {',
            '        n = nulo',
            '        escreva(n)',
            '    }',
            '}',
            'C().m(1.5)',
        ],
    ],
    [
        'Nulo em variável primitiva dentro de laço',
        [
            'var soma = 0',
            'para (var i = 0; i < 3; i++) {',
            '    var v: inteiro = nulo',
            '    escreva(v)',
            '    v = i',
            '    soma = soma + v',
            '}',
            'escreva(soma)',
            'para cada x em [1, 2] {',
            '    escreva(x)',
            '    x = nulo',
            '    escreva(x == nulo)',
            '}',
            'escreva(x)',
        ],
    ],
    [
        'Variável declarada com nulo assume o tipo da primeira atribuição',
        [
            'var x = nulo',
            'escreva(x)',
            'escreva(x == nulo)',
            'x = 5',
            'escreva(x)',
            'escreva(x + 1)',
            'x = nulo',
            'escreva(x)',
            'x = 2',
            'escreva(x * 3)',
            'var t = nulo',
            'se (verdadeiro) {',
            '    t = "ab"',
            '}',
            'escreva(t.tamanho())',
            'escreva(t.maiusculo())',
            'var v = nulo',
            'v = [1, 2]',
            'v.adicionar(3)',
            'escreva(v)',
            'var b = nulo',
            'escreva(b)',
            'b = verdadeiro',
            'escreva(b)',
        ],
    ],
    [
        'Variável nula atribuída num laço com variável declarada antes',
        [
            'var maior = 0',
            'var ultimo = nulo',
            'para cada n em [3, 9, 4] {',
            '    se (ultimo == nulo ou n > maior) {',
            '        maior = n',
            '    }',
            '    ultimo = maior * 1.5',
            '}',
            'escreva(maior)',
            'escreva(ultimo)',
        ],
    ],
    [
        'Variável global nula atribuída em função',
        [
            'var x = nulo',
            'funcao f() {',
            '    x = "oi"',
            '}',
            'escreva(x)',
            'f()',
            'escreva(x)',
            'var contador = nulo',
            'funcao contar() {',
            '    contador = 1',
            '}',
            'contar()',
            'escreva(contador + 1)',
        ],
    ],
    [
        'Variável nula sem tipo dentro de função e redeclarada',
        [
            'funcao f(): texto {',
            '    var r = nulo',
            '    se (falso) {',
            '        var r = 3',
            '        r = 4',
            '    }',
            '    r = "fim"',
            '    retorna r',
            '}',
            'escreva(f())',
        ],
    ],
    [
        'Variável declarada sem valor começa nula',
        [
            'var n: inteiro',
            'escreva(n)',
            'escreva(n == nulo)',
            'escreva(n + 1)',
            'escreva("v: " + n, "${n}")',
            'se (n) { escreva("sim") } senao { escreva("nao") }',
            'var r: numero',
            'escreva(r, r == nulo)',
            'var b: logico',
            'escreva(b, b == nulo)',
            'var t: texto',
            'escreva(t, t == nulo)',
            'var v: inteiro[]',
            'escreva(v, v == nulo)',
            'classe P { }',
            'var p: P',
            'escreva(p == nulo)',
            'var k: inteiro',
            'k++',
            'escreva(k, k == nulo)',
            'var j: numero',
            'j += 1.5',
            'escreva(j)',
            'var q: inteiro',
            'q = 5',
            'escreva(q, q == nulo)',
        ],
    ],
    [
        'Variável declarada sem valor volta a ser nula a cada volta do laço',
        [
            'para (var i = 0; i < 2; i++) {',
            '    var w: inteiro',
            '    var s: texto',
            '    escreva(w, s, w == nulo)',
            '    w = 7',
            '    s = "x"',
            '}',
        ],
    ],
    [
        'Variável declarada sem valor em função, método e redeclaração de topo',
        [
            'var a = 5',
            'funcao f() { escreva(a) }',
            'f()',
            'var a: inteiro',
            'f()',
            'escreva(a == nulo)',
            'a = 3',
            'f()',
            'var g: numero',
            'funcao h() {',
            '    escreva(g, g == nulo)',
            '    g = 2.5',
            '}',
            'h()',
            'h()',
            'funcao local(): inteiro {',
            '    var z: logico',
            '    escreva(z, z == nulo)',
            '    z = verdadeiro',
            '    escreva(z)',
            '    retorna 1',
            '}',
            'local()',
            'classe C {',
            '    m() {',
            '        var y: numero',
            '        escreva(y)',
            '        y = 1.5',
            '        escreva(y)',
            '    }',
            '}',
            'C().m()',
        ],
    ],
    [
        'Variável primitiva que já foi nula entregue como argumento e retorno depois de receber valor',
        [
            'funcao f(x: inteiro): inteiro { retorna x + 1 }',
            'funcao g(): numero {',
            '    var k: numero = nulo',
            '    k = 2.5',
            '    retorna k',
            '}',
            'classe P {',
            '    x: inteiro',
            '    construtor(b: logico) { escreva(b) }',
            '    m(y: inteiro): inteiro { retorna y * 2 }',
            '}',
            'var n: inteiro = nulo',
            'escreva(n + 1)',
            'var m: inteiro = n',
            'escreva(m)',
            'var o = 1',
            'o = n',
            'escreva(o == nulo)',
            'escreva(m == nulo)',
            'n = 5',
            'escreva(f(n))',
            'escreva(g())',
            'var b: logico = nulo',
            'b = verdadeiro',
            'var p = P(b)',
            'escreva(p.m(n))',
            'p.x = n',
            'escreva(p.x)',
            'var v = [n]',
            'v.adicionar(n)',
            'v[0] = n + 1',
            'escreva(v)',
            'var d = {"a": n}',
            'd["b"] = n',
            'escreva(d)',
            'escreva(verdadeiro ? n : 0)',
            'var c = {"a": 1}',
            'escreva(f(c["a"]))',
        ],
    ],
];

// A exceção não tratada é escrita pelo runtime na página de código do console, por isso
// a comparação ignora o `Í` inicial das mensagens.
testarComIlasm('Índice fora do limite encerra o programa com a mensagem do interpretador', async () => {
    const casos: [string[], string][] = [
        [['var v = [1, 2]', 'escreva(v[2])'], 'Índice do vetor fora do intervalo.'],
        [['var t = (1, 2)', 'escreva(t[-3])'], 'Índice da tupla fora de intervalo.'],
        [['var s = "ab"', 'escreva(s[2])'], 'Índice fora do tamanho.'],
    ];

    for (const [codigo, mensagem] of casos) {
        const erroInterpretador = await interpretar(codigo).catch((erro) => erro);
        expect(erroInterpretador.message).toContain(JSON.stringify(mensagem).slice(1, -1));

        const erro = await executar(codigo).catch((e) => e);
        expect(String(erro.stderr)).toContain(mensagem.slice(1));
    }
});

// Divergência registrada: o interpretador passa adiante o `nulo`; o compilado não tem onde
// guardar a ausência fora de variáveis e lança o erro em execução, na hora de entregar o valor.
testarComIlasm('Variável primitiva nula entregue fora de variáveis encerra o programa com erro', async () => {
    const declaracoes = [
        'var n: inteiro = nulo',
        'var r: numero = nulo',
        'var b: logico = nulo',
        'funcao f(x: inteiro): inteiro { retorna x }',
        'funcao fr(x: numero): numero { retorna x }',
        'classe A { x: inteiro',
        ' construtor() { }',
        ' m(y: logico): logico { retorna y } }',
        'classe B herda A { m(y: logico): logico { var z: logico = nulo',
        ' retorna super.m(z) } }',
        'classe C { construtor(y: numero) { } }',
    ];
    const casos: [string[], string][] = [
        [['escreva(f(n))'], 'inteiro'],
        [['escreva(fr(n))'], 'inteiro'],
        [['escreva(fr(r))'], 'numero'],
        [['funcao g(): inteiro { var k: inteiro = nulo', ' retorna k }', 'escreva(g())'], 'inteiro'],
        [['funcao g(): numero { retorna n }', 'escreva(g())'], 'inteiro'],
        [['escreva(A().m(b))'], 'logico'],
        [['escreva(B().m(verdadeiro))'], 'logico'],
        [['var c = C(r)'], 'numero'],
        [['var d = {"a": 1}', 'escreva(f(d["z"]))'], 'inteiro'],
        [['var p = A()', 'p.x = n'], 'inteiro'],
        [['var v = [n]'], 'inteiro'],
        [['var v = [1]', 'v.adicionar(n)'], 'inteiro'],
        [['var v = [1]', 'v[0] = n'], 'inteiro'],
        [['var d = {"a": 1}', 'd["a"] = n'], 'inteiro'],
        [['var d = {"a": n}'], 'inteiro'],
        [['var t = (1, n)'], 'inteiro'],
        [['var x = verdadeiro ? n : 1', 'escreva(x)'], 'inteiro'],
    ];

    for (const [codigo, tipo] of casos) {
        const erro = await executar([...declaracoes, ...codigo]).catch((e) => e);
        expect(String(erro.stderr)).toContain(`Nulo como valor do tipo '${tipo}' s`);
        expect(String(erro.stderr)).toContain(' suportado em vari');
    }
});

testarComIlasm('Erro de variável primitiva nula como argumento é capturado por pegue', async () => {
    const codigo = [
        'funcao f(x: inteiro): inteiro { retorna x * 2 }',
        'var n = 1',
        'n = nulo',
        'tente { escreva(f(n)) } pegue { escreva("capturado") }',
        'n = 4',
        'tente { escreva(f(n)) } pegue { escreva("capturado") }',
        'n = nulo',
        'tente { escreva(f(n)) } pegue { escreva("capturado") } finalmente { escreva("fim") }',
    ];
    expect(await executar(codigo)).toEqual(['capturado', '8', 'capturado', 'fim']);
});

// Divergência registrada: o interpretador grava em outra posição (negativo além do início)
// ou estende o vetor com `nulo`; o compilado lança o erro de índice.
testarComIlasm('Escrita em vetor fora do limite lança o erro de índice', async () => {
    const codigos = [
        ['var v = [1, 2]', 'v[-3] = 1'],
        ['var v = [1, 2]', 'v[3] = 1'],
        ['var v = [1, 2]', 'v[2]++'],
        ['var v = [1, 2]', '--v[-3]'],
    ];

    for (const codigo of codigos) {
        const erro = await executar(codigo).catch((e) => e);
        expect(String(erro.stderr)).toContain('ndice do vetor fora do intervalo.');
    }
});

testarComIlasm.each(casosComparadosComInterpretador)('%s', async (_nome, codigo) => {
    await compararComInterpretador(codigo);
});
