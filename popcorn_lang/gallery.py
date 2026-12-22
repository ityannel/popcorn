"""Curated, executable examples for the browser Playground."""

from __future__ import annotations

from typing import Any


GALLERY = (
    {
        "id": "hello-pipeline",
        "category": "はじめの一歩",
        "title": "はじめの一歩｜値を流してみよう",
        "description": "42をパイプへ流し、answerという名前を付けます。",
        "interactive": False,
        "code": '42 >> answer.\n"答えは {answer} です。" >> Display.',
    },
    {
        "id": "map-double",
        "category": "リスト",
        "title": "リスト｜みんなを2倍にしよう",
        "description": "Mapでリストのすべての数値を2倍にします。",
        "interactive": False,
        "code": (
            "[1, 2, 3, 4] >> Map as value:\n"
            "    value * 2.\n"
            ">> doubled.\n"
            "\n"
            "doubled >> Display."
        ),
    },
    {
        "id": "filter-even",
        "category": "リスト",
        "title": "リスト｜偶数だけを集めよう",
        "description": "Filterで条件に合う数値だけを選びます。",
        "interactive": False,
        "code": (
            "[1, 2, 3, 4, 5, 6] >> Filter as value:\n"
            "    value % 2 == 0.\n"
            ">> evens.\n"
            "\n"
            "evens >> Display."
        ),
    },
    {
        "id": "fizzbuzz",
        "category": "定番",
        "title": "定番｜FizzBuzzに挑戦しよう",
        "description": "1から30までをFizz、Buzz、FizzBuzzに変換します。",
        "interactive": False,
        "code": (
            "(1, 30) >> Range >> Map as number:\n"
            "    number >> Check as value:\n"
            "        when value % 15 == 0:\n"
            '            "FizzBuzz".\n'
            "        when value % 3 == 0:\n"
            '            "Fizz".\n'
            "        when value % 5 == 0:\n"
            '            "Buzz".\n'
            "        else:\n"
            "            value >> Str.\n"
            ">> fizzbuzz.\n"
            "\n"
            "fizzbuzz >> Display."
        ),
    },
    {
        "id": "fortune",
        "category": "ミニゲーム",
        "title": "ミニゲーム｜今日の運勢を占おう",
        "description": "名前を入力すると、今日の運勢をランダムに占います。",
        "interactive": True,
        "code": (
            '"あなたの名前は？ " >> Input >> name.\n'
            '["大吉", "中吉", "小吉", "吉", "末吉"] >> fortunes.\n'
            "(0, 4) >> Random >> fortune_index.\n"
            "fortunes >> Get(fortune_index) >> fortune.\n\n"
            '"{name}さんの今日の運勢は「{fortune}」です！" >> Display.'
        ),
    },
    {
        "id": "number-guess",
        "category": "ミニゲーム",
        "title": "ミニゲーム｜数字を当てよう",
        "description": "1から10までの秘密の数字を一度で当てます。",
        "interactive": True,
        "code": (
            "(1, 10) >> Random >> secret.\n"
            '"1から10までの数字を当ててね: " >> Input >> Num >> guess.\n'
            "\n"
            "guess >> Check:\n"
            "    when @ == secret:\n"
            '        "大正解！".\n'
            "    else:\n"
            '        "おしい！ 正解は {secret} でした。".\n'
            ">> message.\n"
            "\n"
            "message >> Display."
        ),
    },
    {
        "id": "rock-paper-scissors",
        "category": "ミニゲーム",
        "title": "ミニゲーム｜じゃんけんしよう",
        "description": "グー、チョキ、パーを入力してロボット君と勝負します。",
        "interactive": True,
        "code": (
            '["グー", "チョキ", "パー"] >> hands.\n'
            '"グー、チョキ、パーのどれにする？ " >> Input >> choice.\n'
            '(0, 2) >> Random >> robot_index.\n'
            'hands >> Get(robot_index) >> robot.\n'
            '\n'
            'choice >> Check:\n'
            '    when @ == robot:\n'
            '        "あいこです！ あなたもロボット君も{choice}。".\n'
            '    else:\n'
            '        "あなたは{choice}、ロボット君は{robot}でした！".\n'
            '>> result.\n'
            '\n'
            'result >> Display.'
        ),
    },
    {
        "id": "dice-battle",
        "category": "ミニゲーム",
        "title": "ミニゲーム｜サイコロで勝負しよう",
        "description": "二つのサイコロを振り、大きな目が出た方の勝ちです。",
        "interactive": False,
        "code": (
            "(1, 6) >> Random >> player.\n"
            "(1, 6) >> Random >> robot.\n"
            "\n"
            "player >> Check:\n"
            "    when @ > robot:\n"
            '        "あなたの勝ち！ {player} 対 {robot}".\n'
            "    when @ == robot:\n"
            '        "引き分け！ どちらも {player}".\n'
            "    else:\n"
            '        "ロボット君の勝ち！ {player} 対 {robot}".\n'
            ">> result.\n"
            "\n"
            "result >> Display."
        ),
    },
    {
        "id": "quiz",
        "category": "ミニゲーム",
        "title": "ミニゲーム｜一問クイズに答えよう",
        "description": "入力した答えをCheckで判定する小さなクイズです。",
        "interactive": True,
        "code": (
            '"日本の首都は？ " >> Input >> answer.\n'
            '\n'
            'answer >> Check:\n'
            '    when @ == "東京":\n'
            '        "正解です！".\n'
            '    else:\n'
            '        "残念。正解は東京です。".\n'
            '>> result.\n'
            '\n'
            'result >> Display.'
        ),
    },
    {
        "id": "countdown",
        "category": "くり返し",
        "title": "くり返し｜カウントダウンしよう",
        "description": "Loopで5から0まで数え、Breakと後置whenで安全に止めます。",
        "interactive": False,
        "code": (
            "5 >> Loop as count:\n"
            "    count >> Display.\n"
            '    "発射！" >> Break when count == 0.\n'
            "    count - 1.\n"
            ">> result.\n"
            "\n"
            "result >> Display."
        ),
    },
    {
        "id": "shopping-total",
        "category": "くらし",
        "title": "くらし｜お買い物の合計を出そう",
        "description": "Reduceで商品の価格を足し合わせます。",
        "interactive": False,
        "code": (
            "[120, 250, 80, 300] >> Reduce(0) as (acc, price):\n"
            "    acc + price.\n"
            ">> total.\n"
            "\n"
            '"お買い物の合計は {total} 円です。" >> Display.'
        ),
    },
    {
        "id": "string-greeting",
        "category": "文字",
        "title": "文字｜あいさつを作ろう",
        "description": "文字列の補完で、名前入りのメッセージを作ります。",
        "interactive": False,
        "code": (
            '"Mika" >> name.\n'
            '"こんにちは、{name}さん！" >> message.\n\n'
            "message >> Display."
        ),
    },
    {
        "id": "word-counter",
        "category": "文字",
        "title": "文字｜言葉の数を数えよう",
        "description": "Splitで文章を分け、Lengthで数を調べます。",
        "interactive": False,
        "code": (
            '"pop pop corn" >> Split(" ") >> words.\n'
            "words >> Length >> count.\n\n"
            '"言葉は {count} 個あります。" >> Display.'
        ),
    },
    {
        "id": "list-sum",
        "category": "リスト",
        "title": "リスト｜合計を出そう",
        "description": "Sumでリスト内の数値をまとめて足します。",
        "interactive": False,
        "code": (
            "[3, 5, 8, 13] >> numbers.\n"
            "numbers >> Sum >> total.\n\n"
            '"合計は {total} です。" >> Display.'
        ),
    },
    {
        "id": "list-append",
        "category": "リスト",
        "title": "リスト｜予定を足そう",
        "description": "Appendで新しいリストを作り、元のリストはそのままにします。",
        "interactive": False,
        "code": (
            '["朝ごはん", "散歩"] >> plan.\n'
            'plan >> Append("PopCornを書く") >> today.\n\n'
            "today >> Display."
        ),
    },
    {
        "id": "sort-ranking",
        "category": "リスト",
        "title": "リスト｜点数順に並べよう",
        "description": "SortDescで辞書のリストを点数の高い順に並べます。",
        "interactive": False,
        "code": (
            '[{"name": "Aoi", "score": 92}, {"name": "Ren", "score": 75}, {"name": "Sora", "score": 88}] >> players.\n'
            'players >> SortDesc as player:\n'
            '    player::score.\n'
            '>> ranking.\n'
            '\n'
            'ranking >> Display.'
        ),
    },
    {
        "id": "group-colors",
        "category": "リスト",
        "title": "リスト｜色ごとに分けよう",
        "description": "Groupで同じキーを持つデータをまとめます。",
        "interactive": False,
        "code": (
            '[{"color": "red", "name": "apple"}, {"color": "yellow", "name": "banana"}, {"color": "red", "name": "strawberry"}] >> fruits.\n'
            'fruits >> Group as fruit:\n'
            '    fruit::color.\n'
            '>> boxes.\n'
            '\n'
            'boxes >> Display.'
        ),
    },
    {
        "id": "dict-update",
        "category": "辞書",
        "title": "辞書｜プロフィールを更新しよう",
        "description": "Updateで辞書を非破壊的に更新します。",
        "interactive": False,
        "code": (
            '{"name": "PopCorn", "level": 1} >> profile.\n'
            'profile >> Update as user:\n'
            '    user::level + 1 >> user::level.\n'
            '    "PopCorn 1" >> user::release.\n'
            '>> next_profile.\n'
            '\n'
            'next_profile >> Display.'
        ),
    },
    {
        "id": "fork-statistics",
        "category": "集計",
        "title": "集計｜まとめて計算しよう",
        "description": "ラベル付きForkで同じリストから複数の結果を辞書にまとめます。",
        "interactive": False,
        "code": (
            "[4, 8, 15, 16, 23, 42] >> scores.\n"
            "scores >> Fork as values:\n"
            "    total: values >> Sum.\n"
            "    max:   values >> Max.\n"
            "    min:   values >> Min.\n"
            ">> summary.\n"
            "\n"
            "summary >> Display."
        ),
    },
    {
        "id": "zip-add",
        "category": "集計",
        "title": "集計｜二つのリストを足そう",
        "description": "Zipで二つのリストを組にしてからMapで足します。",
        "interactive": False,
        "code": (
            "([1, 2, 3], [10, 20, 30]) >> Zip >> Map as (a, b):\n"
            "    a + b.\n"
            ">> sums.\n"
            "\n"
            "sums >> Display."
        ),
    },
    {
        "id": "try-catch-parse",
        "category": "エラー処理",
        "title": "エラー処理｜安全に数値へ変換しよう",
        "description": "TryとCatchで変換エラーを受け取り、代わりの値を返します。",
        "interactive": False,
        "code": (
            '"abc" >> Try:\n'
            '    @ >> Num.\n'
            'Catch as err:\n'
            '    "エラー（{err::type}）のため 0 にしました" >> Display.\n'
            '    0.\n'
            '>> number.\n'
            '\n'
            'number >> Display.'
        ),
    },
    {
        "id": "lucky-snack",
        "category": "ミニゲーム",
        "title": "ミニゲーム｜おやつルーレット",
        "description": "RandomとGetで、今日のおやつをひとつ選びます。",
        "interactive": False,
        "code": (
            '["ポップコーン", "プリン", "クッキー", "ドーナツ"] >> snacks.\n'
            "(0, 3) >> Random >> index.\n"
            "snacks >> Get(index) >> snack.\n\n"
            '"今日のおやつは {snack} です。" >> Display.'
        ),
    },
    {
        "id": "write-tests",
        "file": "discount_test.pop",
        "category": "テスト",
        "title": "テスト｜関数が正しいか確かめよう",
        "description": "名前が _test.pop で終わるファイルでは、Test で始まる関数が、実行のあとでテストとして呼ばれます。Expect の数を変えて、失敗の表示も見てみましょう。",
        "interactive": False,
        "code": (
            "(price, rate) >> pop Discount:\n"
            "    price * (100 - rate) / 100 >> Round.\n"
            "\n"
            "pop TestDiscount:\n"
            "    1000 >> Discount(20) >> Expect(800).\n"
            "    999 >> Discount(10) >> Expect(899).\n"
            "\n"
            "pop TestNoDiscount:\n"
            "    500 >> Discount(0) >> Expect(500).\n"
            "\n"
            "pop TestPriceIsNumber:\n"
            '    "千円" >> ExpectError(@ >> Discount(10), "TypeError").'
        ),
    },
)


