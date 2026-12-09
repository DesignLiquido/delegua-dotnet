/// <reference types="jest" />
import { AmbienteBuscaIlasm, localizarIlasm } from '../fontes/localizar-ilasm';

function criarAmbiente(
    plataforma: NodeJS.Platform,
    variaveis: { [nome: string]: string | undefined },
    arquivos: string[]
): AmbienteBuscaIlasm {
    return { plataforma, variaveis, ehArquivo: (caminho) => arquivos.includes(caminho) };
}

describe('Localização do ilasm', () => {
    it('Usa a variável ILASM quando aponta para um arquivo', () => {
        const ambiente = criarAmbiente(
            'linux',
            { ILASM: '/opt/ilasm/ilasm', PATH: '/usr/bin' },
            ['/opt/ilasm/ilasm', '/usr/bin/ilasm']
        );
        expect(localizarIlasm(ambiente)).toEqual({ origem: 'variavel', caminho: '/opt/ilasm/ilasm' });
    });

    it('Recusa a variável ILASM que não aponta para um arquivo, sem procurar no PATH', () => {
        const ambiente = criarAmbiente('linux', { ILASM: '/nao/existe/ilasm', PATH: '/usr/bin' }, ['/usr/bin/ilasm']);
        expect(localizarIlasm(ambiente)).toEqual({ origem: 'variavelInvalida', caminho: '/nao/existe/ilasm' });
    });

    it('Lê a variável ILASM sem distinguir maiúsculas no Windows', () => {
        const caminho = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\ilasm.exe';
        const ambiente = criarAmbiente('win32', { Ilasm: caminho }, [caminho]);
        expect(localizarIlasm(ambiente)).toEqual({ origem: 'variavel', caminho });
    });

    it('Ignora a variável ILASM vazia e procura no PATH', () => {
        const ambiente = criarAmbiente('linux', { ILASM: '', PATH: '/usr/bin' }, ['/usr/bin/ilasm']);
        expect(localizarIlasm(ambiente)).toEqual({ origem: 'path', caminho: '/usr/bin/ilasm' });
    });

    it('Acha o primeiro ilasm do PATH no Linux e no macOS', () => {
        for (const plataforma of ['linux', 'darwin'] as NodeJS.Platform[]) {
            const ambiente = criarAmbiente(
                plataforma,
                { PATH: '/usr/local/bin::/opt/ilasm:/usr/bin' },
                ['/opt/ilasm/ilasm', '/usr/bin/ilasm']
            );
            expect(localizarIlasm(ambiente)).toEqual({ origem: 'path', caminho: '/opt/ilasm/ilasm' });
        }
    });

    it('Acha o ilasm.exe do Path no Windows, com diretórios entre aspas', () => {
        const ambiente = criarAmbiente(
            'win32',
            { Path: 'C:\\Windows;"C:\\Program Files\\ilasm";C:\\outro' },
            ['C:\\Program Files\\ilasm\\ilasm.exe', 'C:\\outro\\ilasm.exe']
        );
        expect(localizarIlasm(ambiente)).toEqual({ origem: 'path', caminho: 'C:\\Program Files\\ilasm\\ilasm.exe' });
    });

    it('Não aceita no Windows um ilasm sem extensão', () => {
        const ambiente = criarAmbiente('win32', { PATH: 'C:\\ferramentas' }, ['C:\\ferramentas\\ilasm']);
        expect(localizarIlasm(ambiente)).toEqual({ origem: 'ausente' });
    });

    it('Informa a ausência sem a variável e sem ilasm no PATH', () => {
        const ambiente = criarAmbiente('linux', { PATH: '/usr/local/bin:/usr/bin' }, ['/usr/bin/dotnet']);
        expect(localizarIlasm(ambiente)).toEqual({ origem: 'ausente' });
    });

    it('Informa a ausência sem a variável e sem PATH', () => {
        expect(localizarIlasm(criarAmbiente('linux', {}, []))).toEqual({ origem: 'ausente' });
    });
});
