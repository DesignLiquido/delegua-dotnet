export class ErroCompilador extends Error {
    coluna?: number;

    constructor(
        mensagem: string,
        public linha?: number
    ) {
        super(mensagem);
        this.name = 'ErroCompilador';
    }
}
