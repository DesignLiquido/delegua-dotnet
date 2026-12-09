#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';

import { CompiladorDotnet } from './compilador-dotnet';
import { ErroCompilador } from './erros/erro-compilador';
import { localizarIlasm } from './localizar-ilasm';
import { escolherRuntimeDotnet, lerRuntimesInstalados, mensagemRuntimeNaoEncontrado } from './runtime-dotnet';

function avisarSemMontagem(motivo: string[]) {
    console.log('');
    for (const linha of motivo) {
        console.log(linha);
    }
    console.log('O arquivo .il foi gerado, mas não foi montado em um executável.');
}

async function principal() {
    const args = process.argv.slice(2);
    const arquivoEntrada = args[0];

    if (!arquivoEntrada || !fs.existsSync(arquivoEntrada)) {
        console.log('Uso: npx @designliquido/delegua-dotnet <arquivo.delegua>');
        process.exit(1);
    }

    const conteudo = fs.readFileSync(arquivoEntrada, 'utf-8');
    const codigo = conteudo.split('\n');
    const nomeBase = path.basename(arquivoEntrada, path.extname(arquivoEntrada));
    const diretorioSaida = path.dirname(arquivoEntrada);
    const caminhoIl = path.join(diretorioSaida, `${nomeBase}.il`);
    const caminhoExe = path.join(diretorioSaida, `${nomeBase}.exe`);
    const caminhoRuntimeConfig = path.join(diretorioSaida, `${nomeBase}.runtimeconfig.json`);

    const compilador = new CompiladorDotnet();

    try {
        console.log('Gerando CIL...');
        const cil = await compilador.compilar(codigo);
        fs.writeFileSync(caminhoIl, cil);
        console.log(`CIL gerado: ${caminhoIl}`);

        const ilasm = localizarIlasm();
        if (ilasm.origem === 'variavelInvalida') {
            avisarSemMontagem([
                `Aviso: a variável ILASM aponta para "${ilasm.caminho}", que não é um arquivo.`,
                'Corrija o caminho ou remova a variável para procurar o ilasm no PATH.',
            ]);
            return;
        }
        if (ilasm.origem === 'ausente') {
            avisarSemMontagem([
                'Aviso: o montador "ilasm" não foi encontrado: a variável ILASM não está definida',
                'e não há ilasm no PATH.',
                '',
                'Para obter o ilasm do .NET moderno, baixe o pacote NuGet',
                '"runtime.<rid>.Microsoft.NETCore.ILAsm" (por exemplo, runtime.win-x64 ou runtime.linux-x64)',
                'e aponte a variável ILASM para o arquivo runtimes/<rid>/native/ilasm (ilasm.exe no Windows),',
                'ou acrescente esse diretório ao PATH. No Windows, o ilasm do .NET Framework também serve.',
            ]);
            return;
        }

        console.log(`Montando executável com ${ilasm.caminho}...`);
        // Opções com `-`: o `ilasm` do Linux não aceita a forma com `/`.
        execFileSync(ilasm.caminho, [caminhoIl, '-exe', `-output=${caminhoExe}`], { stdio: 'inherit' });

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
        console.log(`Para executar: dotnet ${path.relative('.', caminhoExe)}`);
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
