// Texto de um `numero` como o do interpretador, que é o `String(valor)` do JavaScript: `-0`
// vira `0`, e a notação científica só aparece com expoente de 21 em diante ou de -7 para
// baixo, com `e` minúsculo e o expoente sem zeros à esquerda (`1e+21`, `1.5e-7`). Parte do
// texto mais curto que o .NET produz na cultura invariante (os mesmos dígitos); quando
// ele vem em notação científica (`1E+20`, `1.234E-06`), os dígitos são remontados pela
// regra do JavaScript. Infinitos e `NaN` já saem como no JavaScript.
export const TEXTO_DE_NUMERO_CIL = `
.method assembly static string 'texto_de_numero'(float64 valor) cil managed
{
    .maxstack 5
    .locals init (string V_0, int32 V_1, string V_2, int32 V_3)
    ldarg.0
    ldc.r8 0.0
    bne.un diferente_de_zero
    ldstr "0"
    ret
  diferente_de_zero:
    ldarg.0
    box float64
    call class [mscorlib]System.Globalization.CultureInfo [mscorlib]System.Globalization.CultureInfo::get_InvariantCulture()
    call string [mscorlib]System.Convert::ToString(object, class [mscorlib]System.IFormatProvider)
    stloc.0
    ldloc.0
    ldc.i4.s 69
    callvirt instance int32 [mscorlib]System.String::IndexOf(char)
    stloc.1
    ldloc.1
    ldc.i4.0
    bge com_expoente
    ldloc.0
    ret
  com_expoente:
    ldloc.0
    ldloc.1
    ldc.i4.1
    add
    callvirt instance string [mscorlib]System.String::Substring(int32)
    call class [mscorlib]System.Globalization.CultureInfo [mscorlib]System.Globalization.CultureInfo::get_InvariantCulture()
    call int32 [mscorlib]System.Int32::Parse(string, class [mscorlib]System.IFormatProvider)
    stloc.3
    ldloc.3
    ldc.i4.s 21
    bge exponencial
    ldloc.3
    ldc.i4.s -7
    ble exponencial
    ldloc.0
    ldc.i4.0
    ldloc.1
    callvirt instance string [mscorlib]System.String::Substring(int32, int32)
    ldstr "-"
    ldstr ""
    callvirt instance string [mscorlib]System.String::Replace(string, string)
    ldstr "."
    ldstr ""
    callvirt instance string [mscorlib]System.String::Replace(string, string)
    stloc.2
    ldloc.3
    ldc.i4.0
    blt menor_que_um
    ldloc.2
    ldloc.3
    ldc.i4.1
    add
    ldc.i4.s 48
    callvirt instance string [mscorlib]System.String::PadRight(int32, char)
    stloc.2
    ldloc.2
    callvirt instance int32 [mscorlib]System.String::get_Length()
    ldloc.3
    ldc.i4.1
    add
    ble com_sinal
    ldloc.2
    ldloc.3
    ldc.i4.1
    add
    ldstr "."
    callvirt instance string [mscorlib]System.String::Insert(int32, string)
    stloc.2
    br com_sinal
  menor_que_um:
    ldstr "0."
    ldc.i4.s 48
    ldloc.3
    neg
    ldc.i4.1
    sub
    newobj instance void [mscorlib]System.String::.ctor(char, int32)
    ldloc.2
    call string [mscorlib]System.String::Concat(string, string, string)
    stloc.2
  com_sinal:
    ldarg.0
    ldc.r8 0.0
    bge positivo
    ldstr "-"
    ldloc.2
    call string [mscorlib]System.String::Concat(string, string)
    ret
  positivo:
    ldloc.2
    ret
  exponencial:
    ldloc.0
    ldc.i4.0
    ldloc.1
    callvirt instance string [mscorlib]System.String::Substring(int32, int32)
    ldloc.3
    ldc.i4.0
    bge expoente_positivo
    ldstr "e-"
    ldloc.3
    neg
    stloc.3
    br expoente_com_sinal
  expoente_positivo:
    ldstr "e+"
  expoente_com_sinal:
    ldloca.s 3
    call instance string [mscorlib]System.Int32::ToString()
    call string [mscorlib]System.String::Concat(string, string, string)
    ret
}
`;
