"""03 標準関数図鑑のデータ（lp/zukan-data.js）を作る。

並ぶ関数は、仕様書（popcorn_specification.md）の「標準関数一覧」の表と同じ。
ここには、図鑑に出す一言（日本語・英語）、例のコード、入出力の形（SIG_TABLE）、
タップで入れかわる入力（ALTS）を書く。例は「入力の値 → 関数の箱 → 値 …」の流れにして、
箱をひとつ通るごとの値を本物の処理系で計算する（毎回かわるものや、外に働きかけるものだけ、答えを書く）。

    python3 tools/build_zukan.py

仕様書に関数が増えたら、ENTRIES と SIG_TABLE に足してから作り直す（tests/test_zukan.py が見張る）。
"""

from __future__ import annotations

import asyncio
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from popcorn_lang import pop_stdlib  # noqa: E402
from popcorn_lang.environment import Environment  # noqa: E402
from popcorn_lang.evaluator import Evaluator, format_popcorn_str  # noqa: E402
from popcorn_lang.lexer import Lexer  # noqa: E402
from popcorn_lang.parser import Parser  # noqa: E402

SPEC = ROOT / "popcorn_specification.md"
OUTPUT = ROOT / "lp" / "zukan-data.js"

# 図鑑の「タイプ」。仕様書の分類をまとめたもの
TYPES = [
    ("flow", "ながれ", "Flow", ("ストリーム", "制御")),
    ("num", "数", "Number", ("数値",)),
    ("text", "文字", "Text", ("文字列",)),
    ("list", "まとまり", "Collection", ("コレクション",)),
    ("conv", "変換", "Convert", ("型", "値", "変換", "JSON")),
    ("time", "時間", "Time", ("時間",)),
    ("io", "外と話す", "Outside", ("入出力", "AI")),
    ("test", "テスト", "Test", ("テスト", "エラー")),
]

