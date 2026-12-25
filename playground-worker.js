
const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/pyodide.js";
const SOURCE_FILES = [
  "__init__.py",
  "version.py",
  "language_meta.py",
  "lessons.py",
  "gallery.py",
  "ast_nodes.py",
  "environment.py",
  "lexer.py",
  "parser.py",
  "evaluator.py",
  "pop_builtins.py",
  "pop_stdlib.py",
  "pop_ai.py",
  "cli.py",
  "playground_cli.py",
  "migrate.py",
  "modules.py",
  "testing.py",
  "i18n.py",
];
// 英語版の Playground は playground-worker.js?lang=en で呼ぶ。
const LANG = new URL(self.location.href).searchParams.get("lang") === "en" ? "en" : "ja";
// 実行ボタンは，ふだんコンパイラ（popc.wasm）で動かす。?engine=interpreter ならインタプリタだけを使う
const ENGINE = new URL(self.location.href).searchParams.get("engine") === "interpreter" ? "interpreter" : "compiler";
let compilerPromise = null;

let pyodide = null;
let readyPromise = null;
let inputSequence = 0;
const pendingInputs = new Map();
// 設定の「秘密の値」。出力に値そのものが出たら，画面に届く前に伏せ字にする。
const SECRET_MASK = "••••••";
const MIN_MASKED_LENGTH = 4;
let secretValues = [];

function setSecrets(secrets) {
  const values = Object.values(secrets ?? {})
    .map((value) => String(value ?? ""))
    .filter((value) => value.length >= MIN_MASKED_LENGTH);
  // 長い値から伏せる（短い値が長い値の一部のときに，長いほうが残らないように）
  const forms = new Set();
  for (const value of values) {
    forms.add(value);
    forms.add(JSON.stringify(value).slice(1, -1));
  }
  secretValues = [...forms].sort((a, b) => b.length - a.length);
}

function maskSecrets(text) {
  let masked = String(text ?? "");
  for (const value of secretValues) masked = masked.split(value).join(SECRET_MASK);
  return masked;
}

self.waitForTerminalInput = (prompt) => new Promise((resolve) => {
  const id = ++inputSequence;
  pendingInputs.set(id, resolve);
  self.postMessage({ type: "input", id, prompt: maskSecrets(prompt) });
});

function sourceUrl(file) {
  const url = new URL(`popcorn_lang/${file}`, self.location.href);
  url.searchParams.set("runtime", String(Date.now()));
  return url;
}

async function installCurrentSources(runtime) {
  const archiveUrl = new URL("popcorn-runtime.zip", self.location.href);
  archiveUrl.searchParams.set("runtime", String(Date.now()));
  const archiveResponse = await fetch(archiveUrl, { cache: "no-store" });
  if (archiveResponse.ok) {
    runtime.unpackArchive(
      new Uint8Array(await archiveResponse.arrayBuffer()),
      "zip",
      { extractDir: "/home/pyodide" },
    );
    runtime.runPython(`
import importlib
import sys
if "/home/pyodide" not in sys.path:
    sys.path.insert(0, "/home/pyodide")
importlib.invalidate_caches()
`);
    return;
  }

  runtime.FS.mkdirTree("/home/pyodide/popcorn_lang");
  await Promise.all(SOURCE_FILES.map(async (file) => {
    const response = await fetch(sourceUrl(file), { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`${file} を取得できませんでした (${response.status})`);
    }
    runtime.FS.writeFile(
      `/home/pyodide/popcorn_lang/${file}`,
      await response.text(),
      { encoding: "utf8" },
    );
  }));
  runtime.runPython(`
import importlib
import sys
if "/home/pyodide" not in sys.path:
    sys.path.insert(0, "/home/pyodide")
importlib.invalidate_caches()
`);
}

