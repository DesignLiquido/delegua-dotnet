import { TIPO_LISTA_CIL } from './tipos';

// Bits do argumento `omitidos` de `encaixar_vetor`: argumentos que a chamada não informa.
export const POSICAO_OMITIDA = 1;
export const QUANTIDADE_OMITIDA = 2;

const LISTA_GENERICA = `${TIPO_LISTA_CIL}<!!T>`;

/**
 * `v.encaixar(posicao, quantidade, ...itens)`, como o `splice` do JavaScript que o
 * interpretador chama: posição negativa conta do fim, e as duas são limitadas ao vetor;
 * sem posição, começa em 0; sem quantidade, remove até o fim. Remove os elementos, insere
 * os itens no lugar deles e devolve um vetor novo com os removidos.
 */
export const ENCAIXAR_VETOR_CIL = `
.method assembly static ${LISTA_GENERICA} 'encaixar_vetor'<T>(${LISTA_GENERICA} colecao, int32 posicao, int32 quantidade, int32 omitidos, ${LISTA_GENERICA} itens) cil managed
{
    .maxstack 4
    .locals init (int32 V_0, ${LISTA_GENERICA} V_1)
    ldarg.0
    callvirt instance int32 ${LISTA_GENERICA}::get_Count()
    stloc.0
    ldarg.3
    ldc.i4.${POSICAO_OMITIDA}
    and
    brfalse posicao_informada
    ldc.i4.0
    starg.s 1
  posicao_informada:
    ldarg.1
    ldc.i4.0
    bge posicao_nao_negativa
    ldarg.1
    ldloc.0
    add
    starg.s 1
    ldarg.1
    ldc.i4.0
    bge posicao_pronta
    ldc.i4.0
    starg.s 1
    br posicao_pronta
  posicao_nao_negativa:
    ldarg.1
    ldloc.0
    ble posicao_pronta
    ldloc.0
    starg.s 1
  posicao_pronta:
    ldarg.3
    ldc.i4.${QUANTIDADE_OMITIDA}
    and
    brfalse quantidade_informada
    ldloc.0
    starg.s 2
  quantidade_informada:
    ldarg.2
    ldc.i4.0
    bge quantidade_nao_negativa
    ldc.i4.0
    starg.s 2
  quantidade_nao_negativa:
    ldarg.2
    ldloc.0
    ldarg.1
    sub
    ble quantidade_pronta
    ldloc.0
    ldarg.1
    sub
    starg.s 2
  quantidade_pronta:
    ldarg.0
    ldarg.1
    ldarg.2
    callvirt instance ${TIPO_LISTA_CIL}<!0> ${LISTA_GENERICA}::GetRange(int32, int32)
    stloc.1
    ldarg.0
    ldarg.1
    ldarg.2
    callvirt instance void ${LISTA_GENERICA}::RemoveRange(int32, int32)
    ldarg.0
    ldarg.1
    ldarg.s 4
    callvirt instance void ${LISTA_GENERICA}::InsertRange(int32, class [mscorlib]System.Collections.Generic.IEnumerable\`1<!0>)
    ldloc.1
    ret
}
`;
