// はやさくらべ：コンパイラ（popc.wasm）で動かす Worker。
// { type: "run", source } を受け取り，{ type: "result", ok, output, error, compileMs, runMs } を返す。
importScripts("/popcorn-compiled.js");

const ready = PopcornCompiled.load("/popc.wasm").then(
  (engine) => {
    self.postMessage({ type: "ready", jspi: engine.hasJspi });
    return engine;
  },
  (error) => {
    self.postMessage({ type: "boot-error", message: String(error && error.message ? error.message : error) });
    throw error;
  },
);

self.onmessage = async (event) => {
  const message = event.data || {};
  if (message.type !== "run") return;
  const engine = await ready;
  const t0 = performance.now();
  const compiled = engine.compile(String(message.source || ""), "main.pop", {});
  const t1 = performance.now();
  if (!compiled.ok) {
    self.postMessage({ type: "result", ok: false, output: "", error: compiled.error, compileMs: t1 - t0, runMs: 0 });
    return;
  }
  let output = "";
  const outcome = await engine.run(compiled.wasm, {
    write: (fd, text) => { output += text; },
    lang: "ja",
  });
  const t2 = performance.now();
  self.postMessage({
    type: "result",
    ok: outcome.code === 0,
    output,
    error: outcome.error ? outcome.error + (outcome.line ? `（${outcome.line} 行目）` : "") : "",
    compileMs: t1 - t0,
    runMs: t2 - t1,
  });
};
