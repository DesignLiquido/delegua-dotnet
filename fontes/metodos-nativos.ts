import { Chamada } from '@designliquido/delegua';

import { ErroCompilador } from './erros/erro-compilador';
import { CompiladorEscrita } from './escrita';
import { CONVERSOES, METODOS_TEXTO } from './inferencia-tipos';
import { FIM_OMITIDO, INICIO_OMITIDO } from './intervalo-cil';
import {
    TIPO_EXCECAO,
    TIPO_LISTA_CIL,
    instrucaoCarregarTexto,
    obterTipoElementoVetor,
    tipoEhNumerico,
    tipoEhPrimitivoSuportado,
    tipoEhTexto,
    tipoEhVetor,
} from './tipos';
import { QUANTIDADE_OMITIDA } from './vetor-cil';

// Mensagem do interpretador para `paraTupla()` em vetor com menos de 2 elementos.
export const MENSAGEM_PARA_TUPLA_CURTO = 'Para converter um vetor em tupla, ele precisa ter no mínimo 2 elementos.';

// Mensagem do interpretador para `caractere(x)` cujo texto não tem uma letra só, em volta do texto.
const INICIO_MENSAGEM_CARACTERE = "Não é possível converter o texto '";
const FIM_MENSAGEM_CARACTERE = "' para caractere: o texto deve ter exatamente um caractere.";

// Estilos de `Double.Parse` aceitos nas conversões de texto: sinal à esquerda e ponto
// decimal (`AllowLeadingSign | AllowDecimalPoint`). Espaços, expoente e separador de
// milhar dão `FormatException`, como o interpretador recusa `" 7 "`, `"1e3"` e `"2,5"`.
export const ESTILO_NUMERO_CONVERSAO = 36;

/**
 * Métodos nativos de texto, vetor e dicionário (`fatiar`, `adicionar`, `chaves` etc.)
 * e as conversões `texto()`, `inteiro()`, `numero()` e `real()`.
 */