async function boot() {
  if (readyPromise) return readyPromise;
  readyPromise = (async () => {
    importScripts(PYODIDE_URL);
    pyodide = await loadPyodide();
    await installCurrentSources(pyodide);

    const metadata = JSON.parse(pyodide.runPython(`
import json
from popcorn_lang.i18n import set_language
set_language("${LANG}")
from popcorn_lang.language_meta import KEYWORDS, SPECIAL_FORMS
from popcorn_lang.gallery import public_gallery
from popcorn_lang.lessons import public_lessons
from popcorn_lang.pop_builtins import BUILTIN_REGISTRY
from popcorn_lang.version import DISPLAY_VERSION
json.dumps({
    "displayVersion": DISPLAY_VERSION,
    "builtins": sorted(BUILTIN_REGISTRY.keys()),
    "specialForms": list(SPECIAL_FORMS),
    "keywords": list(KEYWORDS),
    "lessons": public_lessons(),
    "gallery": public_gallery("${LANG}"),
}, ensure_ascii=False)
`));
    self.postMessage({ type: "ready", ...metadata });
    // コンパイラも先に読んでおく
    if (ENGINE === "compiler") loadCompiler();
    return pyodide;
  })().catch((error) => {
    readyPromise = null;
    self.postMessage({
      type: "boot-error",
      message: error instanceof Error ? error.message : String(error),
    });
    throw error;
  });
  return readyPromise;
}

function loadCompiler() {
  if (!compilerPromise) {
    compilerPromise = (async () => {
      importScripts(new URL("popcorn-compiled.js", self.location.href).href);
      return self.PopcornCompiled.load(new URL("popc.wasm", self.location.href).href);
    })().catch((error) => {
      console.warn("popc.wasm could not be loaded; using the interpreter", error);
      return null;
    });
  }
  return compilerPromise;
}

function astJson(runtime, source) {
  runtime.globals.set("__popcorn_source", source);
  return JSON.parse(runtime.runPython(`
from popcorn_lang.cli import get_ast_json
get_ast_json(__popcorn_source)
`));
}

// コンパイラで動かす。インタプリタに任せるときは false を返す
async function runCompiled(runtime, source, path, files, secrets) {
  const engine = await loadCompiler();
  if (!engine) return false;
  const runFiles = files ?? {};
  // JSPI のないブラウザは Input を待てないので，インタプリタで動かす
  if (!engine.hasJspi && [source, ...Object.values(runFiles)].some((text) => /\bInput\b/.test(String(text)))) return false;
  const started = performance.now();
  const compiled = engine.compile(source, path ?? "main.pop", runFiles);
  if (!compiled.ok) {
    // コンパイラがまだ扱えないもの（popc: …）はインタプリタへ
    if (compiled.error.startsWith("popc:")) return false;
    self.postMessage({
      type: "result",
      ok: false,
      error: maskSecrets(compiled.error),
      ast: astJson(runtime, source),
      elapsedMs: Math.round((performance.now() - started) * 100) / 100,
      engine: "compiler",
    });
    return true;
  }
  // 出力はためておき，待つ処理の前と終わりに見せる（深すぎる再帰で止まったとき，インタプリタでやり直せるように）
  let pending = [];
  let shown = false;
  const flush = () => {
    for (const [channel, text] of pending) self.postMessage({ type: "stream", channel, text: maskSecrets(text) });
    pending = [];
  };
  const outcome = await engine.run(compiled.wasm, {
    write: (fd, text) => pending.push([fd === 2 ? "stderr" : "stdout", text]),
    beforeWait: () => { shown = true; flush(); },
    env: (name) => (typeof secrets?.[name] === "string" ? secrets[name] : null),
    args: () => [],
    lang: LANG,
    input: (prompt) => self.waitForTerminalInput(prompt),
    files: runFiles,
  });
  if (outcome.stackOverflow && !shown) return false;
  flush();
  const payload = {
    type: "result",
    ok: outcome.code === 0,
    ast: astJson(runtime, source),
    elapsedMs: Math.round((performance.now() - started) * 100) / 100,
    engine: "compiler",
  };
  if (!payload.ok) {
    // 行がわかれば「… at line N」をつける（診断の行へ移動できる。表示では消える）
    const where = outcome.line && !/\bline\s+\d+/.test(outcome.error) ? ` at line ${outcome.line}` : "";
    payload.error = maskSecrets((outcome.error || "RuntimeError: the program stopped") + where);
  }
  self.postMessage(payload);
  return true;
}

