"""Build the English introduction page (en/index.html) from index.html.

The Japanese page is the source. This script rewrites asset paths for the
/en/ folder and replaces every Japanese text with English, so both pages keep
the same structure. Run it after editing index.html:

    python tools/build_en_page.py

The words used inside the page's scripts live in lp/lp.js (``L(ja, en)``) and
lp/data.en.js.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "index.html"
OUTPUT = ROOT / "en" / "index.html"

PATHS = [
    ('<html lang="ja">', '<html lang="en">'),
    (
        '<link rel="stylesheet" href="lp/lp.css">',
        '<link href="https://api.fontshare.com/v2/css?f[]=array@400,600,700&display=swap" rel="stylesheet">\n  <link rel="stylesheet" href="lp/lp.css">',
    ),
    ('href="lp/', 'href="../lp/'),
    ('src="lp/', 'src="../lp/'),
    # The English page links to the English Playground (en/playground/).
    ('href="favicon.png"', 'href="../favicon.png"'),
    ('  <script src="popcorn-localization.js"></script>\n', ""),
    ('<script src="../lp/data.js"></script>', '<script src="../lp/data.js"></script>\n  <script src="../lp/data.en.js"></script>'),
    ('<link rel="canonical" href="https://popcorn.itya.site/">', '<link rel="canonical" href="https://popcorn.itya.site/en/">'),
    ('<meta property="og:url" content="https://popcorn.itya.site/">', '<meta property="og:url" content="https://popcorn.itya.site/en/">\n  <meta property="og:locale" content="en_US">'),
    (
        '<a class="lang-link" href="en/" hreflang="en" lang="en" title="English">EN</a>',
        '<a class="lang-link" href="../" hreflang="ja" lang="ja" title="日本語">JA</a>',
    ),
]

# Longer texts first, so a short text never breaks a longer one.
TEXT = [
    # head
    (
        "ポップポップポップポップ！ポップなプログラミングを楽しんでください。",
        "Pop pop pop pop! Enjoy pop programming.",
    ),
    # nav
    (">本文へ<", ">Skip to content<"),
    ('aria-label="PopCorn のトップへ"', 'aria-label="PopCorn home"'),
    ('aria-label="ページの中"', 'aria-label="On this page"'),
    ('title="ポップした数"', 'title="Pops"'),
    ('<span class="sr-only">回ポップ</span>', '<span class="sr-only"> pops</span>'),
    ('title="ポップの音"', 'title="Pop sound"'),
    ('<span class="sr-only">ポップの音</span>', '<span class="sr-only">Pop sound</span>'),
    # hero
    ('<span class="hero-catch"><span class="nw">さあ、</span><span class="nw"><em>ポップ</em>しよう。</span></span>', '<span class="hero-catch">Now, let\'s <em>pop</em>.</span>'),
    ('PopCorn は、値や関数を <code class="pipe-chip">&gt;&gt;</code> で繋げて結果に導く、究極のフロー型言語です！', 'PopCorn chains values and functions with <code class="pipe-chip">&gt;&gt;</code> and leads you to the result: the ultimate flow language!'),
    (">ブラウザで試す<", ">Try it in your browser<"),
    ('aria-label="パイプラインの例"', 'aria-label="A pipeline example"'),
    ('aria-label="ポップコーンの粒"', 'aria-label="Popcorn kernels"'),
    # how chips
    ('<span class="sr-only">さわり方：</span>', '<span class="sr-only">How to play: </span>'),
    ("</svg>タップ</span>", "</svg>Tap</span>"),
    ("</svg>入力</span>", "</svg>Type</span>"),
    # 01 rules
    ("<span>01</span>きまり", "<span>01</span>Rules"),
    ('<h2>覚えることは<br class="sp">3つだけ</h2>', '<h2>Just three things<br class="sp"> to learn</h2>'),
    # 02 order
    ("<span>02</span>読みやすさ", "<span>02</span>Reading"),
    ('<h2>読む順が<br class="sp">そのまま動く順</h2>', '<h2>Read order<br class="sp"> is run order</h2>'),
    ("<h3>入れ子の書き方</h3>", "<h3>Nested calls</h3>"),
    ("</svg>もう一度再生</button>", "</svg>Play again</button>"),
    # 03 zukan
    ("<span>03</span>図鑑", "<span>03</span>Dex"),
    ("<h2>標準関数図鑑</h2>", "<h2>Function Dex</h2>"),
    ('aria-label="種類"', 'aria-label="Types"'),
    ('aria-label="前のページ"', 'aria-label="Previous page"'),
    ('aria-label="次のページ"', 'aria-label="Next page"'),
    # 04 check
    ("<span>04</span>条件分岐", "<span>04</span>Conditions"),
    ('<h2>条件は<br class="sp">上から順に</h2>', '<h2>Conditions,<br class="sp"> top to bottom</h2>'),
    ('aria-label="1 から 30 までの数"', 'aria-label="Numbers 1 to 30"'),
    ("</svg>再生</button>", "</svg>Play</button>"),
    # 05 tools
    ("<span>05</span>道具", "<span>05</span>Tools"),
    ('<h2>ちょっと便利な記号と<br class="sp">やさしいエラー</h2>', '<h2>Handy symbols,<br class="sp"> clear errors</h2>'),
    ('aria-label="道具"', 'aria-label="Tools"'),
    ("<code>&gt;?&gt;</code>のぞく", "<code>&gt;?&gt;</code>Peek"),
    ("<code>&gt;!&gt;</code>差し替える", "<code>&gt;!&gt;</code>Fallback"),
    ("<code>Fork</code>分ける", "<code>Fork</code>Split"),
    ("<code>Test</code>確かめる", "<code>Test</code>Test"),
    ("<code>!</code>エラー", "<code>!</code>Errors"),
    ("<span><code>text</code> に入れる文字</span>", "<span>Value of <code>text</code></span>"),
    (
        "<span>わざとバグを入れる（<code>+</code> を <code>-</code> に）</span>",
        "<span>Add a bug on purpose (<code>+</code> becomes <code>-</code>)</span>",
    ),
    # 06 try
    ("<span>06</span>試す", "<span>06</span>Try"),
    ('<h2>本物の PopCorn を<br class="sp">ここで</h2>', '<h2>Real PopCorn,<br class="sp"> right here</h2>'),
    ('aria-label="例"', 'aria-label="Examples"'),
    (">まだ準備していません<", ">Not loaded yet<"),
    ('aria-label="PopCorn のコード"', 'aria-label="PopCorn code"'),
    ("</svg>実行<kbd>", "</svg>Run<kbd>"),
    (">止める</button>", ">Stop</button>"),
    ('「実行」を押す', 'Press Run'),
    # 08 xinxin
    ("<span>08</span>なかま", "<span>08</span>Friend"),
    ("<h2>芯芯</h2>", "<h2>Xinxin</h2>"),
    ('aria-label="芯芯"', 'aria-label="Xinxin"'),
    ('<p class="xin-name">芯芯<span class="px">xinxin</span></p>', '<p class="xin-name">芯芯<span class="px">xinxin</span></p>'),
    ("<p>中国大陸からやってきた芯芯は、実は生まれたときはただのトウモロコシでした。</p>", "<p>Xinxin came from mainland China. Truth be told, Xinxin was just a plain ear of corn when born.</p>"),
    ("<p>しかし、ある時、ポップコーンという何とも邪悪な食べ物を知って、自暴自棄に陥ります。そのショックで、芯芯の体は一気に爆発してしまったのです。今でもあの時のことは忘れられず、この表情以外の表情を忘れてしまいました。</p>", "<p>Then one day, Xinxin learned about a most wicked food called popcorn and fell into despair. From that shock, Xinxin's body burst apart all at once. Even now Xinxin cannot forget that moment, and has forgotten every expression but this one.</p>"),
    ("<p>芯芯は、失った手足を見て、絶望に陥りました。しかし、遠心力というものを知ります。何とか一つ目の手を入れたことで状況は好転しました。次々と手足の材料を拾い集めて今の芯芯の体ができたのです。</p>", "<p>Seeing the lost hands and feet, Xinxin despaired. But then Xinxin learned about centrifugal force. Getting the first hand back turned things around, and by collecting more kernels for hands and feet one after another, Xinxin's body today was made.</p>"),
    ("<p>いろいろあって、今回PopCornのキャラクターになりました。</p>", "<p>One thing led to another, and now Xinxin is the character of PopCorn.</p>"),
    # 07 start
    ("<span>07</span>はじめる", "<span>07</span>Start"),
    ('<h2>書く場所を<br class="sp">えらべる</h2>', '<h2>Pick where<br class="sp"> to write</h2>'),
    (">開く<svg", ">Open<svg"),
    ("<h3>コマンド</h3>", "<h3>Command line</h3>"),
    ('aria-label="コマンドをコピー"', 'aria-label="Copy the commands"'),
    ("<h3>エディター拡張</h3>", "<h3>Editor extension</h3>"),
    (">GitHub で見る<", ">View on GitHub<"),
    # finale
    ('<h2>さあ<span class="half">、</span><br class="sp">ポップしよう</h2>', '<h2>Now,<br class="sp"> let\'s pop</h2>'),
    ('<span class="pg">Playground</span> をひらく<', 'Open the <span class="pg">Playground</span><'),
    # footer
    ('aria-label="info.pop のメニュー"', 'aria-label="info.pop menu"'),
    ('<span class="pg">Playground</span> を開く<', 'Open <span class="pg">Playground</span><'),
    (">GitHub を開く<", ">Open GitHub<"),
    (">コマンドをコピー<", ">Copy the commands<"),
    (">URL をコピー<", ">Copy the URL<"),
    (">いちばん上へ<", ">Back to top<"),
    (">音 オン／オフ<", ">Sound on/off<"),
    (">標準関数図鑑</a>", ">Function Dex</a>"),
    ('title="言語仕様"', 'title="Language spec (Japanese)"'),
    (">言語仕様<", ">Language spec (Japanese)<"),
]

# 03 Pipeline workshop. It is parked in lp/parked/lab.html for now; these are
# used again as soon as the section is back in index.html.
LAB = [
    ("</svg>ドラッグ</span>", "</svg>Drag</span>"),
    ("</svg>長押し</span>", "</svg>Hold</span>"),
    ("<span>03</span>遊ぶ", "<span>03</span>Play"),
    ("<h2>パイプライン工作室</h2>", "<h2>Pipeline workshop</h2>"),
    ('<span class="lab-label">おすすめ</span>', '<span class="lab-label">Try these</span>'),
    ('aria-label="ブロック置き場"', 'aria-label="Blocks"'),
    ('<span class="lab-label">いまのコード</span>', '<span class="lab-label">The code</span>'),
    ("</svg>もう一度流す</button>", "</svg>Run it again</button>"),
    ("ぜんぶ外す<small>長押し</small>", "Remove all<small>hold</small>"),
]

# Japanese that stays on purpose: the language switch, Robot's Japanese name,
# and the brand line.
ALLOWED = ("日本語", "ロボット君", "会いに行くデザイン。", "芯芯<span")
JAPANESE = re.compile(r"[぀-ヿ㐀-鿿！-｠]")


def build(source: str) -> str:
    page = source
    for old, new in PATHS + TEXT + (LAB if 'id="lab"' in source else []):
        if old not in page:
            raise ValueError(f"Not found in index.html: {old[:60]!r}")
        page = page.replace(old, new)
    leftover = page
    for word in ALLOWED:
        leftover = leftover.replace(word, "")
    found = sorted({m.group(0) for m in JAPANESE.finditer(leftover)})
    if found:
        lines = [line.strip() for line in leftover.splitlines() if JAPANESE.search(line)]
        raise ValueError("Japanese text left in en/index.html:\n" + "\n".join(lines[:10]))
    return page


def main() -> None:
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(build(SOURCE.read_text(encoding="utf-8")), encoding="utf-8")
    print(f"Wrote {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
