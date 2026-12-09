#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync, spawnSync } from 'child_process';

import { CompiladorDotnet } from './compilador-dotnet';
import { ErroCompilador } from './erros/erro-compilador';
import { localizarIlasm } from './localizar-ilasm';
import { criarProgramaCli, ErroOpcoesCli, lerDadosPacote, planejarCli, PlanoCli } from './opcoes-cli';
import { escolherRuntimeDotnet, lerRuntimesInstalados, mensagemRuntimeNaoEncontrado } from './runtime-dotnet';

function avisarSemMontagem(motivo: string[]) {
    console.log('');
    for (const linha of motivo) {
        console.log(linha);
    }
    console.log('O arquivo .il foi gerado, mas não foi montado em um executável.');
}

function falhar(mensagem: string): never {
    console.error(`erro: ${mensagem}`);
    process.exit(1);
}

function obterPlano(): PlanoCli {
    const pacote = lerDadosPacote();
    const programa = criarProgramaCli(pacote.versao, pacote.descricao);
    programa.parse(process.argv);
    try {
        return planejarCli(programa.args[0], programa.opts());
    } catch (erro) {
        if (erro instanceof ErroOpcoesCli) {
            console.error(`erro: ${erro.message}`);
            console.error(`Uso: ${programa.name()} ${programa.usage()} (use --help para ver as opções)`);
            process.exit(1);
        }
        throw erro;
    }
}

async function principal() {
    const plano = obterPlano();
    const { arquivoEntrada, caminhoIl, caminhoExe, caminhoRuntimeConfig } = plano;

    if (!fs.existsSync(arquivoEntrada) || !fs.statSync(arquivoEntrada).isFile()) {
        falhar(`arquivo de entrada não encontrado: ${arquivoEntrada}`);
    }

    const conteudo = fs.readFileSync(arquivoEntrada, 'utf-8');
    const codigo = conteudo.split('\n');

    const compilador = new CompiladorDotnet();

    try {
        console.log('Gerando CIL...');
        const cil = await compilador.compilar(codigo);
        fs.mkdirSync(plano.diretorioSaida, { recursive: true });
        fs.writeFileSync(caminhoIl, cil);
        console.log(`CIL gerado: ${caminhoIl}`);

        if (!plano.montar) {
            return;
        }

        const ilasm = localizarIlasm();
        if (ilasm.origem === 'variavelInvalida' || ilasm.origem === 'ausente') {
            avisarSemMontagem(
                ilasm.origem === 'variavelInvalida'
                    ? [
                          `Aviso: a variável ILASM aponta para "${ilasm.caminho}", que não é um arquivo.`,
                          'Corrija o caminho ou remova a variável para procurar o ilasm no PATH.',
                      ]
                    : [
                          'Aviso: o montador "ilasm" não foi encontrado: a variável ILASM não está definida',
                          'e não há ilasm no PATH.',
                          '',
                          'Para obter o ilasm do .NET moderno, baixe o pacote NuGet',
                          '"runtime.<rid>.Microsoft.NETCore.ILAsm" (por exemplo, runtime.win-x64 ou runtime.linux-x64)',
                          'e aponte a variável ILASM para o arquivo runtimes/<rid>/native/ilasm (ilasm.exe no Windows),',
                          'ou acrescente esse diretório ao PATH. No Windows, o ilasm do .NET Framework também serve.',
                      ]
            );
            if (plano.executar) {
                falhar('sem o montador, o programa não pode ser executado (--executar).');
            }
            return;
        }

        console.log(`Montando executável com ${ilasm.caminho}...`);
        try {
            // Opções com `-`: o `ilasm` do Linux não aceita a forma com `/`.
            execFileSync(ilasm.caminho, [caminhoIl, '-exe', `-output=${caminhoExe}`], { stdio: 'inherit' });
        } catch (erro: any) {
            const codigoSaida = typeof erro.status === 'number' ? ` (código ${erro.status})` : '';
            falhar(`o montador falhou ao montar ${caminhoIl}${codigoSaida}.`);
        }

        // .NET moderno (Core/5+) precisa de um .runtimeconfig.json ao lado do
        // executável para saber qual versão do runtime carregar; `ilasm` não gera isso.
        // Vale o runtime mais novo instalado, ou o mais novo da linha de `RUNTIME_DOTNET`.
        const runtime = escolherRuntimeDotnet(lerRuntimesInstalados(), process.env.RUNTIME_DOTNET);
        if (runtime.situacao !== 'encontrado') {
            console.error(`erro: ${mensagemRuntimeNaoEncontrado(runtime)}`);
            console.error(`O executável ${caminhoExe} foi montado, mas o ${path.basename(caminhoRuntimeConfig)} não foi gerado.`);
            process.exit(1);
        }
        fs.writeFileSync(
            caminhoRuntimeConfig,
            JSON.stringify(
                {
                    runtimeOptions: {
                        tfm: runtime.tfm,
                        framework: { name: 'Microsoft.NETCore.App', version: runtime.versao },
                    },
                },
                null,
                2
            )
        );

        console.log(`Executável gerado: ${caminhoExe}`);
        if (!plano.executar) {
            console.log(`Para executar: dotnet ${path.relative('.', caminhoExe)}`);
            return;
        }

        console.log(`Executando: dotnet ${path.relative('.', caminhoExe)}`);
        console.log('');
        const execucao = spawnSync('dotnet', [caminhoExe], { stdio: 'inherit' });
        if (execucao.error) {
            falhar(`não foi possível executar o programa com dotnet: ${execucao.error.message}`);
        }
        // Terminado por sinal, o programa não tem código de saída.
        process.exit(execucao.status === null ? 1 : execucao.status);
    } catch (erro: any) {
        if (erro instanceof ErroCompilador) {
            const local = erro.linha === undefined ? '' : `linha ${erro.linha}: `;
            console.error(`erro: ${local}${erro.message}`);
        } else {
            console.error('Erro interno durante compilação:');
            console.error(erro.message || erro);
        }
        process.exit(1);
    }
}

principal();