# 名前: (日本語の一言, English, 例のコード（None なら DOCS の最初の例）, 書いておく答え (ja, en)（None なら計算する）)
ENTRIES = {
    # ながれ
    "Map": ("ひとつずつ変える", "Change each item", "[1, 2, 3] >> Map (@ * 2).", None),
    "Filter": ("合うものだけ残す", "Keep the ones that match", "[1, 2, 3, 4] >> Filter (@ % 2 == 0).", None),
    "Count": ("合うものを数える", "Count the ones that match", "[3, 8, 5, 10] >> Count (@ > 4).", None),
    "Any": ("ひとつでも合えば true", "true if any matches", "[72, 45, 90] >> Any (@ < 60).", None),
    "All": ("ぜんぶ合えば true", "true if all match", "[72, 85, 90] >> All (@ >= 60).", None),
    "Reduce": ("ひとつにまとめる", "Fold into one value", "[1, 2, 3] >> Reduce(10) Add.", None),
    "Sort": ("小さい順に並べる", "Sort small to big", "[3, 1, 2] >> Sort.", None),
    "SortDesc": ("大きい順に並べる", "Sort big to small", "[3, 1, 2] >> SortDesc.", None),
    "Group": ("なかま分けする", "Sort into groups", '["apple", "avocado", "banana"] >> Group (@ >> First).', None),
    "Fork": ("いくつかに分けて計算", "Branch into several results", "[3, 8, 4] >> Fork(Sum, Max).", None),
    "Update": ("辞書の一部を書きかえる", "Rewrite part of a Dict", '{"name": "Ada", "score": 10} >> Update:\n    15 >> @::score.', None),
    "Check": ("条件で分かれる", "Branch on conditions", '7 >> Check:\n    when @ > 5: "big"\n    else: "small"', None),
    "Loop": ("止めるまでくり返す", "Repeat until Break", "1 >> Loop:\n    @ >> Break when @ > 50.\n    @ * 2.", None),
    "Try / Catch": ("エラーを受け止める", "Catch an error", '"abc" >> Try:\n    @ >> Num.\nCatch:\n    0.', None),
    "Return": ("関数をここで終える", "End a function here", '(n) >> pop Sign2:\n    "zero" >> Return when n == 0.\n    "not zero".\n\n0 >> Sign2.', None),
    "Break": ("Loop をここで終える", "End a Loop here", "0 >> Loop:\n    @ >> Break when @ >= 3.\n    @ + 1.", None),
    # 数
    "Add": ("足す・つなげる", "Add or join", "(2, 3) >> Add.", None),
    "Div": ("割り算（整数）", "Whole-number division", "(17, 5) >> Div.", None),
    "Sum": ("合計", "Total", "[1, 2, 3] >> Sum.", None),
    "Average": ("平均", "Average", "[70, 80, 90] >> Average.", None),
    "Max": ("いちばん大きい", "The biggest", "[3, 9, 4] >> Max.", None),
    "Min": ("いちばん小さい", "The smallest", "[3, 9, 4] >> Min.", None),
    "Round": ("四捨五入", "Round", "3.14159 >> Round(2).", None),
    "Abs": ("マイナスを取る", "Drop the minus sign", "-7 >> Abs.", None),
    "Fixed": ("小数の桁をそろえた文字", "Text with fixed decimals", "3.1 >> Fixed(2).", None),
    "Floor": ("切り捨て", "Round down", "3.7 >> Floor.", None),
    "Ceil": ("切り上げ", "Round up", "3.2 >> Ceil.", None),
    "Sqrt": ("平方根", "Square root", "16 >> Sqrt.", None),
    "Pow": ("累乗", "Power", "(2, 10) >> Pow.", None),
    "Exp": ("e の累乗", "e to the power", "1 >> Exp >> Round(5).", None),
    "Log": ("対数", "Logarithm", "8 >> Log(2).", None),
    "Sin": ("サイン", "Sine", "90 >> Radians >> Sin >> Round(5).", None),
    "Cos": ("コサイン", "Cosine", "0 >> Radians >> Cos >> Round(5).", None),
    "Tan": ("タンジェント", "Tangent", "45 >> Radians >> Tan >> Round(5).", None),
    "Pi": ("円周率", "Pi", "Pi >> Round(5).", None),
    "E": ("ネイピア数", "Euler's number", "E >> Round(5).", None),
    "Random": ("ランダムな整数", "A random whole number", "(1, 6) >> Random.", ("1〜6 のどれか", "Any of 1 to 6")),
    "Range": ("数を並べる", "A run of numbers", "(1, 5) >> Range.", None),
    "Sign": ("プラスかマイナスか", "Plus or minus", None, None),
    "Trunc": ("小数を切り落とす", "Cut off the decimals", None, None),
    "Clamp": ("範囲に収める", "Keep within a range", None, None),
    "Between": ("範囲の中か", "Is it in a range?", None, None),
    "Mod": ("あまり", "Remainder", "17 >> Mod(5).", None),
    "Gcd": ("最大公約数", "Greatest common divisor", None, None),
    "Lcm": ("最小公倍数", "Least common multiple", None, None),
    "Factorial": ("階乗", "Factorial", None, None),
    "Product": ("ぜんぶ掛ける", "Multiply them all", None, None),
    "Median": ("まん中の値", "The middle value", None, None),
    "Mode": ("いちばん多い値", "The most common value", None, None),
    "Variance": ("分散", "Variance", None, None),
    "StdDev": ("標準偏差", "Standard deviation", None, None),
    "Cumulative": ("ここまでの合計", "Running totals", None, None),
    "Atan": ("アークタンジェント", "Arctangent", None, None),
    "Asin": ("アークサイン", "Arcsine", "1 >> Asin >> Degrees >> Round.", None),
    "Acos": ("アークコサイン", "Arccosine", "0 >> Acos >> Degrees >> Round.", None),
    "Atan2": ("点の向きの角度", "Angle to a point", None, None),
    "Degrees": ("ラジアンを度に", "Radians to degrees", "Pi / 2 >> Degrees.", None),
    "Radians": ("度をラジアンに", "Degrees to radians", None, None),
    "Hypot": ("斜辺の長さ", "Hypotenuse", None, None),
    "Cbrt": ("立方根", "Cube root", None, None),
    "IsPrime": ("素数か", "Is it prime?", None, None),
    "ToBase": ("n 進数の文字に", "To base-n text", None, None),
    "FromBase": ("n 進数を数に", "From base-n text", None, None),
    "Log2": ("2 が底の対数", "Log base 2", None, None),
    "Log10": ("10 が底の対数", "Log base 10", None, None),
    "Percentile": ("何パーセントの位置の値", "Value at a percentile", "[1, 2, 3, 4, 5] >> Percentile(50).", None),
    "BitAnd": ("ビットの AND", "Bitwise AND", None, None),
    "BitOr": ("ビットの OR", "Bitwise OR", None, None),
    "BitXor": ("ビットの XOR", "Bitwise XOR", None, None),
    "ShiftLeft": ("ビットを左へ", "Shift bits left", None, None),
    "ShiftRight": ("ビットを右へ", "Shift bits right", None, None),
    # 文字
    "Uppercase": ("大文字に", "To uppercase", '"pop" >> Uppercase.', None),
    "Lowercase": ("小文字に", "To lowercase", '"POP" >> Lowercase.', None),
    "Trim": ("前後の空白を取る", "Trim spaces at both ends", '"  hi  " >> Trim.', None),
    "Split": ("区切って分ける", "Split by a separator", '"a,b,c" >> Split(",").', None),
    "Replace": ("置きかえる", "Replace", '"pop corn" >> Replace("corn", "star").', None),
    "Join": ("つなげて文字に", "Join into text", '["a", "b", "c"] >> Join("-").', None),
    "Format": ("{0} に値を入れる", "Fill in {0}", '("{0} + {1}", 2, 3) >> Format.', None),
    "StartsWith": ("○○で始まるか", "Starts with?", '"popcorn" >> StartsWith("pop").', None),
    "EndsWith": ("○○で終わるか", "Ends with?", '"main.pop" >> EndsWith(".pop").', None),
    "PadStart": ("前を埋めて長さをそろえる", "Pad at the start", '"5" >> PadStart(3, "0").', None),
    "PadEnd": ("うしろを埋めて長さをそろえる", "Pad at the end", '"5" >> PadEnd(3, ".").', None),
    "Match": ("パターンに合うか", "Matches a pattern?", '"a1b2" >> Match("[0-9]").', None),
    "FindAll": ("パターンに合う所をぜんぶ", "Find every match", '"a1b22c3" >> FindAll("[0-9]+").', None),
    "ReplaceAll": ("パターンでぜんぶ置きかえる", "Replace every match", '"a1b22" >> ReplaceAll("[0-9]+", "#").', None),
    "Capitalize": ("最初だけ大文字", "Capitalize the first letter", None, None),
    "TitleCase": ("単語の頭を大文字", "Capitalize each word", None, None),
    "SwapCase": ("大文字と小文字を入れかえ", "Swap upper and lower case", None, None),
    "TrimStart": ("前の空白を取る", "Trim spaces at the start", None, None),
    "TrimEnd": ("うしろの空白を取る", "Trim spaces at the end", None, None),
    "TrimPrefix": ("頭の○○を取る", "Remove a prefix", None, None),
    "TrimSuffix": ("おしりの○○を取る", "Remove a suffix", None, None),
    "Lines": ("行ごとに分ける", "Split into lines", None, None),
    "Words": ("単語ごとに分ける", "Split into words", None, None),
    "Chars": ("1 文字ずつに分ける", "Split into characters", None, None),
    "Center": ("まん中にそろえる", "Center the text", None, None),
    "Truncate": ("長い文字を切りつめる", "Shorten long text", None, None),
    "Wrap": ("決まった幅で折り返す", "Wrap at a width", None, None),
    "IsBlank": ("空っぽか", "Is it blank?", None, None),
    "Occurrences": ("何回出てくるか", "How many times it appears", None, None),
    "CodePoint": ("文字の番号", "Character code", None, None),
    "FromCodePoint": ("番号を文字に", "Code to character", None, None),
    "SnakeCase": ("snake_case に", "To snake_case", None, None),
    "KebabCase": ("kebab-case に", "To kebab-case", None, None),
    "CamelCase": ("camelCase に", "To camelCase", None, None),
    "Distance": ("どれだけちがうか", "How different two texts are", None, None),
    "Capture": ("かっこの中を取り出す", "Pull out the groups", None, None),
    "CaptureAll": ("かっこの中をぜんぶ取り出す", "Pull out every group", None, None),
    "Basename": ("パスのファイル名", "File name of a path", None, None),
    "Dirname": ("パスのフォルダ", "Folder of a path", None, None),
    "Extension": ("拡張子", "File extension", None, None),
    "JoinPath": ("パスをつなぐ", "Join path parts", None, None),
    # まとまり
    "Length": ("長さ・個数", "Length", "[4, 5, 6] >> Length.", None),
    "Reverse": ("逆さまにする", "Reverse", "[1, 2, 3] >> Reverse.", None),
    "Get": ("番号やキーで取り出す", "Get by index or key", '{"a": 1, "b": 2} >> Get("b").', None),
    "First": ("最初のひとつ", "The first one", "[7, 8, 9] >> First.", None),
    "Last": ("最後のひとつ", "The last one", "[7, 8, 9] >> Last.", None),
    "IndexOf": ("どこにあるか", "Where it is", '["a", "b", "c"] >> IndexOf("c").', None),
    "Set": ("ひとつを置きかえる", "Replace one item", "[1, 2, 3] >> Set(1, 9).", None),
    "Remove": ("ひとつ取りのぞく", "Remove one item", '{"a": 1, "b": 2} >> Remove("a").', None),
    "Keys": ("キーの一覧", "List of keys", '{"a": 1, "b": 2} >> Keys.', None),
    "Values": ("値の一覧", "List of values", '{"a": 1, "b": 2} >> Values.', None),
    "Entries": ("キーと値の組", "Key and value pairs", '{"a": 1, "b": 2} >> Entries.', None),
    "Merge": ("辞書を合わせる", "Merge two Dicts", '({"a": 1}, {"b": 2}) >> Merge.', None),
    "Contains": ("入っているか", "Is it in there?", "[1, 2, 3] >> Contains(2).", None),
    "Append": ("うしろに足す", "Add to the end", "[1, 2] >> Append(3).", None),
    "Prepend": ("前に足す", "Add to the front", "[2, 3] >> Prepend(1).", None),
    "Insert": ("途中に差しこむ", "Insert in the middle", "[1, 3] >> Insert(1, 2).", None),
    "Repeat": ("くり返す", "Repeat", '"ab" >> Repeat(3).', None),
    "Slice": ("一部を切り出す", "Cut out a part", "[1, 2, 3, 4, 5] >> Slice(1, 3).", None),
    "Array": ("0 で埋めたリスト", "A list of zeros", "3 >> Array.", None),
    "Zip": ("同じ位置どうしを組にする", "Pair items by position", "([1, 2], [10, 20]) >> Zip.", None),
    "Unique": ("ダブりを消す", "Remove duplicates", "[1, 2, 2, 3, 1] >> Unique.", None),
    "Flatten": ("入れ子を一段ほどく", "Unnest one level", "[[1, 2], [3]] >> Flatten.", None),
    "Enumerate": ("番号をつける", "Number the items", '["a", "b"] >> Enumerate.', None),
    "FromEntries": ("組から辞書を作る", "Build a Dict from pairs", '[["a", 1], ["b", 2]] >> FromEntries.', None),
    "GetPath": ("奥の方まで取り出す", "Get from deep inside", '{"a": {"b": [5, 6]}} >> GetPath(["a", "b", 1]).', None),
    "Take": ("前からいくつか", "The first few", None, None),
    "Drop": ("前からいくつか捨てる", "Skip the first few", None, None),
    "TakeLast": ("うしろからいくつか", "The last few", None, None),
    "Chunk": ("いくつかずつに区切る", "Split into chunks", None, None),
    "Sliding": ("窓をずらして並べる", "Sliding windows", None, None),
    "Rotate": ("ぐるっと回す", "Rotate", None, None),
    "Compact": ("null を取りのぞく", "Remove nulls", None, None),
    "Union": ("どちらかにあるもの", "In either", None, None),
    "Intersect": ("両方にあるもの", "In both", None, None),
    "Difference": ("片方にだけあるもの", "Only in the first", None, None),
    "Transpose": ("行と列を入れかえ", "Swap rows and columns", None, None),
    "Cartesian": ("すべての組み合わせ", "Every pairing", None, None),
    "Combinations": ("いくつか選ぶ組み合わせ", "Ways to choose k", None, None),
    "Shuffle": ("ランダムに並べかえ", "Shuffle", "[1, 2, 3, 4] >> Shuffle.", ("[3, 1, 4, 2] など", "e.g. [3, 1, 4, 2]")),
    "Sample": ("ランダムにいくつか選ぶ", "Pick some at random", "[1, 2, 3, 4] >> Sample(2).", ("[4, 1] など", "e.g. [4, 1]")),
    "Tally": ("それぞれ何個あるか", "Count each value", None, None),
    "CountOf": ("○○が何個あるか", "How many of one value", None, None),
    "IsEmpty": ("空っぽか", "Is it empty?", None, None),
    "Pick": ("キーを選んで残す", "Keep some keys", None, None),
    "Omit": ("キーを選んで外す", "Drop some keys", None, None),
    "Invert": ("キーと値を入れかえ", "Swap keys and values", None, None),
    "DeepMerge": ("奥まで辞書を合わせる", "Merge deeply", None, None),
    "SetPath": ("奥の方を書きかえる", "Set deep inside", None, None),
    # 変換
    "Type": ("型の名前", "Name of the type", "[1, 2] >> Type.", None),
    "Num": ("数にする", "To a number", '"42" >> Num.', None),
    "Str": ("文字にする", "To text", "[1, 2] >> Str.", None),
    "List": ("リストにする", "To a list", "(1, 2, 3) >> List.", None),
    "Dict": ("辞書か確かめる", "Check it is a Dict", '{"a": 1} >> Dict.', None),
    "Bool": ("true か false にする", "To true or false", "1 >> Bool.", None),
    "ToJson": ("JSON の文字に", "To JSON text", '{"a": [1, 2]} >> ToJson.', None),
    "FromJson": ("JSON を値に", "From JSON text", "'{\"a\": [1, 2]}' >> FromJson.", None),
    "Default": ("null なら代わりの値", "A fallback for null", None, None),
    "Coalesce": ("最初の null でない値", "The first non-null", None, None),
    "IsNull": ("null か", "Is it null?", None, None),
    "Compare": ("大小をくらべる", "Compare two values", None, None),
    "ToCsv": ("CSV の文字に", "To CSV text", None, None),
    "ParseCsv": ("CSV を読む", "Read CSV", None, None),
    "Base64Encode": ("Base64 にする", "Encode to Base64", None, None),
    "Base64Decode": ("Base64 を戻す", "Decode Base64", None, None),
    "UrlEncode": ("URL 用に書きかえる", "Encode for URLs", None, None),
    "UrlDecode": ("URL の書き方を戻す", "Decode from URLs", None, None),
    "EscapeHtml": ("HTML 用に安全にする", "Make safe for HTML", None, None),
    "Sha256": ("ハッシュ値", "SHA-256 hash", None, None),
    "Uuid": ("世界にひとつの ID", "A unique ID", "Uuid.", ("\"3f2b9c1e-…\" など", "e.g. \"3f2b9c1e-…\"")),
    "QueryString": ("URL の ? のうしろの形に", "To a query string", None, None),
    "ParseQuery": ("URL の ? のうしろを読む", "Read a query string", None, None),
    # 時間
    "Now": ("いまの日時", "The date and time now", "Now >> Get(\"year\").", ("いまの年", "This year")),
    "Sleep": ("少し待つ", "Wait a moment", '"ok" >> Sleep(1).', ("1 秒あとに \"ok\"", "\"ok\" after 1 second")),
    "Date": ("日付を時刻の数に", "Date to a timestamp", None, None),
    "DateParts": ("時刻の数を年・月・日に", "Timestamp to parts", '"2026-12-07" >> ParseDate >> DateParts >> Get("month").', None),
    "FormatDate": ("日付の文字にする", "Format a date", '"2026-12-07" >> ParseDate >> FormatDate("YYYY/MM/DD HH:mm").', None),
    "ParseDate": ("日付の文字を読む", "Read a date", None, None),
    "AddDays": ("何日か先へ", "Add days", '"2026-12-07" >> ParseDate >> AddDays(3) >> FormatDate("YYYY-MM-DD").', None),
    "AddMonths": ("何か月か先へ", "Add months", '"2026-01-31" >> ParseDate >> AddMonths(1) >> FormatDate("YYYY-MM-DD").', None),
    "DiffDays": ("何日はなれているか", "Days between", None, None),
    "Weekday": ("曜日の番号", "Day of the week", None, None),
    "DaysInMonth": ("その月が何日まであるか", "Days in a month", None, None),
    "IsLeapYear": ("うるう年か", "Is it a leap year?", None, None),
    # 外と話す
    "Display": ("画面に出す", "Show on screen", '"hello" >> Display.', ("hello と表示", "Shows hello")),
    "Input": ("入力してもらう", "Ask for input", '"name?" >> Input.', ("入力された文字", "What was typed")),
    "Debug": ("型と値をのぞく", "Peek at type and value", "[1, 2] >> Debug.", ("[DEBUG] (List) [1, 2] と表示", "Shows [DEBUG] (List) [1, 2]")),
    "ReadFile": ("ファイルを読む", "Read a file", '"notes.txt" >> ReadFile.', ("ファイルの中身", "The file's text")),
    "WriteFile": ("ファイルに書く", "Write a file", '("hi", "notes.txt") >> WriteFile.', ("notes.txt に hi", "hi in notes.txt")),
    "Fetch": ("ネットから取ってくる", "Get from the web", '"https://example.com" >> Fetch.', ("ページの中身", "The page's text")),
    "Env": ("環境変数を読む", "Read an environment variable", '"HOME" >> Env.', ("その値か null", "Its value or null")),
    "Args": ("コマンドの引数", "Command-line arguments", "Args.", ("[\"a\", \"b\"] など", "e.g. [\"a\", \"b\"]")),
    "PostFetch": ("ネットに送る", "Post to the web", "('{}', \"https://example.com/api\") >> PostFetch.", ("返ってきた中身", "The reply's text")),
    "HttpRequest": ("どんな HTTP でも送る", "Send any HTTP request", '("GET", "https://example.com", {}, "") >> HttpRequest >> Get("status").', ("200 など", "e.g. 200")),
    "Ask": ("AI に聞く", "Ask the AI", '"What is PopCorn?" >> Ask.', ("AI の答え", "The AI's answer")),
    "AskJson": ("AI に JSON で答えてもらう", "Ask the AI for JSON", '\'Color of an apple as {"color": ...}\' >> AskJson >> Get("color").', ("\"red\" など", "e.g. \"red\"")),
    # テスト
    "Throw": ("エラーを起こす", "Raise an error", '"too big" >> Throw.', ("UserError: too big", "UserError: too big")),
    "Expect": ("思った値か確かめる", "Check the value is right", "(1 + 1, 2) >> Expect.", None),
    "Assert": ("true か確かめる", "Check it is true", "3 > 2 >> Assert.", None),
    "ExpectError": ("エラーになるか確かめる", "Check it fails", '"abc" >> ExpectError(@ >> Num) >> Get("type").', None),
}


