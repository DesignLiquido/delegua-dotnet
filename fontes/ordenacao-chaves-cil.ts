// O interpretador enumera índices de array antes das demais chaves de um objeto.
// A metade inferior de cada chave de ordenação preserva a posição original.
// `assembly`, e não `private`: os métodos de classe também chamam os auxiliares globais.
export const ORDENAR_CHAVES_CIL = `
.method assembly static void 'ordenar_chaves_dicionario'(string[] chaves) cil managed
{
    .maxstack 5
    .locals init (uint64[] ordem, int32 posicao, string chave, uint32 indice)
    ldarg.0
    ldlen
    conv.i4
    newarr [mscorlib]System.UInt64
    stloc.0
    br testar_posicao
  classificar_chave:
    ldarg.0
    ldloc.1
    ldelem.ref
    stloc.2
    ldloc.2
    ldloca.s 3
    call bool [mscorlib]System.UInt32::TryParse(string, uint32&)
    brfalse chave_comum
    ldloc.3
    ldc.i4.m1
    beq chave_comum
    ldloc.2
    ldloca.s 3
    call instance string [mscorlib]System.UInt32::ToString()
    call bool [mscorlib]System.String::op_Equality(string, string)
    brtrue gravar_ordem
  chave_comum:
    ldc.i4.m1
    stloc.3
  gravar_ordem:
    ldloc.0
    ldloc.1
    ldloc.3
    conv.u8
    ldc.i4.s 32
    shl
    ldloc.1
    conv.u8
    or
    stelem.i8
    ldloc.1
    ldc.i4.1
    add
    stloc.1
  testar_posicao:
    ldloc.1
    ldloc.0
    ldlen
    conv.i4
    blt classificar_chave
    ldloc.0
    ldarg.0
    call void [mscorlib]System.Array::Sort<uint64, string>(!!0[], !!1[])
    ret
}
`;
