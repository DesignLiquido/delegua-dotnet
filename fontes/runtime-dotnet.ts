import { execFileSync } from 'child_process';

/**
 * Escolha do runtime `Microsoft.NETCore.App` em que o executável gerado roda, a partir da
 * saída de `dotnet --list-runtimes`.
 *
 * Regras:
 * - sem linha pedida, vale o runtime mais novo instalado; com uma linha (por exemplo `8.0`
 *   ou `8`, da variável `RUNTIME_DOTNET`), o mais novo dessa linha;
 * - as versões são comparadas número a número (`10.0.1` vem depois de `9.0.20`);
 * - uma prévia (`10.0.0-preview.7...`, `10.0.0-rc.1...`) vem antes da versão estável de mesmo
 *   número; com `preferirEstavel` (o padrão), as prévias só são escolhidas quando não há
 *   nenhuma versão estável entre as candidatas, para não fixar o programa numa prévia só porque
 *   ela é mais nova que a última estável instalada.
 */
export type EscolhaRuntimeDotnet =
    | { situacao: 'encontrado'; versao: string; tfm: string }
    | { situacao: 'dotnetAusente' }
    | { situacao: 'semRuntime' }
    | { situacao: 'linhaInexistente'; linha: string; instalados: string[] };

const VERSAO_RUNTIME = /^(\d+)\.(\d+)\.(\d+)(?:-(\S+))?$/;

/** As versões de `Microsoft.NETCore.App` listadas por `dotnet --list-runtimes`, na ordem da saída. */
export function listarRuntimesNetCore(saida: string): string[] {
    return [...saida.matchAll(/^Microsoft\.NETCore\.App (\S+)/gm)]
        .map((linha) => linha[1])
        .filter((versao) => VERSAO_RUNTIME.test(versao));
}

function ehPrevia(versao: string): boolean {
    return versao.includes('-');
}

// Compara os identificadores de prévia como no versionamento semântico: os numéricos por
// valor, os demais como texto, e o mais curto antes quando um é prefixo do outro.
function compararPrevias(a: string, b: string): number {
    const [pa, pb] = [a.split('.'), b.split('.')];
    for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
        const [numericoA, numericoB] = [/^\d+$/.test(pa[i]), /^\d+$/.test(pb[i])];
        if (numericoA && numericoB) {
            const diferenca = Number(pa[i]) - Number(pb[i]);
            if (diferenca !== 0) return diferenca;
        } else if (numericoA !== numericoB) {
            return numericoA ? -1 : 1;
        } else if (pa[i] !== pb[i]) {
            return pa[i] < pb[i] ? -1 : 1;
        }
    }
    return pa.length - pb.length;
}

/** Compara `maior.menor.patch` numericamente; com o mesmo número, a prévia vem antes da estável. */
export function compararVersoesRuntime(a: string, b: string): number {
    const [ma, mb] = [VERSAO_RUNTIME.exec(a), VERSAO_RUNTIME.exec(b)];
    for (let i = 1; i <= 3; i++) {
        const diferenca = Number(ma[i]) - Number(mb[i]);
        if (diferenca !== 0) return diferenca;
    }
    if (ma[4] === undefined || mb[4] === undefined) {
        return Number(ma[4] === undefined) - Number(mb[4] === undefined);
    }
    return compararPrevias(ma[4], mb[4]);
}

/** O `tfm` da versão: `net8.0` do .NET 5 em diante, `netcoreapp3.1` antes. */
export function tfmDaVersao(versao: string): string {
    const [maior, menor] = versao.split('.');
    return `${Number(maior) >= 5 ? 'net' : 'netcoreapp'}${maior}.${menor}`;
}

/**
 * Escolhe o runtime. `saida` é a saída de `dotnet --list-runtimes`, ou `null` quando o
 * `dotnet` não pôde ser executado; `linha` é a linha pedida (vazia ou ausente: qualquer uma).
 */
export function escolherRuntimeDotnet(
    saida: string | null,
    linha?: string,
    preferirEstavel = true
): EscolhaRuntimeDotnet {
    if (saida === null) {
        return { situacao: 'dotnetAusente' };
    }
    const instalados = listarRuntimesNetCore(saida);
    if (instalados.length === 0) {
        return { situacao: 'semRuntime' };
    }
    const linhaPedida = linha ? linha.trim() : '';
    let candidatas = linhaPedida
        ? instalados.filter((versao) => versao === linhaPedida || versao.startsWith(`${linhaPedida}.`))
        : instalados;
    if (candidatas.length === 0) {
        return { situacao: 'linhaInexistente', linha: linhaPedida, instalados };
    }
    if (preferirEstavel && candidatas.some((versao) => !ehPrevia(versao))) {
        candidatas = candidatas.filter((versao) => !ehPrevia(versao));
    }
    const versao = [...candidatas].sort(compararVersoesRuntime).pop();
    return { situacao: 'encontrado', versao, tfm: tfmDaVersao(versao) };
}

/** A mensagem, em português, de uma escolha que não achou runtime. */
export function mensagemRuntimeNaoEncontrado(escolha: EscolhaRuntimeDotnet): string {
    if (escolha.situacao === 'encontrado') {
        return '';
    }
    switch (escolha.situacao) {
        case 'dotnetAusente':
            return (
                'Não foi possível executar "dotnet --list-runtimes": o .NET não está instalado ' +
                'ou o comando "dotnet" não está no PATH.'
            );
        case 'semRuntime':
            return 'Nenhum runtime Microsoft.NETCore.App foi encontrado em "dotnet --list-runtimes".';
        case 'linhaInexistente':
            return (
                `Nenhum runtime Microsoft.NETCore.App ${escolha.linha} encontrado (variável RUNTIME_DOTNET). ` +
                `Instalados: ${escolha.instalados.join(', ')}.`
            );
    }
}

/** A saída de `dotnet --list-runtimes`, ou `null` se o comando não puder ser executado. */
export function lerRuntimesInstalados(): string | null {
    try {
        return execFileSync('dotnet', ['--list-runtimes'], { encoding: 'utf8', stdio: 'pipe', timeout: 10000 });
    } catch {
        return null;
    }
}
