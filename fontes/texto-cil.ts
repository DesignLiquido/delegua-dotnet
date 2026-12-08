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
};
