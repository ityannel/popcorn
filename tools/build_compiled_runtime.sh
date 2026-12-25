#!/bin/sh
# ブラウザ用のコンパイラ（popc.wasm）を作って，リポジトリの最上位に置く。
# Playground と速度比較のページ（/speed/）が読む。compiler/ を変えたら作り直す。
set -e
cd "$(dirname "$0")/../compiler"
cargo build --profile web -p popc-web --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/web/popc_web.wasm ../popc.wasm
ls -l ../popc.wasm
