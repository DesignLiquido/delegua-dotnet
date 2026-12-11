# delegua-dotnet

Compilador de Delégua para .NET, escrito em TypeScript. Gera um arquivo `.il` com instruções CIL (*Common Intermediate Language*) que o `ilasm` pode montar em um executável.

## Como executar

Com Node.js 22 e Yarn Classic, execute estes comandos na raiz do repositório.

```sh
yarn install --frozen-lockfile
yarn executar exemplos/classe-pessoa.delegua
```

A CLI grava `classe-pessoa.il` ao lado do arquivo de entrada. Se a variável de ambiente `ILASM` apontar para o montador, ou se houver um `ilasm` no `PATH`, também monta `classe-pessoa.exe` e gera `classe-pessoa.runtimeconfig.json` com base no runtime .NET instalado.

O runtime escolhido é o mais novo instalado; para fixar uma linha, defina `RUNTIME_DOTNET` (por exemplo, `8.0`). A CLI aceita `-s, --saida <diretório>` para gravar os arquivos em outro lugar, `--somente-il` para gerar só o `.il` e `-e, --executar` para rodar o programa depois de montar; `--help` lista as opções.

Com o montador encontrado e o runtime .NET instalado, rode o executável a partir da raiz do repositório. O exemplo imprime `Ada`.

```sh
dotnet exemplos/classe-pessoa.exe
```