# English Playground (/en/playground/). Each entry replaces the Japanese texts of
# the example with the same id; "code" is left out when the code has no Japanese.
GALLERY_EN: dict[str, dict[str, str]] = {
    "hello-pipeline": {
        "category": "First steps",
        "title": "First steps｜Send a value down the pipe",
        "description": "Send 42 into the pipe and name it answer.",
        "code": '42 >> answer.\n"The answer is {answer}." >> Display.',
    },
    "map-double": {
        "category": "Lists",
        "title": "Lists｜Double every number",
        "description": "Map doubles every number in the list.",
    },
    "filter-even": {
        "category": "Lists",
        "title": "Lists｜Keep the even numbers",
        "description": "Filter keeps only the numbers that match a condition.",
    },
    "fizzbuzz": {
        "category": "Classics",
        "title": "Classics｜Take on FizzBuzz",
        "description": "Turn 1 to 30 into Fizz, Buzz and FizzBuzz.",
    },
    "fortune": {
        "category": "Mini games",
        "title": "Mini games｜Today's fortune",
        "description": "Type your name and get a random fortune for today.",
        "code": (
            '"What is your name? " >> Input >> name.\n'
            '["Excellent", "Great", "Good", "Fair", "So-so"] >> fortunes.\n'
            "(0, 4) >> Random >> fortune_index.\n"
            "fortunes >> Get(fortune_index) >> fortune.\n\n"
            '"{name}, your fortune today is \\"{fortune}\\"!" >> Display.'
        ),
    },
    "number-guess": {
        "category": "Mini games",
        "title": "Mini games｜Guess the number",
        "description": "Guess a secret number from 1 to 10 in one try.",
        "code": (
            "(1, 10) >> Random >> secret.\n"
            '"Guess a number from 1 to 10: " >> Input >> Num >> guess.\n'
            "\n"
            "guess >> Check:\n"
            "    when @ == secret:\n"
            '        "Spot on!".\n'
            "    else:\n"
            '        "So close! The answer was {secret}.".\n'
            ">> message.\n"
            "\n"
            "message >> Display."
        ),
    },
    "rock-paper-scissors": {
        "category": "Mini games",
        "title": "Mini games｜Rock, paper, scissors",
        "description": "Type rock, paper or scissors and play against the robot.",
        "code": (
            '["rock", "paper", "scissors"] >> hands.\n'
            '"Rock, paper or scissors? " >> Input >> choice.\n'
            '(0, 2) >> Random >> robot_index.\n'
            'hands >> Get(robot_index) >> robot.\n'
            '\n'
            'choice >> Check:\n'
            '    when @ == robot:\n'
            '        "A tie! You and the robot both chose {choice}.".\n'
            '    else:\n'
            '        "You chose {choice}, the robot chose {robot}!".\n'
            '>> result.\n'
            '\n'
            'result >> Display.'
        ),
    },
    "dice-battle": {
        "category": "Mini games",
        "title": "Mini games｜Dice battle",
        "description": "Roll two dice. The bigger number wins.",
        "code": (
            "(1, 6) >> Random >> player.\n"
            "(1, 6) >> Random >> robot.\n"
            "\n"
            "player >> Check:\n"
            "    when @ > robot:\n"
            '        "You win! {player} to {robot}".\n'
            "    when @ == robot:\n"
            '        "A draw! Both rolled {player}".\n'
            "    else:\n"
            '        "The robot wins! {player} to {robot}".\n'
            ">> result.\n"
            "\n"
            "result >> Display."
        ),
    },
    "quiz": {
        "category": "Mini games",
        "title": "Mini games｜A one-question quiz",
        "description": "A tiny quiz that checks your answer with Check.",
        "code": (
            '"What is the capital of Japan? " >> Input >> answer.\n'
            '\n'
            'answer >> Check:\n'
            '    when @ == "Tokyo":\n'
            '        "Correct!".\n'
            '    else:\n'
            '        "Not quite. The answer is Tokyo.".\n'
            '>> result.\n'
            '\n'
            'result >> Display.'
        ),
    },
    "countdown": {
        "category": "Loops",
        "title": "Loops｜Count down",
        "description": "Loop counts from 5 to 0 and stops safely with Break and a trailing when.",
        "code": (
            "5 >> Loop as count:\n"
            "    count >> Display.\n"
            '    "Liftoff!" >> Break when count == 0.\n'
            "    count - 1.\n"
            ">> result.\n"
            "\n"
            "result >> Display."
        ),
    },
    "shopping-total": {
        "category": "Everyday",
        "title": "Everyday｜Add up the shopping",
        "description": "Reduce adds up the prices.",
        "code": (
            "[1.20, 2.50, 0.80, 3.00] >> Reduce(0) as (acc, price):\n"
            "    acc + price.\n"
            ">> total.\n"
            "\n"
            '"The total is ${total:2}." >> Display.'
        ),
    },
    "string-greeting": {
        "category": "Text",
        "title": "Text｜Make a greeting",
        "description": "String interpolation puts a name into the message.",
        "code": (
            '"Mika" >> name.\n'
            '"Hello, {name}!" >> message.\n\n'
            "message >> Display."
        ),
    },
    "word-counter": {
        "category": "Text",
        "title": "Text｜Count the words",
        "description": "Split breaks the sentence apart and Length counts the words.",
        "code": (
            '"pop pop corn" >> Split(" ") >> words.\n'
            "words >> Length >> count.\n\n"
            '"There are {count} words." >> Display.'
        ),
    },
    "list-sum": {
        "category": "Lists",
        "title": "Lists｜Find the total",
        "description": "Sum adds up the numbers in a list.",
        "code": (
            "[3, 5, 8, 13] >> numbers.\n"
            "numbers >> Sum >> total.\n\n"
            '"The total is {total}." >> Display.'
        ),
    },
    "list-append": {
        "category": "Lists",
        "title": "Lists｜Add to the plan",
        "description": "Append makes a new list and leaves the original as it is.",
        "code": (
            '["breakfast", "a walk"] >> plan.\n'
            'plan >> Append("write PopCorn") >> today.\n\n'
            "today >> Display."
        ),
    },
    "sort-ranking": {
        "category": "Lists",
        "title": "Lists｜Rank by score",
        "description": "SortDesc sorts a list of dicts from the highest score.",
    },
    "group-colors": {
        "category": "Lists",
        "title": "Lists｜Group by color",
        "description": "Group gathers the items that share a key.",
    },
    "dict-update": {
        "category": "Dicts",
        "title": "Dicts｜Update a profile",
        "description": "Update changes a dict without touching the original.",
    },
    "fork-statistics": {
        "category": "Summaries",
        "title": "Summaries｜Compute several results at once",
        "description": "A labeled Fork puts several results from one list into a dict.",
    },
    "zip-add": {
        "category": "Summaries",
        "title": "Summaries｜Add two lists",
        "description": "Zip pairs up two lists, then Map adds each pair.",
    },
    "try-catch-parse": {
        "category": "Errors",
        "title": "Errors｜Convert to a number safely",
        "description": "Try and Catch take the conversion error and return a fallback value.",
        "code": (
            '"abc" >> Try:\n'
            '    @ >> Num.\n'
            'Catch as err:\n'
            '    "Used 0 because of an error ({err::type})" >> Display.\n'
            '    0.\n'
            '>> number.\n'
            '\n'
            'number >> Display.'
        ),
    },
    "lucky-snack": {
        "category": "Mini games",
        "title": "Mini games｜Snack roulette",
        "description": "Random and Get pick today's snack.",
        "code": (
            '["popcorn", "pudding", "cookies", "donuts"] >> snacks.\n'
            "(0, 3) >> Random >> index.\n"
            "snacks >> Get(index) >> snack.\n\n"
            '"Today\'s snack is {snack}." >> Display.'
        ),
    },
    "write-tests": {
        "category": "Tests",
        "title": "Tests｜Check that a function is right",
        "description": "In a file whose name ends with _test.pop, functions whose names start with Test run as tests after the program. Change a number in Expect to see a failure too.",
        "code": (
            "(price, rate) >> pop Discount:\n"
            "    price * (100 - rate) / 100 >> Round.\n"
            "\n"
            "pop TestDiscount:\n"
            "    1000 >> Discount(20) >> Expect(800).\n"
            "    999 >> Discount(10) >> Expect(899).\n"
            "\n"
            "pop TestNoDiscount:\n"
            "    500 >> Discount(0) >> Expect(500).\n"
            "\n"
            "pop TestPriceIsNumber:\n"
            '    "a thousand" >> ExpectError(@ >> Discount(10), "TypeError").'
        ),
    },
}


def _english(example: dict[str, Any]) -> dict[str, Any]:
    return {**example, **GALLERY_EN.get(example["id"], {})}


def public_gallery(lang: str = "ja") -> list[dict[str, Any]]:
    """Return the JSON-safe gallery shown by the Playground (``lang`` is "ja" or "en")."""

    if lang == "en":
        return [_english(example) for example in GALLERY]
    return [dict(example) for example in GALLERY]