# 入出力の形：「入力 | ( ) の中 | 出力」。- はなし。Any＝なんでも、Block＝式、Error＝エラー、(A, B)＝値リスト
SIG_TABLE = """
Map | List | Block | List
Filter | List | Block | List
Count | List | Block | Num
Any | List | Block | Bool
All | List | Block | Bool
Reduce | List | Any, Block | Any
Sort | List | - | List
SortDesc | List | - | List
Group | List | Block | Dict
Fork | Any | Block, … | List
Update | Dict | Block | Dict
Check | Any | Block | Any
Loop | Any | Block | Any
Try / Catch | Any | Block | Any
Return | Any | - | Any
Break | Any | - | Any
Add | (Num, Num) | - | Num
Div | (Num, Num) | - | Num
Sum | List | - | Num
Average | List | - | Num
Max | List | - | Num
Min | List | - | Num
Round | Num | Num | Num
Abs | Num | - | Num
Fixed | Num | Num | Str
Floor | Num | - | Num
Ceil | Num | - | Num
Sqrt | Num | - | Num
Pow | (Num, Num) | - | Num
Exp | Num | - | Num
Log | Num | Num | Num
Sin | Num | - | Num
Cos | Num | - | Num
Tan | Num | - | Num
Pi | - | - | Num
E | - | - | Num
Random | (Num, Num) | - | Num
Range | (Num, Num) | - | List
Sign | Num | - | Num
Trunc | Num | - | Num
Clamp | Num | Num, Num | Num
Between | Num | Num, Num | Bool
Mod | Num | Num | Num
Gcd | (Num, Num) | - | Num
Lcm | (Num, Num) | - | Num
Factorial | Num | - | Num
Product | List | - | Num
Median | List | - | Num
Mode | List | - | Any
Variance | List | - | Num
StdDev | List | - | Num
Cumulative | List | - | List
Atan | Num | - | Num
Asin | Num | - | Num
Acos | Num | - | Num
Atan2 | (Num, Num) | - | Num
Degrees | Num | - | Num
Radians | Num | - | Num
Hypot | (Num, Num) | - | Num
Cbrt | Num | - | Num
IsPrime | Num | - | Bool
ToBase | Num | Num | Str
FromBase | Str | Num | Num
Log2 | Num | - | Num
Log10 | Num | - | Num
Percentile | List | Num | Num
BitAnd | (Num, Num) | - | Num
BitOr | (Num, Num) | - | Num
BitXor | (Num, Num) | - | Num
ShiftLeft | (Num, Num) | - | Num
ShiftRight | (Num, Num) | - | Num
Uppercase | Str | - | Str
Lowercase | Str | - | Str
Trim | Str | - | Str
Split | Str | Str | List
Replace | Str | Str, Str | Str
Join | List | Str | Str
Format | (Str, Any, …) | - | Str
StartsWith | Str | Str | Bool
EndsWith | Str | Str | Bool
PadStart | Str | Num, Str | Str
PadEnd | Str | Num, Str | Str
Match | Str | Str | Bool
FindAll | Str | Str | List
ReplaceAll | Str | Str, Str | Str
Capitalize | Str | - | Str
TitleCase | Str | - | Str
SwapCase | Str | - | Str
TrimStart | Str | - | Str
TrimEnd | Str | - | Str
TrimPrefix | Str | Str | Str
TrimSuffix | Str | Str | Str
Lines | Str | - | List
Words | Str | - | List
Chars | Str | - | List
Center | Str | Num, Str | Str
Truncate | Str | Num | Str
Wrap | Str | Num | List
IsBlank | Str | - | Bool
Occurrences | Str | Str | Num
CodePoint | Str | - | Num
FromCodePoint | Num | - | Str
SnakeCase | Str | - | Str
KebabCase | Str | - | Str
CamelCase | Str | - | Str
Distance | (Str, Str) | - | Num
Capture | Str | Str | List
CaptureAll | Str | Str | List
Basename | Str | - | Str
Dirname | Str | - | Str
Extension | Str | - | Str
JoinPath | (Str, Str, …) | - | Str
Length | List / Str / Dict | - | Num
Reverse | List | - | List
Get | Dict / List | Any | Any
First | List / Str | - | Any
Last | List / Str | - | Any
IndexOf | List | Any | Num
Set | List | Num, Any | List
Remove | Dict / List | Any | Dict / List
Keys | Dict | - | List
Values | Dict | - | List
Entries | Dict | - | List
Merge | (Dict, Dict) | - | Dict
Contains | List / Str | Any | Bool
Append | List | Any | List
Prepend | List | Any | List
Insert | List | Num, Any | List
Repeat | Str / List | Num | Str / List
Slice | List / Str | Num, Num | List / Str
Array | Num | - | List
Zip | (List, List) | - | List
Unique | List | - | List
Flatten | List | - | List
Enumerate | List | - | List
FromEntries | List | - | Dict
GetPath | Dict | List | Any
Take | List | Num | List
Drop | List | Num | List
TakeLast | List | Num | List
Chunk | List | Num | List
Sliding | List | Num | List
Rotate | List | Num | List
Compact | List | - | List
Union | (List, List) | - | List
Intersect | (List, List) | - | List
Difference | (List, List) | - | List
Transpose | List | - | List
Cartesian | (List, List) | - | List
Combinations | List | Num | List
Shuffle | List | - | List
Sample | List | Num | List
Tally | List | - | Dict
CountOf | List | Any | Num
IsEmpty | List / Str / Dict | - | Bool
Pick | Dict | List | Dict
Omit | Dict | List | Dict
Invert | Dict | - | Dict
DeepMerge | (Dict, Dict) | - | Dict
SetPath | Dict | List, Any | Dict
Type | Any | - | Str
Num | Str / Num | - | Num
Str | Any | - | Str
List | (Any, …) | - | List
Dict | Dict | - | Dict
Bool | Num / Bool | - | Bool
ToJson | Any | - | Str
FromJson | Str | - | Any
Default | Any | Any | Any
Coalesce | (Any, …) | - | Any
IsNull | Any | - | Bool
Compare | (Num, Num) | - | Num
ToCsv | List | - | Str
ParseCsv | Str | - | List
Base64Encode | Str | - | Str
Base64Decode | Str | - | Str
UrlEncode | Str | - | Str
UrlDecode | Str | - | Str
EscapeHtml | Str | - | Str
Sha256 | Str | - | Str
Uuid | - | - | Str
QueryString | Dict | - | Str
ParseQuery | Str | - | Dict
Now | - | - | Dict
Sleep | Any | Num | Any
Date | (Num, Num, Num) | - | Num
DateParts | Num | - | Dict
FormatDate | Num | Str | Str
ParseDate | Str | - | Num
AddDays | Num | Num | Num
AddMonths | Num | Num | Num
DiffDays | (Num, Num) | - | Num
Weekday | Num | - | Num
DaysInMonth | (Num, Num) | - | Num
IsLeapYear | Num | - | Bool
Display | Any | - | Any
Input | Str | - | Str
Debug | Any | - | Any
ReadFile | Str | - | Str
WriteFile | (Str, Str) | - | Str
Fetch | Str | - | Str
Env | Str | - | Str / null
Args | - | - | List
PostFetch | (Str, Str) | - | Str
HttpRequest | (Str, Str, Dict, Str) | - | Dict
Ask | Str | - | Str
AskJson | Str | - | Any
Throw | Str | - | Error
Expect | (Any, Any) | - | Any
Assert | Bool | - | Bool
ExpectError | Any | Block | Dict
"""

