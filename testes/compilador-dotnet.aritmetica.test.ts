/// <reference types="jest" />
import { CompiladorDotnet } from '../fontes/compilador-dotnet';
import { ErroCompilador } from '../fontes/erros/erro-compilador';

describe('CompiladorDotnet - Aritmética', () => {
    it('Soma de inteiros permanece inteira', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva(1 + 2)']);
        expect(resultado).toContain('ldc.i4 1');
        expect(resultado).toContain('ldc.i4 2');
        expect(resultado).toContain('add');
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Mistura de inteiro e numero promove para float64', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva(1 + 2.5)']);
        expect(resultado).toContain('ldc.i4 1');
        expect(resultado).toContain('conv.r8');
        expect(resultado).toContain('ldc.r8 2.5');
        expect(resultado).toContain('add');
        expect(resultado).toContain('box float64');
    });

    it('Divisão sempre produz numero, mesmo entre inteiros', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva(5 / 2)']);
        expect(resultado).toContain('conv.r8');
        expect(resultado).toContain('div');
        expect(resultado).toContain('box float64');
    });

    it('Expressão com agrupamento', async () => {
        const compilador = new CompiladorDotnet();
        const resultado = await compilador.compilar(['escreva((1 + 2) * 3)']);
        expect(resultado).toContain('add');
        expect(resultado).toContain('mul');
    });

    it('Resto entre inteiros usa rem e permanece inteiro', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva(7 % 3)']);
        expect(resultado).toContain('rem');
        expect(resultado).not.toContain('conv.r8');
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Resto com numero promove para float64', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva(7.5 % 2)']);
        expect(resultado).toContain('conv.r8');
        expect(resultado).toContain('rem');
        expect(resultado).toContain('box float64');
    });

    it('Potência usa Math.Pow e sempre produz numero', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var p = 2 ** 3', 'var v = [1, 2]', 'v[0] = 2 \\ 1']);
        expect(resultado).toContain('call float64 [mscorlib]System.Math::Pow(float64, float64)');
        expect(resultado).toContain('.locals init (float64 V_0');
    });

    it('Potência não pode ser usada como índice de vetor', async () => {
        await expect(new CompiladorDotnet().compilar(['var v = [1, 2]', 'escreva(v[2 ** 0])'])).rejects.toMatchObject({
            name: 'ErroCompilador',
            linha: 2,
            message: 'Índice de vetor deve ser inteiro nesta fase do compilador.',
        });
    });

    it('Divisão inteira entre inteiros arredonda para baixo sem passar por float64', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva(-7 \\ 2)']);
        expect(resultado).toContain('div');
        expect(resultado).toContain('rem');
        expect(resultado).toContain('xor');
        expect(resultado).toMatch(/bge IL_\d{4}/);
        expect(resultado).not.toContain('conv.r8');
        expect(resultado).toContain('call void [mscorlib]System.Console::WriteLine(int32)');
    });

    it('Divisão inteira com numero usa Math.Floor', async () => {
        const resultado = await new CompiladorDotnet().compilar(['escreva(7.5 \\ 2)']);
        expect(resultado).toContain('div');
        expect(resultado).toContain('call float64 [mscorlib]System.Math::Floor(float64)');
        expect(resultado).toContain('box float64');
    });

    it.each(['%', '**', '\\'])('Operador %s com texto falha com a linha', async (operador) => {
        const erro = await new CompiladorDotnet()
            .compilar(['var a = 1', `escreva("a" ${operador} 2)`])
            .catch((e) => e);
        expect(erro).toBeInstanceOf(ErroCompilador);
        expect(erro.message).toBe(`Operador '${operador}' requer operandos numéricos, mas recebeu 'texto' e 'inteiro'.`);
        expect(erro.linha).toBe(2);
    });

    it('Literal com ponto decimal e parte fracionária zero é numero', async () => {
        const resultado = await new CompiladorDotnet().compilar(['var r = 7.0', 'var i = 7', 'var c = {"a": (2.00)}']);
        expect(resultado).toContain('.locals init (float64 V_0, int32 V_1');
        expect(resultado).toContain('ldc.r8 7.0');
        expect(resultado).toContain('ldc.r8 2.0');
        expect(resultado).toContain('Dictionary`2<string, float64>');
    });

    it('Literal com ponto decimal não serve de índice de vetor', async () => {
        const erro = await new CompiladorDotnet().compilar(['var v = [1, 2]', 'escreva(v[1.0])']).catch((e) => e);
        expect(erro).toBeInstanceOf(ErroCompilador);
        expect(erro.message).toBe('Índice de vetor deve ser inteiro nesta fase do compilador.');
        expect(erro.linha).toBe(2);
    });
});
