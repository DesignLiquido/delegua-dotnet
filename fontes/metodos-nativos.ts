import { AcessoMetodo, AcessoMetodoOuPropriedade, Chamada } from '@designliquido/delegua';

import { ErroCompilador } from './erros/erro-compilador';
import { CompiladorEscrita } from './escrita';
import { CONVERSOES } from './inferencia-tipos';
import {
    mapearTipoColecaoChaves,
    mapearTipoColecaoValores,
    obterTipoElementoVetor,
    tipoEhDicionario,
    tipoEhNumerico,
    tipoEhPrimitivoSuportado,
    tipoEhTexto,
    tipoEhVetor,
} from './tipos';

// Estilos de `Double.Parse` aceitos nas conversões de texto: sinal à esquerda e ponto
// decimal (`AllowLeadingSign | AllowDecimalPoint`). Espaços, expoente e separador de
// milhar dão `FormatException`, como o interpretador recusa `" 7 "`, `"1e3"` e `"2,5"`.
export const ESTILO_NUMERO_CONVERSAO = 36;

/**
 * Métodos nativos de texto, vetor e dicionário (`fatiar`, `adicionar`, `chaves` etc.)
 * e as conversões `texto()`, `inteiro()`, `numero()` e `real()`.
 */
export abstract class CompiladorMetodosNativos extends CompiladorEscrita {
    protected async emitirMetodoNativoPorAcessoMetodo(expressao: Chamada & { entidadeChamada: AcessoMetodo }, tipoObjeto: string): Promise<string> {
        switch (expressao.entidadeChamada.nomeMetodo) {
            case 'concatenar':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length < 1) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera ao menos 1 argumento.`);
                }
                if (expressao.argumentos.some((argumento: any) => this.resolverTipoConstruto(argumento) !== 'texto')) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumentos de texto.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                for (const argumento of expressao.argumentos) {
                    await this.emitirConstrutoParaTipoEsperado(argumento, 'texto');
                    this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string)');
                }
                return 'texto';
            case 'fatiar':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 ou 2 argumentos.`);
                }
                if (!tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[0])) || this.resolverTipoConstruto(expressao.argumentos[0]) === 'numero') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer índice inicial inteiro.`);
                }
                if (expressao.argumentos[1] && (!tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[1])) || this.resolverTipoConstruto(expressao.argumentos[1]) === 'numero')) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer índice final inteiro.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await expressao.argumentos[0].aceitar(this as any);
                if (expressao.argumentos[1]) {
                    const localInicio = this.reservarLocalTemporario('inteiro');
                    this.instrucoes.push('dup');
                    this.emitirArmazenamentoVariavel(localInicio);
                    await expressao.argumentos[1].aceitar(this as any);
                    this.emitirCarregamentoVariavel(localInicio);
                    this.instrucoes.push('sub');
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
                } else {
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32)');
                }
                return 'texto';
            case 'subtexto':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 2) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 2 argumentos.`);
                }
                if (
                    !tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[0])) ||
                    this.resolverTipoConstruto(expressao.argumentos[0]) === 'numero' ||
                    !tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[1])) ||
                    this.resolverTipoConstruto(expressao.argumentos[1]) === 'numero'
                ) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer índices inteiros.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await expressao.argumentos[0].aceitar(this as any);
                const localInicioSubtexto = this.reservarLocalTemporario('inteiro');
                this.instrucoes.push('dup');
                this.emitirArmazenamentoVariavel(localInicioSubtexto);
                await expressao.argumentos[1].aceitar(this as any);
                this.emitirCarregamentoVariavel(localInicioSubtexto);
                this.instrucoes.push('sub');
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
                return 'texto';
            case 'inverter':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance char[] [mscorlib]System.String::ToCharArray()');
                this.instrucoes.push('dup');
                this.instrucoes.push('call void [mscorlib]System.Array::Reverse(class [mscorlib]System.Array)');
                this.instrucoes.push('newobj instance void [mscorlib]System.String::.ctor(char[])');
                return 'texto';
            case 'aparar':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Trim()');
                return 'texto';
            case 'apararInicio':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::TrimStart()');
                return 'texto';
            case 'apararFim':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::TrimEnd()');
                return 'texto';
            case 'contem':
            case 'inclui':
            case 'tudoMaiusculo':
            case 'tudoMaiúsculo':
            case 'tudoMinusculo':
            case 'tudoMinúsculo':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (
                    (expressao.entidadeChamada.nomeMetodo === 'contem' || expressao.entidadeChamada.nomeMetodo === 'inclui') &&
                    expressao.argumentos.length !== 1
                ) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 argumento.`);
                }
                if (
                    (expressao.entidadeChamada.nomeMetodo === 'contem' || expressao.entidadeChamada.nomeMetodo === 'inclui') &&
                    this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto'
                ) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumento de texto.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                if (expressao.entidadeChamada.nomeMetodo === 'contem' || expressao.entidadeChamada.nomeMetodo === 'inclui') {
                    await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                    this.instrucoes.push('callvirt instance bool [mscorlib]System.String::Contains(string)');
                } else {
                    this.instrucoes.push('dup');
                    if (expressao.entidadeChamada.nomeMetodo === 'tudoMaiusculo' || expressao.entidadeChamada.nomeMetodo === 'tudoMaiúsculo') {
                        this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToUpper()');
                    } else {
                        this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToLower()');
                    }
                    this.instrucoes.push('call bool [mscorlib]System.String::op_Equality(string, string)');
                }
                return 'logico';
            case 'encontrar':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 ou 2 argumentos.`);
                }
                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer subtexto de tipo texto.`);
                }
                if (expressao.argumentos[1]) {
                    const tipoIndiceInicio = this.resolverTipoConstruto(expressao.argumentos[1]);
                    if (!tipoEhNumerico(tipoIndiceInicio) || tipoIndiceInicio === 'numero') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer índice inicial inteiro.`);
                    }
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                if (expressao.argumentos[1]) {
                    await expressao.argumentos[1].aceitar(this as any);
                    this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string, int32)');
                } else {
                    this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string)');
                }
                return 'inteiro';
            case 'iniciaCom':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 1) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 argumento.`);
                }
                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumento de texto.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                this.instrucoes.push('callvirt instance bool [mscorlib]System.String::StartsWith(string)');
                return 'logico';
            case 'terminaCom':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 1) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 argumento.`);
                }
                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumento de texto.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                this.instrucoes.push('callvirt instance bool [mscorlib]System.String::EndsWith(string)');
                return 'logico';
            case 'maiusculo':
            case 'maiúsculo':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToUpper()');
                return 'texto';
            case 'minusculo':
            case 'minúsculo':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToLower()');
                return 'texto';
            case 'substituir':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 2) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 2 argumento(s).`);
                }

                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto' || this.resolverTipoConstruto(expressao.argumentos[1]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumentos de texto.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[1], 'texto');
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Replace(string, string)');
                return 'texto';
            case 'divida':
            case 'dividir':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 ou 2 argumentos.`);
                }

                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumento de texto.`);
                }

                if (expressao.argumentos[1]) {
                    const tipoLimite = this.resolverTipoConstruto(expressao.argumentos[1]);
                    if (!tipoEhNumerico(tipoLimite) || tipoLimite === 'numero') {
                        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer limite inteiro quando informado.`);
                    }
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                this.instrucoes.push('callvirt instance char[] [mscorlib]System.String::ToCharArray()');
                if (expressao.argumentos[1]) {
                    await expressao.argumentos[1].aceitar(this as any);
                    this.instrucoes.push('callvirt instance string[] [mscorlib]System.String::Split(char[], int32)');
                } else {
                    this.instrucoes.push('callvirt instance string[] [mscorlib]System.String::Split(char[])');
                }
                return 'texto()';
            case 'particao':
            case 'partição':
                if (!tipoEhTexto(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }
                if (expressao.argumentos.length !== 1) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' espera 1 argumento.`);
                }
                if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' requer argumento de texto.`);
                }

                const localTextoParticao = this.reservarLocalTemporario('texto');
                const localSeparadorParticao = this.reservarLocalTemporario('texto');
                const localIndiceParticao = this.reservarLocalTemporario('inteiro');
                const localResultadoParticao = this.reservarLocalTemporario('texto()');
                const rotuloSeparadorEncontrado = this.gerarRotulo();
                const rotuloFimParticao = this.gerarRotulo();

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.emitirArmazenamentoVariavel(localTextoParticao);
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                this.emitirArmazenamentoVariavel(localSeparadorParticao);

                this.emitirCarregamentoVariavel(localTextoParticao);
                this.emitirCarregamentoVariavel(localSeparadorParticao);
                this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string)');
                this.emitirArmazenamentoVariavel(localIndiceParticao);

                this.instrucoes.push('ldc.i4.3');
                this.instrucoes.push('newarr string');
                this.emitirArmazenamentoVariavel(localResultadoParticao);

                this.emitirCarregamentoVariavel(localIndiceParticao);
                this.instrucoes.push('ldc.i4.m1');
                this.instrucoes.push('ceq');
                this.instrucoes.push(`brfalse ${rotuloSeparadorEncontrado}`);

                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.0');
                this.emitirCarregamentoVariavel(localTextoParticao);
                this.instrucoes.push('stelem.ref');
                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.1');
                this.instrucoes.push('ldstr ""');
                this.instrucoes.push('stelem.ref');
                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.2');
                this.instrucoes.push('ldstr ""');
                this.instrucoes.push('stelem.ref');
                this.instrucoes.push(`br ${rotuloFimParticao}`);

                this.emitirRotulo(rotuloSeparadorEncontrado);
                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.0');
                this.emitirCarregamentoVariavel(localTextoParticao);
                this.instrucoes.push('ldc.i4.0');
                this.emitirCarregamentoVariavel(localIndiceParticao);
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
                this.instrucoes.push('stelem.ref');
                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.1');
                this.emitirCarregamentoVariavel(localSeparadorParticao);
                this.instrucoes.push('stelem.ref');
                this.emitirCarregamentoVariavel(localResultadoParticao);
                this.instrucoes.push('ldc.i4.2');
                this.emitirCarregamentoVariavel(localTextoParticao);
                this.emitirCarregamentoVariavel(localIndiceParticao);
                this.emitirCarregamentoVariavel(localSeparadorParticao);
                this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::get_Length()');
                this.instrucoes.push('add');
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32)');
                this.instrucoes.push('stelem.ref');

                this.emitirRotulo(rotuloFimParticao);
                this.emitirCarregamentoVariavel(localResultadoParticao);
                return 'texto()';
            case 'tamanho':
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.emitirCarregamentoTamanhoColecao(tipoObjeto);
                return 'inteiro';
            case 'chaves':
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                }
                if (!tipoEhDicionario(tipoObjeto)) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                this.emitirConstrucaoListaDeChavesDicionario(tipoObjeto);
                return mapearTipoColecaoChaves(tipoObjeto);
            case 'valores':
                if (expressao.argumentos.length !== 0) {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não aceita argumentos nesta fase do compilador.`);
                }

                await expressao.entidadeChamada.objeto.aceitar(this as any);
                if (tipoEhVetor(tipoObjeto)) {
                    return tipoObjeto;
                }
                if (tipoEhDicionario(tipoObjeto)) {
                    this.emitirConstrucaoListaDeValoresDicionario(tipoObjeto);
                    return mapearTipoColecaoValores(tipoObjeto);
                }
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
        }

        throw new ErroCompilador(`Método '${expressao.entidadeChamada.nomeMetodo}' não implementado para '${tipoObjeto}'.`);
    }

    protected async emitirMetodoNativoPorAcessoMetodoOuPropriedade(
        expressao: Chamada & { entidadeChamada: AcessoMetodoOuPropriedade },
        tipoObjeto: string
    ): Promise<string> {
        if (expressao.entidadeChamada.simbolo.lexema === 'maiusculo' || expressao.entidadeChamada.simbolo.lexema === 'maiúsculo') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 0) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToUpper()');
            return 'texto';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'concatenar') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length < 1) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera ao menos 1 argumento.`);
            }
            if (expressao.argumentos.some((argumento: any) => this.resolverTipoConstruto(argumento) !== 'texto')) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumentos de texto.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            for (const argumento of expressao.argumentos) {
                await this.emitirConstrutoParaTipoEsperado(argumento, 'texto');
                this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string)');
            }
            return 'texto';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'fatiar') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 ou 2 argumentos.`);
            }
            if (!tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[0])) || this.resolverTipoConstruto(expressao.argumentos[0]) === 'numero') {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer índice inicial inteiro.`);
            }
            if (expressao.argumentos[1] && (!tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[1])) || this.resolverTipoConstruto(expressao.argumentos[1]) === 'numero')) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer índice final inteiro.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            await expressao.argumentos[0].aceitar(this as any);
            if (expressao.argumentos[1]) {
                const localInicio = this.reservarLocalTemporario('inteiro');
                this.instrucoes.push('dup');
                this.emitirArmazenamentoVariavel(localInicio);
                await expressao.argumentos[1].aceitar(this as any);
                this.emitirCarregamentoVariavel(localInicio);
                this.instrucoes.push('sub');
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
            } else {
                this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32)');
            }
            return 'texto';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'subtexto') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 2) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 2 argumentos.`);
            }
            if (
                !tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[0])) ||
                this.resolverTipoConstruto(expressao.argumentos[0]) === 'numero' ||
                !tipoEhNumerico(this.resolverTipoConstruto(expressao.argumentos[1])) ||
                this.resolverTipoConstruto(expressao.argumentos[1]) === 'numero'
            ) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer índices inteiros.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            await expressao.argumentos[0].aceitar(this as any);
            const localInicioSubtexto = this.reservarLocalTemporario('inteiro');
            this.instrucoes.push('dup');
            this.emitirArmazenamentoVariavel(localInicioSubtexto);
            await expressao.argumentos[1].aceitar(this as any);
            this.emitirCarregamentoVariavel(localInicioSubtexto);
            this.instrucoes.push('sub');
            this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
            return 'texto';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'inverter') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 0) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            this.instrucoes.push('callvirt instance char[] [mscorlib]System.String::ToCharArray()');
            this.instrucoes.push('dup');
            this.instrucoes.push('call void [mscorlib]System.Array::Reverse(class [mscorlib]System.Array)');
            this.instrucoes.push('newobj instance void [mscorlib]System.String::.ctor(char[])');
            return 'texto';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'aparar') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 0) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            this.instrucoes.push('callvirt instance string [mscorlib]System.String::Trim()');
            return 'texto';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'apararInício') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 0) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            this.instrucoes.push('callvirt instance string [mscorlib]System.String::TrimStart()');
            return 'texto';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'apararInicio') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 0) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            this.instrucoes.push('callvirt instance string [mscorlib]System.String::TrimStart()');
            return 'texto';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'apararFim') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 0) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            this.instrucoes.push('callvirt instance string [mscorlib]System.String::TrimEnd()');
            return 'texto';
        }

        if (
            expressao.entidadeChamada.simbolo.lexema === 'contem' ||
            expressao.entidadeChamada.simbolo.lexema === 'inclui' ||
            expressao.entidadeChamada.simbolo.lexema === 'tudoMaiusculo' ||
            expressao.entidadeChamada.simbolo.lexema === 'tudoMaiúsculo' ||
            expressao.entidadeChamada.simbolo.lexema === 'tudoMinusculo' ||
            expressao.entidadeChamada.simbolo.lexema === 'tudoMinúsculo'
        ) {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (
                (expressao.entidadeChamada.simbolo.lexema === 'contem' || expressao.entidadeChamada.simbolo.lexema === 'inclui') &&
                expressao.argumentos.length !== 1
            ) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 argumento.`);
            }
            if (
                (expressao.entidadeChamada.simbolo.lexema === 'contem' || expressao.entidadeChamada.simbolo.lexema === 'inclui') &&
                this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto'
            ) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumento de texto.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            if (expressao.entidadeChamada.simbolo.lexema === 'contem' || expressao.entidadeChamada.simbolo.lexema === 'inclui') {
                await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
                this.instrucoes.push('callvirt instance bool [mscorlib]System.String::Contains(string)');
            } else {
                this.instrucoes.push('dup');
                if (expressao.entidadeChamada.simbolo.lexema === 'tudoMaiusculo' || expressao.entidadeChamada.simbolo.lexema === 'tudoMaiúsculo') {
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToUpper()');
                } else {
                    this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToLower()');
                }
                this.instrucoes.push('call bool [mscorlib]System.String::op_Equality(string, string)');
            }
            return 'logico';
        }
        if (expressao.entidadeChamada.simbolo.lexema === 'particao' || expressao.entidadeChamada.simbolo.lexema === 'partição') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 1) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 argumento.`);
            }
            if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumento de texto.`);
            }

            const localTextoParticao = this.reservarLocalTemporario('texto');
            const localSeparadorParticao = this.reservarLocalTemporario('texto');
            const localIndiceParticao = this.reservarLocalTemporario('inteiro');
            const localResultadoParticao = this.reservarLocalTemporario('texto()');
            const rotuloSeparadorEncontrado = this.gerarRotulo();
            const rotuloFimParticao = this.gerarRotulo();

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            this.emitirArmazenamentoVariavel(localTextoParticao);
            await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
            this.emitirArmazenamentoVariavel(localSeparadorParticao);

            this.emitirCarregamentoVariavel(localTextoParticao);
            this.emitirCarregamentoVariavel(localSeparadorParticao);
            this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string)');
            this.emitirArmazenamentoVariavel(localIndiceParticao);

            this.instrucoes.push('ldc.i4.3');
            this.instrucoes.push('newarr string');
            this.emitirArmazenamentoVariavel(localResultadoParticao);

            this.emitirCarregamentoVariavel(localIndiceParticao);
            this.instrucoes.push('ldc.i4.m1');
            this.instrucoes.push('ceq');
            this.instrucoes.push(`brfalse ${rotuloSeparadorEncontrado}`);

            this.emitirCarregamentoVariavel(localResultadoParticao);
            this.instrucoes.push('ldc.i4.0');
            this.emitirCarregamentoVariavel(localTextoParticao);
            this.instrucoes.push('stelem.ref');
            this.emitirCarregamentoVariavel(localResultadoParticao);
            this.instrucoes.push('ldc.i4.1');
            this.instrucoes.push('ldstr ""');
            this.instrucoes.push('stelem.ref');
            this.emitirCarregamentoVariavel(localResultadoParticao);
            this.instrucoes.push('ldc.i4.2');
            this.instrucoes.push('ldstr ""');
            this.instrucoes.push('stelem.ref');
            this.instrucoes.push(`br ${rotuloFimParticao}`);

            this.emitirRotulo(rotuloSeparadorEncontrado);
            this.emitirCarregamentoVariavel(localResultadoParticao);
            this.instrucoes.push('ldc.i4.0');
            this.emitirCarregamentoVariavel(localTextoParticao);
            this.instrucoes.push('ldc.i4.0');
            this.emitirCarregamentoVariavel(localIndiceParticao);
            this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
            this.instrucoes.push('stelem.ref');
            this.emitirCarregamentoVariavel(localResultadoParticao);
            this.instrucoes.push('ldc.i4.1');
            this.emitirCarregamentoVariavel(localSeparadorParticao);
            this.instrucoes.push('stelem.ref');
            this.emitirCarregamentoVariavel(localResultadoParticao);
            this.instrucoes.push('ldc.i4.2');
            this.emitirCarregamentoVariavel(localTextoParticao);
            this.emitirCarregamentoVariavel(localIndiceParticao);
            this.emitirCarregamentoVariavel(localSeparadorParticao);
            this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::get_Length()');
            this.instrucoes.push('add');
            this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32)');
            this.instrucoes.push('stelem.ref');

            this.emitirRotulo(rotuloFimParticao);
            this.emitirCarregamentoVariavel(localResultadoParticao);
            return 'texto()';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'encontrar') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 ou 2 argumentos.`);
            }
            if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer subtexto de tipo texto.`);
            }
            if (expressao.argumentos[1]) {
                const tipoIndiceInicio = this.resolverTipoConstruto(expressao.argumentos[1]);
                if (!tipoEhNumerico(tipoIndiceInicio) || tipoIndiceInicio === 'numero') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer índice inicial inteiro.`);
                }
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
            if (expressao.argumentos[1]) {
                await expressao.argumentos[1].aceitar(this as any);
                this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string, int32)');
            } else {
                this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string)');
            }
            return 'inteiro';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'iniciaCom') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 1) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 argumento.`);
            }
            if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumento de texto.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
            this.instrucoes.push('callvirt instance bool [mscorlib]System.String::StartsWith(string)');
            return 'logico';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'terminaCom') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 1) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 argumento.`);
            }
            if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumento de texto.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
            this.instrucoes.push('callvirt instance bool [mscorlib]System.String::EndsWith(string)');
            return 'logico';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'minusculo') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 0) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            this.instrucoes.push('callvirt instance string [mscorlib]System.String::ToLower()');
            return 'texto';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'substituir') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length !== 2) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 2 argumento(s).`);
            }
            if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto' || this.resolverTipoConstruto(expressao.argumentos[1]) !== 'texto') {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumentos de texto.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
            await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[1], 'texto');
            this.instrucoes.push('callvirt instance string [mscorlib]System.String::Replace(string, string)');
            return 'texto';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'divida' || expressao.entidadeChamada.simbolo.lexema === 'dividir') {
            if (!tipoEhTexto(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }
            if (expressao.argumentos.length < 1 || expressao.argumentos.length > 2) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' espera 1 ou 2 argumentos.`);
            }
            if (this.resolverTipoConstruto(expressao.argumentos[0]) !== 'texto') {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer argumento de texto.`);
            }

            if (expressao.argumentos[1]) {
                const tipoLimite = this.resolverTipoConstruto(expressao.argumentos[1]);
                if (!tipoEhNumerico(tipoLimite) || tipoLimite === 'numero') {
                    throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' requer limite inteiro quando informado.`);
                }
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            await this.emitirConstrutoParaTipoEsperado(expressao.argumentos[0], 'texto');
            this.instrucoes.push('callvirt instance char[] [mscorlib]System.String::ToCharArray()');
            if (expressao.argumentos[1]) {
                await expressao.argumentos[1].aceitar(this as any);
                this.instrucoes.push('callvirt instance string[] [mscorlib]System.String::Split(char[], int32)');
            } else {
                this.instrucoes.push('callvirt instance string[] [mscorlib]System.String::Split(char[])');
            }
            return 'texto()';
        }

        if (expressao.argumentos.length !== 0) {
            throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não aceita argumentos nesta fase do compilador.`);
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'tamanho') {
            await expressao.entidadeChamada.objeto.aceitar(this as any);
            this.emitirCarregamentoTamanhoColecao(tipoObjeto);
            return 'inteiro';
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'chaves') {
            if (!tipoEhDicionario(tipoObjeto)) {
                throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
            }

            await expressao.entidadeChamada.objeto.aceitar(this as any);
            this.emitirConstrucaoListaDeChavesDicionario(tipoObjeto);
            return mapearTipoColecaoChaves(tipoObjeto);
        }

        if (expressao.entidadeChamada.simbolo.lexema === 'valores') {
            await expressao.entidadeChamada.objeto.aceitar(this as any);
            if (tipoEhVetor(tipoObjeto)) {
                return tipoObjeto;
            }
            if (tipoEhDicionario(tipoObjeto)) {
                this.emitirConstrucaoListaDeValoresDicionario(tipoObjeto);
                return mapearTipoColecaoValores(tipoObjeto);
            }

            throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
        }

        throw new ErroCompilador(`Método '${expressao.entidadeChamada.simbolo.lexema}' não implementado para '${tipoObjeto}'.`);
    }

    /**
     * Métodos de vetor, como no interpretador: `adicionar(x)` e `ordenar()` alteram o
     * vetor e o devolvem; `inclui(x)` compara por igualdade; `juntar(separador = ",")`
     * converte os elementos como o `Array.join` do JavaScript; `removerUltimo()` remove
     * e devolve o último elemento. `ordenar()` compara textos por unidade UTF-16, como o
     * `sort()` do JavaScript.
     */
    protected async emitirMetodoVetor(nome: string, objeto: any, expressao: Chamada, tipoVetor: string): Promise<string> {
        const tipoElemento = obterTipoElementoVetor(tipoVetor);
        const tipoLista = this.mapearTipoCil(tipoVetor);
        const argumentos = expressao.argumentos;
        const exigirArgumentos = (minimo: number, maximo: number) => {
            if (argumentos.length < minimo || argumentos.length > maximo) {
                const esperado = minimo === maximo ? `${minimo} argumento(s)` : `de ${minimo} a ${maximo} argumento(s)`;
                throw new ErroCompilador(`Método '${nome}' espera ${esperado}, mas recebeu ${argumentos.length}.`, expressao.linha);
            }
        };
        const exigirElementoPrimitivo = () => {
            if (!tipoEhPrimitivoSuportado(tipoElemento)) {
                throw new ErroCompilador(
                    `Método '${nome}' suportado apenas em vetores de tipos primitivos nesta fase do compilador, mas recebeu '${tipoVetor}'.`,
                    expressao.linha
                );
            }
        };

        switch (nome) {
            case 'adicionar':
            case 'inclui': {
                exigirArgumentos(1, 1);
                const tipoArgumento = this.resolverTipoParaDestino(argumentos[0], tipoElemento);
                if (!this.tipoAtribuivel(tipoArgumento, tipoElemento)) {
                    throw new ErroCompilador(`Método '${nome}' requer '${tipoElemento}', mas recebeu '${tipoArgumento}'.`, expressao.linha);
                }

                await objeto.aceitar(this as any);
                if (nome === 'adicionar') this.instrucoes.push('dup');
                await this.emitirConstrutoParaTipoEsperado(argumentos[0], tipoElemento);
                this.instrucoes.push(
                    nome === 'adicionar'
                        ? `callvirt instance void ${tipoLista}::Add(!0)`
                        : `callvirt instance bool ${tipoLista}::Contains(!0)`
                );
                return this.resolverTipoMetodoVetor(nome, tipoVetor);
            }
            case 'ordenar':
                if (argumentos.length > 0) {
                    throw new ErroCompilador("'ordenar' com função de comparação ainda não é suportado.", expressao.linha);
                }
                exigirElementoPrimitivo();

                await objeto.aceitar(this as any);
                this.instrucoes.push('dup');
                if (tipoElemento === 'texto') {
                    this.instrucoes.push('call class [mscorlib]System.StringComparer [mscorlib]System.StringComparer::get_Ordinal()');
                    this.instrucoes.push(`callvirt instance void ${tipoLista}::Sort(class [mscorlib]System.Collections.Generic.IComparer\`1<!0>)`);
                } else {
                    this.instrucoes.push(`callvirt instance void ${tipoLista}::Sort()`);
                }
                return tipoVetor;
            case 'juntar': {
                exigirArgumentos(0, 1);
                exigirElementoPrimitivo();
                if (argumentos[0] && this.resolverTipoConstruto(argumentos[0]) !== 'texto') {
                    throw new ErroCompilador("Método 'juntar' requer separador de texto.", expressao.linha);
                }

                const lista = this.reservarLocalTemporario(tipoVetor);
                const textos = this.reservarLocalTemporario('texto()');
                const indice = this.reservarLocalTemporario('inteiro');
                const corpo = this.gerarRotulo();
                const teste = this.gerarRotulo();

                await objeto.aceitar(this as any);
                this.emitirArmazenamentoVariavel(lista);
                this.emitirCarregamentoVariavel(lista);
                this.instrucoes.push(`callvirt instance int32 ${tipoLista}::get_Count()`, 'newarr string');
                this.emitirArmazenamentoVariavel(textos);
                this.instrucoes.push('ldc.i4.0');
                this.emitirArmazenamentoVariavel(indice);
                this.instrucoes.push(`br ${teste}`);

                this.emitirRotulo(corpo);
                this.emitirCarregamentoVariavel(textos);
                this.emitirCarregamentoVariavel(indice);
                this.emitirCarregamentoVariavel(lista);
                this.emitirCarregamentoVariavel(indice);
                this.instrucoes.push(`callvirt instance !0 ${tipoLista}::get_Item(int32)`);
                this.emitirConversaoParaTextoComoJavaScript(tipoElemento);
                this.instrucoes.push('stelem.ref');
                this.emitirCarregamentoVariavel(indice);
                this.instrucoes.push('ldc.i4.1', 'add');
                this.emitirArmazenamentoVariavel(indice);

                this.emitirRotulo(teste);
                this.emitirCarregamentoVariavel(indice);
                this.emitirCarregamentoVariavel(textos);
                this.instrucoes.push('ldlen', 'conv.i4', `blt ${corpo}`);

                if (argumentos[0]) {
                    await argumentos[0].aceitar(this as any);
                } else {
                    this.instrucoes.push('ldstr ","');
                }
                this.emitirCarregamentoVariavel(textos);
                this.instrucoes.push('call string [mscorlib]System.String::Join(string, string[])');
                return 'texto';
            }
            case 'removerUltimo':
            case 'removerÚltimo': {
                exigirArgumentos(0, 0);
                const lista = this.reservarLocalTemporario(tipoVetor);
                await objeto.aceitar(this as any);
                this.emitirArmazenamentoVariavel(lista);
                for (const metodo of [`callvirt instance !0 ${tipoLista}::get_Item(int32)`, `callvirt instance void ${tipoLista}::RemoveAt(int32)`]) {
                    this.emitirCarregamentoVariavel(lista);
                    this.emitirCarregamentoVariavel(lista);
                    this.instrucoes.push(`callvirt instance int32 ${tipoLista}::get_Count()`, 'ldc.i4.1', 'sub', metodo);
                }
                return tipoElemento;
            }
            default:
                throw new ErroCompilador(`Método '${nome}' não implementado para '${tipoVetor}'.`, expressao.linha);
        }
    }

    /**
     * `texto(x)`, `inteiro(x)` e `numero(x)` (ou `número(x)`) sobre valores primitivos.
     * `texto` escreve como o interpretador, que usa `${x}` do JavaScript: lógicos viram
     * `true`/`false`. `inteiro` trunca em direção a zero, como `parseInt`, e lança
     * `OverflowException` fora da faixa de `int32`. De texto, os dois leem o número com
     * ponto decimal na cultura invariante; texto malformado lança `FormatException`.
     */
    protected async emitirConversao(nome: string, expressao: Chamada): Promise<string> {
        const tipoDestino = CONVERSOES[nome];
        if (expressao.argumentos.length !== 1) {
            throw new ErroCompilador(`Função '${nome}' espera 1 argumento.`, expressao.linha);
        }

        const argumento = expressao.argumentos[0];
        const tipoOrigem = this.resolverTipoConstruto(argumento);
        const conversivel = tipoDestino === 'texto'
            ? tipoEhPrimitivoSuportado(tipoOrigem)
            : tipoEhNumerico(tipoOrigem) || tipoOrigem === 'texto';
        if (!conversivel) {
            throw new ErroCompilador(`Não é possível converter '${tipoOrigem}' com '${nome}()'.`, expressao.linha);
        }

        await argumento.aceitar(this as any);
        if (tipoDestino === 'texto') {
            this.emitirConversaoParaTextoComoJavaScript(tipoOrigem);
            return 'texto';
        }

        if (tipoOrigem === 'texto') {
            this.instrucoes.push(`ldc.i4 ${ESTILO_NUMERO_CONVERSAO}`);
            this.instrucoes.push('call class [mscorlib]System.Globalization.CultureInfo [mscorlib]System.Globalization.CultureInfo::get_InvariantCulture()');
            this.instrucoes.push('call float64 [mscorlib]System.Double::Parse(string, valuetype [mscorlib]System.Globalization.NumberStyles, class [mscorlib]System.IFormatProvider)');
        }

        const tipoNumerico = tipoOrigem === 'texto' ? 'numero' : tipoOrigem;
        if (tipoDestino === 'inteiro' && tipoNumerico === 'numero') {
            this.instrucoes.push('conv.ovf.i4');
        } else if (tipoDestino === 'numero' && tipoNumerico === 'inteiro') {
            this.instrucoes.push('conv.r8');
        }

        return tipoDestino;
    }
}