async function runProgram(source, lessonId = null, path = null, files = null, secrets = {}) {
  const runtime = await boot();
  setSecrets(secrets);
  // レッスンは答えの値を調べるので，インタプリタで動かす
  if (ENGINE === "compiler" && !lessonId && await runCompiled(runtime, source, path, files, secrets)) return;
  runtime.setStdout({
    batched: (text) => self.postMessage({ type: "stream", channel: "stdout", text: maskSecrets(text) }),
  });
  runtime.setStderr({
    batched: (text) => self.postMessage({ type: "stream", channel: "stderr", text: maskSecrets(text) }),
  });
  runtime.globals.set("__popcorn_source", source);
  runtime.globals.set("__popcorn_lesson_id", lessonId);
  runtime.globals.set("__popcorn_path", path);
  runtime.globals.set("__popcorn_files", JSON.stringify(files ?? {}));
  runtime.globals.set("__popcorn_secrets", JSON.stringify(secrets ?? {}));

  const payload = await runtime.runPythonAsync(`
import json
import time
from popcorn_lang.cli import evaluate, format_error, get_ast_json
from popcorn_lang.evaluator import Evaluator
from popcorn_lang.lessons import validate_lesson
from popcorn_lang.testing import run_tests_after_program
from popcorn_lang import pop_builtins as __pop_builtins

# 秘密の値は，このプログラムの Env だけが読む（環境変数の代わり）
__pop_builtins.BROWSER_ENV = json.loads(__popcorn_secrets)
__started = time.perf_counter()
try:
    __evaluator = Evaluator()
    __result = await evaluate(
        __popcorn_source,
        __evaluator,
        path=__popcorn_path,
        files=json.loads(__popcorn_files),
    )
    __payload = {
        "ok": True,
        "result": __result,
        "ast": json.loads(get_ast_json(__popcorn_source)),
    }
    # Test で始まる関数があれば、実行のあとでテストとして呼ぶ（popcorn test と同じ）
    __tests = None if __popcorn_lesson_id else await run_tests_after_program(
        __evaluator, __popcorn_source
    )
    if __tests is not None:
        __payload["tests"] = __tests
        if __tests["error"]:
            __payload["ok"] = False
            __payload["error"] = __tests["error"]
    if __popcorn_lesson_id:
        __payload["lesson"] = validate_lesson(
            __popcorn_lesson_id, __popcorn_source, __result
        )
except Exception as __error:
    __payload = {
        "ok": False,
        "error": format_error(__error),
        "ast": json.loads(get_ast_json(__popcorn_source)),
    }
__pop_builtins.BROWSER_ENV = {}
__payload["elapsedMs"] = round((time.perf_counter() - __started) * 1000, 2)
json.dumps(__payload, ensure_ascii=False, default=str)
`);
  self.postMessage({ type: "result", ...JSON.parse(maskSecrets(payload)) });
}

// ターミナルの実行も，実行ボタンと同じく秘密の値を Env に渡し，出力では伏せる
function prepareTerminalRun(runtime, secrets) {
  setSecrets(secrets);
  runtime.setStdout({
    batched: (text) => self.postMessage({ type: "stream", channel: "stdout", text: maskSecrets(text) }),
  });
  runtime.setStderr({
    batched: (text) => self.postMessage({ type: "stream", channel: "stderr", text: maskSecrets(text) }),
  });
  runtime.globals.set("__popcorn_secrets", JSON.stringify(secrets ?? {}));
}