No Windows, use `where.exe ilasm` para conferir se o montador está no `PATH` e `dotnet --list-runtimes` para conferir se há um runtime `Microsoft.NETCore.App` instalado. Se precisar localizar o montador, consulte a documentação do Visual Studio ou o pacote de runtime para Windows x64. [Documentação do `ilasm`](https://learn.microsoft.com/dotnet/framework/tools/ilasm-exe-il-assembler) · [Pacote `runtime.win-x64.Microsoft.NETCore.ILAsm`](https://www.nuget.org/packages/runtime.win-x64.Microsoft.NETCore.ILAsm)

Erros léxicos, sintáticos e de geração de código interrompem a compilação antes da geração do `.il`. A CLI exibe a linha e a mensagem do primeiro erro, como `erro: linha 2: Esperado expressão.`

## Estado atual

| Recurso | Emissão de CIL |
| --- | --- |
| Variáveis e expressões | `var`, inclusive tipada sem valor inicial (começa nula, como no interpretador) e sem tipo recebendo um real depois de um inteiro (`var x = 1` e `x = 2.5`), `const` (também `constante` e `fixo`), atribuição (também como valor, encadeada e por índice, em `var y = x = 1` e `var w = v[0] = 9`), atribuição múltipla (`a, b = b, a`), atribuição composta (`+=`, `-=`, `*=`, `/=`, `%=`, `\=`, `**=`), também em elementos de elementos (`d["a"][0] += 1`), `++` e `--` em variáveis, propriedades e elementos de vetor e de dicionário, aritmética com `+`, `-`, `*`, `/`, `%`, `**` e `\` (divisão inteira), comparações, `e`, `ou`, `não`, o ternário `condição ? a : b` e `escreva` com formatação. Blocos, casos de `escolha` e blocos de `tente` têm escopo próprio. Comentários `//` e `/* */` são aceitos. |
| Controle de fluxo | `se` / `senão`, `enquanto`, `fazer ... enquanto`, `para`, `para` com mais de uma variável (`para (var i, j = 0, 10; …)`), `para cada` (em vetores, tuplas e textos, e em dicionários com `para cada {chave, valor} em d`), `escolha`, `continua` e `sustar`. |
| Conversões | `texto()`, `inteiro()`, `numero()`, `real()`, `logico()` e `caractere()` entre valores primitivos. |
| Funções | Funções com parâmetros tipados, valores padrão de parâmetro (`b: inteiro = a * 2`, que podem usar os parâmetros anteriores), chamadas, retornos e recursão. Parâmetros sem tipo valem quando o tipo de retorno é explícito ou a função não devolve valor: o tipo vem dos argumentos das chamadas, que precisam concordar. Funções e métodos leem e alteram as variáveis de topo. |
| Vetores e tuplas | Literais, leitura por índice (índice negativo conta do fim, como em `v[-1]`), atribuição por índice em vetores (tuplas são imutáveis) e `tamanho()`. Vetores também aceitam `adicionar()`, `empilhar()`, `inclui()`, `contem()`, `ordenar()`, `juntar()`, `remover()`, `removerPrimeiro()`, `removerUltimo()`, `inverter()`, `fatiar()`, `somar()`, `concatenar()`, `encaixar()` e `paraTupla()`. Tuplas aceitam `t.primeiro`, `t.segundo` etc. Intervalos como `v[1:3]`, `v[:3]`, `v[-2:]` e `v[::2]` valem em vetores, tuplas e textos, com passo, inclusive negativo (`v[::-1]`). Um literal de vetor assume o tipo do destino, como em `var v: inteiro[] = []` e `var r: número[] = [1, 2]`. |
| Dicionários | Literais com chaves primitivas e valores primitivos, vetores, dicionários, tuplas ou objetos, leitura e atribuição por chave, `tamanho()`, `chaves()` e `valores()`. A anotação `dicionario<texto, inteiro>` vale em variáveis, parâmetros, retornos e propriedades. O dicionário vazio `{}` assume o tipo do destino. |
| Texto | O tipo `caractere` (literal `'a'` e índice de texto) se comporta como texto. Concatenação com `+`, interpolação com `${expressão}`, comparação de ordem (`<`, `>`), leitura por índice (`t[0]`, `t[-1]`) e métodos como `tamanho()`, `aparar()`, `substituir()` (troca a primeira ocorrência), `dividir()` (devolve um vetor de textos), `fatiar()`, `encontrar()` e `maiusculo()`. |
| Nulo | `nulo` em textos, vetores, tuplas, dicionários e objetos (em variáveis, argumentos, retornos, propriedades e elementos) e em variáveis `inteiro`, `número` e `lógico`. `== nulo` e `!= nulo`, `caso nulo` em `escolha`, e `escreva`, concatenação e interpolação mostram `nulo`. Uma conta ou comparação de ordem com operando nulo lança o erro do interpretador (`Operando nulo em operação aritmética '+'.`). |
| Exceções | `tente` com `pegue`, `senão` e `finalmente`, em qualquer combinação, e `falhar` com qualquer valor que `escreva` mostra (a mensagem é o texto do valor). `pegue erro { }` guarda o erro numa variável, com `erro.mensagem` e `erro.paraTexto()` (`escreva(erro)` mostra a mensagem), e `falhar erro` o relança. `retorna`, `sustar` e `continua` valem dentro de `tente`, `pegue`, `senão` e `finalmente`. |
| Classes | Campos, métodos de instância, `isto`, construtores explícitos ou padrão, herança simples, `super(...)` com argumentos, `super.metodo()` e polimorfismo: uma instância de subclasse pode ser usada onde se espera a classe base, e a sobrescrita é executada. Propriedades primitivas sem valor inicial começam com `0` ou `falso`. Um método `paraTexto()` dá o texto do objeto em `escreva`, na concatenação e na interpolação. |

Os intervalos retornam uma coleção nova do mesmo tipo e seguem o interpretador: limites e passo inteiros, limite final exclusivo, limites negativos contando do fim, e limites além da coleção ignorados. Na herança, uma sobrescrita precisa ter a mesma assinatura do método da base. Como no interpretador, o construtor da classe base só executa quando a derivada chama `super(...)`, e uma classe sem construtor usa o da base mais próxima que tiver um.

`escreva`, a concatenação e a interpolação convertem valores para texto como o interpretador de Delégua: lógicos aparecem como `verdadeiro` e `falso`, e números usam ponto decimal em qualquer cultura. Com a saída redirecionada para um arquivo ou outro programa, o executável escreve em UTF-8.

`escreva` também mostra vetores, tuplas e dicionários como o interpretador: `[1, "a", verdadeiro]`, `(1, "a", verdadeiro)`, `['a', 'b']` para caracteres e `{"a":1}`, e em JSON os vetores e dicionários aninhados num dicionário (`{"a":[1,2]}`). Um objeto sem `paraTexto()` aparece como `<[ Pessoa métodos=[construtor] propriedades=[nome] ]>`. A concatenação e a interpolação usam os mesmos textos. Números muito grandes ou muito pequenos usam a notação do JavaScript, como `1e+21`. Com vários argumentos, como em `escreva(1, 2)`, escreve todos numa linha, separados por espaço.

Índices de vetor, tupla e texto seguem o interpretador: um índice negativo conta do fim. Um índice fora do intervalo lança um erro com a mensagem do interpretador (por exemplo, `Índice do vetor fora do intervalo.`), que `tente ... pegue` captura.

### Limitações conhecidas

- Funções aninhadas, funções anônimas, interfaces e classes abstratas ou estáticas estão fora do suporte atual.
- Uma função com parâmetro sem tipo não pode ser chamada com tipos diferentes (`fala("oi")` e `fala(3)`), e precisa do tipo de retorno explícito se devolver valor.
- Uma variável, um parâmetro ou um retorno anotados `inteiro` truncam o real que recebem (`var y: inteiro = 2.9` guarda `2`), como no interpretador. Propriedades e elementos de coleção `inteiro` não aceitam reais.
- `dicionario` sem os tipos (`dicionario<texto, inteiro>`) não serve como tipo de parâmetro, retorno ou propriedade.
- `leia`, `tipo de`, listas por compreensão e `importar` ainda não são compilados.
- `nulo` em `inteiro`, `número` e `lógico` só vale em variáveis: o literal como argumento, retorno, propriedade ou elemento de coleção é erro de compilação, e uma variável nula entregue a um desses lugares lança um erro em execução (o interpretador entrega `nulo`). `var x = nulo` sem tipo assume o tipo da primeira atribuição, que precisa ser dedutível na declaração; senão, declare o tipo. Chamar um método ou ler um índice de um valor nulo lança `NullReferenceException`.
- Propriedades `inteiro`, `número` e `lógico` não recebem `nulo`.
- `pegue (erro: Excecao)` e `pegue (erro: Objeto)` capturam qualquer erro; com outro tipo, o `pegue` nunca captura, porque `falhar` com objeto não é compilado. Num erro do próprio .NET (como `NullReferenceException`), `erro.mensagem` traz a mensagem do .NET.
- `escreva` não mostra vetores de objetos ou de tuplas nem dicionários com valores objeto.
- `**` e `/` sempre produzem `número`, assim como literais com ponto decimal (`7.0`). `%` dá o resto com o sinal do divisor (`-7 % 3` é `2`), como o interpretador. `%` e `\` entre inteiros com divisor zero lançam `DivideByZeroException`.
- Numa condição, um número é falso só quando vale zero; textos, vetores e objetos são verdadeiros, mesmo vazios, e falsos só quando nulos.
- `texto()` e `juntar()` escrevem lógicos como `true` e `false`, como o interpretador.

## Mapeamento de tipos

| Delégua | CIL |
| --- | --- |
| `inteiro` | `int32` |
| `número`, `real`, `decimal` | `float64` |
| `lógico` | `bool` |
| `texto`, `caractere` | `string` |
| `vazio` | `void` |
| Vetor de `T` | `List<T>` |
| Tupla de `T` | `T[]` |
| Dicionário com valores de tipo `V` | `Dictionary<string, V>` |

O CIL gerado usa tipos estáticos. Os inteiros têm 32 bits.

Em dicionários, `chaves()` retorna textos. As chaves que representam índices de vetor aparecem primeiro, em ordem numérica. As demais seguem a ordem de inserção. `valores()` acompanha essa ordem. Uma chave ausente é exibida como `nulo` por `escreva()`, inclusive através de uma variável inicializada com essa leitura. Numa conta, a leitura de uma chave ausente lança o erro de operando nulo; como argumento, retorno, propriedade ou elemento de coleção, lança um erro em execução.

## Arquitetura

O compilador reaproveita o `Lexador` e o `AvaliadorSintatico` de Delégua. A classe `CompiladorDotnet` percorre a árvore sintática por meio de `VisitanteDeleguaInterface` e emite CIL textual. O desenho segue a arquitetura de `delegua-llvm`. [Delégua](https://github.com/DesignLiquido/delegua) · [delegua-llvm](https://github.com/DesignLiquido/delegua-llvm)

## Testes

```bash
yarn testes-unitarios
```

Os testes unitários verificam o CIL gerado e os erros de compilação. Eles precisam apenas das dependências Node.js do projeto.

Os testes de integração montam e executam o CIL no .NET. A maioria compara a saída do executável com a do interpretador de Delégua para o mesmo programa. Para incluí-los na suíte, defina `ILASM` com o caminho do montador. Servem o `ilasm` do .NET moderno, dos pacotes NuGet `runtime.<rid>.Microsoft.NETCore.ILAsm` (como `runtime.linux-x64.Microsoft.NETCore.ILAsm` no Linux), e o `ilasm.exe` do .NET Framework, em `C:\Windows\Microsoft.NET\Framework64\v4.0.30319`. O exemplo abaixo usa PowerShell.

```powershell
$env:ILASM = 'C:\caminho\para\ilasm.exe'
yarn testes-unitarios --runInBand
```

O workflow `.github/workflows/testes.yml` roda as duas suítes a cada push em `principal` e em pull requests: no Linux com o `ilasm` moderno, e no Windows com o moderno e com o do .NET Framework, cada um com os programas rodando no runtime 8 e no mais novo instalado. Localmente, a integração usa o runtime mais novo; para escolher uma linha, defina `RUNTIME_DOTNET` (por exemplo, `8.0`).
