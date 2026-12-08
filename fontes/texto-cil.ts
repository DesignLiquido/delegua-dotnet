// Métodos auxiliares de texto que reproduzem os métodos de `String` do JavaScript usados
// pelo interpretador. Cada um é anexado ao módulo só quando usado (`auxiliaresDeTexto`).
export const AUXILIARES_DE_TEXTO_CIL: Record<string, string> = {
    // `texto.substituir(a, b)`: como `String.prototype.replace` com texto, troca só a
    // primeira ocorrência de `a`, comparando unidades UTF-16 (ordinal).
    substituir_primeira: `
.method assembly static string 'substituir_primeira'(string texto, string antigo, string novo) cil managed
{
    .maxstack 5
    .locals init (int32 V_0)
    ldarg.0
    ldarg.1
    ldc.i4.4
    callvirt instance int32 [mscorlib]System.String::IndexOf(string, valuetype [mscorlib]System.StringComparison)
    stloc.0
    ldloc.0
    ldc.i4.0
    bge encontrado
    ldarg.0
    ret
  encontrado:
    ldarg.0
    ldc.i4.0
    ldloc.0
    callvirt instance string [mscorlib]System.String::Substring(int32, int32)
    ldarg.2
    ldarg.0
    ldloc.0
    ldarg.1
    callvirt instance int32 [mscorlib]System.String::get_Length()
    add
    callvirt instance string [mscorlib]System.String::Substring(int32)
    call string [mscorlib]System.String::Concat(string, string, string)
    ret
}
`,
    // `texto.fatiar(inicio, fim)` e `texto.subtexto(inicio, fim)`: como `String.prototype.slice`,
    // posição negativa conta do fim, posições fora do texto são limitadas a ele, e o fim antes
    // do início dá o texto vazio. Sem fim, quem chama passa `int32` máximo.
    fatiar_texto: `
.method assembly static int32 'posicao_de_fatia'(int32 posicao, int32 tamanho) cil managed
{
    .maxstack 2
    ldarg.0
    ldc.i4.0
    bge nao_negativa
    ldarg.0
    ldarg.1
    add
    starg.s 0
    ldarg.0
    ldc.i4.0
    bge nao_negativa
    ldc.i4.0
    ret
  nao_negativa:
    ldarg.0
    ldarg.1
    ble dentro_do_texto
    ldarg.1
    ret
  dentro_do_texto:
    ldarg.0
    ret
}

.method assembly static string 'fatiar_texto'(string texto, int32 inicio, int32 fim) cil managed
{
    .maxstack 4
    .locals init (int32 V_0)
    ldarg.0
    callvirt instance int32 [mscorlib]System.String::get_Length()
    stloc.0
    ldarg.1
    ldloc.0
    call int32 'posicao_de_fatia'(int32, int32)
    starg.s 1
    ldarg.2
    ldloc.0
    call int32 'posicao_de_fatia'(int32, int32)
    starg.s 2
    ldarg.2
    ldarg.1
    bgt nao_vazio
    ldstr ""
    ret
  nao_vazio:
    ldarg.0
    ldarg.1
    ldarg.2
    ldarg.1
    sub
    callvirt instance string [mscorlib]System.String::Substring(int32, int32)
    ret
}
`,
    // `texto.dividir(separador, limite)`: como `String.prototype.split` com texto, um vetor
    // com os pedaços entre as ocorrências do separador (com separador vazio, um pedaço por
    // unidade UTF-16). Como no interpretador, só um limite positivo corta o vetor.
    dividir_texto: `
.method assembly static class [mscorlib]System.Collections.Generic.List\`1<string> 'dividir_texto'(string texto, string separador, int32 limite) cil managed
{
    .maxstack 5
    .locals init (class [mscorlib]System.Collections.Generic.List\`1<string> V_0, int32 V_1)
    ldarg.1
    callvirt instance int32 [mscorlib]System.String::get_Length()
    brtrue com_separador
    newobj instance void class [mscorlib]System.Collections.Generic.List\`1<string>::.ctor()
    stloc.0
    ldc.i4.0
    stloc.1
    br teste_caractere
  proximo_caractere:
    ldloc.0
    ldarg.0
    ldloc.1
    ldc.i4.1
    callvirt instance string [mscorlib]System.String::Substring(int32, int32)
    callvirt instance void class [mscorlib]System.Collections.Generic.List\`1<string>::Add(!0)
    ldloc.1
    ldc.i4.1
    add
    stloc.1
  teste_caractere:
    ldloc.1
    ldarg.0
    callvirt instance int32 [mscorlib]System.String::get_Length()
    blt proximo_caractere
    br limitar
  com_separador:
    ldarg.0
    ldc.i4.1
    newarr string
    dup
    ldc.i4.0
    ldarg.1
    stelem.ref
    ldc.i4.0
    callvirt instance string[] [mscorlib]System.String::Split(string[], valuetype [mscorlib]System.StringSplitOptions)
    newobj instance void class [mscorlib]System.Collections.Generic.List\`1<string>::.ctor(class [mscorlib]System.Collections.Generic.IEnumerable\`1<!0>)
    stloc.0
  limitar:
    ldarg.2
    ldc.i4.0
    ble fim
    ldloc.0
    callvirt instance int32 class [mscorlib]System.Collections.Generic.List\`1<string>::get_Count()
    ldarg.2
    ble fim
    ldloc.0
    ldarg.2
    ldloc.0
    callvirt instance int32 class [mscorlib]System.Collections.Generic.List\`1<string>::get_Count()
    ldarg.2
    sub
    callvirt instance void class [mscorlib]System.Collections.Generic.List\`1<string>::RemoveRange(int32, int32)
  fim:
    ldloc.0
    ret
}
`,
    // `texto.encontrar(subtexto, inicio)`: como `String.prototype.indexOf`, o início é
    // limitado ao texto (negativo vale 0, além do fim vale o tamanho) e a busca é ordinal.
    encontrar_em_texto: `
.method assembly static int32 'encontrar_em_texto'(string texto, string subtexto, int32 inicio) cil managed
{
    .maxstack 4
    ldarg.2
    ldc.i4.0
    bge nao_negativo
    ldc.i4.0
    starg.s 2
  nao_negativo:
    ldarg.2
    ldarg.0
    callvirt instance int32 [mscorlib]System.String::get_Length()
    ble dentro_do_texto
    ldarg.0
    callvirt instance int32 [mscorlib]System.String::get_Length()
    starg.s 2
  dentro_do_texto:
    ldarg.0
    ldarg.1
    ldarg.2
    ldc.i4.4
    callvirt instance int32 [mscorlib]System.String::IndexOf(string, int32, valuetype [mscorlib]System.StringComparison)
    ret
}
`,
};