# 入力の値をタップしたときに入れかわる、ほかの入力（例のいちばん左の値の代わり）
ALTS = {
    "Map": ["[5, 10]", "[0, -1, 7, 3]"],
    "Filter": ["[10, 15, 20]", "[7, 9]"],
    "Count": ["[1, 2, 3]", "[9, 9, 9, 9]"],
    "Any": ["[88, 95]", "[59]"],
    "All": ["[72, 45, 90]", "[60]"],
    "Reduce": ["[5, 5]", "[]"],
    "Sort": ["[9, -4, 0, 7]", '["pear", "apple", "fig"]'],
    "SortDesc": ["[9, -4, 0, 7]", '["b", "c", "a"]'],
    "Group": ['["cat", "corn", "dog", "duck"]', '["pop"]'],
    "Fork": ["[10, 20]", "[-5, 0, 5]"],
    "Update": ['{"name": "Bo", "score": 99}', '{"score": 0}'],
    "Check": ["3", "100"],
    "Loop": ["5", "40"],
    "Try / Catch": ['"42"', '"3.5"'],
    "Return": ["5", "-3"],
    "Break": ["2", "10"],
    "Add": ["(10, -4)", '("pop", "corn")'],
    "Div": ["(20, 4)", "(7, 2)"],
    "Sum": ["[10, 20, 30]", "[]"],
    "Average": ["[1, 2]", "[100]"],
    "Max": ["[-1, -5]", "[42]"],
    "Min": ["[-1, -5]", "[42]"],
    "Round": ["2.71828", "10"],
    "Abs": ["7", "-0.5"],
    "Fixed": ["2", "0.456"],
    "Floor": ["-3.7", "5"],
    "Ceil": ["-3.2", "5"],
    "Sqrt": ["100", "2"],
    "Pow": ["(3, 2)", "(10, 3)"],
    "Exp": ["0", "2"],
    "Log": ["1024", "2"],
    "Sin": ["30", "0"],
    "Cos": ["60", "180"],
    "Tan": ["0", "60"],
    "Range": ["(0, 3)", "(5, 10)"],
    "Sign": ["0", "3"],
    "Trunc": ["3.7", "9.99"],
    "Clamp": ["-5", "7"],
    "Between": ["0", "10"],
    "Mod": ["20", "3"],
    "Gcd": ["(8, 20)", "(7, 13)"],
    "Lcm": ["(3, 5)", "(6, 8)"],
    "Factorial": ["0", "10"],
    "Product": ["[5, 5]", "[1, 2, 3, 4, 5]"],
    "Median": ["[4, 1, 3, 2]", "[7]"],
    "Mode": ['["a", "b", "b"]', "[5, 5, 1, 1]"],
    "Variance": ["[2, 2, 2]", "[0, 10]"],
    "StdDev": ["[1, 1, 1]", "[0, 10]"],
    "Cumulative": ["[5, 5, 5]", "[10, -3, 2]"],
    "Atan": ["0", "-1"],
    "Asin": ["0", "0.5"],
    "Acos": ["1", "0.5"],
    "Atan2": ["(1, 0)", "(0, -1)"],
    "Degrees": ["Pi", "Pi / 4"],
    "Radians": ["90", "360"],
    "Hypot": ["(5, 12)", "(1, 1)"],
    "Cbrt": ["8", "1000"],
    "IsPrime": ["91", "2"],
    "ToBase": ["10", "4096"],
    "FromBase": ['"10"', '"7f"'],
    "Log2": ["1", "1024"],
    "Log10": ["10", "1"],
    "Percentile": ["[10, 20, 30]", "[5, 1, 9, 3]"],
    "BitAnd": ["(7, 3)", "(255, 15)"],
    "BitOr": ["(1, 2)", "(8, 8)"],
    "BitXor": ["(5, 5)", "(1, 2)"],
    "ShiftLeft": ["(5, 1)", "(1, 10)"],
    "ShiftRight": ["(100, 2)", "(1, 1)"],
    "Uppercase": ['"Hello"', '"abc123"'],
    "Lowercase": ['"Hello"', '"ABC123"'],
    "Trim": ['"pop  "', '"   "'],
    "Split": ['"1,2"', '"popcorn"'],
    "Replace": ['"corn soup"', '"pop"'],
    "Join": ['["2026", "12", "07"]', '["solo"]'],
    "Format": ['("{0} + {1}", "a", "b")', '("{1}{0}", "corn", "pop")'],
    "StartsWith": ['"corn"', '"pop"'],
    "EndsWith": ['"main.py"', '".pop"'],
    "PadStart": ['"42"', '"1234"'],
    "PadEnd": ['"ab"', '"long"'],
    "Match": ['"abc"', '"2026"'],
    "FindAll": ['"no digits"', '"tel 012-345"'],
    "ReplaceAll": ['"2026-12-07"', '"abc"'],
    "Capitalize": ['"hello world"', '"a"'],
    "TitleCase": ['"POP CORN"', '"one"'],
    "SwapCase": ['"aBc"', '"123"'],
    "TrimStart": ['"hi"', '"   x"'],
    "TrimEnd": ['"hi"', '"x   "'],
    "TrimPrefix": ['"1.2"', '"vv3"'],
    "TrimSuffix": ['"main.py"', '"a.pop.pop"'],
    "Lines": ['"one"', '"x\\ny"'],
    "Words": ['"hello world"', '"one"'],
    "Chars": ['"abc"', '"!"'],
    "Center": ['"a"', '"popcorn"'],
    "Truncate": ['"pop"', '"hello world"'],
    "Wrap": ['"short"', '"a b c d e f g h i j k l"'],
    "IsBlank": ['"pop"', '""'],
    "Occurrences": ['"an an an"', '"pop"'],
    "CodePoint": ['"a"', '"あ"'],
    "FromCodePoint": ["97", "12354"],
    "SnakeCase": ['"PopCorn"', '"user id"'],
    "KebabCase": ['"PopCorn"', '"user id"'],
    "CamelCase": ['"pop-corn"', '"user_id"'],
    "Distance": ['("pop", "pop")', '("corn", "horn")'],
    "Capture": ['"1999-01-02"', '"2026-12-07"'],
    "CaptureAll": ['"x=9"', '"a=1, b=2, c=3"'],
    "Basename": ['"main.pop"', '"a/b/c.txt"'],
    "Dirname": ['"main.pop"', '"a/b/c.txt"'],
    "Extension": ['"main.pop"', '"photo.jpeg"'],
    "JoinPath": ['("a", "b")', '("src", "lib", "main.pop")'],
    "Length": ['"popcorn"', '{"a": 1}'],
    "Reverse": ['["a", "b"]', "[]"],
    "Get": ['{"b": "yes"}', '{"a": 1, "b": [3, 4]}'],
    "First": ['"pop"', "[[1, 2], 3]"],
    "Last": ['"pop"', "[1, [2, 3]]"],
    "IndexOf": ['["c", "c"]', '["x"]'],
    "Set": ["[0, 0]", '["a", "b", "c"]'],
    "Remove": ['{"a": 1}', '{"x": 0}'],
    "Keys": ['{"name": "Ada", "age": 36}', "{}"],
    "Values": ['{"name": "Ada", "age": 36}', "{}"],
    "Entries": ['{"name": "Ada"}', "{}"],
    "Merge": ['({"a": 1}, {"a": 9})', '({}, {"x": 0})'],
    "Contains": ["[4, 5]", "[2, 2]"],
    "Append": ["[]", '["a"]'],
    "Prepend": ["[]", '["b"]'],
    "Insert": ["[0, 0]", '["a", "c"]'],
    "Repeat": ['"pop"', '"-"'],
    "Slice": ["[10, 20, 30, 40]", '"popcorn"'],
    "Array": ["0", "5"],
    "Zip": ['(["a", "b"], [1, 2])', "([1, 2, 3], [4])"],
    "Unique": ['["a", "a"]', "[5, 4, 5]"],
    "Flatten": ["[[1], [2], [3]]", "[[[1]], [2]]"],
    "Enumerate": ['["pop", "corn", "!"]', "[]"],
    "FromEntries": ['[["x", true]]', "[]"],
    "GetPath": ['{"a": {"b": [7, 8, 9]}}', '{"a": {"b": ["x", "y"]}}'],
    "Take": ["[9]", "[5, 6, 7]"],
    "Drop": ["[9]", "[5, 6, 7]"],
    "TakeLast": ["[9]", "[5, 6, 7]"],
    "Chunk": ["[1, 2, 3, 4]", "[1]"],
    "Sliding": ["[1, 2]", '["a", "b", "c"]'],
    "Rotate": ['["a", "b", "c"]', "[1]"],
    "Compact": ["[null]", '["a", null, "b"]'],
    "Union": ["([1], [1])", '(["a"], ["b"])'],
    "Intersect": ["([1, 2], [3, 4])", '(["a", "b"], ["b"])'],
    "Difference": ["([1, 2], [1, 2])", "([5, 6], [])"],
    "Transpose": ["[[1, 2], [3, 4]]", "[[1, 2, 3]]"],
    "Cartesian": ['(["x"], [1, 2, 3])', "([1, 2], [3, 4])"],
    "Combinations": ['["a", "b", "c", "d"]', "[1, 2]"],
    "Tally": ["[1, 1, 1, 2]", '["pop"]'],
    "CountOf": ["[2, 3]", "[1]"],
    "IsEmpty": ["[0]", '""'],
    "Pick": ['{"a": 9, "c": 8, "d": 7}', '{"b": 2}'],
    "Omit": ['{"b": 0}', '{"a": 1}'],
    "Invert": ['{"one": 1, "two": 2}', '{"k": "v"}'],
    "DeepMerge": ['({"a": {"x": 1}}, {"a": {"z": 9}})', '({"a": 1}, {"b": 2})'],
    "SetPath": ['{"a": {}}', '{"a": {"c": 0}}'],
    "Type": ['"pop"', '{"a": 1}', "true", "null", "3.5"],
    "Num": ['"3.5"', '"-7"'],
    "Str": ["42", "true"],
    "List": ['("a", "b")', "[9]"],
    "Dict": ["{}", '{"x": [1, 2]}'],
    "Bool": ["0", "true"],
    "ToJson": ["[true, null]", '"pop"'],
    "FromJson": ["'[1, 2, 3]'", "'true'"],
    "Default": ["0", '"pop"'],
    "Coalesce": ['(null, "a")', "(1, 2)"],
    "IsNull": ["0", '""'],
    "Compare": ["(2, 2)", '("b", "a")'],
    "ToCsv": ['[["name", "age"], ["Ada", 36]]', "[[1, 2, 3]]"],
    "ParseCsv": ['"x,y,z"', '"name\\nAda"'],
    "Base64Encode": ['"hi"', '"PopCorn 1"'],
    "Base64Decode": ['"aGk="', '"UG9wQ29ybiAx"'],
    "UrlEncode": ['"pop corn"', '"100%"'],
    "UrlDecode": ['"pop%20corn"', '"100%25"'],
    "EscapeHtml": ['"a < b"', '"plain"'],
    "Sha256": ['"pop"', '""'],
    "QueryString": ['{"lang": "ja"}', '{"a": 1, "b": 2}'],
    "ParseQuery": ['"a=1&b=2"', '"lang=ja"'],
    "Date": ["(2000, 1, 1)", "(2026, 12, 25)"],
    "DateParts": ['"2000-01-01"', '"2026-07-15"'],
    "FormatDate": ['"2000-01-01"', '"2026-07-15 12:30:00"'],
    "ParseDate": ['"2026-12-07"', '"2000-01-01 12:00:00"'],
    "AddDays": ['"2026-12-30"', '"2024-02-28"'],
    "AddMonths": ['"2026-12-15"', '"2024-01-31"'],
    "DiffDays": ["(0, 86400)", "(0, 604800)"],
    "Weekday": ['"2026-12-07"', '"2000-01-01"'],
    "DaysInMonth": ["(2026, 2)", "(2026, 12)"],
    "IsLeapYear": ["2026", "2000"],
    "Expect": ["(2 * 3, 6)", '("pop", "pop")'],
    "Assert": ["10 >= 10", '"a" == "a"'],
    "ExpectError": ['"x1"', '"one"'],
}

