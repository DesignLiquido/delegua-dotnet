// Índice de vetor, tupla ou texto como no interpretador: negativo conta do fim, e fora
// do intervalo (leitura ou escrita) lança uma exceção com a mensagem dele.
export const NORMALIZAR_INDICE_CIL = `
.method assembly static int32 'normalizar_indice'(int32 tamanho, int32 indice, string mensagem) cil managed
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
    bge fora_do_intervalo
    ldarg.1
    ret
  fora_do_intervalo:
    ldarg.2
    newobj instance void [mscorlib]System.Exception::.ctor(string)
    throw
}

.method assembly static int32 'normalizar_indice_colecao'(class [mscorlib]System.Collections.ICollection colecao, int32 indice, string mensagem) cil managed
{
    .maxstack 3
    ldarg.0
    callvirt instance int32 [mscorlib]System.Collections.ICollection::get_Count()
    ldarg.1
    ldarg.2
    call int32 'normalizar_indice'(int32, int32, string)
    ret
}
`;

export const MENSAGEM_INDICE_VETOR = 'Índice do vetor fora do intervalo.';
export const MENSAGEM_INDICE_TUPLA = 'Índice da tupla fora de intervalo.';
export const MENSAGEM_INDICE_TEXTO = 'Índice fora do tamanho.';
