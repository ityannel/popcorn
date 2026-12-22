// tests/test_read_vision.py から呼ぶ。read/vision.js で写真（RGBA のまま）を読んで、結果を JSON で出す。
// 使い方: node tests/read_vision_run.cjs <vision.json> <絵.rgba> <幅> <高さ> [...]
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "read", "vision.js"), "utf8");
const mod = { exports: {} };
new Function("module", "self", src)(mod, {});
const V = mod.exports;

const T = V.prepare(JSON.parse(fs.readFileSync(process.argv[2], "utf8")));
const out = [];
for (let i = 3; i + 2 < process.argv.length + 1 && process.argv[i]; i += 3) {
  const data = new Uint8ClampedArray(fs.readFileSync(process.argv[i]));
  const width = Number(process.argv[i + 1]);
  const height = Number(process.argv[i + 2]);
  const r = V.recognize({ data, width, height }, T);
  out.push({ file: process.argv[i], ids: r.pieces.map((p) => p.id), pieces: r.pieces.map(({ corners, ...p }) => p), rows: r.rows, ms: r.ms });
}
process.stdout.write(JSON.stringify(out));