# 答えを書いた例の、答えの型（書かなければ SIG_TABLE の出力）
FIXED_TYPE = {"Now": "Num", "HttpRequest": "Num", "AskJson": "Str", "Display": "Str", "Debug": "List", "Sleep": "Str"}

# 関数を作ってから呼ぶ例：準備のコードと、流れにするコード
SETUP = {
    "Return": ('(n) >> pop Sign2:\n    "zero" >> Return when n == 0.\n    "not zero".', "0 >> Sign2."),
}


def parse_sig():
    sig = {}
    for line in SIG_TABLE.strip().splitlines():
        name, given, args, out = [part.strip() for part in line.split("|")]
        sig[name] = ["" if given == "-" else given, "" if args == "-" else args, out]
    return sig


def spec_rows():
    text = SPEC.read_text(encoding="utf-8")
    section = text[text.index("### 標準関数一覧"):text.index("### AI につなぐ")]
    rows = []
    for line in section.splitlines():
        if not line.startswith("| ") or line.startswith("| 分類") or line.startswith("|---"):
            continue
        cells = [c.strip() for c in line.split("|")[1:-1]]
        rows.append((cells[0], cells[1].replace("`", "").strip()))
    return rows


def run(code):
    tokens = Lexer(code).tokenize()
    ast = Parser(tokens).parse()
    return asyncio.run(Evaluator().eval(ast, Environment()))


