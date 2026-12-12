// PopCorn リーダー
// スマホのカメラで、まんなかの枠に合わせたブロックを 1 つずつ読む。
// 読めたら枠のまわりを光が回り、ふるえて音が鳴る。おわりブロックを読んだら、
// Playground と同じワーカー（本物の PopCorn インタプリタ）で実行して結果を見せる。
// ブロックの中身は ../puzzle/puzzle-data.json（スキャン・パズルと同じカード）。
//
// 3D プリントのピースは「写真で読む」（まるいシャッター）でも読める。ならべたピースを上から撮ると、
// 表の白い文字と本体の色から、どのピースがどの順かを見分ける（vision.js）。裏返して QR を読まなくてよい。
// QR はそのまま読みつづけるので、写真でうまく読めないとき（古い白いピースなど）は QR でもよい。
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  // 速く読むために短い間かくで見る（BarcodeDetector がない端末は jsQR）
  const SCAN_INTERVAL_MS = 60;
  const SAME_BLOCK_COOLDOWN_MS = 1600;
  // 途中で止まったまま次の人が来ても、さいしょから読めるように、
  // しばらく何も読まなかったら組み立てを捨ててさいしょにもどす
  const IDLE_RESET_MS = 40000;
  const RESULT_RESET_MS = 90000;
  const KIND_COLOR = { value: "#ffd23f", tool: "#5b8cff", end: "#ff4f8b" };
  // 3D プリントのピースの本体の色（写真の上に重ねる枠の色）
  const PIECE_COLOR = { value: "#3fcf6b", tool: "#5b8cff", end: "#ff4f8b" };
  const DEBUG = new URLSearchParams(location.search).has("debug");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let data = null;
  let blocks = new Map();
  // 読んだ順。ピンクの「おわり」から読みはじめたら逆向きで、プログラムは reads を反対にしたもの
  let reads = [];
  let worker = null;
  let ready = false;
  let running = false;
  let stdout = [];
  let stream = null;
  let detector = null;
  let scanCount = 0;
  let scanTimer = 0;
  let toastTimer = 0;
  let lastRead = { id: null, at: 0 };
  let lastActionAt = Date.now();
  let audio = null;
  let wakeLock = null;
  let vision = null; // 写真で読むためのテンプレート（../puzzle/kit3d/vision.json）
  let shooting = false;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  // ---------- 表示 ----------
  function toast(text) {
    const el = $("toast");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2400);
  }

  const kindOf = (id) => blocks.get(id).kind;
  const has = (kind) => reads.some((id) => kindOf(id) === kind);

  // どの順で読んでもよい。値はいつも先頭、おわりはいつも最後に置く。
  // 道具は読んだ順。ピンクの「おわり」から読みはじめたときだけ、道具を逆にならべる
  function isReverse() {
    return reads.length > 0 && kindOf(reads[0]) === "end";
  }

  // 実行する順（値 → 道具 … → おわり）
  function program() {
    const tools = reads.filter((id) => kindOf(id) === "tool");
    if (isReverse()) tools.reverse();
    return [
      ...reads.filter((id) => kindOf(id) === "value"),
      ...tools,
      ...reads.filter((id) => kindOf(id) === "end"),
    ];
  }

  // 値とおわりがそろったら完成
  function isComplete() {
    return has("value") && has("end");
  }

  function renderProgram(enteredId) {
    const box = $("program");
    box.innerHTML = "";
    const seq = program();
    let entered = null;
    for (const id of seq) {
      const b = blocks.get(id);
      const chip = document.createElement("div");
      chip.className = `chip ${b.kind}`;
      if (id === enteredId) {
        entered = chip;
        if (!reducedMotion) chip.classList.add("enter");
      }
      const bar = document.createElement("span");
      bar.className = "bar";
      const code = document.createElement("code");
      code.textContent = displayCode(b);
      chip.append(bar, code);
      box.appendChild(chip);
    }
    // 新しく読んだチップを見せる
    if (entered) entered.scrollIntoView({ inline: "nearest", block: "nearest", behavior: reducedMotion ? "auto" : "smooth" });
    $("clearBtn").disabled = !reads.length || running;
  }

  // チップでは ">>" をつなぎ目に描くので、道具とおわりの先頭の ">> " は外す
  function displayCode(b) {
    return b.kind === "value" ? b.code : b.code.replace(/^>>\s*/, "");
  }

  function sourceOf(seq) {
    return seq.map((id) => blocks.get(id).code).join(" ");
  }

  // ---------- 枠の演出 ----------
  // 枠のまわりの線。光が回るのは上のまんなかから時計回り
  function ringPath(x, y, w, h, r) {
    const cx = x + w / 2;
    return [
      `M ${cx} ${y}`,
      `H ${x + w - r}`, `A ${r} ${r} 0 0 1 ${x + w} ${y + r}`,
      `V ${y + h - r}`, `A ${r} ${r} 0 0 1 ${x + w - r} ${y + h}`,
      `H ${x + r}`, `A ${r} ${r} 0 0 1 ${x} ${y + h - r}`,
      `V ${y + r}`, `A ${r} ${r} 0 0 1 ${x + r} ${y}`,
      "Z",
    ].join(" ");
  }

  function sizeRing() {
    const frame = $("frame");
    const w = frame.offsetWidth + 12;
    const h = frame.offsetHeight + 12;
    const svg = $("ring");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    const d = ringPath(6, 6, w - 12, h - 12, 0);
    for (const path of svg.querySelectorAll("path")) path.setAttribute("d", d);
  }

  // 読めたとき：光が枠のまわりをぬるっと 1 周して、枠全体が光ってから消える
  function celebrateRead(block) {
    const color = KIND_COLOR[block.kind];
    const comet = $("ringComet");
    const trail = $("ringTrail");
    comet.style.stroke = color;
    trail.style.stroke = color;
    for (const c of document.querySelectorAll(".corner")) c.style.borderColor = color;
    setTimeout(() => { for (const c of document.querySelectorAll(".corner")) c.style.borderColor = ""; }, 900);

    const label = $("frameLabel");
    label.textContent = displayCode(block);
    label.style.borderColor = "#13204a";
    label.style.background = color === KIND_COLOR.tool ? "#e8efff" : "#fffdf6";

    if (reducedMotion) {
      comet.animate([{ opacity: 1, strokeDasharray: "100 0" }, { opacity: 0, strokeDasharray: "100 0" }], { duration: 700 });
      label.animate([{ opacity: 1, transform: "translate(-50%, -50%) scale(1)" }, { opacity: 0, transform: "translate(-50%, -50%) scale(1)" }], { duration: 900 });
      return;
    }
    const ease = "cubic-bezier(0.65, 0, 0.25, 1)";
    // 頭（短い光）が 1 周しながら伸びて、最後に枠いっぱいになる
    comet.animate([
      { opacity: 0, strokeDasharray: "4 96", strokeDashoffset: 0 },
      { opacity: 1, strokeDasharray: "26 74", strokeDashoffset: -30, offset: 0.25 },
      { opacity: 1, strokeDasharray: "60 40", strokeDashoffset: -100, offset: 0.7 },
      { opacity: 1, strokeDasharray: "100 0", strokeDashoffset: -130, offset: 0.82 },
      { opacity: 0, strokeDasharray: "100 0", strokeDashoffset: -130 },
    ], { duration: 1150, easing: ease });
    trail.animate([
      { opacity: 0, strokeDasharray: "2 98", strokeDashoffset: 6 },
      { opacity: 0.9, strokeDasharray: "30 70", strokeDashoffset: -24, offset: 0.3 },
      { opacity: 0.9, strokeDasharray: "100 0", strokeDashoffset: -124, offset: 0.8 },
      { opacity: 0, strokeDasharray: "100 0", strokeDashoffset: -124 },
    ], { duration: 1250, easing: ease });
    // 枠がぷにっと弾む
    $("frame").animate([
      { transform: "translateY(-4dvh) scale(1)" },
      { transform: "translateY(-4dvh) scale(1.045)", offset: 0.22 },
      { transform: "translateY(-4dvh) scale(0.985)", offset: 0.5 },
      { transform: "translateY(-4dvh) scale(1)" },
    ], { duration: 620, easing: "ease-out", composite: "replace" });
    // 読んだブロックの名前がふわっと出て消える
    label.animate([
      { opacity: 0, transform: "translate(-50%, -50%) scale(0.6)" },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1.06)", offset: 0.2 },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.65 },
      { opacity: 0, transform: "translate(-50%, 40%) scale(0.85)" },
    ], { duration: 1200, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" });
  }

  function shakeFrame() {
    const frame = $("frame");
    frame.classList.remove("shake");
    void frame.offsetWidth; // アニメーションをもう一度動かすため
    frame.classList.add("shake");
    setTimeout(() => frame.classList.remove("shake"), 450);
  }

  // ---------- 音とふるえ ----------
  function ensureAudio() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === "suspended") audio.resume();
    } catch { audio = null; }
  }

  function tone(freq, start, length, { type = "sine", gain = 0.22, glide = 1 } = {}) {
    const t = audio.currentTime + start;
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq * glide, t);
    osc.frequency.exponentialRampToValueAtTime(freq, t + 0.045);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(g).connect(audio.destination);
    osc.start(t);
    osc.stop(t + length + 0.02);
  }

  // 読むたびに音が 1 段ずつ上がる（ペンタトニック）
  const SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

  function soundRead(step) {
    if (!audio) return;
    try {
      const f = SCALE[Math.min(step, SCALE.length - 1)];
      tone(f, 0, 0.42, { gain: 0.26, glide: 1.6 });
      tone(f * 2, 0, 0.22, { type: "triangle", gain: 0.06 });
      tone(f * 1.5, 0.07, 0.5, { gain: 0.12 });
    } catch { /* 音が出せなくても遊べる */ }
  }

  function soundDone() {
    if (!audio) return;
    try {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.085, 0.7, { gain: 0.18 }));
      tone(1567.98, 0.36, 0.9, { type: "triangle", gain: 0.06 });
    } catch { /* なにもしない */ }
  }

  function soundOops() {
    if (!audio) return;
    try {
      tone(196, 0, 0.18, { type: "square", gain: 0.06 });
      tone(165, 0.12, 0.22, { type: "square", gain: 0.06 });
    } catch { /* なにもしない */ }
  }

  function buzz(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* iPhone はふるえない */ }
  }

  // ---------- ブロックを足す ----------
  function reject(text) {
    shakeFrame();
    soundOops();
    buzz([40, 50, 40]);
    toast(text);
  }

  function addBlock(id) {
    if (running || !$("sheet").hidden) return;
    const b = blocks.get(id);
    if (!b) return;
    if (isComplete()) return;
    if (reads.includes(id)) return reject("もう読んだよ");
    if (b.kind !== "tool" && has(b.kind)) return reject(b.kind === "value" ? "値は 1 つだけ" : "おわりは 1 つだけ");

    reads.push(id);
    lastActionAt = Date.now();
    const done = isComplete();
    celebrateRead(b);
    soundRead(reads.length - 1);
    buzz(done ? [30, 60, 30, 60, 90] : [28]);
    renderProgram(id);
    if (done) setTimeout(run, 650);
  }

  // ---------- 実行 ----------
  function startWorker() {
    worker = new Worker("../playground-worker.js");
    worker.addEventListener("message", (event) => {
      const m = event.data || {};
      if (m.type === "ready") {
        ready = true;
        renderProgram();
        if (isComplete()) run();
      } else if (m.type === "boot-error") {
        toast("読みこみ直してね");
      } else if (m.type === "stream") {
        if (m.channel !== "stderr") stdout.push(String(m.text));
      } else if (m.type === "result") {
        finish(m);
      } else if (m.type === "input") {
        askInput(m.id, m.prompt);
      }
    });
    // 先にインタプリタを起こしておく（読み終わってから待たせないため）
    worker.postMessage({ type: "validate-source", source: "1.", requestId: "warmup" });
  }

  // Input のピース: 入力を待つあいだ、結果の画面に入力らんを出す
  let pendingInput = null;

  function askInput(id, prompt) {
    pendingInput = id;
    lastActionAt = Date.now();
    $("sheetOutput").textContent = stdout.join("\n");
    $("sheetInputLabel").textContent = prompt && prompt !== "?" ? `「${prompt}」を入れてね` : "ことばを入れてね";
    $("sheetInput").hidden = false;
    const box = $("sheetInputBox");
    box.value = "";
    box.focus();
  }

  function answerInput(value) {
    if (pendingInput === null) return;
    worker.postMessage({ type: "input-result", id: pendingInput, value });
    pendingInput = null;
    lastActionAt = Date.now();
    $("sheetInput").hidden = true;
  }

  // プレイグラウンドの「共有 URL」と同じ形（#code= に URL 用の base64）
  function playgroundUrl(source) {
    const bytes = new TextEncoder().encode(source);
    let binary = "";
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    const code = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `../playground/#code=${code}`;
  }

  function highlight(source) {
    const frag = document.createDocumentFragment();
    const re = /(>>)|("[^"]*")|(@)|(\d+(?:\.\d+)?)|([A-Z][A-Za-z]*)|(\s+)|(.)/g;
    let m;
    while ((m = re.exec(source))) {
      const [text, pipe, str, at, num, fn] = m;
      const cls = pipe ? "pipe" : str ? "str" : at ? "at" : num ? "num" : fn ? "fn" : "";
      if (cls) {
        const span = document.createElement("span");
        span.className = cls;
        span.textContent = text;
        frag.appendChild(span);
      } else {
        frag.appendChild(document.createTextNode(text));
      }
    }
    return frag;
  }

  function openSheet(state) {
    const sheet = $("sheet");
    sheet.className = `sheet ${state}`;
    sheet.hidden = false;
  }

  function run() {
    if (running || !isComplete()) return;
    const source = sourceOf(program());
    const code = $("sheetCode");
    code.innerHTML = "";
    code.appendChild(highlight(source));
    $("openPlayground").href = playgroundUrl(source);
    $("sheetOutput").textContent = "…";
    $("sheetNote").hidden = true;
    openSheet("running");
    if (!ready) return; // 準備ができたら startWorker から呼び直す
    running = true;
    stdout = [];
    renderProgram();
    worker.postMessage({ type: "run", source });
  }

  function finish(m) {
    running = false;
    pendingInput = null;
    $("sheetInput").hidden = true;
    lastActionAt = Date.now();
    const output = stdout.join("\n").replace(/\s+$/, "");
    const note = $("sheetNote");
    if (!m.ok) {
      const loc = window.PopCornLocalization;
      const message = loc ? loc.localizeError(String(m.error || "")) : String(m.error || "");
      $("sheetOutput").textContent = message;
      note.hidden = true;
      openSheet("ng");
      soundOops();
      buzz([60, 40, 60]);
    } else {
        $("sheetOutput").textContent = output;
      const level = data.levels.find((lv) => lv.output === output);
      note.textContent = level ? `「${level.title}」🍿` : "";
      note.hidden = !level;
      openSheet("ok");
      soundDone();
      popcornBurst();
    }
    renderProgram();
  }

  function popcornBurst() {
    if (reducedMotion) return;
    const rect = $("sheetOutput").getBoundingClientRect();
    for (let i = 0; i < 16; i += 1) {
      const s = document.createElement("span");
      s.className = "burst";
      s.textContent = "🍿";
      s.style.left = `${rect.left + rect.width / 2}px`;
      s.style.top = `${rect.top}px`;
      s.style.setProperty("--dx", `${Math.round((Math.random() - 0.5) * 360)}px`);
      s.style.setProperty("--dy", `${Math.round(-80 - Math.random() * 260)}px`);
      s.style.setProperty("--rot", `${Math.round((Math.random() - 0.5) * 540)}deg`);
      document.body.appendChild(s);
      setTimeout(() => s.remove(), 1200);
    }
  }

  function reset() {
    reads = [];
    lastActionAt = Date.now();
    lastRead = { id: null, at: 0 };
    $("sheet").hidden = true;
    renderProgram();
  }

  function restartFromEdge() {
    reset();
  }

  // 途中で止まった組み立てや、出しっぱなしの結果を片づける
  function checkIdle() {
    // 入力しないまま離れたら、空の入力で進めて片づける
    if (pendingInput !== null && Date.now() - lastActionAt > RESULT_RESET_MS) answerInput("");
    if (running || !reads.length) return;
    const idle = Date.now() - lastActionAt;
    if (!$("sheet").hidden) {
      if (idle > RESULT_RESET_MS) reset();
    } else if (!isComplete() && idle > IDLE_RESET_MS) {
      restartFromEdge();
    }
  }

  // ---------- 写真で読む ----------
  const SNAP_MAX = 2400; // 写真の長いほうをこれ以下にして見分ける（大きすぎると遅い）
  const SNAP_SHOW_MS = 1900;
  let snapTimer = 0;

  function updateShutter() {
    $("shutterBtn").disabled = !vision || !stream || shooting;
  }

  // できれば本物の写真（ImageCapture。Android の Chrome など）、だめなら動画の 1 コマ
  async function grabPhoto() {
    const track = stream && stream.getVideoTracks()[0];
    if (track && "ImageCapture" in window && facing !== "user") {
      try {
        const blob = await Promise.race([
          new window.ImageCapture(track).takePhoto(),
          new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 2500)),
        ]);
        return await createImageBitmap(blob);
      } catch { /* 動画の 1 コマにする */ }
    }
    const video = $("video");
    if (video.readyState < 2 || !video.videoWidth) return null;
    return video;
  }

  function toImageData(source) {
    const sw = source.videoWidth || source.width;
    const sh = source.videoHeight || source.height;
    const s = Math.min(1, SNAP_MAX / Math.max(sw, sh));
    const c = document.createElement("canvas");
    c.width = Math.round(sw * s);
    c.height = Math.round(sh * s);
    const cx = c.getContext("2d", { willReadFrequently: true });
    cx.drawImage(source, 0, 0, c.width, c.height);
    return { canvas: c, image: cx.getImageData(0, 0, c.width, c.height) };
  }

  async function shoot(fileBlob) {
    if (shooting || !vision || running || !$("sheet").hidden) return;
    ensureAudio();
    shooting = true;
    $("shutterBtn").classList.add("busy");
    updateShutter();
    try {
      const source = fileBlob ? await createImageBitmap(fileBlob) : await grabPhoto();
      if (!source) return;
      const { canvas: photo, image } = toImageData(source);
      // ボタンの絵が変わるのを先に見せてから、重い計算をする
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      const result = window.PopCornVision.recognize(image, vision);
      if (DEBUG) console.log("[vision]", photo.width, photo.height, JSON.stringify(result.rows));
      showSnap(photo, result);
      applyPhoto(result);
    } catch (e) {
      if (DEBUG) console.error(e);
      reject("もう一度とってね");
    } finally {
      shooting = false;
      $("shutterBtn").classList.remove("busy");
      updateShutter();
    }
  }

  // 撮った絵（画面いっぱい・object-fit: cover と同じ）に、見分けたピースの枠と名前を重ねる
  function showSnap(photo, result) {
    const snap = $("snap");
    const box = $("reader").getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    snap.width = Math.round(box.width * dpr);
    snap.height = Math.round(box.height * dpr);
    const g = snap.getContext("2d");
    const scale = Math.max(snap.width / photo.width, snap.height / photo.height);
    const ox = (snap.width - photo.width * scale) / 2;
    const oy = (snap.height - photo.height * scale) / 2;
    g.drawImage(photo, ox, oy, photo.width * scale, photo.height * scale);
    g.fillStyle = "rgb(15 26 61 / 35%)";
    g.fillRect(0, 0, snap.width, snap.height);
    const P = ([x, y]) => [ox + x * scale, oy + y * scale];
    g.lineJoin = "round";
    for (const p of result.pieces) {
      const pts = p.corners.map(P);
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.lineWidth = 5 * dpr;
      g.strokeStyle = p.id ? PIECE_COLOR[p.kind] || "#fff" : "#f0384f";
      g.setLineDash(p.id ? [] : [10 * dpr, 8 * dpr]);
      g.stroke();
      // 名前
      const cx = pts.reduce((a, q) => a + q[0], 0) / 4;
      const cy = pts.reduce((a, q) => a + q[1], 0) / 4;
      const b = p.id && blocks.get(p.id);
      const text = b ? displayCode(b) : "?";
      g.setLineDash([]);
      g.font = `${Math.round(15 * dpr)}px DotGothic16, monospace`;
      const tw = g.measureText(text).width + 14 * dpr;
      const th = 26 * dpr;
      g.fillStyle = p.id ? "#fff6e3" : "#f0384f";
      g.fillRect(cx - tw / 2, cy - th / 2, tw, th);
      g.lineWidth = 3 * dpr;
      g.strokeStyle = "#13204a";
      g.strokeRect(cx - tw / 2, cy - th / 2, tw, th);
      g.fillStyle = p.id ? "#13204a" : "#fff";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(text, cx, cy + 1);
      if (DEBUG) {
        g.font = `${Math.round(11 * dpr)}px monospace`;
        g.fillStyle = "#fff";
        g.fillText(`${p.guess || "-"} ${p.score} / ${p.margin}`, cx, cy + th);
      }
    }
    snap.classList.toggle("front", facing === "user");
    snap.classList.remove("out");
    snap.hidden = false;
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      snap.classList.add("out");
      snapTimer = setTimeout(() => { snap.hidden = true; }, 380);
    }, DEBUG ? SNAP_SHOW_MS * 3 : SNAP_SHOW_MS);
  }

  // 見分けた結果をプログラムにする
  function applyPhoto(result) {
    const pieces = result.pieces;
    if (!pieces.length) return reject("ピースが見つからない。上から とってね");
    if (pieces.some((p) => !p.id)) {
      return reject(result.clipped ? "はみ出したピースがある。少しはなれて とってね" : "読めないピース（?）がある。真上から明るいところで とってね");
    }
    const ids = pieces.map((p) => p.id).filter((id) => blocks.has(id));
    const hasValue = ids.some((id) => kindOf(id) === "value");
    const hasEnd = ids.some((id) => kindOf(id) === "end");
    if (hasValue && hasEnd) {
      // つないだ列をまるごと撮った: 写真の順でプログラムにする（前に読んだものは捨てる）
      const values = ids.filter((id) => kindOf(id) === "value");
      const ends = ids.filter((id) => kindOf(id) === "end");
      if (values.length > 1) return reject("値は 1 つだけ");
      if (ends.length > 1) return reject("おわりは 1 つだけ");
      reads = [...values, ...ids.filter((id) => kindOf(id) === "tool"), ...ends];
      lastActionAt = Date.now();
      lastRead = { id: null, at: 0 };
      const last = blocks.get(reads[reads.length - 1]);
      celebrateRead(last);
      soundRead(reads.length - 1);
      buzz([30, 60, 30, 60, 90]);
      renderProgram(reads[reads.length - 1]);
      setTimeout(run, 650);
      return;
    }
    // 1 つ・とちゅうまで: QR で読んだのと同じように、1 つずつ足す
    for (const id of ids) addBlock(id);
  }

  // ---------- カメラ ----------
  let facing = "environment";
  try { if (new URLSearchParams(location.search).get("cam") === "front") facing = "user"; } catch { /* そのまま */ }

  // ページを開いたらすぐカメラの許可を求める（はじめの画面はない）。
  // ことわられたときだけ「もう一度」のボタンを出す
  function cameraFailed(text) {
    $("startNote").textContent = text;
    $("startBtn").disabled = false;
    $("start").hidden = false;
  }

  // うしろカメラ ⇔ インカメ。インカメは鏡写しでも読めるように readFrame で反転も試す
  let flipping = false;
  async function flipCamera() {
    if (flipping) return;
    flipping = true;
    if (stream) for (const track of stream.getTracks()) track.stop();
    stream = null;
    updateShutter();
    facing = facing === "user" ? "environment" : "user";
    await start();
    flipping = false;
  }

  async function start() {
    $("startBtn").disabled = true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cameraFailed("この端末ではカメラが使えません");
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
    } catch {
      cameraFailed("カメラを「許可」してね");
      return;
    }
    $("start").hidden = true;
    const video = $("video");
    video.srcObject = stream;
    // インカメは鏡のように見せる（枠はまんなかなので読む場所は変わらない）
    video.classList.toggle("front", facing === "user");
    await video.play().catch(() => {});
    sizeRing();
    if ("BarcodeDetector" in window) {
      try {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        if (formats.includes("qr_code")) detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      } catch { detector = null; }
    }
    keepAwake();
    updateShutter();
    scanLoop();
  }

  async function keepAwake() {
    try {
      if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
    } catch { wakeLock = null; }
  }

  // 枠の中だけを切りぬいて読む。だから枠に合わせたブロック 1 つだけが読まれる
  function frameCrop(video) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const box = video.getBoundingClientRect();
    const f = $("frame").getBoundingClientRect();
    const scale = Math.max(box.width / vw, box.height / vh); // object-fit: cover
    const ox = (box.width - vw * scale) / 2;
    const oy = (box.height - vh * scale) / 2;
    // 枠より少し広めに読む（ぴったり合わせなくても読める）
    const pad = 0.18;
    let x = (f.left - f.width * pad - box.left - ox) / scale;
    let y = (f.top - f.height * pad - box.top - oy) / scale;
    let w = (f.width * (1 + pad * 2)) / scale;
    let h = (f.height * (1 + pad * 2)) / scale;
    x = Math.max(0, x);
    y = Math.max(0, y);
    w = Math.min(vw - x, w);
    h = Math.min(vh - y, h);
    return { x, y, w, h };
  }

  async function readFrame() {
    const video = $("video");
    if (video.readyState < 2 || !video.videoWidth) return null;
    const c = frameCrop(video);
    if (c.w < 10 || c.h < 10) return null;
    const s = Math.min(1, 720 / Math.max(c.w, c.h));
    canvas.width = Math.round(c.w * s);
    canvas.height = Math.round(c.h * s);
    ctx.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
    if (detector) {
      const codes = await detector.detect(canvas);
      if (codes.length) return nearestCenter(codes);
      // BarcodeDetector が見のがしたときも、ときどき jsQR で読む（インカメは毎回）
      scanCount += 1;
      if (facing !== "user" && scanCount % 2) return null;
    }
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (!window.jsQR) return null;
    let code = window.jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" });
    if (!code && facing === "user") {
      // インカメは鏡写しになることがあるので、左右を反転した絵でも試す
      const flipped = document.createElement("canvas");
      flipped.width = canvas.width;
      flipped.height = canvas.height;
      const fctx = flipped.getContext("2d");
      fctx.translate(flipped.width, 0);
      fctx.scale(-1, 1);
      fctx.drawImage(canvas, 0, 0);
      const fi = fctx.getImageData(0, 0, flipped.width, flipped.height);
      code = window.jsQR(fi.data, fi.width, fi.height, { inversionAttempts: "dontInvert" });
    }
    return code ? code.data : null;
  }

  // 枠に 2 つ入ったら、まんなかに近いほうを読む
  function nearestCenter(codes) {
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    let best = codes[0];
    let bestD = Infinity;
    for (const code of codes) {
      const r = code.boundingBox;
      const d = r ? (r.x + r.width / 2 - cx) ** 2 + (r.y + r.height / 2 - cy) ** 2 : Infinity;
      if (d < bestD) { best = code; bestD = d; }
    }
    return best.rawValue;
  }

  function scanLoop() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(async () => {
      try {
        const value = await readFrame();
        if (value) handleCode(value);
      } catch { /* 1 フレーム読めなくても次で読む */ }
      if (stream) scanLoop();
    }, SCAN_INTERVAL_MS);
  }

  function handleCode(text) {
    if (typeof text !== "string" || !text.startsWith(data.qrPrefix)) return;
    const id = text.slice(data.qrPrefix.length);
    if (!blocks.has(id)) return;
    const now = Date.now();
    // かざしたままのブロックは何度も数えない
    if (lastRead.id === id && now - lastRead.at < SAME_BLOCK_COOLDOWN_MS) {
      lastRead.at = now;
      return;
    }
    lastRead = { id, at: now };
    if (reads[reads.length - 1] === id) return;
    addBlock(id);
  }

  // ---------- 起動 ----------
  async function init() {
    const res = await fetch("../puzzle/puzzle-data.json", { cache: "no-cache" });
    data = await res.json();
    blocks = new Map(data.cards.map((b) => [b.id, b]));
    // 3D プリントのピース（puzzle/kit3d）も読めるようにする。読めなくても紙のカードは使える
    try {
      const kit = await (await fetch("../puzzle/kit3d/kit.json", { cache: "no-cache" })).json();
      for (const b of kit.cards) if (!blocks.has(b.id)) blocks.set(b.id, b);
    } catch (e) { /* なくてもよい */ }
    // 写真で読むためのテンプレート。なければシャッターは使えないまま（QR は使える）
    try {
      if (window.PopCornVision) {
        const v = await (await fetch("../puzzle/kit3d/vision.json", { cache: "no-cache" })).json();
        vision = window.PopCornVision.prepare(v);
      }
    } catch (e) { vision = null; }
    updateShutter();
    renderProgram();
    startWorker();

    // 音はさわってからでないと出せないので、最初のタッチで音を準備する
    document.addEventListener("pointerdown", ensureAudio, { passive: true });
    $("startBtn").addEventListener("click", () => { ensureAudio(); start(); });
    $("clearBtn").addEventListener("click", reset);
    $("flipBtn").addEventListener("click", flipCamera);
    $("shutterBtn").addEventListener("click", () => shoot());
    if (DEBUG) {
      $("pickBtn").hidden = false;
      $("pickFile").addEventListener("change", (event) => {
        const file = event.target.files && event.target.files[0];
        event.target.value = "";
        if (file) shoot(file);
      });
    }
    $("againBtn").addEventListener("click", reset);
    $("sheetInput").addEventListener("submit", (event) => {
      event.preventDefault();
      answerInput($("sheetInputBox").value);
    });
    sizeRing();
    window.addEventListener("resize", sizeRing);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      if (stream) keepAwake();
      // 画面を閉じて戻ってきたら、途中までの組み立ては捨てて、はしから読みなおす
      if (reads.length && !running && !isComplete()) restartFromEdge();
    });
    setInterval(checkIdle, 1000);
  }

  // カメラの許可はページを開いたらすぐ求める。ブロックのデータとは並行して進める
  start();
  init().catch(() => toast("読みこみ直してね"));
})();
