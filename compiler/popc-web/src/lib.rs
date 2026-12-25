//! ブラウザで動くコンパイラ。JavaScript から次の順で呼ぶ。
//!
//! 1. `alloc(n)` で場所を借り，頼みごとの JSON `{"source": ..., "path": ..., "files": {...}}` を書く
//! 2. `compile(ptr, n)` を呼ぶ（0: できた，1: エラー）
//! 3. `out_ptr()` と `out_len()` で，できた wasm（エラーならメッセージ）を読む
//!
//! ランタイム（poprt.wasm）は `poprt_ptr()` と `poprt_len()` で読める。

use std::cell::RefCell;
use std::collections::HashMap;

thread_local! {
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(n);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[no_mangle]
pub extern "C" fn dealloc(p: *mut u8, n: usize) {
    unsafe { drop(Vec::from_raw_parts(p, 0, n)) }
}

#[no_mangle]
pub extern "C" fn compile(p: *mut u8, n: usize) -> i32 {
    let bytes = unsafe { Vec::from_raw_parts(p, n, n) };
    let (code, out) = match run(&bytes) {
        Ok(wasm) => (0, wasm),
        Err(msg) => (1, msg.into_bytes()),
    };
    OUT.with(|o| *o.borrow_mut() = out);
    code
}

fn run(req: &[u8]) -> Result<Vec<u8>, String> {
    let req: serde_json::Value = serde_json::from_slice(req).map_err(|e| format!("popc: broken request: {e}"))?;
    let source = req["source"].as_str().unwrap_or("");
    let path = req["path"].as_str().unwrap_or("main.pop");
    let mut files = HashMap::new();
    if let Some(m) = req["files"].as_object() {
        for (k, v) in m {
            if let Some(s) = v.as_str() {
                files.insert(k.clone(), s.to_string());
            }
        }
    }
    popc::compile_virtual(source, path, files)
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 {
    OUT.with(|o| o.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn out_len() -> usize {
    OUT.with(|o| o.borrow().len())
}

#[no_mangle]
pub extern "C" fn poprt_ptr() -> *const u8 {
    popc::POPRT.as_ptr()
}

#[no_mangle]
pub extern "C" fn poprt_len() -> usize {
    popc::POPRT.len()
}