def show(value):
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, float) and not value.is_integer() and len(repr(value).split(".")[-1]) > 6:
        return f"{round(value, 4)}…"
    return format_popcorn_str(value)


def type_of(value):
    if isinstance(value, bool):
        return "Bool"
    if isinstance(value, (int, float)):
        return "Num"
    if value is None:
        return "null"
    return {str: "Str", list: "List", dict: "Dict", tuple: "Tuple"}.get(type(value), "Any")


def split_pipe(line):
    """いちばん外側の >> で区切る（文字列とかっこの中は区切らない）"""
    parts, depth, quote, start, i = [], 0, None, 0, 0
    while i < len(line):
        c = line[i]
        if quote:
            if c == "\\":
                i += 2
                continue
            if c == quote:
                quote = None
        elif c in "\"'":
            quote = c
        elif c in "([{":
            depth += 1
        elif c in ")]}":
            depth -= 1
        elif depth == 0 and line.startswith(">>", i):
            parts.append(line[start:i].strip())
            i += 2
            start = i
            continue
        i += 1
    parts.append(line[start:].strip())
    return parts


def pieces(code):
    """例のコードを、いちばん左の値と、関数の箱の並びに分ける。ブロックは最後の箱にまとめる"""
    first, _, rest = code.partition("\n")
    single = not rest
    if single:
        first = first.rstrip()
        assert first.endswith("."), code
        first = first[:-1]
    parts = split_pipe(first)
    if not single:
        parts[-1] += "\n" + rest
    return parts, single


