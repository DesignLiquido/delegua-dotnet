/// <reference types="jest" />
import * as path from 'path';

import { criarProgramaCli, ErroOpcoesCli, lerDadosPacote, OpcoesCli, planejarCli } from '../fontes/opcoes-cli';

interface ResultadoCli {
    arquivo?: string;
    opcoes?: OpcoesCli;
    saida: string;
    erro: string;
    codigo?: number;
}

// Interpreta os argumentos como a CLI, sem encerrar o processo.
function interpretar(...argumentos: string[]): ResultadoCli {
    const resultado: ResultadoCli = { saida: '', erro: '' };
    const programa = criarProgramaCli('1.2.3', 'Descrição de teste.')
        .exitOverride()
        .configureOutput({
            writeOut: (texto) => (resultado.saida += texto),
            writeErr: (texto) => (resultado.erro += texto),
        });
    try {
        programa.parse(['node', 'ilc.js', ...argumentos]);
        resultado.arquivo = programa.args[0];
        resultado.opcoes = programa.opts();
    } catch (erro: any) {
        resultado.codigo = erro.exitCode;
    }
    return resultado;
}

describe('Opções da CLI', () => {
    it('Sem opções, grava ao lado da entrada, monta e não executa', () => {
        const { arquivo, opcoes } = interpretar(path.join('exemplos', 'ola.delegua'));
        expect(opcoes).toEqual({});
        expect(planejarCli(arquivo, opcoes)).toEqual({
            arquivoEntrada: path.join('exemplos', 'ola.delegua'),
            diretorioSaida: 'exemplos',
            caminhoIl: path.join('exemplos', 'ola.il'),
            caminhoExe: path.join('exemplos', 'ola.exe'),
            caminhoRuntimeConfig: path.join('exemplos', 'ola.runtimeconfig.json'),
            montar: true,
            executar: false,
        });
    });

    it('Sem diretório na entrada, grava no diretório atual', () => {
        expect(planejarCli('ola.delegua', {})).toMatchObject({ diretorioSaida: '.', caminhoIl: 'ola.il' });
    });

    it('Grava no diretório de --saida, com o nome base da entrada', () => {
        for (const argumentos of [['-s', 'saida'], ['--saida', 'saida'], ['--saida=saida']]) {
            const { arquivo, opcoes } = interpretar(path.join('exemplos', 'ola.delegua'), ...argumentos);
            expect(opcoes).toEqual({ saida: 'saida' });
            expect(planejarCli(arquivo, opcoes)).toMatchObject({
                diretorioSaida: 'saida',
                caminhoIl: path.join('saida', 'ola.il'),
                caminhoExe: path.join('saida', 'ola.exe'),
                caminhoRuntimeConfig: path.join('saida', 'ola.runtimeconfig.json'),
            });
        }
    });

    it('Aceita as opções antes do arquivo', () => {
        const { arquivo, opcoes } = interpretar('-e', '-s', 'bin', 'ola.delegua');
        expect(arquivo).toBe('ola.delegua');
        expect(planejarCli(arquivo, opcoes)).toMatchObject({ montar: true, executar: true, diretorioSaida: 'bin' });
    });

    it('Com --somente-il, não monta', () => {
        const { arquivo, opcoes } = interpretar('ola.delegua', '--somente-il');
        expect(planejarCli(arquivo, opcoes)).toMatchObject({ montar: false, executar: false });
    });

    it('Com --executar, monta e executa', () => {
        for (const opcao of ['-e', '--executar']) {
            const { arquivo, opcoes } = interpretar('ola.delegua', opcao);
            expect(planejarCli(arquivo, opcoes)).toMatchObject({ montar: true, executar: true });
        }
    });

    it('Recusa --somente-il com --executar', () => {
        const { arquivo, opcoes } = interpretar('ola.delegua', '--somente-il', '-e');
        expect(() => planejarCli(arquivo, opcoes)).toThrow(
            new ErroOpcoesCli('as opções --somente-il e --executar não podem ser usadas juntas.')
        );
    });

    it('Recusa a falta do arquivo de entrada', () => {
        const { arquivo, opcoes } = interpretar('--somente-il');
        expect(() => planejarCli(arquivo, opcoes)).toThrow('informe o arquivo .delegua a compilar.');
    });

    it('Recusa o diretório de saída vazio', () => {
        expect(() => planejarCli('ola.delegua', { saida: ' ' })).toThrow('o diretório de --saida não pode ser vazio.');
    });

    it('Recusa --saida sem diretório, com a mensagem em português', () => {
        const resultado = interpretar('ola.delegua', '--saida');
        expect(resultado.codigo).toBe(1);
        expect(resultado.erro).toContain("erro: falta o argumento da opção '-s, --saida <diretório>'");
    });

    it('Recusa opção desconhecida, com a mensagem em português', () => {
        const resultado = interpretar('ola.delegua', '--sai', 'x');
        expect(resultado.codigo).toBe(1);
        expect(resultado.erro).toContain("erro: opção desconhecida '--sai'");
        expect(resultado.erro).toContain('(use --help para ver as opções)');
    });

    it('Mostra a ajuda em português com as opções', () => {
        const resultado = interpretar('--help');
        expect(resultado.codigo).toBe(0);
        expect(resultado.saida).toMatch(/^Uso: delegua-dotnet \[opções\] <arquivo\.delegua>/);
        expect(resultado.saida).toContain('Descrição de teste.');
        for (const trecho of [
            'Argumentos:',
            'Opções:',
            '-s, --saida <diretório>',
            '--somente-il',
            '-e, --executar',
            '-V, --version',
            '-h, --help',
        ]) {
            expect(resultado.saida).toContain(trecho);
        }
    });

    it('Mostra a versão', () => {
        const resultado = interpretar('--version');
        expect(resultado.codigo).toBe(0);
        expect(resultado.saida.trim()).toBe('1.2.3');
    });

    it('Lê versão e descrição do package.json da raiz quando roda das fontes', () => {
        const pacote = require('../package.json');
        expect(lerDadosPacote(path.join(__dirname, '..', 'fontes'))).toEqual({
            versao: pacote.version,
            descricao: pacote.description,
        });
    });
});
