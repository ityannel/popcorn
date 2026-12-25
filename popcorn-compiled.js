// PopCorn のコンパイラ（popc）をブラウザで動かす。
//
// popc.wasm はコンパイラそのもの（中にランタイム poprt.wasm も入っている）。
// ソース → wasm にしてから，ランタイムといっしょに WebAssembly として動かす。
//
//   const engine = await PopcornCompiled.load("popc.wasm");
//   const compiled = engine.compile(source, "main.pop", files);   // { ok, wasm } か { ok: false, error }
//   const outcome = await engine.run(compiled.wasm, host);         // { code, error, line }
//
// host は外の世界とのやりとり（すべて省略できる）:
//   write(fd, text)  出力（1: 標準出力，2: 標準エラー）
//   env(name)        環境変数（Playground では秘密の値）。なければ null
//   args()           Args の List
//   lang             "ja" か "en"
//   input(prompt)    Input の答え（Promise でもよい。JSPI がないブラウザでは使えない）
//   files            ReadFile / WriteFile が読み書きする { パス: 中身 }
//   beforeWait()     Input・Sleep・通信で待つ前に呼ぶ（ためた出力を見せるときに使う）
//
// Input・Sleep・Fetch など待つ処理は，JSPI（WebAssembly.Suspending）があればそれで待つ。
// なければ Fetch は同期の XMLHttpRequest（Worker の中だけ）で，Sleep は時間まで回って待つ。
(function (root) {
  "use strict";

  const hasJspi = typeof WebAssembly.Suspending === "function" && typeof WebAssembly.promising === "function";
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function ok(value) {
    return JSON.stringify({ ok: value === undefined ? null : value });
  }

  function fail(kind, message) {
    return JSON.stringify({ err: [kind, String(message)] });
  }

  function now() {
    const d = new Date();
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      second: d.getSeconds(),
      millisecond: d.getMilliseconds(),
      weekday: d.getDay(),
      timestamp: Date.now() / 1000,
    };
  }

  function seed() {
    const a = new Uint32Array(2);
    (root.crypto || globalThis.crypto).getRandomValues(a);
    return (a[0] & 0x1fffff) * 4294967296 + a[1];
  }

  function normPath(p) {
    const out = [];
    for (const part of String(p).replace(/^\/+/, "").split("/")) {
      if (part === "" || part === ".") continue;
      if (part === "..") out.pop();
      else out.push(part);
    }
    return out.join("/");
  }

  function browserHeaders(headers) {
    const h = { ...headers };
    delete h["User-Agent"];
    // Anthropic はこの印がないと，ブラウザから直接の呼び出しを断る
    if (h["anthropic-version"]) h["anthropic-dangerous-direct-browser-access"] = "true";
    return h;
  }

  function unreachable(name, url, error) {
    return fail(
      "NetworkError",
      `${name} could not reach '${url}' from the browser (the site may not allow requests from web pages): ${error && error.message ? error.message : error}`,
    );
  }

  async function httpAsync(method, url, headers, body, name) {
    const options = { method, headers: browserHeaders(headers) };
    if (typeof body === "string" && body !== "" && method !== "GET" && method !== "HEAD") options.body = body;
    let response;
    let text;
    try {
      response = await fetch(url, options);
      text = await response.text();
    } catch (error) {
      return unreachable(name, url, error);
    }
    const hs = {};
    response.headers.forEach((v, k) => { hs[k] = v; });
    return ok({ status: response.status, headers: hs, body: text, reason: response.statusText });
  }

  function httpSync(method, url, headers, body, name) {
    if (typeof XMLHttpRequest !== "function") {
      return fail("NetworkError", `${name} needs a browser with JSPI here`);
    }
    try {
      const xhr = new XMLHttpRequest();
      xhr.open(method, url, false);
      for (const [k, v] of Object.entries(browserHeaders(headers))) xhr.setRequestHeader(k, v);
      xhr.send(typeof body === "string" && body !== "" && method !== "GET" && method !== "HEAD" ? body : null);
      const hs = {};
      for (const line of xhr.getAllResponseHeaders().trim().split(/[\r\n]+/)) {
        const i = line.indexOf(":");
        if (i > 0) hs[line.slice(0, i).trim()] = line.slice(i + 1).trim();
      }
      return ok({ status: xhr.status, headers: hs, body: xhr.responseText, reason: xhr.statusText });
    } catch (error) {
      return unreachable(name, url, error);
    }
  }

  // ランタイムからの頼みごと。待つ処理だけ Promise を返す（JSPI のときだけ）
  function handle(request, host, files) {
    let req;
    try {
      req = JSON.parse(request);
    } catch (error) {
      return fail("RuntimeError", `broken host request: ${error.message}`);
    }
    const args = req.args || [];
    switch (req.op) {
      case "now":
        return ok(now());
      case "seed":
        return ok(seed());
      case "lang":
        return ok(host.lang || "ja");
      case "env": {
        const v = host.env ? host.env(args[0]) : null;
        return ok(typeof v === "string" ? v : null);
      }
      case "args":
        return ok(host.args ? host.args() : []);
      case "sleep": {
        if (host.beforeWait) host.beforeWait();
        const ms = Math.max(0, Number(args[0]) * 1000);
        if (hasJspi) return new Promise((resolve) => setTimeout(() => resolve(ok(null)), ms));
        const end = Date.now() + ms;
        while (Date.now() < end) { /* 待つ */ }
        return ok(null);
      }
      case "input": {
        if (host.beforeWait) host.beforeWait();
        if (!host.input) return fail("RuntimeError", "Error in Input: EOF when reading a line");
        const answer = host.input(String(args[0] ?? ""));
        if (answer && typeof answer.then === "function") {
          if (!hasJspi) return fail("RuntimeError", "Error in Input: this browser cannot wait for input here");
          return answer.then((v) => ok(String(v ?? "")), (e) => fail("RuntimeError", `Error in Input: ${e}`));
        }
        return ok(String(answer ?? ""));
      }
      case "read_file": {
        const key = normPath(args[0]);
        if (typeof files[key] === "string") return ok(files[key]);
        return fail("IOError", `ReadFile failed for '${args[0]}': [Errno 2] No such file or directory: '${args[0]}'`);
      }
      case "write_file":
        files[normPath(args[0])] = String(args[1] ?? "");
        return ok(null);
      case "http": {
        if (host.beforeWait) host.beforeWait();
        const [method, url, headers, body, name] = args;
        return hasJspi ? httpAsync(method, url, headers || {}, body, name) : httpSync(method, url, headers || {}, body, name);
      }
      default:
        return fail("RuntimeError", `unknown host request '${req.op}'`);
    }
  }

  async function load(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`popc.wasm (${response.status})`);
    return fromBytes(await response.arrayBuffer());
  }

  async function fromBytes(bytes) {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const popc = instance.exports;
    const mem = () => new Uint8Array(popc.memory.buffer);
    const rtBytes = mem().slice(popc.poprt_ptr(), popc.poprt_ptr() + popc.poprt_len());
    const rtModule = await WebAssembly.compile(rtBytes);

    function compile(source, path = "main.pop", files = {}) {
      const req = encoder.encode(JSON.stringify({ source, path, files }));
      const ptr = popc.alloc(req.length);
      mem().set(req, ptr);
      const code = popc.compile(ptr, req.length);
      const out = mem().slice(popc.out_ptr(), popc.out_ptr() + popc.out_len());
      return code === 0 ? { ok: true, wasm: out } : { ok: false, error: decoder.decode(out) };
    }

    async function run(wasm, host = {}) {
      const files = {};
      for (const [k, v] of Object.entries(host.files || {})) files[normPath(k)] = v;
      let rtMemory = null;
      let reply = new Uint8Array(0);
      let error = "";
      let line = 0;
      const bytesAt = (ptr, len) => new Uint8Array(rtMemory.buffer, ptr, len);
      const write = (fd, ptr, len) => {
        const text = decoder.decode(bytesAt(ptr, len));
        if (fd === 3) error += text;
        else if (fd === 4) line = Number(text);
        else if (host.write) host.write(fd, text);
      };
      const keep = (answer) => {
        reply = encoder.encode(answer);
        return reply.length;
      };
      const call = (ptr, len) => {
        const answer = handle(decoder.decode(bytesAt(ptr, len).slice()), host, files);
        if (answer && typeof answer.then === "function") return answer.then(keep);
        return keep(answer);
      };
      const hostImports = {
        host_write: write,
        host_call: hasJspi ? new WebAssembly.Suspending(async (ptr, len) => call(ptr, len)) : call,
        host_reply: (ptr) => bytesAt(ptr, reply.length).set(reply),
      };
      const rt = await WebAssembly.instantiate(rtModule, { host: hostImports });
      rtMemory = rt.exports.memory;
      const programModule = await WebAssembly.compile(wasm);
      const imports = { rt: {} };
      for (const imp of WebAssembly.Module.imports(programModule)) {
        if (imp.module === "rt") imports.rt[imp.name] = rt.exports[imp.name];
      }
      const program = await WebAssembly.instantiate(programModule, imports);
      const entry = hasJspi ? WebAssembly.promising(program.exports.run) : program.exports.run;
      let code;
      try {
        code = await entry(2);
      } catch (e) {
        if (e instanceof RangeError) {
          // ブラウザのスタックが足りない（Wasmtime の CLI より浅い再帰で止まる）
          return {
            code: 1,
            error: "RuntimeError: Recursion is too deep for the browser; check that the function has a case that stops calling itself",
            line: 0,
            files,
            stackOverflow: true,
          };
        }
        return { code: 1, error: `RuntimeError: ${e && e.message ? e.message : e}`, line: 0, files };
      }
      return { code, error, line, files };
    }

    return { compile, run, hasJspi };
  }

  const api = { load, fromBytes, hasJspi };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.PopcornCompiled = api;
})(typeof self !== "undefined" ? self : globalThis);