def flow_values(head, fns, single, setup, head_is_fn):
    """入力の値から、箱をひとつ通るごとの値を計算する"""
    prefix = setup + "\n\n" if setup else ""
    values = []
    if not head_is_fn:
        values.append([head, type_of(run(prefix + head + "."))])
    for i in range(len(fns)):
        steps = fns[: i + 1] if head_is_fn else [head, *fns[: i + 1]]
        code = " >> ".join(steps)
        if single or i < len(fns) - 1:
            code += "."
        value = run(prefix + code)
        text = show(value)
        if i < len(fns) - 1 and len(text) > 40:
            text = text[:38].rstrip() + "…"
        values.append([text, type_of(value)])
    return values


def build():
    docs = {d["name"]: d for d in pop_stdlib.DOCS}
    kind_of = {cat: key for key, _, _, cats in TYPES for cat in cats}
    sig = parse_sig()
    rows = spec_rows()
    names = [name for _, name in rows]
    for table, label in ((ENTRIES, "ENTRIES"), (sig, "SIG_TABLE")):
        missing = [n for n in names if n not in table]
        extra = [n for n in table if n not in names]
        if missing or extra:
            raise SystemExit(f"{label} とずれています。足りない: {missing} 余分: {extra}")
    extra = [n for n in ALTS if n not in names]
    if extra:
        raise SystemExit(f"ALTS に知らない関数があります: {extra}")
    order = {key: i for i, (key, *_rest) in enumerate(TYPES)}
    rows.sort(key=lambda row: order[kind_of[row[0]]])
    entries = []
    for no, (cat, name) in enumerate(rows, 1):
        ja, en, code, fixed = ENTRIES[name]
        if code is None:
            code = docs[name]["ex"][0][0]
        setup = ""
        if name in SETUP:
            setup, code = SETUP[name]
        parts, single = pieces(code)
        head, fns = parts[0], parts[1:]
        head_is_fn = head in docs or head in ENTRIES
        if head_is_fn:
            fns = parts
        word = name.split(" ")[0]
        focus = next((i for i, fn in enumerate(fns) if re.match(rf"{re.escape(word)}\b", fn)), 0)
        entry = {
            "no": no, "name": name, "type": kind_of[cat], "ja": ja, "en": en,
            "sig": sig[name],
            "fns": fns, "focus": focus,
        }
        if setup:
            entry["setup"] = setup
        if fixed:
            Parser(Lexer((setup + "\n\n" if setup else "") + code).tokenize()).parse()
            first = [] if head_is_fn else [[head, type_of(run(head + "."))]]
            middle = [["…", sig[name][2] if i == focus else ""] for i in range(len(fns) - 1)]
            entry["flows"] = [first + middle + [["", FIXED_TYPE.get(name, sig[name][2])]]]
            entry["out"], entry["outEn"] = fixed
            if name in ALTS:
                raise SystemExit(f"{name} は答えを書いているので、ほかの入力は作れません")
        else:
            entry["flows"] = [flow_values(head, fns, single, setup, head_is_fn)]
            for alt in ALTS.get(name, []):
                if head_is_fn:
                    raise SystemExit(f"{name} は入力の値がないので、ほかの入力は作れません")
                entry["flows"].append(flow_values(alt, fns, single, setup, False))
        entries.append(entry)
    data = {"types": [{"id": key, "ja": ja, "en": en} for key, ja, en, _ in TYPES], "entries": entries}
    return "window.POP_DEX = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"


def main():
    OUTPUT.write_text(build(), encoding="utf-8")
    print(f"Wrote {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
