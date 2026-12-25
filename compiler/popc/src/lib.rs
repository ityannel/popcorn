//! PopCorn コンパイラ（popc）。
//!
//! PopCorn のソース → 字句解析（lexer）→ 構文解析（parser）→ 構文木（ast）
//! → コード生成（codegen, WAT）→ wasm → Wasmtime で実行（run）。

pub mod ast;
pub mod codegen;
pub mod lexer;
pub mod parser;
#[cfg(feature = "native")]
pub mod host;
#[cfg(feature = "native")]
pub mod run;

use std::collections::HashSet;

/// ランタイム（poprt）の wasm。build.rs が作って埋めこむ
pub static POPRT: &[u8] = include_bytes!(env!("POPRT_WASM"));

/// ランタイムにある標準処理の名前（`b_` を除いたもの）
pub fn runtime_builtins() -> HashSet<String> {
    let mut out = HashSet::new();
    for payload in wasmparser::Parser::new(0).parse_all(POPRT) {
        if let Ok(wasmparser::Payload::ExportSection(reader)) = payload {
            for e in reader.into_iter().flatten() {
                if let Some(name) = e.name.strip_prefix("b_") {
                    out.insert(name.to_string());
                }
            }
        }
    }
    out
}

/// ブラウザ（Playground）のファイルから wasm を作る。files はパス → 中身，path は本体のパス
pub fn compile_virtual(source: &str, path: &str, files: std::collections::HashMap<String, String>) -> Result<Vec<u8>, String> {
    let program = parser::parse_source(source).map_err(|m| format!("SyntaxError: {m}"))?;
    let loader = codegen::VirtualLoader { files };
    let key = codegen::ModuleLoader::resolve(&loader, path, None);
    let wat = codegen::compile_with(&program, runtime_builtins(), Box::new(loader), Some(key))?;
    wat::parse_str(&wat).map_err(|e| format!("popc: internal error in generated code: {e}"))
}

/// ソースから wasm を作る。Err は（Python 版と同じ）エラーの 1 行
pub fn compile_source(source: &str) -> Result<Vec<u8>, String> {
    let program = parser::parse_source(source).map_err(|m| format!("SyntaxError: {m}"))?;
    let wat = codegen::compile(&program, runtime_builtins())?;
    wat::parse_str(&wat).map_err(|e| format!("popc: internal error in generated code: {e}"))
}

/// ディスクのファイルから wasm を作る（`Use` はそのファイルのフォルダーから探す）
pub fn compile_file(source: &str, path: &str) -> Result<Vec<u8>, String> {
    let wat = compile_file_to_wat(source, path)?;
    wat::parse_str(&wat).map_err(|e| format!("popc: internal error in generated code: {e}"))
}

pub fn compile_file_to_wat(source: &str, path: &str) -> Result<String, String> {
    let program = parser::parse_source(source).map_err(|m| format!("SyntaxError: {m}"))?;
    let loader = codegen::FileLoader;
    let key = codegen::ModuleLoader::resolve(&loader, path, None);
    codegen::compile_with(&program, runtime_builtins(), Box::new(loader), Some(key))
}

pub fn compile_to_wat(source: &str) -> Result<String, String> {
    let program = parser::parse_source(source).map_err(|m| format!("SyntaxError: {m}"))?;
    codegen::compile(&program, runtime_builtins())
}
