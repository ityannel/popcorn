// PopCorn リーダー: 写真でピースを読む
//
// 3D プリントのピース（puzzle/kit3d）を上から撮った写真 1 枚から、どのピースがどの順にならんでいるかを見分ける。
// QR のように 1 つずつ裏返さなくてよい。つないだ列でも、1 つだけでも読める。
//
// しくみ（機械学習なし。ふつうのスマホのブラウザで 1〜2 秒）
//  1. ピースのところ: 色は決めうちしない（刷った色・照明の色でいくらでも変わる）。明るさをのぞいた色みで、
//     「そのまわりの机の色み」（ピースを外しながらぼかした平均）とちがうところをピースとみなす。白い文字の穴はうめる。
//  2. 列: つながったかたまりごとに、長い向き（主軸）と、上下のふち（44 mm）を求める。
//     ふちの高さで 1 mm が何ドットかわかるので、長さからピースの数がわかる（ピースは 64 mm ずつならぶ）。
//     ななめ・台形・少し曲がった列は、ふちの直線と縦のふちの傾きで直して、ピースごとに 2 px/mm で切りなおす。
//  3. 文字: 白いトップハット（太い明るいところを消し、細い白い線だけ残す）で文字を取り出し、
//     STL と同じ計算で描いたテンプレート（puzzle/kit3d/vision.json）と、文字のある四角の中だけでくらべる
//     （正規化相互相関。少しずらす・大きさを変えるのも試す）。ジョイントのすき間・穴・となりのピースは見ない。
//  4. 並び: となりどうしの型が合う並びを、列ぜんたいでいちばん合うように選ぶ（ビタビ）。値は左はし・おわりは右はし。
//     列をさかさまにしたほうも試す。自信がないピースは id を出さない（まちがったピースを出さない）。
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
  const SCALES = [0.87, 0.93, 1.0, 1.07]; // 文字の大きさのずれ（台形・高さの読みちがい）
  // 自信の決まり: よく合っていて（MIN_SCORE）2 番めの候補と差がある（MIN_MARGIN）か、
  // 合い方はそこそこでも 2 番めと大きく差があるとき。実物の写真で、本物のピースは 0.55 以上、
  // キーボードなどピースでないものは 0.45 以下だった
  const MIN_SCORE = 0.5;
  const MIN_MARGIN = 0.05;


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

  // 1 方向の、幅 2r+1 の最小（mx=false）/最大（mx=true）
  function runFilter(a, w, h, r, horiz, mx) {
    const out = new Float32Array(w * h);
    const n = horiz ? w : h, m = horiz ? h : w;
    const st = horiz ? 1 : w, line = horiz ? w : 1;
    for (let j = 0; j < m; j += 1) {
      const base = j * line;
      for (let i = 0; i < n; i += 1) {
        let v = mx ? -Infinity : Infinity;
        const i0 = Math.max(0, i - r), i1 = Math.min(n - 1, i + r);
        for (let q = i0; q <= i1; q += 1) {
          const x = a[base + q * st];
          if (mx ? x > v : x < v) v = x;
        }
        out[base + i * st] = v;
      }
    }
    return out;
  }

  // 白いトップハット: 絵 − 開いた絵。太い明るいところ（ピースの面、穴から見える机、光の反射）は消え、
  // 細い明るい線（文字）だけが残る。ピースごとの面の明るさのちがいにも左右されない
  function topHat(a, w, h, r) {
    let o = runFilter(a, w, h, r, true, false);
    o = runFilter(o, w, h, r, false, false);
    o = runFilter(o, w, h, r, true, true);
    o = runFilter(o, w, h, r, false, true);
    const out = new Float32Array(w * h);
    for (let i = 0; i < out.length; i += 1) out[i] = a[i] - o[i];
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
  // 文字のある四角（0.25 より明るいところの外わく + pad）。imgs のどれかに文字があるところ全部
  function textBox(imgs, w, h, pad) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (const a of imgs) {
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          if (a[y * w + x] > 0.25) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        }
      }
    }
    if (x1 < 0) return { x0: 0, y0: 0, x1: w - 1, y1: h - 1 };
    return { x0: Math.max(0, x0 - pad), y0: Math.max(0, y0 - pad), x1: Math.min(w - 1, x1 + pad), y1: Math.min(h - 1, y1 + pad) };
  }

  // 四角 b だけを切り出し、平均 0・長さ 1 にする。くらべるのはこの四角の中だけ
  // （ジョイントのすき間・となりのピース・ふちは、文字のないところにあるので見ない）
  function patch(a, w, b) {
    const rw = b.x1 - b.x0 + 1, rh = b.y1 - b.y0 + 1;
    const t = new Float32Array(rw * rh);
    for (let y = 0; y < rh; y += 1) for (let x = 0; x < rw; x += 1) t[y * rw + x] = a[(b.y0 + y) * w + b.x0 + x];
    return { t: zeroMean(t), x0: b.x0, y0: b.y0, rw, rh };
  }

  // 和と 2 乗和の積分画像（窓の平均・ばらつきをすぐ出すため）
  function integral(a, w, h) {
    const W1 = w + 1;
    const s = new Float64Array(W1 * (h + 1)), s2 = new Float64Array(W1 * (h + 1));
    for (let y = 0; y < h; y += 1) {
      let r = 0, r2 = 0;
      for (let x = 0; x < w; x += 1) {
        const v = a[y * w + x];
        r += v; r2 += v * v;
        s[(y + 1) * W1 + x + 1] = s[y * W1 + x + 1] + r;
        s2[(y + 1) * W1 + x + 1] = s2[y * W1 + x + 1] + r2;
      }
    }
    return { s, s2, W1 };
  }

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
    const base = json.templates.map((t) => {
      const fine = blur3(topHat(unpack(t.text, w * h), w, h, HAT_R), w, h);
      const coarse = half(fine, w, h);
      return { t, fine: SCALES.map((s) => scaleImage(fine, w, h, s)), coarse: SCALES.map((s) => scaleImage(coarse, w >> 1, h >> 1, s)) };
    });
    // くらべる四角は、同じ種類（値・道具・おわり）と型（v2・旧）のテンプレートで共通にする。
    // （ほかの id の文字があるところも見るので、よけいな文字があるとちゃんと点が下がる）
    const boxes = new Map();
    const group = (t) => `${t.kind}/${t.variant}`;
    for (const g of new Set(base.map((b) => group(b.t)))) {
      const mine = base.filter((b) => group(b.t) === g);
      boxes.set(g, {
        fine: SCALES.map((_, si) => textBox(mine.map((b) => b.fine[si]), w, h, 3 * json.pxPerMm)),
        coarse: SCALES.map((_, si) => textBox(mine.map((b) => b.coarse[si]), w >> 1, h >> 1, Math.round(1.5 * json.pxPerMm))),
      });
    }
    const list = base.map(({ t, fine, coarse }) => {
      const bx = boxes.get(group(t));
      return {
        id: t.id,
        kind: t.kind,
        variant: t.variant,
        fine: fine.map((a, si) => patch(a, w, bx.fine[si])),
        coarse: coarse.map((a, si) => patch(a, w >> 1, bx.coarse[si])),
        out: t.out || null,
        ins: t.in || [],
      };
    });
    return { w, h, px: json.pxPerMm, list };
  }

  // ---------- ピースのところ ----------
  // w の重みつきの、半径 r の箱の平均（重みが 0 のところは数えない）。積分画像で
  function boxMean(v, w, sw, sh, r) {
    const W1 = sw + 1;
    const sv = new Float64Array(W1 * (sh + 1));
    const sc = new Float64Array(W1 * (sh + 1));
    for (let y = 0; y < sh; y += 1) {
      let rv = 0, rc = 0;
      for (let x = 0; x < sw; x += 1) {
        const i = y * sw + x;
        if (w[i]) { rv += v[i]; rc += 1; }
        sv[(y + 1) * W1 + x + 1] = sv[y * W1 + x + 1] + rv;
        sc[(y + 1) * W1 + x + 1] = sc[y * W1 + x + 1] + rc;
      }
    }
    const out = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y += 1) {
      const y0 = Math.max(0, y - r), y1 = Math.min(sh, y + r + 1);
      for (let x = 0; x < sw; x += 1) {
        const x0 = Math.max(0, x - r), x1 = Math.min(sw, x + r + 1);
        const c = sc[y1 * W1 + x1] - sc[y0 * W1 + x1] - sc[y1 * W1 + x0] + sc[y0 * W1 + x0];
        const t = sv[y1 * W1 + x1] - sv[y0 * W1 + x1] - sv[y1 * W1 + x0] + sv[y0 * W1 + x0];
        out[y * sw + x] = c > 0 ? t / c : NaN;
      }
    }
    // まわりに机がない（ピースの中のまんなかなど）ところは、近くの値でうめる
    for (let pass = 0; pass < 4; pass += 1) {
      let missing = 0;
      for (let i = 0; i < out.length; i += 1) {
        if (!Number.isNaN(out[i])) continue;
        const x = i % sw;
        const nb = [x > 0 ? out[i - 1] : NaN, x < sw - 1 ? out[i + 1] : NaN, i >= sw ? out[i - sw] : NaN, i + sw < out.length ? out[i + sw] : NaN].filter((q) => !Number.isNaN(q));
        if (nb.length) out[i] = nb.reduce((a2, b2) => a2 + b2, 0) / nb.length; else missing += 1;
      }
      if (!missing) break;
    }
    for (let i = 0; i < out.length; i += 1) if (Number.isNaN(out[i])) out[i] = 0;
    return out;
  }

  // 机（写真でいちばん広い色）とちがう色のところを 1 にする（小さな絵 sw × sh）。
  // 色は「明るさをのぞいた色み」（r−g, (r+g)/2−b）でくらべるので、机の影や明るさのむらは机のまま。
  // 白い文字は机に近い色になることがあるが、ピースの中の穴なので、あとで穴うめする
  function backgroundMask(img, k, sw, sh) {
    const { data, width, height } = img;
    const n = sw * sh;
    const A = new Float32Array(n), B = new Float32Array(n), Lm = new Float32Array(n);
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        // 小さな絵の 1 ドットは、元の写真の k × k の平均
        const x0 = Math.floor(x * k), y0 = Math.floor(y * k);
        const x1 = Math.min(width, Math.max(x0 + 1, Math.floor((x + 1) * k)));
        const y1 = Math.min(height, Math.max(y0 + 1, Math.floor((y + 1) * k)));
        const st = Math.max(1, Math.floor((x1 - x0) / 3));
        let r = 0, g = 0, b = 0, c = 0;
        for (let yy = y0; yy < y1; yy += st) {
          for (let xx = x0; xx < x1; xx += st) {
            const p = (yy * width + xx) * 4;
            r += data[p]; g += data[p + 1]; b += data[p + 2]; c += 1;
          }
        }
        r /= c; g /= c; b /= c;
        const i = y * sw + x;
        A[i] = r - g;
        B[i] = (r + g) / 2 - b;
        Lm[i] = (r + g + b) / 3;
      }
    }
    // 机の色みは照明のむらで場所ごとにかなり変わる（紫っぽい照明の下では、左は青・右は灰色など）ので、
    // 「そのまわりの机の色み」をぼかして求め、それとのちがいで見る。
    // 1 回めは、とても明るい・暗いところ以外を全部、机の候補にする（ピースは机より狭いので、ぼかせば机の色みが勝つ）。
    // ピースと決まったところと、そのまわり（ふちの影や側面）を外しながらくり返す
    const grow = Math.max(3, Math.round(Math.max(sw, sh) / 120));
    const run = (RS) => {
      let bg = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) bg[i] = Lm[i] > 15 ? 1 : 0;
      const mask = new Uint8Array(n);
      for (const R of RS) {
        const la = boxMean(A, bg, sw, sh, R);
        const lb = boxMean(B, bg, sw, sh, R);
        const d = new Float32Array(n);
        const ds = [];
        for (let i = 0; i < n; i += 1) {
          d[i] = Math.hypot(A[i] - la[i], B[i] - lb[i]);
          if (bg[i] && (i % 5) === 0) ds.push(d[i]);
        }
        // 机のばらつきは、ふつうのところ（まんなか）で見る。照明のむらの強いところに引っぱられないように
        const T = Math.min(45, Math.max(20, percentile(ds, 0.5) * 4.5));
        for (let i = 0; i < n; i += 1) mask[i] = Lm[i] > 22 && d[i] > T ? 1 : 0;
        let grown = mask;
        for (let g = 0; g < grow; g += 1) grown = dilate(grown, sw, sh);
        bg = new Uint8Array(n);
        for (let i = 0; i < n; i += 1) bg[i] = Lm[i] > 15 && !grown[i] ? 1 : 0;
      }
      return mask;
    };
    const R = (q) => Math.max(8, Math.round(Math.max(sw, sh) / q));
    // wide: ぼかしを大きい半径から始める。大きく写ったピースのまんなかも机とまちがえないが、照明のむらの強い机をピースとしがち。
    // near: はじめから小さい半径。机のむらに強いが、大きなピースのまんなかを机としがち（まわりはピースになるので、あとの穴うめで戻る）。
    // 両方がピースとしたところだけをピースにする
    const wide = run([R(3), R(6), R(12), R(12)]);
    const near = run([R(12), R(12), R(12), R(12)]);
    const both = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) both[i] = wide[i] && near[i] ? 1 : 0;
    return { mask: both, wide };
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
    // 本体の高さ。列が少し曲がっていると、まんなかの区切りは高く見えるので、まんなか（中央値）を使う
    const full = percentile(ext, 0.5);
    // 本体のところ（高さが本体いっぱい）だけで、上と下のふちに直線を当てはめる（少しの台形も直す）
    const bx = [], bt = [], bb = [];
    for (let b = 0; b < bins; b += 1) {
      if (!isFinite(top[b])) continue;
      if (bot[b] - top[b] + 1 < full * 0.8) continue; // 出っぱり（いちばん広くても本体の 6 割）はのぞく
      bx.push(umin + (b + 0.5) * bw);
      bt.push(top[b] - 0.5);
      bb.push(bot[b] + 0.5);
    }
    const lt = fitLine(bx, bt);
    const lb = fitLine(bx, bb);
    // 両はしのふちの傾き（ななめから撮ると、ピースの縦のふちが主軸に直角でなくなる＝文字が斜体のように見える）。
    // はしのピースの上下の帯（くぼみ・出っぱりのない、まんなかをさけたところ）だけで、はしの位置を v ごとに見る
    const edgeShear = (atStart) => {
      const ue = atStart ? umin : umax;
      const t = lt.a + lt.b * ue, b = lb.a + lb.b * ue, h = b - t;
      const near = h * 1.2;
      const best = new Map();
      for (let j = 0; j < pts.length; j += 1) {
        if (Math.abs(us[j] - ue) > near) continue;
        const f = (vs[j] - t) / h;
        if (!((f > 0.06 && f < 0.28) || (f > 0.72 && f < 0.94))) continue;
        const key = Math.round(vs[j]);
        const cur = best.get(key);
        if (cur === undefined || (atStart ? us[j] < cur : us[j] > cur)) best.set(key, us[j]);
      }
      if (best.size < 6) return 0;
      const vsK = [...best.keys()], usK = vsK.map((v) => best.get(v));
      const line = fitLine(vsK, usK); // u = a + b v
      return Math.max(-0.35, Math.min(0.35, line.b));
    };
    const shearStart = edgeShear(true), shearEnd = edgeShear(false);
    // 本体（高さがいっぱいのところ）のはし。出っぱりは本体より細いので、出っぱりのある側は本体のはしより外にのびる
    const b0 = bx.length ? bx[0] - bw / 2 : umin;
    const b1 = bx.length ? bx[bx.length - 1] + bw / 2 : umax;
    const u0 = umin, u1 = umax;
    return {
      b0: b0 * k, b1: b1 * k,
      shear: { u0: umin * k, u1: umax * k, s0: shearStart, s1: shearEnd },
      // 本体のところの、主軸にそった区切りごとの上下のふち（ピースごとに少し傾いていても合わせるため）
      bins: { u: bx.map((v) => v * k), top: bt.map((v) => v * k), bot: bb.map((v) => v * k) },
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
  const MARGIN = 6; // mm。上下にこれだけ広く切る（ずらして合わせるため）
  const HAT_R = 3; // トップハットの半径（2 px/mm で 3.5 mm 幅。文字の線より太く、面より細く）
  const MARGIN_X = 15; // mm。左右はもっと広く（ななめから撮る・つなぎ目の遊びで、ピースの区切りは 1 cm くらいずれる）
  const TAB_GUESS = 16; // mm。右はしのピースの出っぱりの長さ（型で 10〜24 mm。わからないときのめやす）

  // ピース i（読む向きで左から）のまわりを、そのピースの上下のふちに合わせて切りだし、白さ（0..1）にする。
  // つないだ列は、つなぎ目の遊びで少しずつ曲がるので、ピースごとに近くのふちだけで直線を当てはめなおす
  function cellWhiteness(img, g, seg, i, flip, totalMm, stretch, px) {
    const cw = Math.round((PIECE_W + 2 * MARGIN_X) * px);
    const ch = Math.round((PIECE_D + 2 * MARGIN) * px);
    // 読む向きの x → 元の向きの x（mm）
    const xr0 = i * PIECE_W - MARGIN_X, xr1 = (i + 1) * PIECE_W + MARGIN_X;
    const xu = (xr) => (flip ? totalMm - xr : xr);
    const ua = uAt(g, Math.min(xu(xr0), xu(xr1)) * stretch);
    const ub = uAt(g, Math.max(xu(xr0), xu(xr1)) * stretch);
    const sel = [];
    g.bins.u.forEach((u, j) => { if (u >= ua && u <= ub) sel.push(j); });
    let top = g.top, bot = g.bot;
    if (sel.length >= 6) {
      const us = sel.map((j) => g.bins.u[j]);
      const lt = fitLine(us, sel.map((j) => g.bins.top[j]));
      const lb = fitLine(us, sel.map((j) => g.bins.bot[j]));
      // 高さが大きくずれるとき（ふちが欠けて見えるなど）は、列ぜんたいの直線にする
      const um = (ua + ub) / 2;
      const hl = (lb.a + lb.b * um) - (lt.a + lt.b * um);
      const hg = (g.bot.a + g.bot.b * um) - (g.top.a + g.top.b * um);
      if (Math.abs(hl / hg - 1) < 0.12) { top = lt; bot = lb; }
    }
    const { data, width, height } = img;
    const out = new Float32Array(cw * ch).fill(-1);
    for (let y = 0; y < ch; y += 1) {
      const yr = (y + 0.5) / px - MARGIN;
      const ym = flip ? PIECE_D - yr : yr;
      for (let x = 0; x < cw; x += 1) {
        const xm = xu(xr0 + (x + 0.5) / px) * stretch;
        let u = uAt(g, xm);
        const t = top.a + top.b * u;
        const bb = bot.a + bot.b * u;
        const v = t + (bb - t) * ym / PIECE_D;
        // ななめから撮ったときの、縦のふちの傾き（両はしの傾きを、あいだはなめらかにつなぐ）
        const sh = g.shear.s0 + (g.shear.s1 - g.shear.s0) * Math.min(1, Math.max(0, (u - g.shear.u0) / ((g.shear.u1 - g.shear.u0) || 1)));
        u += sh * (v - (t + bb) / 2);
        const ix = g.mx + u * g.ex + v * g.nx;
        const iy = g.my + u * g.ey + v * g.ny;
        if (ix < 0 || iy < 0 || ix > width - 1 || iy > height - 1) continue;
        const mx = Math.min(seg.w - 1, Math.floor(ix / seg.k)), my = Math.min(seg.h - 1, Math.floor(iy / seg.k));
        if (!seg.m[my * seg.w + mx] || seg.hole[my * seg.w + mx]) continue; // ピースの外・穴（机）は文字ではない
        const x0 = Math.floor(ix), y0 = Math.floor(iy);
        const x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
        const fx = ix - x0, fy = iy - y0;
        let mn = 255;
        for (let c = 0; c < 3; c += 1) {
          const val = (data[(y0 * width + x0) * 4 + c] * (1 - fx) + data[(y0 * width + x1) * 4 + c] * fx) * (1 - fy)
            + (data[(y1 * width + x0) * 4 + c] * (1 - fx) + data[(y1 * width + x1) * 4 + c] * fx) * fy;
          if (val < mn) mn = val;
        }
        out[y * cw + x] = mn;
      }
    }
    // 読まなかったところ（机・穴）は、まわりの面と同じ明るさにする（トップハットでふちが文字に見えないように）
    const seen = [];
    for (let j = 0; j < out.length; j += 3) if (out[j] >= 0) seen.push(out[j]);
    const body = seen.length ? percentile(seen, 0.3) : 0;
    for (let j = 0; j < out.length; j += 1) if (out[j] < 0) out[j] = body;
    const hat = topHat(out, cw, ch, HAT_R);
    // 本体の中（まんなか）で、文字の明るさの目安
    const vals = [];
    const m = Math.round(MARGIN * px), mxp = Math.round(MARGIN_X * px);
    for (let y = m + 2 * px; y < ch - m - 2 * px; y += 2) {
      for (let x = mxp + 4 * px; x < cw - mxp - 4 * px; x += 2) vals.push(hat[y * cw + x]);
    }
    const lo = percentile(vals, 0.4);
    const hi = Math.max(lo + 12, percentile(vals, 0.985));
    for (let j = 0; j < hat.length; j += 1) hat[j] = Math.min(1, Math.max(0, (hat[j] - lo) / (hi - lo)));
    return { a: blur3(hat, cw, ch), w: cw, h: ch, contrast: hi - lo };
  }

  // テンプレート（四角 p）を (ox, oy) に置いたときの、四角の中だけの正規化相関
  function ncc(a, aw, I, ox, oy, p) {
    const X = ox + p.x0, Y = oy + p.y0;
    const { s, s2, W1 } = I;
    const q = (arr) => arr[(Y + p.rh) * W1 + X + p.rw] - arr[Y * W1 + X + p.rw] - arr[(Y + p.rh) * W1 + X] + arr[Y * W1 + X];
    const sum = q(s), sum2 = q(s2);
    const sd = Math.sqrt(Math.max(0, sum2 - (sum * sum) / (p.rw * p.rh)));
    if (sd < 1e-6) return 0;
    let dot = 0;
    const t = p.t;
    for (let y = 0; y < p.rh; y += 1) {
      const row = (Y + y) * aw + X;
      const trow = y * p.rw;
      for (let x = 0; x < p.rw; x += 1) dot += a[row + x] * t[trow + x];
    }
    return dot / sd;
  }

  // 1 つのピースを、候補のテンプレートとくらべる。id → いちばんよい相関
  function matchCell(cell, T, cands) {
    const m = Math.round(MARGIN * T.px), mx = Math.round(MARGIN_X * T.px);
    // あらく（1 px/mm）: 横に ±14 mm、縦に ±5 mm ずらす（大きさは 1 倍だけ。くわしく見るときに変える）
    const coarse = half(cell.a, cell.w, cell.h);
    const cw = cell.w >> 1;
    const Ic = integral(coarse, cw, cell.h >> 1);
    const If = integral(cell.a, cell.w, cell.h);
    const tw = T.w >> 1, th = T.h >> 1;
    const cm = m >> 1, cmx = mx >> 1;
    const RX = 14, RY = 5, S1 = SCALES.indexOf(1);
    const best = new Map(); // id → {score, dx, dy, si}
    for (let dy = -RY; dy <= RY; dy += 1) {
      for (let dx = -RX; dx <= RX; dx += 1) {
        const ox = cmx + dx, oy = cm + dy;
        if (ox < 0 || oy < 0 || ox + tw > cw || oy + th > (cell.h >> 1)) continue;
        for (const t of cands) {
          const s = ncc(coarse, cw, Ic, ox, oy, t.coarse[S1]);
          const b = best.get(t.id);
          if (!b || s > b.score) best.set(t.id, { score: s, dx, dy, si: S1 });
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
        for (let si = 0; si < SCALES.length; si += 1) {
          for (let dy = -3; dy <= 3; dy += 1) {
            for (let dx = -3; dx <= 3; dx += 1) {
              const ox = mx + c.dx * 2 + dx, oy = m + c.dy * 2 + dy;
              if (ox < 0 || oy < 0 || ox + T.w > cell.w || oy + T.h > cell.h) continue;
              const s = ncc(cell.a, cell.w, If, ox, oy, t.fine[si]);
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
    // 1. ピースのところを見つける（小さな絵で）。ピースの色は決めうちしない（刷った色・照明の色でいくらでも変わる）。
    //    写真でいちばん広い色（机）とちがう色のところをピースとみなす
    const k = Math.max(1, Math.max(width, height) / SEG_SIZE);
    const sw = Math.max(1, Math.round(width / k));
    const sh = Math.max(1, Math.round(height / k));
    const { mask, wide } = backgroundMask(img, k, sw, sh);
    let m = fillHoles(dilate(mask, sw, sh), sw, sh);
    m = erode(erode(m, sw, sh), sw, sh);
    m = dilate(m, sw, sh);
    const comps = components(m, sw, sh).filter((pts) => pts.length >= sw * sh * 0.004);
    // ピースの中で机の色のところ（ジョイントの穴から見える机）。細い文字は消えて、穴だけ残るように開く
    let hole = new Uint8Array(sw * sh);
    for (let i = 0; i < hole.length; i += 1) hole[i] = m[i] && !wide[i] ? 1 : 0;
    hole = dilate(dilate(dilate(erode(erode(hole, sw, sh), sw, sh), sw, sh), sw, sh), sw, sh);
    const seg = { m, hole, w: sw, h: sh, k };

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
      let touches = false; // 写真のはしにかかっている（はみ出している）
      for (const i of pts) {
        const x = i % sw, y = (i / sw) | 0;
        if (x === 0 || y === 0 || x === sw - 1 || y === sh - 1) { touches = true; break; }
      }

      // 2. 向き・ピースの数の候補。どちらの向きも試して、文字がよく合うほうにする。
      //    出っぱり（本体より細い）のある側が右はし（読む向きのおわり）。おわりのピースなら右はしは平ら
      const tabAtStart = lengthMm(g, g.b0); // 写真の上で始まり側の、本体の外にのびたところ（mm）
      const tabAtEnd = L - lengthMm(g, g.b1);
      let best = null;
      for (const flip of [false, true]) {
        const tab = flip ? tabAtStart : tabAtEnd;
        const other = flip ? tabAtEnd : tabAtStart;
        const extra = tab > 5 ? Math.min(26, tab) : 0;
        // 左はし（値・道具のくぼみ側）に出っぱりがはっきりあるなら、この向きではない
        const geomPenalty = other > 8 && tab < 4 ? 0.06 : 0;
        const raw = (L - extra) / PIECE_W;
        const ns = new Set([Math.max(1, Math.round(raw))]);
        const frac = raw - Math.floor(raw);
        if (Math.abs(frac - 0.5) < 0.25) { ns.add(Math.max(1, Math.floor(raw))); ns.add(Math.ceil(raw)); }
        for (const n of ns) {
          const totalMm = n * PIECE_W + extra;
          // flip のときは列の絵をさかさまに読む。出っぱりのぶん extra は、どちらの向きでも読む向きの右はしにある
          const options = [];
          for (let i = 0; i < n; i += 1) {
            // 値は左はしだけ、おわりは右はしだけ（つないだ列のとき）
            const cands = T.list.filter((t) => n === 1
              || (t.kind === "value" ? i === 0 : t.kind === "end" ? i === n - 1 : true));
            const cell = cellWhiteness(img, g, seg, i, flip, totalMm, L / totalMm, T.px);
            const scores = cell.contrast < 12 ? new Map() : matchCell(cell, T, cands);
            const opts = [...scores.entries()].map(([id, score]) => ({ ...info.get(id), score }));
            if (!opts.length) opts.push({ id: null, kind: null, out: null, ins: new Set(), score: 0 });
            options.push(opts);
          }
          const dec = decode(options);
          const mean = dec.total / n - geomPenalty;
          if (!best || mean > best.mean) best = { flip, n, extra, totalMm, dec, mean };
        }
      }
      // 文字がどこにも合わないかたまり（キーボード・ペン・手など）は、ピースではないので見ない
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
        const ok = o.id && ((o.score >= MIN_SCORE && p.margin >= MIN_MARGIN) || (o.score >= 0.4 && p.margin >= 0.12));
        return {
          id: ok ? o.id : null,
          guess: o.id,
          kind: o.kind || null,
          score: Math.round(o.score * 1000) / 1000,
          margin: Math.round(p.margin * 1000) / 1000,
          corners: [corner(x, 0), corner(x + PIECE_W, 0), corner(x + PIECE_W, PIECE_D), corner(x, PIECE_D)],
          alternatives: p.alternatives.map((a) => ({ id: a.o.id, score: Math.round(a.o.score * 1000) / 1000 })),
        };
      });
      // 文字がはっきり合うピースが 1 つもないかたまり（キーボード・ペン・手など）は、ピースではないので見ない
      if (!cells.some((c) => c.id)) continue;
      if (best.dec.picks.reduce((a2, p) => a2 + p.option.score, 0) / n < 0.42) continue;
      const start = corner(0, PIECE_D / 2);
      const end = corner(n * PIECE_W, PIECE_D / 2);
      if (touches) clipped = true; // ピースと決まった列だけ（はしのキーボードなどは数えない）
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

  return { prepare, recognize };
});