export abstract class CompiladorMetodosNativos extends CompiladorEscrita {
    /**
     * Métodos nativos de texto (`METODOS_TEXTO`) e `tamanho`, `chaves` e `valores`, venha a
     * chamada como `AcessoMetodo` ou como `AcessoMetodoOuPropriedade`. `nome` é a grafia do
     * usuário, usada nas mensagens; a emissão escolhe pelo nome canônico. Devolve o mesmo
     * tipo que `resolverTipoMetodoNativo`.
     */
    protected async emitirMetodoNativo(nome: string, objeto: any, expressao: Chamada, tipoObjeto: string): Promise<string> {
        // O tipo do objeto é conferido pela mesma regra da inferência, com as mesmas mensagens.
        const tipoRetorno = this.resolverTipoMetodoNativo(nome, tipoObjeto);
        const argumentos = expressao.argumentos;
        const exigirSemArgumentos = () => {
            if (argumentos.length !== 0) {
                throw new ErroCompilador(`Método '${nome}' não aceita argumentos nesta fase do compilador.`);
            }
        };
        const exigirUmArgumentoDeTexto = () => {
            if (argumentos.length !== 1) {
                throw new ErroCompilador(`Método '${nome}' espera 1 argumento.`);
            }
            if (!tipoEhTexto(this.resolverTipoConstruto(argumentos[0]))) {
                throw new ErroCompilador(`Método '${nome}' requer argumento de texto.`);
            }
        };

        const metodoTexto = METODOS_TEXTO.get(nome);
        if (!metodoTexto) {
            exigirSemArgumentos();
            await this.emitirMembroNativoDeColecao(nome, objeto, tipoObjeto);
            return tipoRetorno;
        }

        switch (metodoTexto.canonico) {
            case 'concatenar':
                if (argumentos.length < 1) {
                    throw new ErroCompilador(`Método '${nome}' espera ao menos 1 argumento.`);
                }
                if (argumentos.some((argumento: any) => !tipoEhTexto(this.resolverTipoConstruto(argumento)))) {
                    throw new ErroCompilador(`Método '${nome}' requer argumentos de texto.`);
                }

                await objeto.aceitar(this as any);
                for (const argumento of argumentos) {
                    await this.emitirConstrutoParaTipoEsperado(argumento, 'texto');
                    this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string)');
                }
                break;
            case 'fatiar':
                if (argumentos.length < 1 || argumentos.length > 2) {
                    throw new ErroCompilador(`Método '${nome}' espera 1 ou 2 argumentos.`);
                }
                if (!tipoEhNumerico(this.resolverTipoConstruto(argumentos[0])) || this.resolverTipoConstruto(argumentos[0]) === 'numero') {
                    throw new ErroCompilador(`Método '${nome}' requer índice inicial inteiro.`);
                }
                if (
                    argumentos[1] &&
                    (!tipoEhNumerico(this.resolverTipoConstruto(argumentos[1])) || this.resolverTipoConstruto(argumentos[1]) === 'numero')
                ) {
                    throw new ErroCompilador(`Método '${nome}' requer índice final inteiro.`);
                }

                await objeto.aceitar(this as any);
                await argumentos[0].aceitar(this as any);
                if (argumentos[1]) {
                    await argumentos[1].aceitar(this as any);
                } else {
                    this.instrucoes.push('ldc.i4 2147483647');
                }
                this.emitirFatiaDeTexto();
                break;
            case 'subtexto': {
                if (argumentos.length !== 2) {
                    throw new ErroCompilador(`Método '${nome}' espera 2 argumentos.`);
                }
                if (
                    !tipoEhNumerico(this.resolverTipoConstruto(argumentos[0])) ||
                    this.resolverTipoConstruto(argumentos[0]) === 'numero' ||
                    !tipoEhNumerico(this.resolverTipoConstruto(argumentos[1])) ||
                    this.resolverTipoConstruto(argumentos[1]) === 'numero'
                ) {
                    throw new ErroCompilador(`Método '${nome}' requer índices inteiros.`);
                }

                await objeto.aceitar(this as any);
                await argumentos[0].aceitar(this as any);
                await argumentos[1].aceitar(this as any);
                this.emitirFatiaDeTexto();
                break;
            }
            case 'inverter':
                exigirSemArgumentos();

                await objeto.aceitar(this as any);
                this.instrucoes.push('callvirt instance char[] [mscorlib]System.String::ToCharArray()');
                this.instrucoes.push('dup');
                this.instrucoes.push('call void [mscorlib]System.Array::Reverse(class [mscorlib]System.Array)');
                this.instrucoes.push('newobj instance void [mscorlib]System.String::.ctor(char[])');
                break;
            case 'aparar':
            case 'apararInicio':
            case 'apararFim':
            case 'maiusculo':
            case 'minusculo': {
                exigirSemArgumentos();

                const metodoCil = {
                    aparar: 'Trim',
                    apararInicio: 'TrimStart',
                    apararFim: 'TrimEnd',
                    maiusculo: 'ToUpper',
                    minusculo: 'ToLower',
                }[metodoTexto.canonico];
                await objeto.aceitar(this as any);
                this.instrucoes.push(`callvirt instance string [mscorlib]System.String::${metodoCil}()`);
                break;
            }
            case 'contem':
            case 'terminaCom': {
                exigirUmArgumentoDeTexto();

                const metodoCil = { contem: 'Contains', terminaCom: 'EndsWith' }[metodoTexto.canonico];
                await objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(argumentos[0], 'texto');
                this.instrucoes.push(`callvirt instance bool [mscorlib]System.String::${metodoCil}(string)`);
                break;
            }
            case 'tudoMaiusculo':
            case 'tudoMinusculo':
                exigirSemArgumentos();

                await objeto.aceitar(this as any);
                this.instrucoes.push('dup');
                this.instrucoes.push(
                    metodoTexto.canonico === 'tudoMaiusculo'
                        ? 'callvirt instance string [mscorlib]System.String::ToUpper()'
                        : 'callvirt instance string [mscorlib]System.String::ToLower()'
                );
                this.instrucoes.push('call bool [mscorlib]System.String::op_Equality(string, string)');
                break;
            case 'encontrar':
                if (argumentos.length < 1 || argumentos.length > 2) {
                    throw new ErroCompilador(`Método '${nome}' espera 1 ou 2 argumentos.`);
                }
                if (!tipoEhTexto(this.resolverTipoConstruto(argumentos[0]))) {
                    throw new ErroCompilador(`Método '${nome}' requer subtexto de tipo texto.`);
                }
                if (argumentos[1]) {
                    const tipoIndiceInicio = this.resolverTipoConstruto(argumentos[1]);
                    if (!tipoEhNumerico(tipoIndiceInicio) || tipoIndiceInicio === 'numero') {
                        throw new ErroCompilador(`Método '${nome}' requer índice inicial inteiro.`);
                    }
                }

                await objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(argumentos[0], 'texto');
                if (argumentos[1]) {
                    await argumentos[1].aceitar(this as any);
                } else {
                    this.instrucoes.push('ldc.i4.0');
                }
                // Início limitado ao texto e busca ordinal, como o `indexOf` do JavaScript.
                this.auxiliaresDeTexto.add('encontrar_em_texto');
                this.instrucoes.push("call int32 'encontrar_em_texto'(string, string, int32)");
                break;
            case 'substituir':
                if (argumentos.length !== 2) {
                    throw new ErroCompilador(`Método '${nome}' espera 2 argumento(s).`);
                }
                if (!tipoEhTexto(this.resolverTipoConstruto(argumentos[0])) || !tipoEhTexto(this.resolverTipoConstruto(argumentos[1]))) {
                    throw new ErroCompilador(`Método '${nome}' requer argumentos de texto.`);
                }

                await objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(argumentos[0], 'texto');
                await this.emitirConstrutoParaTipoEsperado(argumentos[1], 'texto');
                // Só a primeira ocorrência, como o `replace` do JavaScript no interpretador.
                this.auxiliaresDeTexto.add('substituir_primeira');
                this.instrucoes.push("call string 'substituir_primeira'(string, string, string)");
                break;
            case 'dividir':
                if (argumentos.length < 1 || argumentos.length > 2) {
                    throw new ErroCompilador(`Método '${nome}' espera 1 ou 2 argumentos.`);
                }
                if (!tipoEhTexto(this.resolverTipoConstruto(argumentos[0]))) {
                    throw new ErroCompilador(`Método '${nome}' requer argumento de texto.`);
                }
                if (argumentos[1]) {
                    const tipoLimite = this.resolverTipoConstruto(argumentos[1]);
                    if (!tipoEhNumerico(tipoLimite) || tipoLimite === 'numero') {
                        throw new ErroCompilador(`Método '${nome}' requer limite inteiro quando informado.`);
                    }
                }

                await objeto.aceitar(this as any);
                await this.emitirConstrutoParaTipoEsperado(argumentos[0], 'texto');
                if (argumentos[1]) {
                    await argumentos[1].aceitar(this as any);
                } else {
                    this.instrucoes.push('ldc.i4.0');
                }
                // Um vetor de textos dividido pelo separador inteiro, como o `split` do JavaScript.
                this.auxiliaresDeTexto.add('dividir_texto');
                this.instrucoes.push(`call ${this.mapearTipoCil('texto[]')} 'dividir_texto'(string, string, int32)`);
                break;
            case 'particao':
                exigirUmArgumentoDeTexto();
                await this.emitirParticao(objeto, argumentos[0]);
                break;
        }

