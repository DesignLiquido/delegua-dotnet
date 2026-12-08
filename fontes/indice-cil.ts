// Índice de vetor, tupla ou texto como no interpretador: negativo conta do fim, e fora
// do intervalo lança uma exceção com a mensagem dele. `acrescimo` vale 1 na escrita em
// vetor, que aceita o índice igual ao tamanho (acrescenta um elemento).
export const NORMALIZAR_INDICE_CIL = `
.method assembly static int32 'normalizar_indice'(int32 tamanho, int32 indice, int32 acrescimo, string mensagem) cil managed
{
    .maxstack 3
    ldarg.1
    ldc.i4.0
    bge nao_negativo
    ldarg.1
    ldarg.0
    add
    starg.s 1
  nao_negativo:
    ldarg.1
    ldc.i4.0
    blt fora_do_intervalo
    ldarg.1
    ldarg.0
    ldarg.2
    add
    bge fora_do_intervalo
    ldarg.1
    ret
  fora_do_intervalo:
    ldarg.3
    newobj instance void [mscorlib]System.Exception::.ctor(string)
    throw
}

.method assembly static int32 'normalizar_indice_colecao'(class [mscorlib]System.Collections.ICollection colecao, int32 indice, int32 acrescimo, string mensagem) cil managed
{
    .maxstack 4
    ldarg.0
    callvirt instance int32 [mscorlib]System.Collections.ICollection::get_Count()
    ldarg.1
    ldarg.2
    ldarg.3
    call int32 'normalizar_indice'(int32, int32, int32, string)
    ret
}
`;

export const MENSAGEM_INDICE_VETOR = 'Índice do vetor fora do intervalo.';
export const MENSAGEM_INDICE_TUPLA = 'Índice da tupla fora de intervalo.';
export const MENSAGEM_INDICE_TEXTO = 'Índice fora do tamanho.';
