//! PopCorn コンパイラ（popc）。
//!
//! PopCorn のソース → 字句解析（lexer）→ 構文解析（parser）→ 構文木（ast）
//! → コード生成（codegen, WAT）→ wasm → Wasmtime で実行（run）。

pub mod ast;
pub mod codegen;
pub mod lexer;
pub mod parser;
pub mod host;
pub mod run;

/// ソースから wasm を作る。Err は（Python 版と同じ）エラーの 1 行
pub fn compile_source(source: &str) -> Result<Vec<u8>, String> {
    let program = parser::parse_source(source).map_err(|m| format!("SyntaxError: {m}"))?;
    let wat = codegen::compile(&program, run::runtime_builtins())?;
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
    codegen::compile_with(&program, run::runtime_builtins(), Box::new(loader), Some(key))
}

pub fn compile_to_wat(source: &str) -> Result<String, String> {
    let program = parser::parse_source(source).map_err(|m| format!("SyntaxError: {m}"))?;
    codegen::compile(&program, run::runtime_builtins())
}
