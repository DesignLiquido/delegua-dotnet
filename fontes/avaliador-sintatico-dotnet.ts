import { AvaliadorSintatico, Literal } from '@designliquido/delegua';

/**
 * Parser de Delégua que lembra quais literais numéricos foram escritos com ponto
 * decimal. O lexador entrega `7.0` como o número `7`, sem o texto original; aqui o
 * texto é recuperado pela linha e pelas colunas do símbolo, para que `7.0` seja
 * `numero`, e não `inteiro`, como `7`.
 */
export class AvaliadorSintaticoDotnet extends AvaliadorSintatico {
    // Linhas do código em análise; preencha antes de chamar `analisar`.
    codigo: string[] = [];
    literaisDecimais = new WeakSet<Literal>();

    async primario(): Promise<any> {
        const simbolo: any = this.simbolos[this.atual];
        const construto = await super.primario();
        if (
            construto instanceof Literal &&
            simbolo?.tipo === 'NUMERO' &&
            Number.isInteger(construto.valor) &&
            this.escritoComPontoDecimal(simbolo)
        ) {
            this.literaisDecimais.add(construto);
        }
        return construto;
    }

    private escritoComPontoDecimal(simbolo: any): boolean {
        const linha = this.codigo[Number(simbolo.linha) - 1];
        if (linha === undefined || !simbolo.colunaInicio || !simbolo.colunaFim) {
            return false;
        }

        const texto = linha.slice(simbolo.colunaInicio - 1, simbolo.colunaFim);
        return /^\d+\.\d+$/.test(texto) && Number(texto) === Number(simbolo.literal);
    }
}
