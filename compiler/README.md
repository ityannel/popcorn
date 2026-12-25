# PopCorn コンパイラ（popc）

PopCorn のプログラムを WebAssembly に変えてから動かす。インタプリタ（`popcorn_lang/`）と同じ結果を出し，ずっと速い。インタプリタは仕様の基準としてそのまま残す。

```
PopCorn のソース
  → 字句解析・構文解析（popc/src/lexer.rs, parser.rs。構文木は Python 版と同じ）
  → コード生成（popc/src/codegen.rs。WAT を書き，wat クレートで wasm にする）
  → ランタイム（poprt/。値・参照カウント・標準関数。これも wasm）といっしょに動かす
```

## 使いかた

使う人が打つのは `popcorn prog.pop` だけでよい。`popcorn` コマンドが中で `popc` を呼び，`popc` がないときやまだ扱えないプログラムのときはインタプリタで動かす（`popcorn_lang/compiled.py`）。`pip install .` は，cargo と wasm32-unknown-unknown があれば `popc` もビルドして入れる（`setup.py`）。リポジトリの中では，下のようにビルドした `popc` がソースより新しければそれを使う。

`popc` は開発用に直に動かすこともできる。

```sh
cd compiler
cargo build --release -p popc
target/release/popc run ../examples/grades_test.pop      # 動かす
target/release/popc run prog.pop a b                      # a b は Args になる
target/release/popc wat prog.pop                          # 生成した WAT を見る
target/release/popc ast prog.pop                          # 構文木（popcorn --ast と同じ JSON）
```

CLI は Wasmtime で動かす。ランタイムのコンパイル結果は `~/.cache/popc/` にためるので，2 回目からは速い。

## 確かめかた

```sh
python3 compiler/conformance/run.py        # 適合テスト（仕様書・標準関数の例・pytest・ギャラリー）847 件
python3 compiler/bench/bench.py            # インタプリタとの速さと出力の比較
```

適合テストは，インタプリタの出力（`conformance/cases/*.out`）と同じになるかを見る。ケースを作り直すときは `conformance/collect.py`。

## ブラウザ

```sh
tools/build_compiled_runtime.sh            # popc-web をビルドして /popc.wasm に置く
```

`popc.wasm` はコンパイラそのもので，中にランタイムも入っている。`/popcorn-compiled.js` がそれを読み，ソース → wasm → 実行までをブラウザの中で行う。

- Playground の実行ボタンは，ふだんコンパイラで動かす。レッスン・コンパイラがまだ扱えないもの・出力の前に深すぎる再帰で止まったときはインタプリタで動かす。`playground-worker.js?engine=interpreter` ならインタプリタだけ。
- `/speed/`（はやさくらべ）は，同じプログラムを両方で動かして時間をくらべる。
- Input・Sleep・Fetch などの待つ処理は JSPI（`WebAssembly.Suspending`）で待つ。JSPI のないブラウザで Input を使うプログラムはインタプリタで動かす。
- `compiler/` を変えたら `popc.wasm` を作り直してコミットする。

## インタプリタとのちがい

- 実行時エラーにも行番号が出る（CLI は標準エラーに `(line N)`，Playground は診断の行）。
- 乱数（Random・Shuffle・Sample・Uuid）の並びはちがう（どちらもランダム）。
- ブラウザでは再帰の深さがスタックの大きさで決まる（数千段）。CLI はインタプリタと同じ 10000 段。
- ブラウザの ReadFile・WriteFile は Playground のファイルを読み書きする（実行のあいだだけ）。

## 中のしくみ（要点）

- 値は NaN ボックスの i64。数はそのまま，文字列・List・Dict などはランタイムのヒープを指す。
- 参照カウントで片づける。名前を最後に読むところでは値を「渡す」ので，`Set` や `Append` はコピーせずにその場で書きかえられる（`codegen.rs` の `last_uses`）。
- エラー・Break・Return は印（signal）の値として返し，呼んだ側が調べる。
- 外の世界（時刻・ファイル・通信・入力・環境変数）は `host.host_call` に JSON で頼む。CLI は `popc/src/host.rs`，ブラウザは `popcorn-compiled.js` が答える。