        return tipoRetorno;
    }

    // Com o texto, o início e o fim na pilha, deixa a fatia que o `slice` do JavaScript daria.
    private emitirFatiaDeTexto(): void {
        this.auxiliaresDeTexto.add('fatiar_texto');
        this.instrucoes.push("call string 'fatiar_texto'(string, int32, int32)");
    }

    /**
     * Emite `tamanho`, `chaves` ou `valores`, com ou sem parênteses, sobre um objeto cujo
     * tipo já foi conferido (`resolverTipoMetodoNativo` ou `resolverTipoAcessoNativo`); ou,
     * no erro de `pegue`, `mensagem` e `paraTexto()`, que dão a mensagem da exceção.
     */
    protected async emitirMembroNativoDeColecao(nome: string, objeto: any, tipoObjeto: string): Promise<void> {
        await objeto.aceitar(this as any);
        if (tipoObjeto === TIPO_EXCECAO) {
            this.instrucoes.push('callvirt instance string [mscorlib]System.Exception::get_Message()');
        } else if (nome === 'tamanho') {
            this.emitirCarregamentoTamanhoColecao(tipoObjeto);
        } else if (nome === 'chaves') {
            this.emitirConstrucaoListaDeChavesDicionario(tipoObjeto);
        } else {
            this.emitirConstrucaoListaDeValoresDicionario(tipoObjeto);
        }
    }

    // `texto.particao(separador)`: o vetor `[antes, separador, depois]`, ou `[texto, "", ""]`
    // quando o separador não aparece.
    private async emitirParticao(objeto: any, separador: any): Promise<void> {
        const localTexto = this.reservarLocalTemporario('texto');
        const localSeparador = this.reservarLocalTemporario('texto');
        const localIndice = this.reservarLocalTemporario('inteiro');
        const localResultado = this.reservarLocalTemporario('texto()');
        const rotuloSeparadorEncontrado = this.gerarRotulo();
        const rotuloFim = this.gerarRotulo();

        await objeto.aceitar(this as any);
        this.emitirArmazenamentoVariavel(localTexto);
        await this.emitirConstrutoParaTipoEsperado(separador, 'texto');
        this.emitirArmazenamentoVariavel(localSeparador);

        this.emitirCarregamentoVariavel(localTexto);
        this.emitirCarregamentoVariavel(localSeparador);
        this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::IndexOf(string)');
        this.emitirArmazenamentoVariavel(localIndice);

        this.instrucoes.push('ldc.i4.3');
        this.instrucoes.push('newarr string');
        this.emitirArmazenamentoVariavel(localResultado);

        this.emitirCarregamentoVariavel(localIndice);
        this.instrucoes.push('ldc.i4.m1');
        this.instrucoes.push('ceq');
        this.instrucoes.push(`brfalse ${rotuloSeparadorEncontrado}`);

        this.emitirCarregamentoVariavel(localResultado);
        this.instrucoes.push('ldc.i4.0');
        this.emitirCarregamentoVariavel(localTexto);
        this.instrucoes.push('stelem.ref');
        this.emitirCarregamentoVariavel(localResultado);
        this.instrucoes.push('ldc.i4.1');
        this.instrucoes.push('ldstr ""');
        this.instrucoes.push('stelem.ref');
        this.emitirCarregamentoVariavel(localResultado);
        this.instrucoes.push('ldc.i4.2');
        this.instrucoes.push('ldstr ""');
        this.instrucoes.push('stelem.ref');
        this.instrucoes.push(`br ${rotuloFim}`);

        this.emitirRotulo(rotuloSeparadorEncontrado);
        this.emitirCarregamentoVariavel(localResultado);
        this.instrucoes.push('ldc.i4.0');
        this.emitirCarregamentoVariavel(localTexto);
        this.instrucoes.push('ldc.i4.0');
        this.emitirCarregamentoVariavel(localIndice);
        this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32, int32)');
        this.instrucoes.push('stelem.ref');
        this.emitirCarregamentoVariavel(localResultado);
        this.instrucoes.push('ldc.i4.1');
        this.emitirCarregamentoVariavel(localSeparador);
        this.instrucoes.push('stelem.ref');
        this.emitirCarregamentoVariavel(localResultado);
        this.instrucoes.push('ldc.i4.2');
        this.emitirCarregamentoVariavel(localTexto);
        this.emitirCarregamentoVariavel(localIndice);
        this.emitirCarregamentoVariavel(localSeparador);
        this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::get_Length()');
        this.instrucoes.push('add');
        this.instrucoes.push('callvirt instance string [mscorlib]System.String::Substring(int32)');
        this.instrucoes.push('stelem.ref');

        this.emitirRotulo(rotuloFim);
        this.emitirCarregamentoVariavel(localResultado);
    }

    /**
     * Métodos de vetor, como no interpretador: `adicionar(x)`/`empilhar(x)`, `remover(x)`
     * (a primeira ocorrência, se houver), `inverter()` e `ordenar()` alteram o vetor e o
     * devolvem; `inclui(x)`/`contem(x)` compara por igualdade; `juntar(separador = ",")`
     * converte os elementos como o `Array.join` do JavaScript; `removerPrimeiro()` e
     * `removerUltimo()` removem e devolvem o elemento; `fatiar(inicio, fim)` é o `slice` e
     * `concatenar(...)` o `concat` do JavaScript, num vetor novo; `encaixar(...)` é o
     * `splice` (ver `ENCAIXAR_VETOR_CIL`), e `encaixar()`, o próprio vetor; `somar()` soma números e lógicos e concatena textos;
     * `paraTupla()` copia um vetor de primitivos com 2 ou mais elementos numa tupla.
     * `ordenar()` compara textos por unidade UTF-16, como o `sort()` do JavaScript.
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
        const conferirElemento = (argumento: any) => {
            const tipoArgumento = this.resolverTipoParaDestino(argumento, tipoElemento);
            if (!this.tipoAtribuivel(tipoArgumento, tipoElemento)) {
                throw new ErroCompilador(`Método '${nome}' requer '${tipoElemento}', mas recebeu '${tipoArgumento}'.`, expressao.linha);
            }
        };
        const conferirInteiros = (lista: any[]) => {
            for (const argumento of lista) {
                const tipoArgumento = this.resolverTipoConstruto(argumento);
                if (tipoArgumento !== 'inteiro') {
                    throw new ErroCompilador(`Método '${nome}' requer posições inteiras, mas recebeu '${tipoArgumento}'.`, expressao.linha);
                }
            }
        };

        switch (nome) {
            case 'adicionar':
            case 'empilhar':
            case 'remover':
            case 'inclui':
            case 'contem':
            case 'contém': {
                exigirArgumentos(1, 1);
                conferirElemento(argumentos[0]);

                await objeto.aceitar(this as any);
                const devolveVetor = nome === 'adicionar' || nome === 'empilhar' || nome === 'remover';
                if (devolveVetor) this.instrucoes.push('dup');
                await this.emitirConstrutoExigindoValor(argumentos[0], tipoElemento);
                if (nome === 'adicionar' || nome === 'empilhar') {
                    this.instrucoes.push(`callvirt instance void ${tipoLista}::Add(!0)`);
                } else if (nome === 'remover') {
                    this.instrucoes.push(`callvirt instance bool ${tipoLista}::Remove(!0)`, 'pop');
                } else {
                    this.instrucoes.push(`callvirt instance bool ${tipoLista}::Contains(!0)`);
                }
                return this.resolverTipoMetodoVetor(nome, tipoVetor);
            }
            case 'inverter':
                exigirArgumentos(0, 0);
                await objeto.aceitar(this as any);
                this.instrucoes.push('dup', `callvirt instance void ${tipoLista}::Reverse()`);
                return tipoVetor;
            case 'fatiar': {
                exigirArgumentos(0, 2);
                conferirInteiros(argumentos);

                // O `slice` do JavaScript é o intervalo `v[inicio:fim]` com passo 1.
                await objeto.aceitar(this as any);
                for (const argumento of [argumentos[0], argumentos[1]]) {
                    if (argumento) {
                        await this.emitirConstrutoExigindoValor(argumento, 'inteiro');
                    } else {
                        this.instrucoes.push('ldc.i4.0');
                    }
                }
                const omitidos = (argumentos[0] ? 0 : INICIO_OMITIDO) | (argumentos[1] ? 0 : FIM_OMITIDO);
                this.instrucoes.push('ldc.i4.1', `ldc.i4.${omitidos}`);
                this.auxiliaresDeIntervalo.add('vetor');
                this.instrucoes.push(
                    `call ${TIPO_LISTA_CIL}<!!0> 'fatiar_vetor'<${this.mapearTipoElementoCil(tipoElemento)}>(${TIPO_LISTA_CIL}<!!0>, int32, int32, int32, int32)`
                );
                return tipoVetor;
            }
            case 'concatenar': {
                // Como o `concat` do JavaScript: cada argumento vetor entra com os elementos dele, e
                // os demais, como um elemento. Num vetor de vetores, um vetor do tipo do elemento
                // seria espalhado, e é recusado.
                const espalhados = argumentos.map((argumento) => {
                    const tipoArgumento = this.resolverTipoParaDestino(argumento, tipoVetor);
                    if (tipoArgumento !== 'nulo' && this.tipoAtribuivel(tipoArgumento, tipoVetor)) return true;

                    const tipoComoElemento = this.resolverTipoParaDestino(argumento, tipoElemento);
                    if (tipoEhVetor(tipoComoElemento) && this.tipoAtribuivel(tipoComoElemento, tipoElemento)) {
                        throw new ErroCompilador(
                            `Método '${nome}' espalha os elementos do vetor '${tipoComoElemento}', que não cabem em '${tipoVetor}'; ` +
                                'para acrescentá-lo como um elemento, passe-o dentro de um vetor.',
                            expressao.linha
                        );
                    }
                    const cabeComoElemento =
                        !tipoEhVetor(tipoComoElemento) &&
                        (tipoComoElemento === 'nulo'
                            ? this.tipoAceitaNulo(tipoElemento)
                            : this.tipoAtribuivel(tipoComoElemento, tipoElemento));
                    if (!cabeComoElemento) {
                        throw new ErroCompilador(
                            `Método '${nome}' requer '${tipoVetor}' ou '${tipoElemento}', mas recebeu '${tipoArgumento}'.`,
                            expressao.linha
                        );
                    }
                    return false;
                });

                await objeto.aceitar(this as any);
                this.instrucoes.push(
                    `newobj instance void ${tipoLista}::.ctor(class [mscorlib]System.Collections.Generic.IEnumerable\`1<!0>)`
                );
                for (let indice = 0; indice < argumentos.length; indice++) {
                    this.instrucoes.push('dup');
                    if (espalhados[indice]) {
                        await this.emitirConstrutoParaTipoEsperado(argumentos[indice], tipoVetor);
                        this.instrucoes.push(
                            `callvirt instance void ${tipoLista}::AddRange(class [mscorlib]System.Collections.Generic.IEnumerable\`1<!0>)`
                        );
                    } else {
                        await this.emitirConstrutoExigindoValor(argumentos[indice], tipoElemento);
                        this.instrucoes.push(`callvirt instance void ${tipoLista}::Add(!0)`);
                    }
                }
                return tipoVetor;
            }
            case 'encaixar': {
                conferirInteiros(argumentos.slice(0, 2));
                for (const item of argumentos.slice(2)) {
                    conferirElemento(item);
                }

                // Sem argumentos, como no interpretador, devolve o próprio vetor, sem alterá-lo.
                await objeto.aceitar(this as any);
                if (argumentos.length === 0) return tipoVetor;

                await this.emitirConstrutoExigindoValor(argumentos[0], 'inteiro');
                if (argumentos[1]) {
                    await this.emitirConstrutoExigindoValor(argumentos[1], 'inteiro');
                } else {
                    this.instrucoes.push('ldc.i4.0');
                }
                const omitidos = argumentos[1] ? 0 : QUANTIDADE_OMITIDA;
                this.instrucoes.push(`ldc.i4.${omitidos}`, `newobj instance void ${tipoLista}::.ctor()`);
                for (const item of argumentos.slice(2)) {
                    this.instrucoes.push('dup');
                    await this.emitirConstrutoExigindoValor(item, tipoElemento);
                    this.instrucoes.push(`callvirt instance void ${tipoLista}::Add(!0)`);
                }
                this.usaEncaixarVetor = true;
                this.instrucoes.push(
                    `call ${TIPO_LISTA_CIL}<!!0> 'encaixar_vetor'<${this.mapearTipoElementoCil(tipoElemento)}>(${TIPO_LISTA_CIL}<!!0>, int32, int32, int32, ${TIPO_LISTA_CIL}<!!0>)`
                );
                return tipoVetor;
            }
            case 'somar': {
                // Como no interpretador: números somam a partir de 0, lógicos contam como 1 e 0, e
                // textos se concatenam (o elemento nulo como `nulo`); o vetor vazio de textos dá
                // o número 0, aqui o texto `0`.
                exigirArgumentos(0, 0);
                const ehTexto = tipoEhTexto(tipoElemento);
                if (!tipoEhNumerico(tipoElemento) && tipoElemento !== 'logico' && !ehTexto) {
                    throw new ErroCompilador(
                        `Método 'somar' suportado apenas em vetores de números, lógicos e textos, mas recebeu '${tipoVetor}'.`,
                        expressao.linha
                    );
                }

                const tipoSoma = this.resolverTipoMetodoVetor(nome, tipoVetor);
                const lista = this.reservarLocalTemporario(tipoVetor);
                const soma = this.reservarLocalTemporario(tipoSoma);
                const indice = this.reservarLocalTemporario('inteiro');
                const corpo = this.gerarRotulo();
                const teste = this.gerarRotulo();

                await objeto.aceitar(this as any);
                this.emitirArmazenamentoVariavel(lista);
                this.instrucoes.push(ehTexto ? instrucaoCarregarTexto('') : tipoSoma === 'inteiro' ? 'ldc.i4.0' : 'ldc.r8 0.0');
                this.emitirArmazenamentoVariavel(soma);
                this.instrucoes.push('ldc.i4.0');
                this.emitirArmazenamentoVariavel(indice);
                this.instrucoes.push(`br ${teste}`);

                this.emitirRotulo(corpo);
                this.emitirCarregamentoVariavel(soma);
                this.emitirCarregamentoVariavel(lista);
                this.emitirCarregamentoVariavel(indice);
                this.instrucoes.push(`callvirt instance !0 ${tipoLista}::get_Item(int32)`);
                if (ehTexto) {
                    this.emitirTextoOuNulo();
                    this.instrucoes.push('call string [mscorlib]System.String::Concat(string, string)');
                } else {
                    this.instrucoes.push('add');
                }
                this.emitirArmazenamentoVariavel(soma);
                this.emitirCarregamentoVariavel(indice);
                this.instrucoes.push('ldc.i4.1', 'add');
                this.emitirArmazenamentoVariavel(indice);

                this.emitirRotulo(teste);
                this.emitirCarregamentoVariavel(indice);
                this.emitirCarregamentoVariavel(lista);
                this.instrucoes.push(`callvirt instance int32 ${tipoLista}::get_Count()`, `blt ${corpo}`);
                if (ehTexto) {
                    const naoVazio = this.gerarRotulo();
                    this.emitirCarregamentoVariavel(lista);
                    this.instrucoes.push(
                        `callvirt instance int32 ${tipoLista}::get_Count()`,
                        `brtrue ${naoVazio}`,
                        instrucaoCarregarTexto('0')
                    );
                    this.emitirArmazenamentoVariavel(soma);
                    this.emitirRotulo(naoVazio);
                }
                this.emitirCarregamentoVariavel(soma);
                return tipoSoma;
            }
            case 'paraTupla': {
                exigirArgumentos(0, 0);
                exigirElementoPrimitivo();

                const lista = this.reservarLocalTemporario(tipoVetor);
                const valido = this.gerarRotulo();
                await objeto.aceitar(this as any);
                this.emitirArmazenamentoVariavel(lista);
                this.emitirCarregamentoVariavel(lista);
                this.instrucoes.push(`callvirt instance int32 ${tipoLista}::get_Count()`, 'ldc.i4.2', `bge ${valido}`);
                this.instrucoes.push(
                    instrucaoCarregarTexto(MENSAGEM_PARA_TUPLA_CURTO),
                    'newobj instance void [mscorlib]System.Exception::.ctor(string)',
                    'throw'
                );
                this.emitirRotulo(valido);
                this.emitirCarregamentoVariavel(lista);
                this.instrucoes.push(`callvirt instance !0[] ${tipoLista}::ToArray()`);
                return `${tipoElemento}()`;
            }
            case 'ordenar':
                if (argumentos.length > 0) {
                    throw new ErroCompilador("'ordenar' com função de comparação ainda não é suportado.", expressao.linha);
                }
                exigirElementoPrimitivo();

                await objeto.aceitar(this as any);
                this.instrucoes.push('dup');
                if (tipoEhTexto(tipoElemento)) {
                    this.instrucoes.push('call class [mscorlib]System.StringComparer [mscorlib]System.StringComparer::get_Ordinal()');
                    this.instrucoes.push(
                        `callvirt instance void ${tipoLista}::Sort(class [mscorlib]System.Collections.Generic.IComparer\`1<!0>)`
                    );
                } else {
                    this.instrucoes.push(`callvirt instance void ${tipoLista}::Sort()`);
                }
                return tipoVetor;
            case 'juntar': {
                exigirArgumentos(0, 1);
                exigirElementoPrimitivo();
                if (argumentos[0] && !tipoEhTexto(this.resolverTipoConstruto(argumentos[0]))) {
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
                for (const metodo of [
                    `callvirt instance !0 ${tipoLista}::get_Item(int32)`,
                    `callvirt instance void ${tipoLista}::RemoveAt(int32)`,
                ]) {
                    this.emitirCarregamentoVariavel(lista);
                    this.emitirCarregamentoVariavel(lista);
                    this.instrucoes.push(`callvirt instance int32 ${tipoLista}::get_Count()`, 'ldc.i4.1', 'sub', metodo);
                }
                return tipoElemento;
            }
            case 'removerPrimeiro': {
                exigirArgumentos(0, 0);
                const lista = this.reservarLocalTemporario(tipoVetor);
                await objeto.aceitar(this as any);
                this.emitirArmazenamentoVariavel(lista);
                for (const metodo of [
                    `callvirt instance !0 ${tipoLista}::get_Item(int32)`,
                    `callvirt instance void ${tipoLista}::RemoveAt(int32)`,
                ]) {
                    this.emitirCarregamentoVariavel(lista);
                    this.instrucoes.push('ldc.i4.0', metodo);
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
        const conversivel = ['texto', 'caractere'].includes(tipoDestino)
            ? tipoEhPrimitivoSuportado(tipoOrigem)
            : tipoEhNumerico(tipoOrigem) || tipoEhTexto(tipoOrigem);
        if (!conversivel) {
            throw new ErroCompilador(`Não é possível converter '${tipoOrigem}' com '${nome}()'.`, expressao.linha);
        }

        await argumento.aceitar(this as any);
        if (tipoDestino === 'texto') {
            this.emitirConversaoParaTextoComoJavaScript(tipoOrigem);
            return 'texto';
        }

        if (tipoDestino === 'caractere') {
            if (tipoOrigem !== 'caractere') this.emitirTextoDeUmCaractere(tipoOrigem);
            return 'caractere';
        }

        if (tipoEhTexto(tipoOrigem)) {
            this.instrucoes.push(`ldc.i4 ${ESTILO_NUMERO_CONVERSAO}`);
            this.instrucoes.push(
                'call class [mscorlib]System.Globalization.CultureInfo [mscorlib]System.Globalization.CultureInfo::get_InvariantCulture()'
            );
            this.instrucoes.push(
                'call float64 [mscorlib]System.Double::Parse(string, valuetype [mscorlib]System.Globalization.NumberStyles, class [mscorlib]System.IFormatProvider)'
            );
        }

        const tipoNumerico = tipoEhTexto(tipoOrigem) ? 'numero' : tipoOrigem;
        if (tipoDestino === 'inteiro' && tipoNumerico === 'numero') {
            this.instrucoes.push('conv.ovf.i4');
        } else if (tipoDestino === 'numero' && tipoNumerico === 'inteiro') {
            this.instrucoes.push('conv.r8');
        }

        return tipoDestino;
    }

    /**
     * `caractere(x)` com o valor de `x` na pilha: troca-o pelo texto que o interpretador dá a
     * ele (o de `escreva`) e lança a mensagem do interpretador quando o texto não tem uma
     * letra só. Um texto nulo passa como `nulo`, como no interpretador.
     */
    private emitirTextoDeUmCaractere(tipoOrigem: string): void {
        this.emitirConversaoParaTexto(tipoOrigem);
        const texto = this.reservarLocalTemporario('texto');
        const valido = this.gerarRotulo();
        this.emitirArmazenamentoVariavel(texto);
        this.emitirCarregamentoVariavel(texto);
        this.instrucoes.push(`brfalse ${valido}`);
        this.emitirCarregamentoVariavel(texto);
        this.instrucoes.push('callvirt instance int32 [mscorlib]System.String::get_Length()', 'ldc.i4.1', `beq ${valido}`);
        this.instrucoes.push(instrucaoCarregarTexto(INICIO_MENSAGEM_CARACTERE));
        this.emitirCarregamentoVariavel(texto);
        this.instrucoes.push(
            instrucaoCarregarTexto(FIM_MENSAGEM_CARACTERE),
            'call string [mscorlib]System.String::Concat(string, string, string)',
            'newobj instance void [mscorlib]System.Exception::.ctor(string)',
            'throw'
        );
        this.emitirRotulo(valido);
        this.emitirCarregamentoVariavel(texto);
    }
}
