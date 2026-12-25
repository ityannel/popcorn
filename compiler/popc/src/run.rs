//! 生成したモジュールを Wasmtime で動かす。

use std::collections::HashSet;
use std::io::Write;

use wasmtime::*;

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

fn engine() -> Result<Engine> {
    let mut config = Config::new();
    config.async_stack_size(201 << 20);
    config.max_wasm_stack(200 << 20);
    config.cranelift_opt_level(OptLevel::Speed);
    Engine::new(&config)
}

/// ランタイムをコンパイルしたもの。キャッシュがあれば読む
fn runtime_module(engine: &Engine) -> Result<Module> {
    let hash = {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        POPRT.hash(&mut h);
        env!("CARGO_PKG_VERSION").hash(&mut h);
        h.finish()
    };
    let dir = std::env::var_os("XDG_CACHE_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".cache")))
        .map(|d| d.join("popc"));
    if let Some(dir) = &dir {
        let path = dir.join(format!("poprt-{hash:016x}.cwasm"));
        if path.exists() {
            if let Ok(m) = unsafe { Module::deserialize_file(engine, &path) } {
                return Ok(m);
            }
        }
        let m = Module::new(engine, POPRT)?;
        if std::fs::create_dir_all(dir).is_ok() {
            if let Ok(bytes) = m.serialize() {
                // ほかのプロセスが読みかけのファイルを読まないよう，書いてから名前を変える
                let tmp = dir.join(format!("poprt-{hash:016x}.{}.tmp", std::process::id()));
                if std::fs::write(&tmp, bytes).is_ok() {
                    let _ = std::fs::rename(&tmp, &path);
                }
            }
        }
        return Ok(m);
    }
    Module::new(engine, POPRT)
}

/// ホストの状態：直前の答えと，プログラムに渡す引数
pub struct Host {
    reply: Vec<u8>,
    pub args: Vec<String>,
}

/// 動かして，終了コードを返す。mode 1 は最後の値も表示する（適合テスト用）
pub fn run(wasm: &[u8], mode: i32, args: Vec<String>) -> Result<i32> {
    let engine = engine()?;
    let rt = runtime_module(&engine)?;
    let prog = Module::new(&engine, wasm)?;
    let mut store = Store::new(&engine, Host { reply: vec![], args });
    let mut linker = Linker::new(&engine);
    linker.func_wrap("host", "host_write", |mut caller: Caller<'_, Host>, fd: i32, ptr: i32, len: i32| {
        let mem = caller.get_export("memory").and_then(|e| e.into_memory()).unwrap();
        let data = mem.data(&caller);
        let bytes = &data[ptr as usize..(ptr + len) as usize];
        if fd == 2 {
            let _ = std::io::stderr().write_all(bytes);
        } else {
            let mut out = std::io::stdout().lock();
            let _ = out.write_all(bytes);
            let _ = out.flush();
        }
    })?;
    linker.func_wrap("host", "host_call", |mut caller: Caller<'_, Host>, ptr: i32, len: i32| -> i32 {
        let mem = caller.get_export("memory").and_then(|e| e.into_memory()).unwrap();
        let req = mem.data(&caller)[ptr as usize..(ptr + len) as usize].to_vec();
        let reply = crate::host::handle(&req, &caller.data().args);
        let bytes = reply.into_bytes();
        let n = bytes.len() as i32;
        caller.data_mut().reply = bytes;
        n
    })?;
    linker.func_wrap("host", "host_reply", |mut caller: Caller<'_, Host>, ptr: i32| {
        let mem = caller.get_export("memory").and_then(|e| e.into_memory()).unwrap();
        let reply = std::mem::take(&mut caller.data_mut().reply);
        mem.data_mut(&mut caller)[ptr as usize..ptr as usize + reply.len()].copy_from_slice(&reply);
    })?;
    let rt_inst = linker.instantiate(&mut store, &rt)?;
    linker.instance(&mut store, "rt", rt_inst)?;
    let inst = linker.instantiate(&mut store, &prog)?;
    let run = inst.get_typed_func::<i32, i32>(&mut store, "run")?;
    Ok(run.call(&mut store, mode)?)
}
