//! ランタイム（poprt）からの頼みごとに答える（CLI 用）。
//!
//! 頼みごとは `{"op": "...", "args": [...]}`，答えは `{"ok": 値}` か `{"err": [種類, メッセージ]}`。
//! メッセージはインタプリタ（Python）のものに合わせる。

use std::io::{BufRead, Write};

use serde_json::{json, Map, Value};

fn ok(v: Value) -> String {
    json!({ "ok": v }).to_string()
}

fn fail(kind: &str, msg: String) -> String {
    json!({ "err": [kind, msg] }).to_string()
}

/// Python の OSError の書き方（`[Errno 2] No such file or directory: 'x'`）
fn os_error(e: &std::io::Error, path: &str) -> String {
    match e.raw_os_error() {
        Some(code) => {
            let text = e.to_string();
            let text = text.split(" (os error").next().unwrap_or(&text).to_string();
            format!("[Errno {code}] {text}: '{path}'")
        }
        None => e.to_string(),
    }
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

pub fn handle(req: &[u8], script_args: &[String]) -> String {
    let req: Value = match serde_json::from_slice(req) {
        Ok(v) => v,
        Err(e) => return fail("RuntimeError", format!("broken host request: {e}")),
    };
    let op = req["op"].as_str().unwrap_or("");
    let empty = vec![];
    let args = req["args"].as_array().unwrap_or(&empty);
    let arg = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
    match op {
        "now" => ok(now()),
        "sleep" => {
            let secs = arg(0).as_f64().unwrap_or(0.0);
            std::thread::sleep(std::time::Duration::from_secs_f64(secs));
            ok(Value::Null)
        }
        "seed" => {
            let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
            let seed = (t.as_nanos() as u64 ^ ((std::process::id() as u64) << 32)) & ((1 << 53) - 1);
            ok(json!(seed))
        }
        "input" => {
            let prompt = arg(0);
            let mut out = std::io::stdout().lock();
            let _ = out.write_all(s(&prompt).as_bytes());
            let _ = out.flush();
            let mut line = String::new();
            match std::io::stdin().lock().read_line(&mut line) {
                Ok(0) => fail("RuntimeError", "Error in Input: EOF when reading a line".into()),
                Ok(_) => {
                    if line.ends_with('\n') {
                        line.pop();
                        if line.ends_with('\r') {
                            line.pop();
                        }
                    }
                    ok(json!(line))
                }
                Err(e) => fail("RuntimeError", format!("Error in Input: {e}")),
            }
        }
        "read_file" => {
            let path = s(&args[0]).to_string();
            match std::fs::read(&path) {
                Ok(bytes) => match String::from_utf8(bytes) {
                    Ok(text) => ok(json!(text.replace("\r\n", "\n"))),
                    Err(_) => fail(
                        "IOError",
                        format!("ReadFile failed for '{path}': 'utf-8' codec can't decode the file"),
                    ),
                },
                Err(e) => fail("IOError", format!("ReadFile failed for '{path}': {}", os_error(&e, &path))),
            }
        }
        "write_file" => {
            let path = s(&args[0]).to_string();
            match std::fs::write(&path, s(&arg(1))) {
                Ok(()) => ok(Value::Null),
                Err(e) => fail("IOError", format!("WriteFile failed for '{path}': {}", os_error(&e, &path))),
            }
        }
        "env" => ok(std::env::var(s(&arg(0))).map(Value::String).unwrap_or(Value::Null)),
        "args" => ok(json!(script_args)),
        "lang" => ok(json!(std::env::var("POPCORN_LANG").unwrap_or_default())),
        "http" => http(s(&arg(0)), s(&arg(1)), &arg(2), &arg(3), s(&arg(4)), arg(5).as_f64()),
        _ => fail("RuntimeError", format!("unknown host request '{op}'")),
    }
}

/// いまの時刻（その土地の時刻）
fn now() -> Value {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    let secs = t.as_secs() as libc::time_t;
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    #[cfg(not(windows))]
    unsafe {
        libc::localtime_r(&secs, &mut tm)
    };
    #[cfg(windows)]
    unsafe {
        libc::localtime_s(&mut tm, &secs)
    };
    json!({
        "year": tm.tm_year + 1900,
        "month": tm.tm_mon + 1,
        "day": tm.tm_mday,
        "hour": tm.tm_hour,
        "minute": tm.tm_min,
        "second": tm.tm_sec,
        "millisecond": t.subsec_millis(),
        "weekday": tm.tm_wday,
        "timestamp": t.as_secs_f64(),
    })
}

fn http(method: &str, url: &str, headers: &Value, body: &Value, name: &str, timeout: Option<f64>) -> String {
    let mut builder = ureq::AgentBuilder::new().try_proxy_from_env(!no_proxy(url));
    if let Some(t) = timeout {
        builder = builder.timeout(std::time::Duration::from_secs_f64(t));
    }
    let agent = builder.build();
    let mut req = agent.request(method, url);
    if name == "Fetch" {
        req = req.set("User-Agent", "PopCorn/1");
    }
    if let Some(h) = headers.as_object() {
        for (k, v) in h {
            req = req.set(k, s(v));
        }
    }
    let result = match body.as_str() {
        Some(b) if !b.is_empty() && method != "GET" && method != "HEAD" => req.send_string(b),
        _ => req.call(),
    };
    let resp = match result {
        Ok(r) => r,
        Err(ureq::Error::Status(_, r)) => r,
        Err(e) => {
            let msg = format!("<urlopen error {e}>");
            if name == "Ask" || name == "AskJson" {
                return fail("NetworkError", format!("{name} could not reach the AI: {msg}"));
            }
            return if name == "Fetch" {
                fail("NetworkError", format!("Fetch failed for '{url}': {msg}"))
            } else {
                fail("NetworkError", format!("{name} failed: {msg}"))
            };
        }
    };
    let status = resp.status();
    let reason = resp.status_text().to_string();
    let mut hs = Map::new();
    for k in resp.headers_names() {
        if let Some(v) = resp.header(&k) {
            hs.insert(k, json!(v));
        }
    }
    let text = match resp.into_string() {
        Ok(t) => t,
        Err(e) => return fail("NetworkError", format!("{name} failed: {e}")),
    };
    ok(json!({ "status": status, "headers": hs, "body": text, "reason": reason }))
}

/// NO_PROXY に入っているホストか（入っていれば，プロキシを通さない）
fn no_proxy(url: &str) -> bool {
    let list = std::env::var("NO_PROXY").or_else(|_| std::env::var("no_proxy")).unwrap_or_default();
    let rest = url.split("://").nth(1).unwrap_or("");
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = if let Some(h) = authority.strip_prefix('[') {
        h.split(']').next().unwrap_or("")
    } else {
        authority.rsplit_once(':').map(|(h, _)| h).unwrap_or(authority)
    }
    .to_ascii_lowercase();
    let ip: Option<std::net::Ipv4Addr> = host.parse().ok();
    list.split(',').map(str::trim).filter(|e| !e.is_empty()).any(|e| {
        let e = e.to_ascii_lowercase();
        if e == "*" || e == host {
            return true;
        }
        if let (Some(ip), Some((net, bits))) = (ip, e.split_once('/')) {
            if let (Ok(net), Ok(bits)) = (net.parse::<std::net::Ipv4Addr>(), bits.parse::<u32>()) {
                let mask = if bits == 0 { 0 } else { u32::MAX << (32 - bits.min(32)) };
                return u32::from(ip) & mask == u32::from(net) & mask;
            }
        }
        let suffix = e.trim_start_matches('*').trim_start_matches('.');
        host.ends_with(&format!(".{suffix}"))
    })
}
