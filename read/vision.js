// PopCorn リーダー: 写真でピースを読む
//
// 3D プリントのピース（puzzle/kit3d）を上から撮った写真 1 枚から、どのピースがどの順にならんでいるかを見分ける。
// QR のように 1 つずつ裏返さなくてよい。つないだ列でも、1 つだけでも読める。
//
// しくみ（機械学習なし。ふつうのスマホのブラウザで 0.数秒）
//  1. 色: 本体の色（値＝緑・道具＝青・おわり＝ピンク）のところを見つける。白い文字の穴はうめる。
//  2. 列: つながったかたまりごとに、長い向き（主軸）と、上下のふち（44 mm）を求める。
//     ふちの高さで 1 mm が何ドットかわかるので、長さからピースの数がわかる（ピースは 64 mm ずつならぶ）。
//  3. まっすぐにする: 列を 2 px/mm の横長の絵に切りなおす（ななめ・少しの台形はここで直る）。
//  4. 文字: ピースごとに、白い文字を、STL と同じ計算で描いたテンプレート（puzzle/kit3d/vision.json）と
//     くらべる（正規化相互相関。少しずらす・大きさを変えるのも試す）。色で候補をしぼる。
//  5. 向き: 列をさかさまにしたほうも試し、緑が左はし・ピンクが右はしで、文字がよく合うほうにする。
//
// ブラウザでは window.PopCornVision、node では require で使える（tests/test_read_vision.py）。
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PopCornVision = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const PIECE_W = 64; // mm
  const PIECE_D = 44; // mm
  const SEG_SIZE = 640; // 色を見る絵の長いほうのドット数
  const SCALES = [0.93, 1.0, 1.07]; // 文字の大きさのずれ（台形・高さの読みちがい）
  const MIN_SCORE = 0.4; // これより合わなければ「わからない」
  const MIN_MARGIN = 0.035; // 2 番めの候補とこれだけ差がなければ「わからない」

  const KIND_OF_COLOR = { green: "value", blue: "tool", pink: "end" };

  // ---------- テンプレート ----------
  function unpack(b64, n) {
    const bin = typeof atob === "function" ? atob(b64) : Buffer.from(b64, "base64").toString("binary");
    const out = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      const byte = bin.charCodeAt(i >> 1);
      out[i] = ((i & 1 ? byte & 15 : byte >> 4) / 15);
    }
    return out;
  }

  // 絵を (cx, cy) を中心に s 倍する（外は 0）
  function scaleImage(a, w, h, s) {
    if (s === 1) return a;
    const out = new Float32Array(w * h);
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        out[y * w + x] = bilinear(a, w, h, cx + (x - cx) / s, cy + (y - cy) / s);
      }
    }
    return out;
  }

  function bilinear(a, w, h, x, y) {
    if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return 0;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(x0 + 1, w - 1);
    const y1 = Math.min(y0 + 1, h - 1);
    const fx = x - x0;
    const fy = y - y0;
    return (a[y0 * w + x0] * (1 - fx) + a[y0 * w + x1] * fx) * (1 - fy) + (a[y1 * w + x0] * (1 - fx) + a[y1 * w + x1] * fx) * fy;
  }

  function blur3(a, w, h) {
    const t = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        t[i] = (a[i] * 2 + (x > 0 ? a[i - 1] : a[i]) + (x < w - 1 ? a[i + 1] : a[i])) / 4;
      }
    }
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        out[i] = (t[i] * 2 + (y > 0 ? t[i - w] : t[i]) + (y < h - 1 ? t[i + w] : t[i])) / 4;
      }
    }
    return out;
  }

  function half(a, w, h) {
    const w2 = w >> 1;
    const h2 = h >> 1;
    const out = new Float32Array(w2 * h2);
    for (let y = 0; y < h2; y += 1) {
      for (let x = 0; x < w2; x += 1) {
        const i = 2 * y * w + 2 * x;
        out[y * w2 + x] = (a[i] + a[i + 1] + a[i + w] + a[i + w + 1]) / 4;
      }
    }
    return out;
  }

  // テンプレートの平均を引いて、長さ 1 にする（相関をとるとき、窓の側だけ正規化すればよい）
  function zeroMean(a) {
    let m = 0;
    for (let i = 0; i < a.length; i += 1) m += a[i];
    m /= a.length;
    const out = new Float32Array(a.length);
    let n2 = 0;
    for (let i = 0; i < a.length; i += 1) { out[i] = a[i] - m; n2 += out[i] * out[i]; }
    const n = Math.sqrt(n2) || 1;
    for (let i = 0; i < a.length; i += 1) out[i] /= n;
    return out;
  }

  function prepare(json) {
    const [w, h] = json.size;
    const list = json.templates.map((t) => {
      const fine = blur3(unpack(t.text, w * h), w, h);
      const coarse = half(fine, w, h);
      return {
        id: t.id,
        kind: t.kind,
        variant: t.variant,
        fine: SCALES.map((s) => zeroMean(scaleImage(fine, w, h, s))),
        coarse: SCALES.map((s) => zeroMean(scaleImage(coarse, w >> 1, h >> 1, s))),
        out: t.out || null,
        ins: t.in || [],
      };
    });
    return { w, h, px: json.pxPerMm, list };
  }

  // ---------- 色 ----------
  // 0..1 の hue(0..360), sat, val
  function hsv(r, g, b) {
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const d = mx - mn;
    let hue = 0;
    if (d > 0) {
      if (mx === r) hue = ((g - b) / d) % 6;
      else if (mx === g) hue = (b - r) / d + 2;
      else hue = (r - g) / d + 4;
      hue *= 60;
      if (hue < 0) hue += 360;
    }
    return [hue, mx > 0 ? d / mx : 0, mx / 255];
  }

  // 本体の色。0: ちがう 1: 緑 2: 青 3: ピンク
  const COLOR_NAMES = [null, "green", "blue", "pink"];
  // 写真ごとのホワイトバランス（いちばん明るいところを白とみなす）。recognize の初めに決める
  let GAIN = [1, 1, 1];
  function colorClass(r0, g0, b0) {
    const r = Math.min(255, r0 * GAIN[0]), g = Math.min(255, g0 * GAIN[1]), b = Math.min(255, b0 * GAIN[2]);
    const [hue, sat, val] = hsv(r, g, b);
    // 色のこさ（いちばん大きい成分 − いちばん小さい成分）が小さいもの（暗い机・灰色・白い文字）は本体ではない
    if (sat < 0.25 || val < 0.2 || sat * val < 0.14) return 0;
    if (hue >= 88 && hue < 175) return 1;
    if (hue >= 185 && hue < 260) return 2;
    if ((hue >= 300 || hue < 10) && sat >= 0.3) return 3;
    return 0;
  }

  // ---------- 2 値の絵の処理 ----------
  function erode(m, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x;
        out[i] = m[i] && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] ? 1 : 0;
      }
    }
    return out;
  }

  function dilate(m, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        out[i] = m[i] || (x > 0 && m[i - 1]) || (x < w - 1 && m[i + 1]) || (y > 0 && m[i - w]) || (y < h - 1 && m[i + w]) ? 1 : 0;
      }
    }
    return out;
  }

  // 外の背景からとどかない穴（白い文字など）をうめる
  function fillHoles(m, w, h) {
    const seen = new Uint8Array(w * h);
    const stack = [];
    const push = (i) => { if (!m[i] && !seen[i]) { seen[i] = 1; stack.push(i); } };
    for (let x = 0; x < w; x += 1) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y += 1) { push(y * w); push(y * w + w - 1); }
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < w * (h - 1)) push(i + w);
    }
    const out = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i += 1) out[i] = seen[i] ? 0 : 1;
    return out;
  }

  function components(m, w, h) {
    const label = new Int32Array(w * h).fill(-1);
    const comps = [];
    for (let s = 0; s < w * h; s += 1) {
      if (!m[s] || label[s] >= 0) continue;
      const pts = [];
      const stack = [s];
      label[s] = comps.length;
      while (stack.length) {
        const i = stack.pop();
        pts.push(i);
        const x = i % w;
        const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
        for (const j of nb) {
          if (j < 0 || j >= w * h || !m[j] || label[j] >= 0) continue;
          label[j] = comps.length;
          stack.push(j);
        }
      }
      comps.push(pts);
    }
    return comps;
  }

  // ---------- 列の形 ----------
  function percentile(arr, p) {
    if (!arr.length) return 0;
    const a = Float64Array.from(arr).sort();
    return a[Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * p)))];
  }

  // 直線 y = a + b x を、まわりから外れた点を落としながら当てはめる
  function fitLine(xs, ys) {
    let keep = xs.map(() => true);
    let a = percentile(ys, 0.5);
    let b = 0;
    for (let iter = 0; iter < 3; iter += 1) {
      let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let i = 0; i < xs.length; i += 1) {
        if (!keep[i]) continue;
        n += 1; sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i];
      }
      if (n < 2) break;
      const det = n * sxx - sx * sx;
      if (Math.abs(det) > 1e-9) {
        b = (n * sxy - sx * sy) / det;
        a = (sy - b * sx) / n;
      } else {
        a = sy / n; b = 0;
      }
      const res = xs.map((x, i) => Math.abs(ys[i] - (a + b * x)));
      const lim = Math.max(1.5, percentile(res.filter((_, i) => keep[i]), 0.7) * 2);
      keep = res.map((r) => r <= lim);
    }
    return { a, b };
  }

  // かたまり（低い解像度のドットの番号）から、列の向き・上下のふち・はしを求める。座標は元の写真のドット
  function rowGeometry(pts, sw, k) {
    let mx = 0, my = 0;
    for (const i of pts) { mx += i % sw; my += (i / sw) | 0; }
    mx /= pts.length; my /= pts.length;
    let cxx = 0, cyy = 0, cxy = 0;
    for (const i of pts) {
      const dx = (i % sw) - mx;
      const dy = ((i / sw) | 0) - my;
      cxx += dx * dx; cyy += dy * dy; cxy += dx * dy;
    }
    const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const ex = Math.cos(theta), ey = Math.sin(theta);
    const nx = -ey, ny = ex;
    const us = new Float32Array(pts.length);
    const vs = new Float32Array(pts.length);
    let umin = Infinity, umax = -Infinity;
    for (let j = 0; j < pts.length; j += 1) {
      const x = (pts[j] % sw) + 0.5 - mx;
      const y = ((pts[j] / sw) | 0) + 0.5 - my;
      us[j] = x * ex + y * ey;
      vs[j] = x * nx + y * ny;
      if (us[j] < umin) umin = us[j];
      if (us[j] > umax) umax = us[j];
    }
    // 主軸にそって区切り、それぞれの上下のふち
    const bins = Math.max(8, Math.round((umax - umin) / 2));
    const bw = (umax - umin) / bins;
    const top = new Float32Array(bins).fill(Infinity);
    const bot = new Float32Array(bins).fill(-Infinity);
    for (let j = 0; j < pts.length; j += 1) {
      const b = Math.min(bins - 1, Math.floor((us[j] - umin) / bw));
      if (vs[j] < top[b]) top[b] = vs[j];
      if (vs[j] > bot[b]) bot[b] = vs[j];
    }
    const ext = [];
    for (let b = 0; b < bins; b += 1) if (isFinite(top[b])) ext.push(bot[b] - top[b] + 1);
    const full = percentile(ext, 0.8);
    // 本体のところ（高さが本体いっぱい）だけで、上と下のふちに直線を当てはめる（少しの台形も直す）
    const bx = [], bt = [], bb = [];
    for (let b = 0; b < bins; b += 1) {
      if (!isFinite(top[b])) continue;
      if (bot[b] - top[b] + 1 < full * 0.88) continue;
      bx.push(umin + (b + 0.5) * bw);
      bt.push(top[b] - 0.5);
      bb.push(bot[b] + 0.5);
    }
    const lt = fitLine(bx, bt);
    const lb = fitLine(bx, bb);
    // 本体（高さがいっぱいのところ）のはし。出っぱりは本体より細いので、出っぱりのある側は本体のはしより外にのびる
    const b0 = bx.length ? bx[0] - bw / 2 : umin;
    const b1 = bx.length ? bx[bx.length - 1] + bw / 2 : umax;
    const u0 = umin, u1 = umax;
    return {
      b0: b0 * k, b1: b1 * k,
      // 元の写真の座標へ（k: 低い解像度 → 元）
      mx: mx * k, my: my * k, ex, ey, nx, ny,
      u0: u0 * k, u1: u1 * k,
      top: { a: lt.a * k, b: lt.b }, bot: { a: lb.a * k, b: lb.b },
      heightPx: full * k,
    };
  }

  // u（主軸にそった元の写真のドット）での、1 mm のドット数
  function scaleAt(g, u) {
    return ((g.bot.a + g.bot.b * u) - (g.top.a + g.top.b * u)) / PIECE_D;
  }

  // 列のはしから x mm のところの u。高さが u とともに直線的に変わるとして積分を逆にとく
  function uAt(g, xmm) {
    const s0 = scaleAt(g, g.u0);
    const k = (g.bot.b - g.top.b) / PIECE_D;
    if (Math.abs(k) < 1e-6) return g.u0 + xmm * s0;
    return g.u0 + (s0 * (Math.exp(k * xmm) - 1)) / k;
  }

  function lengthMm(g, u1 = g.u1) {
    const s0 = scaleAt(g, g.u0);
    const k = (g.bot.b - g.top.b) / PIECE_D;
    const L = u1 - g.u0;
    if (Math.abs(k) < 1e-6) return L / s0;
    return Math.log(1 + (k * L) / s0) / k;
  }

  // 列の絵（x mm, y mm）→ 元の写真のドット
  function toImage(g, xmm, ymm) {
    const u = uAt(g, xmm);
    const t = g.top.a + g.top.b * u;
    const b = g.bot.a + g.bot.b * u;
    const v = t + ((b - t) * ymm) / PIECE_D;
    return [g.mx + u * g.ex + v * g.nx, g.my + u * g.ey + v * g.ny];
  }

  // ---------- 列を切りなおす ----------
  const MARGIN = 6; // mm。上下左右にこれだけ広く切る（ずらして合わせるため）
  const TAB_GUESS = 16; // mm。右はしのピースの出っぱりの長さ（型で 10〜24 mm。わからないときのめやす）

  // 列を (totalMm + 2*MARGIN) × (44 + 2*MARGIN) mm の絵にする。stretch: 列の絵の 1 mm が、写真の上で何 mm ぶんか
  function rectify(img, g, totalMm, stretch, px, seg) {
    const w = Math.round((totalMm + 2 * MARGIN) * px);
    const h = Math.round((PIECE_D + 2 * MARGIN) * px);
    const minc = new Float32Array(w * h); // いちばん小さい色の成分（白い文字は大きい、色のついた本体は小さい）
    const cls = new Uint8Array(w * h);
    const { data, width, height } = img;
    const rgb = [0, 0, 0];
    for (let y = 0; y < h; y += 1) {
      const ymm = (y + 0.5) / px - MARGIN;
      for (let x = 0; x < w; x += 1) {
        const xmm = ((x + 0.5) / px - MARGIN) * stretch;
        const [ix, iy] = toImage(g, xmm, ymm);
        const i = y * w + x;
        if (ix < 0 || iy < 0 || ix > width - 1 || iy > height - 1) continue;
        // ピースの外（机）は文字ではないので見ない
        const mx = Math.min(seg.w - 1, Math.floor(ix / seg.k)), my = Math.min(seg.h - 1, Math.floor(iy / seg.k));
        if (!seg.m[my * seg.w + mx]) continue;
        const x0 = Math.floor(ix), y0 = Math.floor(iy);
        const x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
        const fx = ix - x0, fy = iy - y0;
        for (let c = 0; c < 3; c += 1) {
          rgb[c] = (data[(y0 * width + x0) * 4 + c] * (1 - fx) + data[(y0 * width + x1) * 4 + c] * fx) * (1 - fy)
            + (data[(y1 * width + x0) * 4 + c] * (1 - fx) + data[(y1 * width + x1) * 4 + c] * fx) * fy;
        }
        minc[i] = Math.min(rgb[0], rgb[1], rgb[2]);
        cls[i] = colorClass(rgb[0], rgb[1], rgb[2]);
      }
    }
    return { w, h, px, minc, cls, stretch, totalMm };
  }

  // 向き flip のときの、列の絵の (x, y) のドット → 切りなおした絵のドット
  function at(r, x, y, flip) {
    return flip ? (r.h - 1 - y) * r.w + (r.w - 1 - x) : y * r.w + x;
  }

  // ピース i（左から）の色。いちばん多い本体の色
  function cellColor(r, i, flip) {
    const counts = [0, 0, 0, 0];
    const px = r.px;
    const x0 = Math.round((MARGIN + i * PIECE_W + 16) * px);
    const x1 = Math.min(r.w, Math.round((MARGIN + i * PIECE_W + PIECE_W - 4) * px));
    const y0 = Math.round((MARGIN + 3) * px);
    const y1 = Math.round((MARGIN + PIECE_D - 3) * px);
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) counts[r.cls[at(r, x, y, flip)]] += 1;
    let best = 1;
    for (let c = 2; c < 4; c += 1) if (counts[c] > counts[best]) best = c;
    return counts[best] > Math.max(1, (x1 - x0) * (y1 - y0)) * 0.15 ? COLOR_NAMES[best] : null;
  }

  // 写真の上で、列のはしの色（はしから 3〜12 mm の本体）
  function endColor(img, g, L, fromStart) {
    const counts = [0, 0, 0, 0];
    for (let xmm = 3; xmm <= 12; xmm += 1.5) {
      for (const ymm of [6, 11, 33, 38]) {
        const [ix, iy] = toImage(g, fromStart ? xmm : L - xmm, ymm);
        const x = Math.round(ix), y = Math.round(iy);
        if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
        const p = (y * img.width + x) * 4;
        counts[colorClass(img.data[p], img.data[p + 1], img.data[p + 2])] += 1;
      }
    }
    let best = 1;
    for (let c = 2; c < 4; c += 1) if (counts[c] > counts[best]) best = c;
    return counts[best] >= 8 ? COLOR_NAMES[best] : null;
  }

  // ピース i のまわりを切りだし、白さ（0..1）にする
  function cellWhiteness(r, i, flip) {
    const px = r.px;
    const cw = Math.round((PIECE_W + 2 * MARGIN) * px);
    const ch = r.h;
    const ox = Math.round(i * PIECE_W * px);
    const out = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y += 1) {
      for (let x = 0; x < cw; x += 1) {
        const sx = Math.min(r.w - 1, ox + x);
        out[y * cw + x] = r.minc[at(r, sx, y, flip)];
      }
    }
    // 本体の中（まんなか）で、暗いほう（本体）と明るいほう（文字）
    const vals = [];
    const m = Math.round(MARGIN * px);
    for (let y = m + 2 * px; y < ch - m - 2 * px; y += 2) {
      for (let x = m + 10 * px; x < cw - m - 3 * px; x += 2) vals.push(out[y * cw + x]);
    }
    const lo = percentile(vals, 0.4);
    const hi = Math.max(lo + 25, percentile(vals, 0.985));
    for (let j = 0; j < out.length; j += 1) out[j] = Math.min(1, Math.max(0, (out[j] - lo) / (hi - lo)));
    return { a: blur3(out, cw, ch), w: cw, h: ch, contrast: hi - lo };
  }

  // 窓 (ox, oy) と、平均 0・長さ 1 のテンプレートの相関
  function ncc(a, aw, ox, oy, t, tw, th, sd) {
    let dot = 0;
    for (let y = 0; y < th; y += 1) {
      const row = (oy + y) * aw + ox;
      const trow = y * tw;
      for (let x = 0; x < tw; x += 1) dot += a[row + x] * t[trow + x];
    }
    return sd > 1e-6 ? dot / sd : 0;
  }

  function windowSd(a, aw, ox, oy, tw, th) {
    let s = 0, s2 = 0;
    for (let y = 0; y < th; y += 1) {
      const row = (oy + y) * aw + ox;
      for (let x = 0; x < tw; x += 1) { const v = a[row + x]; s += v; s2 += v * v; }
    }
    return Math.sqrt(Math.max(0, s2 - (s * s) / (tw * th)));
  }

  // 1 つのピースを、候補のテンプレートとくらべる。id → いちばんよい相関
  function matchCell(cell, T, cands) {
    const m = Math.round(MARGIN * T.px);
    // あらく（1 px/mm）: ±5 mm ずらす
    const coarse = half(cell.a, cell.w, cell.h);
    const cw = cell.w >> 1;
    const tw = T.w >> 1, th = T.h >> 1;
    const cm = m >> 1;
    const R = 5;
    const best = new Map(); // id → {score, dx, dy, si}
    for (let dy = -R; dy <= R; dy += 1) {
      for (let dx = -R; dx <= R; dx += 1) {
        const ox = cm + dx, oy = cm + dy;
        if (ox < 0 || oy < 0 || ox + tw > cw || oy + th > (cell.h >> 1)) continue;
        const sd = windowSd(coarse, cw, ox, oy, tw, th);
        for (const t of cands) {
          for (let si = 0; si < SCALES.length; si += 1) {
            const s = ncc(coarse, cw, ox, oy, t.coarse[si], tw, th, sd);
            const b = best.get(t.id);
            if (!b || s > b.score) best.set(t.id, { score: s, dx, dy, si });
          }
        }
      }
    }
    // くわしく（2 px/mm）: よかった 6 つを ±1.5 mm。のこりはあらいほうの点（少し下げる）
    const scores = new Map();
    const ranked = [...best.entries()].sort((a, b) => b[1].score - a[1].score);
    ranked.forEach(([id, c], n) => {
      if (n >= 6) { scores.set(id, c.score - 0.05); return; }
      let bestS = -1;
      for (const t of cands) {
        if (t.id !== id) continue;
        for (let si = Math.max(0, c.si - 1); si <= Math.min(SCALES.length - 1, c.si + 1); si += 1) {
          for (let dy = -3; dy <= 3; dy += 1) {
            for (let dx = -3; dx <= 3; dx += 1) {
              const ox = m + c.dx * 2 + dx, oy = m + c.dy * 2 + dy;
              if (ox < 0 || oy < 0 || ox + T.w > cell.w || oy + T.h > cell.h) continue;
              const s = ncc(cell.a, cell.w, ox, oy, t.fine[si], T.w, T.h, windowSd(cell.a, cell.w, ox, oy, T.w, T.h));
              if (s > bestS) bestS = s;
            }
          }
        }
      }
      scores.set(id, bestS);
    });
    return scores;
  }

  // ---------- となりどうしの型 ----------
  const MISFIT = 0.25; // となりの型が合わない（はまらない）並びにかける点の引き算

  function fits(a, b) {
    if (!a || !b) return true;
    return !!a.out && b.ins.has(a.out);
  }

  // 列ぜんたいで、文字の合い方の合計がいちばん大きく、となりの型が合う並びを選ぶ（ビタビ）。
  // それぞれのピースについて、「ほかの id にしたときの最善」との差を自信とする
  function decode(cellsOptions) {
    const n = cellsOptions.length;
    const fwd = [], bwd = [];
    const trans = (a, b) => (fits(a, b) ? 0 : -MISFIT);
    for (let i = 0; i < n; i += 1) {
      fwd.push(cellsOptions[i].map((o) => {
        if (i === 0) return o.score;
        let mx = -Infinity;
        cellsOptions[i - 1].forEach((p, k) => { mx = Math.max(mx, fwd[i - 1][k] + trans(p, o)); });
        return o.score + mx;
      }));
    }
    for (let i = n - 1; i >= 0; i -= 1) {
      bwd[i] = cellsOptions[i].map((o) => {
        if (i === n - 1) return 0;
        let mx = -Infinity;
        cellsOptions[i + 1].forEach((q, k) => { mx = Math.max(mx, trans(o, q) + q.score + bwd[i + 1][k]); });
        return mx;
      });
    }
    let total = -Infinity;
    const picks = [];
    for (let i = 0; i < n; i += 1) {
      const marg = cellsOptions[i].map((o, k) => ({ o, v: fwd[i][k] + bwd[i][k] }));
      marg.sort((a, b) => b.v - a.v);
      total = Math.max(total, marg[0].v);
      const second = marg.find((x) => x.o.id !== marg[0].o.id);
      picks.push({ option: marg[0].o, margin: second ? marg[0].v - second.v : marg[0].v, alternatives: marg.slice(0, 3) });
    }
    return { total, picks };
  }

  // ---------- 全体 ----------
  // img: { data (RGBA), width, height }。T: prepare(vision.json)
  function recognize(img, T) {
    const t0 = Date.now();
    const { width, height, data } = img;
    // 1. 色を見る小さな絵
    const k = Math.max(1, Math.max(width, height) / SEG_SIZE);
    const sw = Math.max(1, Math.round(width / k));
    const sh = Math.max(1, Math.round(height / k));
    const mask = new Uint8Array(sw * sh);
    // ホワイトバランス: 色の薄いところ（机・白い文字）のうち明るいほうを灰色にそろえる。
    // 色かぶりの照明でも緑・青・ピンクを見分けるため。色の濃いピースは使わない（ピンクで赤が強いと、まちがえる）
    GAIN = [1, 1, 1];
    {
      const samples = [];
      for (let y = 0; y < sh; y += 2) {
        for (let x = 0; x < sw; x += 2) {
          const p = (Math.min(height - 1, Math.floor((y + 0.5) * k)) * width + Math.min(width - 1, Math.floor((x + 0.5) * k))) * 4;
          const r = data[p], g = data[p + 1], b = data[p + 2];
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          if (mx > 40 && mx < 250 && (mx - mn) / mx < 0.25) samples.push([r, g, b, r + g + b]);
        }
      }
      if (samples.length > 50) {
        samples.sort((a, b) => b[3] - a[3]);
        const top = samples.slice(0, Math.max(20, Math.round(samples.length * 0.3)));
        const mean = [0, 1, 2].map((c) => top.reduce((acc, v) => acc + v[c], 0) / top.length);
        const avg = (mean[0] + mean[1] + mean[2]) / 3;
        GAIN = mean.map((v) => Math.min(1.25, Math.max(0.8, avg / Math.max(1, v))));
      }
    }
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        const ix = Math.min(width - 1, Math.floor((x + 0.5) * k));
        const iy = Math.min(height - 1, Math.floor((y + 0.5) * k));
        const p = (iy * width + ix) * 4;
        mask[y * sw + x] = colorClass(data[p], data[p + 1], data[p + 2]) ? 1 : 0;
      }
    }
    let m = fillHoles(dilate(mask, sw, sh), sw, sh);
    m = erode(erode(m, sw, sh), sw, sh);
    m = dilate(m, sw, sh);
    const comps = components(m, sw, sh).filter((pts) => pts.length >= sw * sh * 0.004);
    const seg = { m, w: sw, h: sh, k };

    // id ごとのテンプレートの情報（型）
    const info = new Map();
    for (const t of T.list) {
      const cur = info.get(t.id) || { id: t.id, kind: t.kind, out: t.out, ins: new Set() };
      for (const x of t.ins) cur.ins.add(x);
      info.set(t.id, cur);
    }

    const rows = [];
    let clipped = false;
    for (const pts of comps) {
      const g = rowGeometry(pts, sw, k);
      const s0 = scaleAt(g, g.u0);
      if (!(s0 > 0) || g.heightPx < 18) continue;
      const L = lengthMm(g);
      if (L < PIECE_W * 0.75 || L > PIECE_W * 13) continue;
      for (const i of pts) {
        const x = i % sw, y = (i / sw) | 0;
        if (x === 0 || y === 0 || x === sw - 1 || y === sh - 1) { clipped = true; break; }
      }

      // 2. 向き・ピースの数の候補。緑は左はし、ピンクは右はし。出っぱり（本体より細い）のある側が右はし
      const first = endColor(img, g, L, true);
      const last = endColor(img, g, L, false);
      const tabAtStart = lengthMm(g, g.b0); // 写真の上で始まり側の、本体の外にのびたところ（mm）
      const tabAtEnd = L - lengthMm(g, g.b1);
      let flips = [false, true];
      if (first === "green" || last === "pink") flips = [false];
      else if (last === "green" || first === "pink") flips = [true];
      else if (tabAtEnd > 6 && tabAtStart < 3) flips = [false];
      else if (tabAtStart > 6 && tabAtEnd < 3) flips = [true];
      let best = null;
      for (const flip of flips) {
        const right = flip ? first : last;
        const tab = flip ? tabAtStart : tabAtEnd;
        const extra = right === "pink" ? 0 : Math.min(26, Math.max(8, tab || TAB_GUESS));
        const raw = (L - extra) / PIECE_W;
        const ns = new Set([Math.max(1, Math.round(raw))]);
        const frac = raw - Math.floor(raw);
        if (Math.abs(frac - 0.5) < 0.22) { ns.add(Math.max(1, Math.floor(raw))); ns.add(Math.ceil(raw)); }
        for (const n of ns) {
          const totalMm = n * PIECE_W + extra;
          const r = rectify(img, g, totalMm, L / totalMm, T.px, seg);
          // flip のときは列の絵をさかさまに読む。出っぱりのぶん extra は、どちらの向きでも読む向きの右はしにある
          const options = [];
          const colors = [];
          let colorOk = true;
          for (let i = 0; i < n; i += 1) {
            const sub = r;
            const color = cellColor(sub, i, flip);
            colors.push(color);
            if (color === "green" && i !== 0) colorOk = false;
            if (color === "pink" && i !== n - 1) colorOk = false;
            const kind = color ? KIND_OF_COLOR[color] : null;
            const cands = T.list.filter((t) => !kind || t.kind === kind);
            const cell = cellWhiteness(sub, i, flip);
            const scores = cell.contrast < 30 ? new Map() : matchCell(cell, T, cands);
            const opts = [...scores.entries()].map(([id, score]) => ({ ...info.get(id), score }));
            if (!opts.length) opts.push({ id: null, kind, out: null, ins: new Set(), score: 0 });
            options.push(opts);
          }
          const dec = decode(options);
          const mean = dec.total / n - (colorOk ? 0 : 0.3);
          if (!best || mean > best.mean) best = { flip, n, extra, totalMm, r, dec, colors, mean };
        }
      }
      if (!best) continue;
      const { flip, n, totalMm } = best;
      const stretch = L / totalMm;
      // 写真の上の四すみ（表示用）
      const corner = (xmm, ymm) => (flip
        ? toImage(g, (totalMm - xmm) * stretch, PIECE_D - ymm)
        : toImage(g, xmm * stretch, ymm));
      const cells = best.dec.picks.map((p, i) => {
        const o = p.option;
        const x = i * PIECE_W;
        const ok = o.id && ((o.score >= MIN_SCORE && p.margin >= MIN_MARGIN) || (o.score >= 0.25 && p.margin >= 0.08));
        return {
          id: ok ? o.id : null,
          guess: o.id,
          kind: o.kind || (best.colors[i] ? KIND_OF_COLOR[best.colors[i]] : null),
          color: best.colors[i],
          score: Math.round(o.score * 1000) / 1000,
          margin: Math.round(p.margin * 1000) / 1000,
          corners: [corner(x, 0), corner(x + PIECE_W, 0), corner(x + PIECE_W, PIECE_D), corner(x, PIECE_D)],
          alternatives: p.alternatives.map((a) => ({ id: a.o.id, score: Math.round(a.o.score * 1000) / 1000 })),
        };
      });
      const start = corner(0, PIECE_D / 2);
      const end = corner(n * PIECE_W, PIECE_D / 2);
      rows.push({ n, L, mmPx: scaleAt(g, g.u0), cells, start, dir: [end[0] - start[0], end[1] - start[1]], size: pts.length });
    }

    // 3. 列がいくつかあるときは、いちばん大きい列の向きにそってならべる
    if (rows.length) {
      const [dx, dy] = rows.slice().sort((a, b) => b.size - a.size)[0].dir;
      const len = Math.hypot(dx, dy) || 1;
      rows.sort((a, b) => (a.start[0] * dx + a.start[1] * dy) / len - (b.start[0] * dx + b.start[1] * dy) / len);
    }
    const pieces = [];
    for (const row of rows) for (const c of row.cells) pieces.push(c);
    return {
      pieces,
      clipped,
      rows: rows.map((row) => ({ n: row.n, lengthMm: Math.round(row.L * 10) / 10, mmPx: Math.round(row.mmPx * 100) / 100 })),
      ms: Date.now() - t0,
    };
  }

  return { prepare, recognize, colorClass };
});
