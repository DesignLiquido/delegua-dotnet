/// <reference types="jest" />
import { CompiladorDotnet } from '../fontes/compilador-dotnet';

describe('CompiladorDotnet - Var', () => {
    it('Var inteiro', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = 10']);
        expect(resultado).toContain('.locals init (int32 V_0)');
        expect(resultado).toContain('ldc.i4 10');
        expect(resultado).toContain('stloc 0');
    });

    it('Var numero', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = 3.14']);
        expect(resultado).toContain('.locals init (float64 V_0)');
        expect(resultado).toContain('ldc.r8 3.14');
    });

    it('Var texto', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = "ola"']);
        expect(resultado).toContain('.locals init (string V_0)');
        expect(resultado).toContain('ldstr "ola"');
    });

    it('Var logico', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = falso']);
        expect(resultado).toContain('.locals init (bool V_0)');
        expect(resultado).toContain('ldc.i4.0');
    });

    it('Var tipada sem valor inicial começa nula, com a presença desligada', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x: inteiro', 'x = 7']);
        expect(resultado).toContain('.locals init (bool V_0, int32 V_1)');
        expect(resultado).toMatch(/ldc\.i4\.0\s+stloc 1\s+ldc\.i4\.0\s+stloc 0\s+ldc\.i4 7\s+ldc\.i4\.1\s+stloc 0\s+stloc 1/);
    });

    it('Var de texto, vetor ou objeto sem valor inicial começa com null a cada execução', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var t: texto', 'var v: inteiro[]']);
        expect(resultado).toContain('.locals init (string V_0, class [mscorlib]System.Collections.Generic.List`1<int32> V_1)');
        expect(resultado).toMatch(/ldnull\s+stloc 0\s+ldnull\s+stloc 1/);
    });

    it('Var sem valor inicial e sem tipo falha com a linha da declaração', async () => {
        const compilador = new CompiladorDotnet();
        await expect(compilador.compilar(['escreva(1)', 'var x'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Variável 'x' declarada sem valor inicial requer tipo explícito nesta fase do compilador.",
        });
    });

    it('Var sombreada em bloco ganha um local próprio e todos entram no .locals', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var x = 1',
            'se (verdadeiro) { var x = "a"',
            ' escreva(x) }',
            'escreva(x)',
        ]);

        expect(resultado).toContain('.locals init (int32 V_0, string V_1)');
        expect(resultado).toMatch(
            /stloc 1\s+ldloc 1\s+call string 'texto_ou_nulo'\(string\)\s+call void \[mscorlib\]System\.Console::WriteLine\(string\)/
        );
        expect(resultado).toMatch(/ldloc 0\s+call void \[mscorlib\]System\.Console::WriteLine\(int32\)/);
    });

    it('Var de bloco não fica visível depois do bloco', async () => {
        const compilador = new CompiladorDotnet();
        await expect(
            compilador.compilar(['escolha (1) { caso 1: var z = 3 }', 'escreva(z)'])
        ).rejects.toMatchObject({ name: 'ErroCompilador', linha: 2, message: "Variável 'z' não declarada." });
    });

    it('Var de topo usada em função vira campo estático', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var x = 1',
            'var y = 2',
            'funcao f(): inteiro { retorna x }',
            'escreva(y)',
        ]);

        expect(resultado).toContain(".field public static int32 'global_x'");
        expect(resultado).toContain("stsfld int32 'global_x'");
        expect(resultado).toContain("ldsfld int32 'global_x'");
        expect(resultado).not.toContain("'global_y'");
        expect(resultado).toContain('.locals init (int32 V_0)');
    });

    it('Redeclaração de var de topo usada em função reaproveita o campo estático', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var x = 1',
            'funcao f(): inteiro { retorna x }',
            'escreva(f())',
            'var x = 2',
            'var x: inteiro',
        ]);

        // A redeclaração sem valor deixa a variável nula: zera o campo e desliga a presença.
        expect(resultado.match(/\.field/g)).toHaveLength(2);
        expect(resultado).toContain(".field public static bool 'global_x_presente'");
        expect(resultado).toMatch(
            /ldc\.i4 2\s+ldc\.i4\.1\s+stsfld bool 'global_x_presente'\s+stsfld int32 'global_x'\s+ldc\.i4\.0\s+stsfld int32 'global_x'\s+ldc\.i4\.0\s+stsfld bool 'global_x_presente'/
        );
    });

    it('Redeclaração de var de topo com chave ausente reaproveita o campo de presença', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var d = { "a": 1 }',
            'var x = 1',
            'funcao f() { escreva(x) }',
            'var x = d["b"]',
        ]);

        expect(resultado.match(/\.field public static bool 'global_x_presente'/g)).toHaveLength(1);
        expect(resultado).toMatch(/\.entrypoint[\s\S]*?ldc\.i4\.1\s+stsfld bool 'global_x_presente'/);
    });

    it('Redeclaração de var de topo usada em função com outro tipo falha na compilação com a linha', async () => {
        await expect(
            new CompiladorDotnet().compilar(['var x = 1', 'funcao f(): inteiro { retorna x }', 'var x = "a"'])
        ).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 3,
            message:
                "Variável 'x' é usada em funções ou métodos e não pode ser redeclarada com outro tipo ('texto'; era 'inteiro') nesta fase do compilador.",
        });
    });

    it('Tipos real, decimal e real[] compilam como numero', async () => {
        const resultado = await new CompiladorDotnet().compilar([
            'var x: real = 1',
            'var y: decimal = 2.5',
            'var v: real[] = [1.5]',
            'escreva(real(3))',
        ]);

        expect(resultado).toContain('.locals init (float64 V_0, float64 V_1, class [mscorlib]System.Collections.Generic.List`1<float64> V_2)');
        // O parser marca como `real` os literais que vão para um destino `real`.
        expect(resultado).toMatch(/ldc\.r8 1\.0\s+stloc 0/);
        expect(resultado).toContain('ldc.r8 3.0');
    });

    it('Var de bloco com o nome de uma variável usada em função continua local', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'se (verdadeiro) { var x = 1 }',
            'funcao f(x: inteiro): inteiro { retorna x }',
        ]);

        expect(resultado).not.toContain('.field');
        expect(resultado).toContain('.locals init (int32 V_0)');
    });

    it('Declaração múltipla de var e const vira uma declaração por nome, na ordem', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar([
            'var a, b = 1, "b"',
            'const c, d: numero = 2, 3',
            'var g, h = 4, 5',
            'funcao f(): inteiro { retorna g }',
        ]);

        expect(resultado).toContain('.locals init (int32 V_0, string V_1, float64 V_2, float64 V_3, int32 V_4)');
        expect(resultado).toMatch(
            /ldc\.i4 1\s+stloc 0\s+ldstr "b"\s+stloc 1\s+ldc\.i4 2\s+conv\.r8\s+stloc 2\s+ldc\.i4 3\s+conv\.r8\s+stloc 3\s+ldc\.i4 4\s+stsfld int32 'global_g'\s+ldc\.i4 5\s+stloc 4\s+ret/
        );
        expect(resultado).not.toContain("'global_h'");
    });

    it('Declaração múltipla de const não admite atribuição a nenhum dos nomes', async () => {
        await expect(new CompiladorDotnet().compilar(['const c, d = 1, 2', 'd = 3'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: "Constante 'd' não pode receber novos valores.",
        });
    });

    it('Leitura de variável em escreva', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['var x = 10', 'escreva(x)']);
        expect(resultado).toContain('stloc 0');
        expect(resultado).toContain('ldloc 0');
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });
});
