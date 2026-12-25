//! 外の世界とのやりとり（時刻・ファイル・ネットワーク・入力・環境変数・乱数の種）。
//!
//! ホスト（Wasmtime の CLI やブラウザ）の `host.call` に JSON の頼みごと
//! `{"op": "...", "args": [...]}` を渡し，JSON の答え `{"ok": 値}` か
//! `{"err": ["IOError", "メッセージ"]}` を受け取る。

use std::cell::Cell;

use indexmap::IndexMap;

use crate::builtins::*;
use crate::err::*;
use crate::format::*;
use crate::stdlib::{to_json, JsonParser};
use crate::value::*;

#[link(wasm_import_module = "host")]
extern "C" {
    /// 頼みごとを渡し，答えの長さ（バイト数）を返す
    fn host_call(ptr: i32, len: i32) -> i32;
    /// 直前の答えを ptr へ書きこむ
    fn host_reply(ptr: i32);
}

macro_rules! b {
    ($name:ident, $cur:ident, $body:block) => {
        #[no_mangle]
        pub extern "C" fn $name(raw: Raw) -> Raw {
            #[allow(unused_variables)]
            fn inner($cur: &V) -> R $body
            let v = V(raw);
            out(inner(&v))
        }
    };
}

/// ホストに頼む。args は JSON の配列の中身として書く
fn call(op: &str, args: &[Raw]) -> R {
    let mut req = String::from("{\"op\": ");
    json_quote(op, &mut req);
    req.push_str(", \"args\": [");
    for (i, a) in args.iter().enumerate() {
        if i > 0 {
            req.push_str(", ");
        }
        to_json(*a, &mut req)?;
    }
    req.push_str("]}");
    crate::io::flush();
    let n = unsafe { host_call(req.as_ptr() as usize as i32, req.len() as i32) };
    let mut buf = vec![0u8; n.max(0) as usize];
    unsafe { host_reply(buf.as_mut_ptr() as usize as i32) };
    let text = String::from_utf8(buf).unwrap_or_default();
    let mut p = JsonParser { s: text.as_bytes(), text: &text, i: 0 };
    let reply = p.value()?;
    if !reply.is_dict() {
        return rt_err("host gave a broken reply");
    }
    if let Some(v) = reply.map().get("ok") {
        return Ok(sh(*v));
    }
    if let Some(e) = reply.map().get("err") {
        let e = items(*e);
        if e.len() == 2 && is_str(e[0]) && is_str(e[1]) {
            return err(sref(e[0]), sref(e[1]));
        }
    }
    rt_err("host gave a broken reply")
}

thread_local! {
    /// 0: まだ聞いていない，1: 日本語，2: 英語
    static LANG: Cell<u8> = const { Cell::new(0) };
}

/// PopCorn が自分で書くメッセージ（Expect など）を，いまの言語で選ぶ
pub fn tr(ja: impl Into<String>, en: impl Into<String>) -> String {
    let mut l = LANG.with(|c| c.get());
    if l == 0 {
        l = match call("lang", &[]) {
            Ok(v) if v.is_str() && v.s().to_lowercase().starts_with("en") => 2,
            _ => 1,
        };
        LANG.with(|c| c.set(l));
    }
    if l == 2 { en.into() } else { ja.into() }
}

fn s(x: &str) -> V {
    str_v(x)
}

// ---- 時刻 ----

b!(b_Now, v, { call("now", &[]) });

b!(b_Sleep, v, {
    let (result, secs) = match tup_n(v, 2) {
        Some(t) => (t[0], t[1]),
        None => (v.raw(), v.raw()),
    };
    let Some(x) = num_of(secs) else {
        return type_err("Sleep requires Num seconds: 'seconds >> Sleep' or 'value >> Sleep(seconds)'");
    };
    if x < 0.0 {
        return rt_err("Sleep requires a non-negative number of seconds");
    }
    call("sleep", &[num(x)])?;
    Ok(sh(result))
});

// ---- 入出力 ----

b!(b_Input, v, {
    if !v.is_str() {
        return type_err("Input requires a Str prompt");
    }
    call("input", &[v.raw()])
});

b!(b_ReadFile, v, {
    if !v.is_str() {
        return type_err("ReadFile requires a Str file path");
    }
    call("read_file", &[v.raw()])
});

