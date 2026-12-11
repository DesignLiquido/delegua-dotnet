/// <reference types="jest" />
import { CompiladorDotnet } from '../fontes/compilador-dotnet';
import { ErroCompilador } from '../fontes/erros/erro-compilador';

describe('CompiladorDotnet - Base', () => {
    it('Trivial', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['']);
        expect(resultado).toBeTruthy();
        expect(resultado).toContain('.method public static void Main() cil managed');
        expect(resultado).toContain('.entrypoint');
    });

    it.each([
        ['léxico', '§', 'Caractere inesperado.'],
        ['sintático recuperável', 'var x = )', 'Esperado expressão.'],
        ['sintático lançado pelo parser', '@', "Esperado nome de decorador após '@'."],
        ['fim inesperado do arquivo', 'escreva(', 'Fim inesperado do arquivo.'],
        ['fim após anotação de tipo', 'funcao soma(a:', 'Fim inesperado do arquivo.'],
    ])('Reporta erro %s com a linha da entrada', async (_tipo, trecho, mensagem) => {
        const compilador = new CompiladorDotnet();
        const resultado = compilador.compilar(['escreva(1)', trecho]);

        await expect(resultado).rejects.toBeInstanceOf(ErroCompilador);
        await expect(resultado).rejects.toMatchObject({ linha: 2, message: mensagem });
    });

    // Uma chave de dicionário que cita variável não declarada faz a pilha de escopos do
    // parser lançar um `Error` comum, sem linha, guardado em `erros`.
    it.each([
        ['no topo', ['escreva(1)', 'var d = {k: 1}'], 2],
        ['em dicionário de várias linhas', ['var d = {', '    "a": 1,', '    k: 2', '}'], 3],
        ['dentro de bloco', ['se (1 > 0) {', '    var d = {k: 1}', '}'], 2],
        ['dentro de método de classe', ['classe A {', '    m() {', '        var d = {k: 1}', '    }', '}'], 3],
    ])('Reporta com a linha o erro comum que o parser lança durante a análise, %s', async (_caso, codigo, linha) => {
        const compilador = new CompiladorDotnet();
        await expect(compilador.compilar(codigo as string[])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha,
            message: "Variável não definida: 'k'.",
        });
    });

    it('Reporta o erro do parser após ponto de acesso a um membro no fim do arquivo', async () => {
        const compilador = new CompiladorDotnet();
        await expect(compilador.compilar(['var v = [1]', 'escreva(v.'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Esperado nome do método ou propriedade após o '.'",
        });
    });

    it('Escreva com inteiro', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva(123)']);
        expect(resultado).toContain('ldc.i4 123');
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Escreva com numero', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva(1.5)']);
        expect(resultado).toContain('ldc.r8 1.5');
        expect(resultado).toMatch(
            /ldc\.r8 1\.5\s+call string 'texto_de_numero'\(float64\)\s+call void \[mscorlib\]System\.Console::WriteLine\(string\)/
        );
        expect(resultado.match(/^\.method assembly static string 'texto_de_numero'\(float64 valor\)/gm)).toHaveLength(1);
        expect(resultado).toMatch(
            /box float64\s+call class \[mscorlib\]System\.Globalization\.CultureInfo \[mscorlib\]System\.Globalization\.CultureInfo::get_InvariantCulture\(\)\s+call string \[mscorlib\]System\.Convert::ToString\(object, class \[mscorlib\]System\.IFormatProvider\)/
        );
    });

    it('Escreva só de inteiros não anexa o auxiliar de texto de número', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva(1)', 'escreva("a" + 2)']);
        expect(resultado).not.toContain('texto_de_numero');
    });

    it('Escreva com texto', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva("teste")']);
        expect(resultado).toContain('ldstr "teste"');
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(string)');
    });

    it('Texto fora do ASCII é carregado como bytearray em UTF-16LE', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva("olá")']);
        expect(resultado).toContain('ldstr bytearray (6F 00 6C 00 E1 00)');
    });

    it('Texto ASCII com aspas e barra invertida é escapado', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva("a\\\\b \\"c\\"")']);
        expect(resultado).toContain('ldstr "a\\\\b \\"c\\""');
    });

    it('Programa que escreve configura a saída redirecionada para UTF-8', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva(1)']);
        expect(resultado).toContain('call bool [mscorlib]System.Console::get_IsOutputRedirected()');
        expect(resultado).toContain('newobj instance void [mscorlib]System.Text.UTF8Encoding::.ctor(bool)');
        expect(resultado.indexOf('saida_configurada:')).toBeLessThan(resultado.indexOf('ldc.i4 1'));
    });

    it('Programa que não escreve não configura a saída', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = 1']);
        expect(resultado).not.toContain('IsOutputRedirected');
    });

    it('Escreva com logico', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva(verdadeiro)']);
        expect(resultado).toContain('ldc.i4.1');
        expect(resultado).toContain('ldstr "verdadeiro"');
        expect(resultado).toContain('ldstr "falso"');
        expect(resultado).not.toContain('WriteLine(bool)');
    });
});
