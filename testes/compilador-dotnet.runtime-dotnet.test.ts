/// <reference types="jest" />
import {
    compararVersoesRuntime,
    escolherRuntimeDotnet,
    listarRuntimesNetCore,
    mensagemRuntimeNaoEncontrado,
    tfmDaVersao,
} from '../fontes/runtime-dotnet';

function saidaComRuntimes(...versoes: string[]): string {
    return [
        'Microsoft.AspNetCore.App 99.0.0 [C:\\Program Files\\dotnet\\shared\\Microsoft.AspNetCore.App]',
        ...versoes.map((versao) => `Microsoft.NETCore.App ${versao} [C:\\Program Files\\dotnet\\shared\\Microsoft.NETCore.App]`),
        'Microsoft.WindowsDesktop.App 98.0.0 [C:\\Program Files\\dotnet\\shared\\Microsoft.WindowsDesktop.App]',
    ].join('\r\n');
}

describe('Escolha do runtime .NET', () => {
    it('Lista só as versões de Microsoft.NETCore.App, sem o \\r do fim de linha', () => {
        expect(listarRuntimesNetCore(saidaComRuntimes('3.1.32', '8.0.19'))).toEqual(['3.1.32', '8.0.19']);
    });

    it('Escolhe o mais novo comparando as versões numericamente, fora de ordem', () => {
        const saida = saidaComRuntimes('9.0.20', '10.0.2', '3.1.32', '10.0.12', '8.0.31', '10.0.9');
        expect(escolherRuntimeDotnet(saida)).toEqual({ situacao: 'encontrado', versao: '10.0.12', tfm: 'net10.0' });
    });

    it('Não escolhe o primeiro da lista, que é o mais antigo', () => {
        const saida = saidaComRuntimes('3.1.32', '7.0.20', '8.0.19', '9.0.20');
        expect(escolherRuntimeDotnet(saida)).toMatchObject({ versao: '9.0.20', tfm: 'net9.0' });
    });

    it('Prefere a versão estável à prévia, mesmo mais nova', () => {
        const saida = saidaComRuntimes('11.0.0-preview.3.26170.1', '10.0.12', '11.0.0-rc.1.26420.5');
        expect(escolherRuntimeDotnet(saida)).toMatchObject({ versao: '10.0.12' });
    });

    it('Usa a prévia mais nova quando não há versão estável', () => {
        const saida = saidaComRuntimes('11.0.0-preview.10.1', '11.0.0-preview.3.26170.1', '11.0.0-rc.1.26420.5');
        expect(escolherRuntimeDotnet(saida)).toEqual({
            situacao: 'encontrado',
            versao: '11.0.0-rc.1.26420.5',
            tfm: 'net11.0',
        });
    });

    it('Sem preferir as estáveis, a prévia mais nova ganha, mas perde para a estável de mesmo número', () => {
        expect(escolherRuntimeDotnet(saidaComRuntimes('10.0.12', '11.0.0-rc.1.1'), undefined, false)).toMatchObject({
            versao: '11.0.0-rc.1.1',
        });
        expect(escolherRuntimeDotnet(saidaComRuntimes('11.0.0', '11.0.0-rc.1.1'), undefined, false)).toMatchObject({
            versao: '11.0.0',
        });
    });

    it('Compara as prévias pelos identificadores, os numéricos por valor', () => {
        expect(compararVersoesRuntime('10.0.0-preview.10', '10.0.0-preview.9')).toBeGreaterThan(0);
        expect(compararVersoesRuntime('10.0.0-preview.7', '10.0.0-rc.1')).toBeLessThan(0);
        expect(compararVersoesRuntime('10.0.0-rc.1', '10.0.0')).toBeLessThan(0);
        expect(compararVersoesRuntime('8.0.9', '8.0.10')).toBeLessThan(0);
    });

    it('Com RUNTIME_DOTNET, escolhe o mais novo da linha pedida', () => {
        const saida = saidaComRuntimes('8.0.31', '8.0.19', '80.0.1', '9.0.20', '8.1.2');
        expect(escolherRuntimeDotnet(saida, '8.0')).toEqual({ situacao: 'encontrado', versao: '8.0.31', tfm: 'net8.0' });
        expect(escolherRuntimeDotnet(saida, '8')).toMatchObject({ versao: '8.1.2', tfm: 'net8.1' });
        expect(escolherRuntimeDotnet(saida, '8.0.19')).toMatchObject({ versao: '8.0.19' });
    });

    it('Trata a linha pedida vazia como nenhuma', () => {
        expect(escolherRuntimeDotnet(saidaComRuntimes('8.0.31', '9.0.20'), '')).toMatchObject({ versao: '9.0.20' });
    });

    it('Informa a linha pedida inexistente com os runtimes instalados', () => {
        const escolha = escolherRuntimeDotnet(saidaComRuntimes('8.0.31', '9.0.20'), '7.0');
        expect(escolha).toEqual({
            situacao: 'linhaInexistente',
            linha: '7.0',
            instalados: ['8.0.31', '9.0.20'],
        });
        expect(mensagemRuntimeNaoEncontrado(escolha)).toBe(
            'Nenhum runtime Microsoft.NETCore.App 7.0 encontrado (variável RUNTIME_DOTNET). Instalados: 8.0.31, 9.0.20.'
        );
    });

    it('Informa a saída sem runtime Microsoft.NETCore.App', () => {
        for (const saida of ['', 'Microsoft.AspNetCore.App 8.0.31 [C:\\dotnet]\n']) {
            const escolha = escolherRuntimeDotnet(saida);
            expect(escolha).toEqual({ situacao: 'semRuntime' });
            expect(mensagemRuntimeNaoEncontrado(escolha)).toBe(
                'Nenhum runtime Microsoft.NETCore.App foi encontrado em "dotnet --list-runtimes".'
            );
        }
    });

    it('Informa o dotnet ausente', () => {
        const escolha = escolherRuntimeDotnet(null, '8.0');
        expect(escolha).toEqual({ situacao: 'dotnetAusente' });
        expect(mensagemRuntimeNaoEncontrado(escolha)).toMatch(/^Não foi possível executar "dotnet --list-runtimes"/);
    });

    it('Usa netcoreapp no tfm antes do .NET 5', () => {
        expect(tfmDaVersao('3.1.32')).toBe('netcoreapp3.1');
        expect(tfmDaVersao('5.0.17')).toBe('net5.0');
        expect(escolherRuntimeDotnet(saidaComRuntimes('3.1.32'))).toMatchObject({ tfm: 'netcoreapp3.1' });
    });
});
