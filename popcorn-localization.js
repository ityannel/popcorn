(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.PopCornLocalization = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const ERROR_NAMES = new Map([
    ["SyntaxError", "文法エラー"],
    ["LexerError", "字句エラー"],
    ["ParseError", "文法エラー"],
    ["RuntimeError", "実行時エラー"],
    ["EvaluatorError", "評価エラー"],
    ["TypeError", "型エラー"],
    ["NameError", "名前エラー"],
    ["IndexError", "参照エラー"],
    ["KeyError", "キーエラー"],
    ["ValueError", "値エラー"],
    ["IOError", "入出力エラー"],
    ["NetworkError", "通信エラー"],
    ["SystemError", "システムエラー"],
    ["UserError", "プログラムからのエラー"],
    ["AssertionError", "テスト失敗"],
    ["PlaygroundError", "Playgroundエラー"],
  ]);

  function errorLine(value) {
    const text = String(value ?? "");
    const match = text.match(/\b(?:at|on)\s+line\s+(\d+)\b/i)
      || text.match(/(\d+)\s*行目/);
    return match ? Number(match[1]) : null;
  }

  function unquote(text) {
    const quoted = /^'(.*)'$/.exec(text);
    if (quoted) return quoted[1];
    const names = { "a name": "名前", "a process name": "処理名", "a number": "数", "a string": "文字列", "an operator": "演算子", "the end of the file": "ファイルの終わり" };
    return names[text] || text;
  }

  function translateMessage(message) {
    const exact = new Map([
      ["Division by zero", "0 で割ることはできません。"],
      ["'~' cannot be put before a value; to drop the fraction, write 'x >> Trunc'", "~ は値の前には付けられません。小数点以下を捨てるときは x >> Trunc と書きます。"],
      ["After a value, '~' must be directly followed by + - * / % or ^, like 'a ~/ b'", "値のうしろの ~ は、+ - * / % ^ のすぐ前に付けます（例: a ~/ b）。"],
      ["Div was removed; write 'a ~/ b' instead", "Div はなくなりました。代わりに a ~/ b と書きます。"],
      ["Modulo by zero", "0 を使った剰余計算はできません。"],
      ["Numeric result is NaN or Infinity", "数値計算の結果が NaN または無限大になりました。"],
      ["Check requires a final else branch", "Check の最後には else が必要です。"],
      ["Check requires at least one 'when' branch", "Check には少なくとも 1 つの when 分岐が必要です。"],
      ["Check requires an else branch", "Check には else が必要です。"],
      ["Sqrt requires a non-negative Num", "Sqrt には 0 以上の数を渡してください。"],
      ["Log requires a positive Num", "Log には 0 より大きい数を渡してください。"],
      ["Log base must be positive and not 1", "Log の底は、0 より大きく、1 以外の数にしてください。"],
      ["Round digits must be a whole number (Num)", "Round の桁数には整数を指定してください（例: Round(2)）。"],
      ["Floor digits must be a whole number (Num)", "Floor の桁数には整数を指定してください（例: Floor(2)）。"],
      ["Ceil digits must be a whole number (Num)", "Ceil の桁数には整数を指定してください（例: Ceil(2)）。"],
      [
        "Single-quoted strings do not interpolate; use a double-quoted string to insert values",
        "単一引用符 ' の文字列では、{…} は補間されず、そのまま文字になります。値を入れたいときは、二重引用符 \" の文字列を使います。",
      ],
      ["Check predicate must return Bool", "Check の when 条件は Bool を返す必要があります。"],
      ["Filter block must return Bool", "Filter のブロックは Bool を返す必要があります。"],
      ["Map stream requires a list", "Map にはリストを渡してください。"],
      ["Filter stream requires a list", "Filter にはリストを渡してください。"],
      ["Count stream requires a list", "Count にはリストを渡してください。"],
      ["Count block must return Bool", "Count のブロックは Bool を返す必要があります。"],
      ["Reduce stream requires a list", "Reduce にはリストを渡してください。"],
      ["Reduce stream requires non-empty list", "初期値のない Reduce には空でないリストを渡してください。"],
      ["Sort stream requires a list", "Sort にはリストを渡してください。"],
      ["SortDesc stream requires a list", "SortDesc にはリストを渡してください。"],
      ["Group stream requires a list", "Group にはリストを渡してください。"],
      ["Update stream requires a dictionary", "Update には辞書を渡してください。"],
      ["Break can only be used inside Loop", "Break は Loop の中でのみ使用できます。"],
      ["Return can only be used inside a pop function", "Return は pop で定義した関数の中でのみ使用できます。"],
      ["when condition must return Bool", "when の条件式は Bool を返す必要があります。"],
      ["A value list requires at least two values", "値リストには2個以上の値が必要です。"],
      ["Try requires a matching Catch block", "Try の直後には Catch ブロックが必要です。"],
      ["Catch must immediately follow a Try block", "Catch は Try ブロックの直後に書く必要があります。"],
      ["Cannot mix labeled and unlabeled branches in Fork", "Fork の中でラベル付き分岐とラベルなし分岐を混ぜることはできません。"],
      ["Function definitions are only allowed at top level", "関数定義（pop）はプログラムのいちばん外側にだけ書けます。"],
      ["Unclosed string literal", "文字列が閉じられていません。"],
      ["Unclosed interpolation", "文字列補間の { が閉じられていません。"],
      ["Digits after ':' in interpolation must be from 0 to 100", "文字列補間の「:」のあとの桁数は、0 から 100 にしてください（例: {x:8}）。"],
    ]);
    if (exact.has(message)) return exact.get(message);

    const undefinedMath = message.match(/^(Pow|Exp|\^) is undefined for this value$/);
    if (undefinedMath) return `「${undefinedMath[1]}」は、この値では計算できません。`;

    const fixedDigits = message.match(/^'\{\.\.\.:(\d+)\}' in a string needs a Num, got (\w+)$/);
    if (fixedDigits) return `文字列補間の {…:${fixedDigits[1]}} には数を渡してください（渡されたのは ${fixedDigits[2]} です）。`;

    let match = message.match(/^A ':' body runs to the end of its line; start '([^']+)' on a new line$/);
    if (match) return `「:」のあとの本体は、その行の終わりまでです。「${match[1]}」は次の行に書いてください。`;
    match = message.match(/^Blocks are written with ':' and indentation, not braces: start (.+) with ':'$/);
    if (match) return `ブロックは { } ではなく、「:」と字下げで書きます。${match[1]} を「:」で始めて、本体を次の行から字下げしてください。`;
    match = message.match(/^Write the body of (.+?) on the next line, indented(?:; for one expression, write '(.+)')?$/);
    if (match) return match[2]
      ? `${match[1]} の本体は、次の行から字下げして書きます。式 1 つだけなら「${match[2]}」と書けます。`
      : `${match[1]} の本体は、次の行から字下げして書きます。`;
    match = message.match(/^A one-line ':' body cannot end with 'when'; start the next branch on a new line, or write the body on the next line$/);
    if (match) return "同じ行に書いた本体は、後ろに when を付けられません。本体を次の行に書いてください。";
    match = message.match(/^Expected an indented body after ':' in (.+)$/);
    if (match) return `「:」のあとに本体がありません。同じ行に書くか、次の行から字下げして書いてください（${match[1]}）。`;
    match = message.match(/^Expected ':' to start (.+?), but got (.+)$/);
    if (match) return `${match[1]} の本体は「:」で始めてください（「${unquote(match[2])}」が見つかりました）。`;
    match = message.match(/^'(\w+) (\w+)' is not allowed as a process-name body; write a block: '.+'$/);
    if (match) return `「${match[2]}」は処理名渡しでは書けません。「${match[1]}:」のようにブロックで書いてください。`;
    match = message.match(/^Variable '([^']+)' is not defined\.?$/);
    if (match) return `変数「${match[1]}」は定義されていません。`;
    match = message.match(/^Function '([^']+)' is not defined\.?$/);
    if (match) return `関数「${match[1]}」は定義されていません。`;
    match = message.match(/^Cannot call '([^']+)' without '>>'$/);
    if (match) return `関数「${match[1]}」は >> の右側で呼び出してください。`;
    match = message.match(/^Function '([^']+)' expects (?:at least )?(\d+)(?: to (\d+))? values?, got (\d+)$/);
    if (match) {
      const atLeast = /expects at least /.test(message);
      const want = match[3] ? `${match[2]}〜${match[3]} 個` : atLeast ? `${match[2]} 個以上` : `${match[2]} 個`;
      return `関数「${match[1]}」には値を ${want}渡します（${match[4]} 個渡されました）。`;
    }
    match = message.match(/^'([^']+)' does not take a ':' block$/);
    if (match) return `「${match[1]}」には「:」のブロックを渡せません。`;
    match = message.match(/^'([^']+)' has no process parameter (?:left )?to take a ':' block$/);
    if (match) return `「${match[1]}」には、ブロックを受け取る処理引数（大文字の引数）がもう残っていません。`;
    match = message.match(/^'([^']+)' of '([^']+)' is given twice \(in parentheses and as a block\)$/);
    if (match) return `「${match[2]}」の「${match[1]}」が、丸括弧とブロックの両方で渡されています。`;
    match = message.match(/^'([^']+)' of '([^']+)' is a value, not a process$/);
    if (match) return `「${match[2]}」の「${match[1]}」は値の引数です。ブロックでは渡せません。`;
    match = message.match(/^'\[([^\]]+)\]' of '([^']+)' takes values$/);
    if (match) return `「${match[2]}」の「[${match[1]}]」には値だけを渡します。`;
    match = message.match(/^A parameter with a default is written 'value >> name'$/);
    if (match) return "省略できる引数は「既定値 >> 名前」と書きます。";
    match = message.match(/^Expected parameter name after '>>', got (.+)$/);
    if (match) return `「>>」のあとに引数の名前が必要です（${unquote(match[1])} が見つかりました）。`;
    match = message.match(/^The first parameter \(the value that flows in\) cannot be a process parameter$/);
    if (match) return "1 番目の引数（流れてくる値）は、処理引数にできません。";
    match = message.match(/^Parameter '([^']+)' is written twice$/);
    if (match) return `引数「${match[1]}」が 2 回書かれています。`;
    match = message.match(/^'\[([^\]]+)\]' must be the last parameter$/);
    if (match) return `「[${match[1]}]」は、いちばん最後の引数にします。`;
    match = message.match(/^A function cannot have both '\[([^\]]+)\]' and parameters with defaults$/);
    if (match) return `「[${match[1]}]」と、省略できる引数は、同じ関数にいっしょに書けません。`;
    match = message.match(/^Parameter '([^']+)' needs a default because an earlier parameter has one$/);
    if (match) return `引数「${match[1]}」にも既定値が必要です（前の引数に既定値があるため）。`;
    match = message.match(/^Comparison operator '([^']+)' is non-associative$/);
    if (match) return `比較演算子「${match[1]}」は連続して並べられません。and でつないでください。`;
    match = message.match(/^Recursion is too deep \(more than (\d+) nested function calls\)/);
    if (match) return `関数の呼び出しが深すぎます（${match[1]} 段を超えました）。自分を呼ぶのを止める場合（Return や Check の分岐）があるか確かめてください`;
    if (/^Recursion is too deep for the browser\b/.test(message)) return "関数の呼び出しが，ブラウザで動かせる深さを超えました。自分を呼ぶのを止める場合（Return や Check の分岐）があるか確かめてください";
    match = message.match(/^Missing '\.' at the end of the statement$/);
    if (match) return "文の終わりに「.」がありません";
    match = message.match(/^A pipeline cannot be followed by '([^']+)'; .*like '(.+)'$/);
    if (match) return `パイプラインのあとに「${match[1]}」は続けられません。結果で計算するときは、パイプラインを ( ) で囲みます（例: ${match[2]}）`;
    match = message.match(/^Expected '\.' at the end of the statement, but got (.+)$/);
    if (match) return `文の終わりに「.」が必要ですが、${match[1]} が見つかりました`;
    match = message.match(/^Sort keys cannot be compared: (\w+) and (\w+)$/);
    if (match) return `Sort のキーの ${match[1]} と ${match[2]} は比べられません。キーの型をそろえてください`;
    match = message.match(/^Sort keys must be Num, Str, or a List of them; got (\w+)$/);
    if (match) return `Sort のキーには、数・文字列、またはそれらのリストを使います（${match[1]} が返されました）`;
    match = message.match(/^Format has no value for \{(\d+)\} \((\d+) value\(s\) given\)$/);
    if (match) return `Format の {${match[1]}} に入れる値がありません（渡された値は ${match[2]} 個です）`;
    match = message.match(/^Cannot cast '(.*)' \((\w+)\) to Num$/);
    if (match) return `「${match[1]}」（${match[2]}）は数に変換できません`;
    match = message.match(/^Invalid Slice range \((-?\d+), (-?\d+)\): start comes after end$/);
    if (match) return `Slice の範囲 (${match[1]}, ${match[2]}) は、始まりが終わりより後ろです`;
    match = message.match(/^Update cannot set a field inside '([^']+)' because it is (\w+), not Dict$/);
    if (match) return `「${match[1]}」は ${match[2]} なので、その中のフィールドは Update で書きかえられません`;
    match = message.match(/^Invalid regular expression for (\w+): (.+)$/);
    if (match) return `${match[1]} の正規表現が正しくありません（${match[2]}）`;
    match = message.match(/^Unexpected character (.+)$/);
    if (match) return `使用できない文字 ${match[1]} があります。`;
    match = message.match(/^Unexpected token ([^(]+)\s*\((.*)\)$/);
    if (match) return `予期しない記号「${match[2]}」があります。`;
    match = message.match(/^Expected ([^,]+), but got (.+)$/);
    if (match) return `「${unquote(match[1])}」が必要ですが、「${unquote(match[2])}」が見つかりました。`;
    match = message.match(/^Key '([^']+)' is not (?:defined|found in dict)\.?$/);
    if (match) return `辞書にキー「${match[1]}」がありません。`;
    match = message.match(/^Index (.+) out of bounds\.?$/);
    if (match) return `添字 ${match[1]} は範囲外です。`;

    const stdlib = translateStdlib(message);
    if (stdlib) return stdlib;

    return message;
  }

  const PARAM_NAMES = { length: "長さ", count: "回数", width: "幅", size: "大きさ", n: "個数", divisor: "割る数", base: "基数", part: "探す文字", fill: "うめる文字" };

  const REQUIRES_WORDS = [
    [/,\s*or\b/g, " か"],
    [/\bList or Str\b/g, "リストか文字列"],
    [/\bList of Str, Num, Bool or null\b/g, "文字・数・真偽・null のリスト"],
    [/\bList of Str\b/g, "文字列のリスト"],
    [/\bLists of the same length\b/g, "長さの同じリスト"],
    [/\bnon-empty List\b/g, "空でないリスト"],
    [/\bwhole Nums\b/g, "整数"],
    [/\bwhole Num\b/g, "整数"],
    [/\bStr, Num or Bool\b/g, "文字・数・真偽"],
    [/\bList\b/g, "リスト"],
    [/\bDict\b/g, "辞書"],
    [/\bNum\b/g, "数"],
    [/\bStr\b/g, "文字列"],
    [/\bBool\b/g, "真偽"],
    [/\bone-character\s+/g, "1 文字の"],
    [/\bvalid code point\b/g, "正しい文字コード"],
    [/\b(?:a|an) (?=[^\s])/g, ""],
    [/\bfrom (-?\d+) to (-?\d+)\b/g, "$1〜$2"],
    [/\bor\b/g, "か"],
    [/\band\b/g, "と"],
  ];

  function translateStdlib(message) {
    const fixed = [
      [/^(\w+) requires min <= max$/, (m) => `「${m[1]}」は、最小を最大以下にしてください`],
      [/^(\w+) (\w+) must not be 0$/, (m) => `「${m[1]}」の${PARAM_NAMES[m[2]] || m[2]}は 0 にできません`],
      [/^(\w+) (\w+) must not be negative$/, (m) => `「${m[1]}」の${PARAM_NAMES[m[2]] || m[2]}は 0 以上にしてください`],
      [/^(\w+) (\w+) must be at least (\d+)$/, (m) => `「${m[1]}」の${PARAM_NAMES[m[2]] || m[2]}は ${m[3]} 以上にしてください`],
      [/^(\w+) base must be from (\d+) to (\d+)$/, (m) => `「${m[1]}」の基数は ${m[2]}〜${m[3]} にしてください`],
      [/^(\w+) (\w+) must not be empty$/, (m) => `「${m[1]}」の${PARAM_NAMES[m[2]] || m[2]}は空にできません`],
      [/^(\w+) fill must be one character$/, (m) => `「${m[1]}」のうめる文字は 1 文字にしてください`],
      [/^Sample n must not be larger than the List$/, () => "Sample の個数が、リストの長さより多いです"],
      [/^FromBase cannot read '(.*)' in base (\d+)$/, (m) => `「${m[1]}」は ${m[2]} 進数として読めません`],
      [/^ParseDate cannot read '(.*)'$/, (m) => `「${m[1]}」は日付として読めません`],
      [/^ParseCsv cannot read the CSV: (.+)$/, (m) => `CSV として読めません（${m[1]}）`],
      [/^Base64Decode cannot read the text as Base64 of UTF-8$/, () => "Base64 として読めません"],
      [/^(\w+) timestamp is out of range$/, (m) => `「${m[1]}」の時刻が、扱える範囲の外です`],
      [/^(\w+) received a date that does not exist$/, (m) => `「${m[1]}」に、存在しない日付が渡されました`],
      [/^(\w+) would create too many items$/, (m) => `「${m[1]}」の結果が多すぎます`],
      [/^Distance inputs are too long$/, () => "Distance の文字列が長すぎます"],
      [/^SetPath requires a non-empty path$/, () => "SetPath の道すじは、空にできません"],
      [/^SetPath can only go inside Dict or List$/, () => "SetPath は、辞書かリストの中にだけ進めます"],
      [/^(Ask|AskJson) needs the environment variable (\w+)$/, (m) => `「${m[1]}」を使うには、設定の「秘密の値」に ${m[2]} を入れてください`],
      [/^(Ask|AskJson) needs a model: set the environment variable (\w+) or the option model$/, (m) => `「${m[1]}」にはモデル名が必要です。設定の「秘密の値」に ${m[2]} を入れるか、オプション model で指定してください`],
      [/^(\w+) could not reach '(.*)' from the browser \(the site may not allow requests from web pages\): (.*)$/, (m) => `「${m[1]}」は ${m[2]} につながりませんでした。そのサイトが、Web ページからの呼び出しを許していないのかもしれません（${m[3]}）`],
      [/^(\w+) failed: HTTP Error (\d+): (.*)$/, (m) => `「${m[1]}」は失敗しました（状態 ${m[2]}${m[3] ? `: ${m[3]}` : ""}）`],
      [/^(POPCORN_AI_URL) must start with http:\/\/ or https:\/\/$/, (m) => `${m[1]} は http:// か https:// で始めてください`],
      [/^(POPCORN_AI_PROTOCOL) must be one of: (.+)$/, (m) => `${m[1]} は ${m[2]} のどちらかにしてください`],
      [/^(Ask|AskJson) option '(.+)' is not known$/, (m) => `「${m[1]}」のオプション「${m[2]}」は、ありません`],
      [/^(Ask|AskJson) option (\w+) must be (?:a )?(Str|Num)(.*)$/, (m) => `「${m[1]}」のオプション ${m[2]} は ${m[3] === "Str" ? "文字列" : "数"} にしてください`],
      [/^(Ask|AskJson) options must be a Dict$/, (m) => `「${m[1]}」のオプションは辞書で渡してください`],
      [/^(Ask|AskJson) was refused with status (\d+)(?:: (.*))?$/, (m) => `「${m[1]}」は、送り先に断られました（状態 ${m[2]}${m[3] ? `: ${m[3]}` : ""}）`],
      [/^(Ask|AskJson) could not reach the AI: (.+)$/, (m) => `「${m[1]}」は AI につながりませんでした（${m[2]}）`],
      [/^(Ask|AskJson) got a reply that is not JSON$/, (m) => `「${m[1]}」は、JSON でない答えを受け取りました`],
      [/^(Ask|AskJson) got a reply in an unexpected shape \(protocol: (\w+)\)$/, (m) => `「${m[1]}」が受け取った答えは、${m[2]} の形ではありませんでした。POPCORN_AI_PROTOCOL と URL を確かめてください`],
      [/^AskJson could not read the reply as JSON$/, () => "AskJson は、AI の答えを JSON として読めませんでした"],
      [/^SetPath keys for a Dict must be Str$/, () => "SetPath で辞書に入るキーは、文字列にしてください"],
    ];
    for (const [pattern, build] of fixed) {
      const m = pattern.exec(message);
      if (m) return build(m);
    }
    const requires = /^([A-Z][A-Za-z0-9]*) requires (.+)$/.exec(message);
    if (requires) {
      let rest = requires[2];
      for (const [pattern, text] of REQUIRES_WORDS) rest = rest.replace(pattern, text);
      return `「${requires[1]}」には、${rest.replace(/\s{2,}/g, " ").trim()} を渡してください`;
    }
    return null;
  }

  function localizeError(value) {
    const original = String(value ?? "").trim();
    if (!original) return "不明なエラーが発生しました。";

    const line = errorLine(original);
    let text = original
      .replace(/\s+\b(?:at|on)\s+line\s+\d+(?:,\s*column\s+\d+)?\b\.?/gi, "")
      .trim();
    let title = "エラー";
    const prefix = text.match(/^([A-Za-z]+Error):\s*/);
    if (prefix) {
      title = ERROR_NAMES.get(prefix[1]) || "エラー";
      text = text.slice(prefix[0].length);
    }

    const warning = text.match(/^Warning:\s*/);
    if (warning) {
      title = "注意";
      text = text.slice(warning[0].length);
    }

    const translated = translateMessage(text);
    const punctuation = /[。.!?]$/.test(translated) ? "" : "。";
    const lineText = line ? `（${line}行目）` : "";
    return `${title}: ${translated}${punctuation}${lineText}`;
  }

  return { errorLine, localizeError };
});
