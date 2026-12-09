import * as fs from 'fs';
import * as path from 'path';

/**
 * Onde o montador foi procurado e o que se achou:
 * - `variavel`: a variável `ILASM` aponta para um arquivo;
 * - `variavelInvalida`: a variável `ILASM` está definida, mas não aponta para um arquivo;
 * - `path`: sem a variável, um `ilasm` foi achado num diretório do `PATH`;
 * - `ausente`: sem a variável e sem `ilasm` no `PATH`.
 */
export type LocalizacaoIlasm =
    | { origem: 'variavel'; caminho: string }
    | { origem: 'variavelInvalida'; caminho: string }
    | { origem: 'path'; caminho: string }
    | { origem: 'ausente' };

/** O que a busca consulta, separado do processo para ser testável. */
export interface AmbienteBuscaIlasm {
    variaveis: { [nome: string]: string | undefined };
    plataforma: NodeJS.Platform;
    ehArquivo: (caminho: string) => boolean;
}

function ehArquivoNoDisco(caminho: string): boolean {
    try {
        return fs.statSync(caminho).isFile();
    } catch {
        return false;
    }
}

export const AMBIENTE_DO_PROCESSO: AmbienteBuscaIlasm = {
    variaveis: process.env,
    plataforma: process.platform,
    ehArquivo: ehArquivoNoDisco,
};

// No Windows, os nomes de variáveis de ambiente não distinguem maiúsculas (`Path` e `PATH`).
function lerVariavel(ambiente: AmbienteBuscaIlasm, nome: string): string | undefined {
    if (ambiente.plataforma !== 'win32') {
        return ambiente.variaveis[nome];
    }
    const chave = Object.keys(ambiente.variaveis).find((chave) => chave.toUpperCase() === nome);
    return chave === undefined ? undefined : ambiente.variaveis[chave];
}

/**
 * Localiza o `ilasm`: a variável `ILASM`, se definida e não vazia (sem cair no `PATH` quando
 * ela não aponta para um arquivo), ou o primeiro `ilasm` (`ilasm.exe` no Windows) do `PATH`.
 */
export function localizarIlasm(ambiente: AmbienteBuscaIlasm = AMBIENTE_DO_PROCESSO): LocalizacaoIlasm {
    const variavel = lerVariavel(ambiente, 'ILASM');
    if (variavel) {
        return ambiente.ehArquivo(variavel)
            ? { origem: 'variavel', caminho: variavel }
            : { origem: 'variavelInvalida', caminho: variavel };
    }

    const windows = ambiente.plataforma === 'win32';
    const caminhos = windows ? path.win32 : path.posix;
    const nomeArquivo = windows ? 'ilasm.exe' : 'ilasm';
    const diretorios = (lerVariavel(ambiente, 'PATH') || '').split(caminhos.delimiter);
    for (const entrada of diretorios) {
        // No Windows, um diretório do `PATH` pode vir entre aspas.
        const diretorio = windows ? entrada.replace(/"/g, '') : entrada;
        if (!diretorio) {
            continue;
        }
        const candidato = caminhos.join(diretorio, nomeArquivo);
        if (ambiente.ehArquivo(candidato)) {
            return { origem: 'path', caminho: candidato };
        }
    }

    return { origem: 'ausente' };
}
