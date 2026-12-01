import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CompiladorDotnet } from '../fontes/compilador-dotnet';

const ilasm = process.env.ILASM;
const testarComIlasm = ilasm ? it : it.skip;

async function executar(codigo: string[]): Promise<string[]> {
    const cil = await new CompiladorDotnet().compilar(codigo);
    const runtimes = execFileSync('dotnet', ['--list-runtimes'], { encoding: 'utf8', timeout: 10000 });
    const versoes = runtimes.match(/^Microsoft\.NETCore\.App \d+\.\d+\.\d+/gm) ?? [];
    const versao = versoes.pop()?.split(' ')[1];
    if (!versao) {
        throw new Error('Nenhum runtime Microsoft.NETCore.App encontrado.');
    }

    const diretorio = mkdtempSync(join(tmpdir(), 'delegua-dotnet-'));
    const opcoes = { cwd: diretorio, encoding: 'utf8' as const, timeout: 10000 };
    try {
        writeFileSync(join(diretorio, 'programa.il'), cil);
        writeFileSync(join(diretorio, 'programa.runtimeconfig.json'), JSON.stringify({
            runtimeOptions: {
                framework: { name: 'Microsoft.NETCore.App', version: versao },
                configProperties: { 'System.Globalization.Invariant': true },
            },
        }));
        execFileSync(ilasm, ['programa.il', '/exe', '/output=programa.exe'], opcoes);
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
        'se (chaves[0]) { escreva(valores[0]) }',
        'escreva(chaves.tamanho())',
        'escreva(valores.tamanho())',
    ];
    expect(await executar(codigo)).toEqual(['8', '4', '1', '1']);
});

testarComIlasm('Preserva a última ocorrência de uma chave em um literal de dicionário', async () => {
    const codigo = [
        'var mapa = { "a": 1, "a": 2 }',
        'escreva(mapa["a"])',
        'escreva(mapa.tamanho())',
    ];
    expect(await executar(codigo)).toEqual(['2', '1']);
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
