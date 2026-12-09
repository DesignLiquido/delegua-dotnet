import * as fs from 'fs';
import * as path from 'path';
import { Command, Help } from 'commander';

/** As opções da linha de comando, como o `commander` as devolve em `opts()`. */
export interface OpcoesCli {
    saida?: string;
    somenteIl?: boolean;
    executar?: boolean;
}

/** O que a CLI vai fazer, decidido a partir do arquivo de entrada e das opções. */
export interface PlanoCli {
    arquivoEntrada: string;
    diretorioSaida: string;
    caminhoIl: string;
    caminhoExe: string;
    caminhoRuntimeConfig: string;
    /** Falso com `--somente-il`: gera o `.il` sem procurar o montador. */
    montar: boolean;
    /** Com `--executar`: depois de montar, executa o programa com `dotnet`. */
    executar: boolean;
}

/** Uma combinação inválida de argumentos ou opções. */
export class ErroOpcoesCli extends Error {
    constructor(mensagem: string) {
        super(mensagem);
        this.name = 'ErroOpcoesCli';
    }
}

/**
 * Monta o plano de execução. Sem `--saida`, os arquivos gerados ficam ao lado da entrada;
 * com ela, no diretório indicado, com o mesmo nome base da entrada.
 */
export function planejarCli(arquivoEntrada: string | undefined, opcoes: OpcoesCli): PlanoCli {
    if (!arquivoEntrada) {
        throw new ErroOpcoesCli('informe o arquivo .delegua a compilar.');
    }
    if (opcoes.somenteIl && opcoes.executar) {
        throw new ErroOpcoesCli('as opções --somente-il e --executar não podem ser usadas juntas.');
    }
    if (opcoes.saida !== undefined && opcoes.saida.trim() === '') {
        throw new ErroOpcoesCli('o diretório de --saida não pode ser vazio.');
    }

    const nomeBase = path.basename(arquivoEntrada, path.extname(arquivoEntrada));
    const diretorioSaida = opcoes.saida === undefined ? path.dirname(arquivoEntrada) : opcoes.saida;
    return {
        arquivoEntrada,
        diretorioSaida,
        caminhoIl: path.join(diretorioSaida, `${nomeBase}.il`),
        caminhoExe: path.join(diretorioSaida, `${nomeBase}.exe`),
        caminhoRuntimeConfig: path.join(diretorioSaida, `${nomeBase}.runtimeconfig.json`),
        montar: !opcoes.somenteIl,
        executar: !!opcoes.executar,
    };
}

/** Os dados do `package.json`: ao lado do arquivo no pacote publicado (`dist/`), um nível acima nas fontes. */
export function lerDadosPacote(diretorio: string = __dirname): { versao: string; descricao: string } {
    for (const candidato of [path.join(diretorio, 'package.json'), path.join(diretorio, '..', 'package.json')]) {
        if (fs.existsSync(candidato)) {
            const pacote = JSON.parse(fs.readFileSync(candidato, 'utf-8'));
            return { versao: pacote.version, descricao: pacote.description };
        }
    }
    return { versao: 'desconhecida', descricao: '' };
}

const TRADUCOES_AJUDA: [RegExp, string][] = [
    [/^Usage:/m, 'Uso:'],
    [/^Arguments:/m, 'Argumentos:'],
    [/^Options:/m, 'Opções:'],
];

const TRADUCOES_ERROS: [RegExp, string][] = [
    [/^error: unknown option '(.*)'/, "erro: opção desconhecida '$1'"],
    [/^error: option '(.*)' argument missing/, "erro: falta o argumento da opção '$1'"],
    [/^error: too many arguments.*/, 'erro: argumentos demais; informe só o arquivo de entrada.'],
    [/\(Did you mean (.*)\?\)/, '(Você quis dizer $1?)'],
    [/^error: /, 'erro: '],
];

function traduzir(texto: string, traducoes: [RegExp, string][]): string {
    return traducoes.reduce((resultado, [padrao, substituto]) => resultado.replace(padrao, substituto), texto);
}

/** O programa do `commander` com o argumento e as opções da CLI, sem ação: quem chama lê `args` e `opts()`. */
export function criarProgramaCli(versao: string, descricao = ''): Command {
    const programa = new Command();
    programa
        .name('delegua-dotnet')
        .description(descricao)
        .usage('[opções] <arquivo.delegua>')
        .argument('[arquivo]', 'arquivo .delegua a compilar')
        .option(
            '-s, --saida <diretório>',
            'diretório onde gravar o .il, o .exe e o .runtimeconfig.json (padrão: o da entrada; criado se não existir)'
        )
        .option('--somente-il', 'gera só o .il, sem procurar o montador')
        .option('-e, --executar', 'depois de montar, executa o programa com dotnet e devolve o código de saída dele')
        .version(versao, '-V, --version', 'mostra a versão')
        .helpOption('-h, --help', 'mostra esta ajuda')
        .helpCommand(false)
        .showHelpAfterError('(use --help para ver as opções)')
        .configureHelp({
            formatHelp: (comando, ajuda) => traduzir(Help.prototype.formatHelp.call(ajuda, comando, ajuda), TRADUCOES_AJUDA),
        })
        .configureOutput({
            outputError: (texto, escrever) => escrever(traduzir(texto, TRADUCOES_ERROS)),
        });
    return programa;
}