b!(b_WriteFile, v, {
    let Some(t) = tup_n(v, 2) else {
        return type_err("WriteFile requires (content, path)");
    };
    if !is_str(t[1]) {
        return type_err("WriteFile path must be Str");
    }
    let text = if is_str(t[0]) { s(sref(t[0])) } else { s(&format_value(t[0], false)) };
    call("write_file", &[t[1], text.raw()])?;
    Ok(sh(t[0]))
});

b!(b_Env, v, {
    if !v.is_str() {
        return type_err("Env requires Str (the variable name)");
    }
    call("env", &[v.raw()])
});

b!(b_Args, v, { call("args", &[]) });

// ---- ネットワーク ----

fn is_http(url: &str) -> bool {
    url.starts_with("http://") || url.starts_with("https://")
}

fn check_headers(h: Raw) -> Result<(), Err> {
    if is_dict(h) && dmap(h).values().all(|x| is_str(*x)) {
        Ok(())
    } else {
        type_err("HTTP headers must be a Dict with Str keys and Str values")
    }
}

/// (status, headers, body, reason) の Dict を返す
fn http(method: &str, url: Raw, headers: Option<Raw>, body: Raw, name: &str) -> R {
    let h = match headers {
        Some(h) => V::share(h),
        None => V(new_dict(IndexMap::new())),
    };
    call("http", &[s(method).raw(), url, h.raw(), body, s(name).raw()])
}

fn body_or_fail(r: V, name: &str, url: &str) -> R {
    let m = r.map();
    let status = m.get("status").and_then(|x| num_of(*x)).unwrap_or(0.0);
    let body = m.get("body").copied().unwrap_or(NULL);
    if status >= 400.0 {
        let reason = m.get("reason").filter(|x| is_str(**x)).map(|x| sref(*x)).unwrap_or("");
        let what = format!("HTTP Error {status}: {reason}");
        return if name == "Fetch" {
            err("NetworkError", format!("Fetch failed for '{url}': {what}"))
        } else {
            err("NetworkError", format!("{name} failed: {what}"))
        };
    }
    Ok(sh(body))
}

b!(b_Fetch, v, {
    if !v.is_str() {
        return type_err("Fetch requires a URL Str");
    }
    if !is_http(v.s()) {
        return err("NetworkError", format!("Fetch requires an http:// or https:// URL: '{}'", v.s()));
    }
    let r = http("GET", v.raw(), None, NULL, "Fetch")?;
    body_or_fail(r, "Fetch", v.s())
});

b!(b_PostFetch, v, {
    let Some(t) = tup(v).filter(|t| t.len() == 2 || t.len() == 3) else {
        return type_err("PostFetch requires (body, url) or (body, url, headers)");
    };
    if t.len() == 3 {
        check_headers(t[2])?;
    }
    if !is_str(t[1]) {
        return type_err("PostFetch URL must be Str");
    }
    if !is_str(t[0]) {
        return type_err("PostFetch body must be Str");
    }
    if !is_http(sref(t[1])) {
        return err("NetworkError", format!("PostFetch requires an http:// or https:// URL: '{}'", sref(t[1])));
    }
    let r = http("POST", t[1], t.get(2).copied(), t[0], "PostFetch")?;
    body_or_fail(r, "PostFetch", sref(t[1]))
});

b!(b_HttpRequest, v, {
    let Some(t) = tup_n(v, 4) else {
        return type_err("HttpRequest requires (method, url, headers, body)");
    };
    if !is_str(t[0]) {
        return type_err("HttpRequest method must be Str");
    }
    if !is_str(t[1]) {
        return type_err("HttpRequest URL must be Str");
    }
    check_headers(t[2])?;
    if t[3] != NULL && !is_str(t[3]) {
        return type_err("HttpRequest body must be Str or Null");
    }
    if !is_http(sref(t[1])) {
        return err("NetworkError", format!("HttpRequest requires an http:// or https:// URL: '{}'", sref(t[1])));
    }
    let r = http(&sref(t[0]).to_uppercase(), t[1], Some(t[2]), t[3], "HttpRequest")?;
    let m = r.map();
    let mut out = IndexMap::new();
    for k in ["status", "headers", "body"] {
        out.insert(k.to_string(), sh(m.get(k).copied().unwrap_or(NULL)));
    }
    Ok(dict_owned(out))
});