// コマンドライン（popcorn に続く引数）。CLI の popcorn コマンドと同じ使い方
async function runCommand(argv, files, secrets, cwd = "") {
  const runtime = await boot();
  prepareTerminalRun(runtime, secrets);
  runtime.globals.set("__popcorn_argv", JSON.stringify(argv));
  runtime.globals.set("__popcorn_cwd", String(cwd ?? ""));
  runtime.globals.set("__popcorn_files", JSON.stringify(files ?? {}));
  const payload = await runtime.runPythonAsync(`
import json
import time
from popcorn_lang.playground_cli import PlaygroundRepl, run_command
from popcorn_lang import pop_builtins as __pop_builtins

__started = time.perf_counter()
__pop_builtins.BROWSER_ENV = json.loads(__popcorn_secrets)
try:
    __payload = await run_command(json.loads(__popcorn_argv), json.loads(__popcorn_files), __popcorn_cwd)
finally:
    __pop_builtins.BROWSER_ENV = {}
if __payload.get("repl"):
    __popcorn_repl = PlaygroundRepl()
__payload["elapsedMs"] = round((time.perf_counter() - __started) * 1000, 2)
json.dumps(__payload, ensure_ascii=False, default=str)
`);
  self.postMessage({ type: "command-result", ...JSON.parse(maskSecrets(payload)) });
}

async function runReplLine(line, files, secrets, cancel = false) {
  const runtime = await boot();
  prepareTerminalRun(runtime, secrets);
  runtime.globals.set("__popcorn_cancel", Boolean(cancel));
  runtime.globals.set("__popcorn_line", line);
  runtime.globals.set("__popcorn_files", JSON.stringify(files ?? {}));
  const payload = await runtime.runPythonAsync(`
import json
from popcorn_lang.playground_cli import PlaygroundRepl
from popcorn_lang import pop_builtins as __pop_builtins

if "__popcorn_repl" not in globals():
    __popcorn_repl = PlaygroundRepl()
__pop_builtins.BROWSER_ENV = json.loads(__popcorn_secrets)
try:
    __payload = await __popcorn_repl.feed_line(__popcorn_line, json.loads(__popcorn_files), cancel=__popcorn_cancel)
finally:
    __pop_builtins.BROWSER_ENV = {}
if __payload.get("quit"):
    del __popcorn_repl
json.dumps(__payload, ensure_ascii=False)
`);
  self.postMessage({ type: "repl-result", ...JSON.parse(maskSecrets(payload)) });
}

async function analyzeProgram(source, requestId) {
  const runtime = await boot();
  runtime.globals.set("__popcorn_source", source);
  const payload = JSON.parse(runtime.runPython(`
import json
from popcorn_lang.cli import get_ast_json, get_warnings
json.dumps({
    "ast": json.loads(get_ast_json(__popcorn_source)),
    "warnings": get_warnings(__popcorn_source),
}, ensure_ascii=False)
`));
  const ast = payload.ast;
  if (ast.error) {
    self.postMessage({
      type: "analysis",
      requestId,
      diagnostics: [ast.error],
      warnings: [],
      ast: null,
    });
  } else {
    self.postMessage({
      type: "analysis",
      requestId,
      diagnostics: [],
      warnings: payload.warnings ?? [],
      ast,
    });
  }
}

async function validateSource(source, requestId) {
  const runtime = await boot();
  runtime.globals.set("__popcorn_source", source);
  const payload = JSON.parse(runtime.runPython(`
import json
from popcorn_lang.cli import get_ast_json
__ast = json.loads(get_ast_json(__popcorn_source))
json.dumps({
    "ok": not bool(__ast.get("error")),
    "error": __ast.get("error"),
}, ensure_ascii=False)
`));
  self.postMessage({
    type: "source-validation",
    requestId,
    ...payload,
  });
}

