"use strict";

// Python や JavaScript の書き方で書いたときに、PopCorn での書き方を教える診断。
// インタプリタの popcorn_lang/migration_hints.py と同じ考え方（表の中身もそろえる）。

// 他の言語の関数名・メソッド名（小文字）と、PopCorn の標準処理
const FOREIGN_FUNCTIONS = Object.freeze({
    print: "Display", println: "Display", printf: "Display", puts: "Display", echo: "Display",
    log: "Display", console: "Display", alert: "Display",
    len: "Length", size: "Length",
    upper: "Uppercase", touppercase: "Uppercase", toupper: "Uppercase",
    lower: "Lowercase", tolowercase: "Lowercase", tolower: "Lowercase",
    strip: "Trim",
    int: "Num", float: "Num", parseint: "Num", parsefloat: "Num", number: "Num",
    string: "Str", tostring: "Str",
    sorted: "Sort", reversed: "Reverse", push: "Append",
    mean: "Average", avg: "Average",
    includes: "Contains", indexof: "IndexOf", startswith: "StartsWith", endswith: "EndsWith",
    items: "Entries", enumerate: "Enumerate", zip: "Zip",
    json: "ToJson", stringify: "ToJson", dumps: "ToJson", loads: "FromJson", parse: "FromJson"
});

// 大文字で書いた値の名前（True >> Display. は、関数の呼び出しとして読まれる）
const VALUE_NAMES = Object.freeze({
    true: "true", false: "false", none: "null", null: "null", nil: "null", undefined: "null"
});

// `>> print.` のように、処理のつもりで書かれやすい小文字の名前
const ACTION_NAMES = new Set([
    "print", "println", "printf", "puts", "echo", "log", "console", "alert", "len",
    "upper", "lower", "strip", "push", "tostring", "touppercase", "tolowercase"
]);
// 標準処理の小文字のうち、処理のつもりで書かれやすいもの（動詞）。
// lines・date・sum のような、値の名前としてよく使う名前は入れない（popcorn_lang/migration_hints.py と同じ）
const VERB_PROCESSES = [
    "Display", "Debug", "Length", "Uppercase", "Lowercase", "Capitalize", "Trim", "Split", "Join",
    "Replace", "ReplaceAll", "Reverse", "Sort", "SortDesc", "Map", "Filter", "Reduce", "Round",
    "Floor", "Ceil", "Sqrt", "Append", "Prepend", "Insert", "Remove", "Unique", "Flatten",
    "Shuffle", "ToJson", "FromJson", "ReadFile", "WriteFile", "Fetch", "Sleep", "Throw"
];

// `>> name.` が、処理を呼ぶつもりの書きまちがいらしいとき、その処理名
function assignmentMistake(name) {
    const lower = name.toLowerCase();
    if (ACTION_NAMES.has(lower)) return FOREIGN_FUNCTIONS[lower];
    if (name !== lower) return undefined;
    return VERB_PROCESSES.find(process => process.toLowerCase() === lower);
}

// 大文字の名前が見つからないときの説明（True、Len、Print など）。なければ undefined
function unknownProcessMessage(name) {
    const lower = name.toLowerCase();
    if (VALUE_NAMES[lower]) {
        const value = VALUE_NAMES[lower];
        return value === "null"
            ? `「値がない」ことは 'null' と書きます（'${name}' の代わり）。`
            : `真偽値は小文字で '${value}' と書きます。`;
    }
    if (FOREIGN_FUNCTIONS[lower] && FOREIGN_FUNCTIONS[lower] !== name) {
        return `'${name}' という処理はありません。PopCorn では '>> ${FOREIGN_FUNCTIONS[lower]}' を使います。`;
    }
    return undefined;
}

// 行のはじめのキーワードと、その書き方
const LINE_KEYWORDS = [
    [/^\s*(?:if|elif|else\s+if)\b/, "PopCorn に if 文はありません。分岐は '値 >> Check:' の中に 'when 条件: 結果' と 'else: 結果' を並べて書きます。"],
    [/^\s*(?:for|while|foreach)\b/, "PopCorn に for や while はありません。要素ごとの処理は 'xs >> Map:' や 'Filter'、くり返しは 'Loop:' と 'Break' で書きます。"],
    [/^\s*(?:def|function|func|fn|fun)\s+[A-Za-z_]/, "関数は '(a, b) >> pop AddTwo:' のように、引数を左、名前を右に書き、本体を次の行から字下げします。"],
    [/^\s*return\b/, "関数の結果は、本体の最後の式がそのまま返ります。途中で抜けるときは '値 >> Return.' と書きます。"],
    [/^\s*(?:class|struct|interface)\s+[A-Za-z_]/, "PopCorn にクラスはありません。データは辞書で表し、処理は pop で定義した関数で書きます。"],
    [/^\s*(?:import|from|require|include|using)\s+[A-Za-z_]/, "ほかのファイルの関数は '\"lib/math.pop\" >> Use.' で読み込みます。"],
    [/^\s*(?:try|except|catch|finally)\b\s*[:{(]/, "エラーの受け止めは、大文字の 'Try:' と 'Catch:' で書きます。"]
];

// 行の中の記号と、その書き方（code は文字列とコメントを空白にした行）
const SYMBOLS = [
    [/===|!==/, "比較は '==' と '!=' です（型もいっしょに比べるので、=== は要りません）。"],
    [/=>/, "PopCorn にアロー関数はありません。'Map (@ * 2)' のように、@（いま流れてきた値）を使って書きます。"],
    [/\blambda\b/, "PopCorn に lambda はありません。'Map (@ * 2)' のように、@（いま流れてきた値）を使って書きます。"],
    [/&&/, "「かつ」は '&&' ではなく 'and' と書きます。"],
    [/\|\|/, "「または」は '||' ではなく 'or' と書きます。"],
    [/[-+*/%]=(?!=)/, "PopCorn に += などはありません。'x + 1 >> x.' のように、計算してから名前を付けなおします。"],
    [/(?<![=!<>])=(?![=>])/, "PopCorn に = の代入はありません。名前は右に書きます（例: '5 >> x.'）。"],
    [/(?<![!=<>])!(?!=)/, "「〜でない」は '!' ではなく 'not' と書きます。"],
    [/\b(?:print|console\s*\.\s*log|puts|echo)\s*\(/, "表示は '値 >> Display.' と書きます。"],
    [/\.\s*[a-z_]\w*\s*\(/, "PopCorn に .method() の呼び出しはありません。'値 >> 処理名' とパイプでつなぎます。"]
];

// code: maskNonCode した行。最初に見つかった、他の言語の書き方（{ index, length, message }）を返す
function otherLanguageSyntax(code) {
    for (const [pattern, message] of LINE_KEYWORDS) {
        const match = pattern.exec(code);
        if (match) {
            const start = match[0].length - match[0].trimStart().length;
            return { index: start, length: match[0].trim().length || 1, message };
        }
    }
    for (const [pattern, message] of SYMBOLS) {
        const match = pattern.exec(code);
        if (match) return { index: match.index, length: match[0].length, message };
    }
    return undefined;
}

module.exports = { assignmentMistake, otherLanguageSyntax, unknownProcessMessage, FOREIGN_FUNCTIONS };