// ---- 乱数（xoshiro256**。種はホストからもらう） ----

thread_local! {
    static RNG: Cell<[u64; 4]> = const { Cell::new([0; 4]) };
}

fn next_u64() -> Result<u64, Err> {
    let mut st = RNG.with(|r| r.get());
    if st == [0; 4] {
        let seed = call("seed", &[])?;
        let mut z = num_of(seed.raw()).unwrap_or(0.0) as u64 ^ 0x9E37_79B9_7F4A_7C15;
        for x in st.iter_mut() {
            // splitmix64
            z = z.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut y = z;
            y = (y ^ (y >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            y = (y ^ (y >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            *x = y ^ (y >> 31);
        }
    }
    let result = st[1].wrapping_mul(5).rotate_left(7).wrapping_mul(9);
    let t = st[1] << 17;
    st[2] ^= st[0];
    st[3] ^= st[1];
    st[1] ^= st[2];
    st[0] ^= st[3];
    st[2] ^= t;
    st[3] = st[3].rotate_left(45);
    RNG.with(|r| r.set(st));
    Ok(result)
}

/// 0 以上 n 未満の整数（かたよりなし）
fn below(n: u64) -> Result<u64, Err> {
    if n == 0 {
        return Ok(0);
    }
    let zone = u64::MAX - (u64::MAX % n);
    loop {
        let x = next_u64()?;
        if x < zone {
            return Ok(x % n);
        }
    }
}

b!(b_Random, v, {
    let Some(t) = tup_n(v, 2) else {
        return type_err("Random requires (minimum, maximum) of two whole Num values");
    };
    let lo = crate::ops::as_whole_int(t[0], "Random requires two whole Num values")?;
    let hi = crate::ops::as_whole_int(t[1], "Random requires two whole Num values")?;
    if lo > hi {
        return rt_err("Random requires minimum <= maximum");
    }
    let span = (hi as i128 - lo as i128 + 1) as u128;
    let r = if span > u64::MAX as u128 { next_u64()? as i128 } else { below(span as u64)? as i128 };
    ok_num((lo as i128 + r) as f64)
});

fn shuffle(xs: &mut [Raw]) -> Result<(), Err> {
    for i in (1..xs.len()).rev() {
        let j = below(i as u64 + 1)? as usize;
        xs.swap(i, j);
    }
    Ok(())
}

b!(b_Shuffle, v, {
    if !(v.is_list() || v.is_tuple()) {
        return type_err("Shuffle requires List");
    }
    let mut xs = v.items().to_vec();
    shuffle(&mut xs)?;
    Ok(list_of(xs.iter()))
});

b!(b_Sample, v, {
    let usage = "(List, n)";
    let t: Vec<Raw> = if v.is_tuple() { v.items().to_vec() } else { vec![v.raw()] };
    if t.len() != 2 {
        return type_err(format!("Sample requires {usage}"));
    }
    if !(is_list(t[0]) || is_tuple(t[0])) {
        return type_err(format!("Sample requires {usage}"));
    }
    let n = crate::ops::as_whole_int(t[1], &format!("Sample requires {usage}"))?;
    if n < 0 {
        return rt_err("Sample count must not be negative");
    }
    let mut xs = items(t[0]).to_vec();
    if n as usize > xs.len() {
        return rt_err("Sample n must not be larger than the List");
    }
    // 前から n 個だけ混ぜる
    for i in 0..n as usize {
        let j = i + below((xs.len() - i) as u64)? as usize;
        xs.swap(i, j);
    }
    Ok(list_of(xs[..n as usize].iter()))
});

b!(b_Uuid, v, {
    let a = next_u64()?;
    let b = next_u64()?;
    let mut bytes = [0u8; 16];
    bytes[..8].copy_from_slice(&a.to_be_bytes());
    bytes[8..].copy_from_slice(&b.to_be_bytes());
    bytes[6] = (bytes[6] & 0x0F) | 0x40;
    bytes[8] = (bytes[8] & 0x3F) | 0x80;
    let h: String = bytes.iter().map(|x| format!("{x:02x}")).collect();
    ok_str(format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32]))
});

// ---- AI に聞く（pop_ai.py と同じ。つなぎ先は環境変数で決める） ----

const AI_OPTIONS: [&str; 5] = ["model", "system", "temperature", "max_tokens", "timeout"];

fn env_str(name: &str) -> Result<String, Err> {
    let v = call("env", &[s(name).raw()])?;
    Ok(if v.is_str() { v.s().trim().to_string() } else { String::new() })
}

fn json_num(x: f64, out: &mut String) {
    let _ = to_json(num(x), out);
}

fn ask(v: &V, name: &str, json_only: bool) -> Result<String, Err> {
    let usage = format!("{name} requires Str or (Str, options)");
    let (prompt, options) = match tup(v) {
        Some(t) if t.len() == 2 => (t[0], t[1]),
        Some(_) => return type_err(usage),
        None => (v.raw(), NULL),
    };
    if !is_str(prompt) {
        return type_err(usage);
    }
    let empty = IndexMap::new();
    let opts = if options == NULL && !v.is_tuple() {
        &empty
    } else if is_dict(options) {
        dmap(options)
    } else {
        return type_err(format!("{name} options must be a Dict"));
    };
    for k in opts.keys() {
        if !AI_OPTIONS.contains(&k.as_str()) {
            return type_err(format!("{name} option '{k}' is not known"));
        }
    }
    let url = env_str("POPCORN_AI_URL")?;
    if url.is_empty() {
        return rt_err(format!("{name} needs the environment variable POPCORN_AI_URL"));
    }
    if !is_http(&url) {
        return rt_err("POPCORN_AI_URL must start with http:// or https://");
    }
    let mut protocol = env_str("POPCORN_AI_PROTOCOL")?.to_lowercase();
    if protocol.is_empty() {
        protocol = "openai".into();
    }
    if protocol != "openai" && protocol != "anthropic" {
        return rt_err("POPCORN_AI_PROTOCOL must be one of: openai, anthropic");
    }
    let model = match opts.get("model") {
        Some(m) if is_str(*m) => sref(*m).trim().to_string(),
        Some(m) if *m == NULL => String::new(),
        Some(_) => String::from("\0"),
        None => env_str("POPCORN_AI_MODEL")?,
    };
    if model.is_empty() || model == "\0" {
        return rt_err(format!("{name} needs a model: set the environment variable POPCORN_AI_MODEL or the option model"));
    }
    let mut system = match opts.get("system") {
        None => None,
        Some(x) if *x == NULL => None,
        Some(x) if is_str(*x) => Some(sref(*x).to_string()),
        Some(_) => return type_err(format!("{name} option system must be Str")),
    };
    let temperature = match opts.get("temperature") {
        None => None,
        Some(x) if *x == NULL => None,
        Some(x) => Some(num_of(*x).ok_or_else(|| Err { ty: "TypeError".into(), msg: format!("{name} option temperature must be Num") })?),
    };
    let max_tokens = match opts.get("max_tokens") {
        None => 1024.0,
        Some(x) => match num_of(*x) {
            Some(n) if n >= 1.0 => n.trunc(),
            _ => return type_err(format!("{name} option max_tokens must be a Num of 1 or more")),
        },
    };
    let timeout = match opts.get("timeout") {
        None => 60.0,
        Some(x) => match num_of(*x) {
            Some(n) if n > 0.0 => n,
            _ => return type_err(format!("{name} option timeout must be a Num greater than 0")),
        },
    };
    if json_only {
        let guard = "Reply with valid JSON only. No explanation and no code fence.";
        system = Some(match system {
            Some(sy) if !sy.is_empty() => format!("{sy}\n{guard}"),
            _ => guard.to_string(),
        });
    }
    let key = env_str("POPCORN_AI_KEY")?;
    let mut headers = IndexMap::new();
    headers.insert("Content-Type".to_string(), s("application/json"));
    headers.insert("User-Agent".to_string(), s("PopCorn/1"));
    let mut body = String::from("{\"model\": ");
    json_quote(&model, &mut body);
    let user = {
        let mut m = String::from("{\"role\": \"user\", \"content\": ");
        json_quote(sref(prompt), &mut m);
        m.push('}');
        m
    };
    if protocol == "anthropic" {
        body.push_str(", \"max_tokens\": ");
        json_num(max_tokens, &mut body);
        body.push_str(&format!(", \"messages\": [{user}]"));
        if let Some(sy) = system.as_ref().filter(|x| !x.is_empty()) {
            body.push_str(", \"system\": ");
            json_quote(sy, &mut body);
        }
        if !key.is_empty() {
            headers.insert("x-api-key".to_string(), s(&key));
        }
        headers.insert("anthropic-version".to_string(), s("2023-06-01"));
    } else {
        body.push_str(", \"messages\": [");
        if let Some(sy) = system.as_ref().filter(|x| !x.is_empty()) {
            body.push_str("{\"role\": \"system\", \"content\": ");
            json_quote(sy, &mut body);
            body.push_str("}, ");
        }
        body.push_str(&user);
        body.push_str("], \"max_tokens\": ");
        json_num(max_tokens, &mut body);
        if !key.is_empty() {
            headers.insert("Authorization".to_string(), s(&format!("Bearer {key}")));
        }
    }
    if let Some(t) = temperature {
        body.push_str(", \"temperature\": ");
        let mut x = String::new();
        json_num(t, &mut x);
        if !x.contains(['.', 'e']) {
            x.push_str(".0");
        }
        body.push_str(&x);
    }
    body.push('}');
    let hv = dict_owned(headers);
    let r = call("http", &[s("POST").raw(), s(&url).raw(), hv.raw(), s(&body).raw(), s(name).raw(), num(timeout)])?;
    let m = r.map();
    let status = m.get("status").and_then(|x| num_of(*x)).unwrap_or(0.0);
    let raw = m.get("body").filter(|x| is_str(**x)).map(|x| sref(*x)).unwrap_or("");
    if status >= 400.0 {
        let detail: String = raw.trim().replace('\n', " ").chars().take(200).collect();
        return err("NetworkError", format!("{name} was refused with status {status}: {detail}"));
    }
    let mut p = JsonParser { s: raw.as_bytes(), text: raw, i: 0 };
    let Ok(data) = p.value() else {
        return err("NetworkError", format!("{name} got a reply that is not JSON"));
    };
    let shape = || Err { ty: "NetworkError".into(), msg: format!("{name} got a reply in an unexpected shape (protocol: {protocol})") };
    let get = |d: Raw, k: &str| if is_dict(d) { dmap(d).get(k).copied() } else { None };
    let texts = |parts: Raw, need_type: bool| -> String {
        items(parts)
            .iter()
            .filter(|p| is_dict(**p))
            .filter(|p| !need_type || get(**p, "type").is_some_and(|t| is_str(t) && sref(t) == "text"))
            .filter_map(|p| get(*p, "text").filter(|t| is_str(*t)).map(|t| sref(t).to_string()))
            .collect()
    };
    if protocol == "anthropic" {
        let content = get(data.raw(), "content").filter(|c| is_seq(*c)).ok_or_else(shape)?;
        return Ok(texts(content, true));
    }
    let choice = get(data.raw(), "choices").filter(|c| is_seq(*c)).and_then(|c| items(c).first().copied()).ok_or_else(shape)?;
    let content = get(choice, "message").and_then(|m| get(m, "content")).ok_or_else(shape)?;
    if is_seq(content) {
        return Ok(texts(content, false));
    }
    if !is_str(content) {
        return Err(shape());
    }
    Ok(sref(content).to_string())
}

b!(b_Ask, v, { ok_str(ask(v, "Ask", false)?) });

b!(b_AskJson, v, {
    let mut text = ask(v, "AskJson", true)?.trim().to_string();
    for marker in ["```json", "```JSON", "```"] {
        if let Some(rest) = text.strip_prefix(marker) {
            text = rest.to_string();
            break;
        }
    }
    if let Some(rest) = text.strip_suffix("```") {
        text = rest.to_string();
    }
    let text = text.trim();
    let mut p = JsonParser { s: text.as_bytes(), text, i: 0 };
    match p.value() {
        Ok(x) => {
            p.ws();
            if p.i < p.s.len() {
                return rt_err("AskJson could not read the reply as JSON");
            }
            Ok(x)
        }
        Err(_) => rt_err("AskJson could not read the reply as JSON"),
    }
});