async function preflightProgram(source, requestId) {
  const runtime = await boot();
  const output = [];
  runtime.setStdout({ batched: (text) => output.push(String(text)) });
  runtime.setStderr({ batched: () => {} });
  runtime.globals.set("__popcorn_source", source);
  const payload = await runtime.runPythonAsync(`
import json
from popcorn_lang import pop_builtins as __pop_builtins
from popcorn_lang.cli import evaluate, format_error
# AI が作ったコードの下見なので，秘密の値は見せない
__pop_builtins.BROWSER_ENV = {}
try:
    __result = await evaluate(__popcorn_source)
    __payload = {"ok": True, "result": __result}
except Exception as __error:
    __payload = {"ok": False, "error": format_error(__error), "result": None}
json.dumps(__payload, ensure_ascii=False, default=str)
`);
  self.postMessage({
    type: "program-preflight",
    requestId,
    ...JSON.parse(payload),
    output: output.join("\n"),
  });
}

async function migrateFiles(files) {
  const runtime = await readyPromise;
  runtime.globals.set("__popcorn_files", JSON.stringify(files));
  const payload = runtime.runPython(`
import json
from popcorn_lang.migrate import migrate_braces

__changed = {}
for __path, __source in json.loads(__popcorn_files).items():
    if not isinstance(__source, str) or "{" not in __source:
        continue
    try:
        __migrated = migrate_braces(__source)
    except Exception:
        continue
    if __migrated != __source:
        __changed[__path] = __migrated
json.dumps(__changed, ensure_ascii=False)
`);
  self.postMessage({ type: "migrated-files", files: JSON.parse(payload) });
}

self.addEventListener("message", (event) => {
  const message = event.data ?? {};
  if (message.type === "input-result") {
    const resolve = pendingInputs.get(message.id);
    if (resolve) {
      pendingInputs.delete(message.id);
      resolve(String(message.value ?? ""));
    }
    return;
  }

  if (message.type === "run") {
    runProgram(
      String(message.source ?? ""),
      message.lessonId ? String(message.lessonId) : null,
      message.path ? String(message.path) : null,
      message.files && typeof message.files === "object" ? message.files : null,
      message.secrets && typeof message.secrets === "object" ? message.secrets : {},
    ).catch((error) => {
      self.postMessage({
        type: "result",
        ok: false,
        error: `PlaygroundError: ${error instanceof Error ? error.message : String(error)}`,
        elapsedMs: 0,
        ast: null,
      });
    });
    return;
  }

  if (message.type === "command" || message.type === "repl-line") {
    const files = message.files && typeof message.files === "object" ? message.files : {};
    const secrets = message.secrets && typeof message.secrets === "object" ? message.secrets : {};
    const task = message.type === "command"
      ? runCommand(Array.isArray(message.argv) ? message.argv.map(String) : [], files, secrets, message.cwd)
      : runReplLine(String(message.line ?? ""), files, secrets, message.cancel === true);
    task.catch((error) => {
      self.postMessage({
        type: message.type === "command" ? "command-result" : "repl-result",
        code: 1,
        error: `PlaygroundError: ${error instanceof Error ? error.message : String(error)}`,
      });
    });
    return;
  }

  if (message.type === "analyze") {
    analyzeProgram(String(message.source ?? ""), message.requestId).catch((error) => {
      self.postMessage({
        type: "analysis",
        requestId: message.requestId,
        diagnostics: [error instanceof Error ? error.message : String(error)],
        ast: null,
      });
    });
    return;
  }

  if (message.type === "validate-source") {
    validateSource(String(message.source ?? ""), message.requestId).catch((error) => {
      self.postMessage({
        type: "source-validation",
        requestId: message.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    });
    return;
  }

  if (message.type === "migrate-files") {
    migrateFiles(message.files ?? {}).catch(() => {
      self.postMessage({ type: "migrated-files", files: {} });
    });
    return;
  }

  if (message.type === "preflight-program") {
    preflightProgram(String(message.source ?? ""), message.requestId).catch((error) => {
      self.postMessage({
        type: "program-preflight",
        requestId: message.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        output: "",
      });
    });
  }
});

boot();
