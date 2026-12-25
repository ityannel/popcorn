//! 標準処理の続き（pop_builtins.py の後半と pop_stdlib.py）。

use indexmap::IndexMap;

use crate::builtins::*;
use crate::err::*;
use crate::format::*;
use crate::ops::*;
use crate::value::*;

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

// ---- 引数の取り出し（pop_stdlib.py の _args など） ----

fn args<'a>(v: &'a V, name: &str, usage: &str, min: usize, max: usize) -> Result<Vec<Raw>, Err> {
    let items: Vec<Raw> = if v.is_tuple() { v.items().to_vec() } else { vec![v.raw()] };
    if items.len() < min || items.len() > max {
        return type_err(format!("{name} requires {usage}"));
    }
    Ok(items)
}
fn n_of(r: Raw, name: &str, usage: &str) -> Result<f64, Err> {
    num_of(r).ok_or_else(|| Err { ty: "TypeError".into(), msg: format!("{name} requires {usage}") })
}
fn whole(r: Raw, name: &str, usage: &str) -> Result<i64, Err> {
    as_whole_int(r, &format!("{name} requires {usage}"))
}
fn text<'a>(r: Raw, name: &str, usage: &str) -> Result<&'a str, Err> {
    if is_str(r) {
        Ok(sref(r))
    } else {
        type_err(format!("{name} requires {usage}"))
    }
}
fn seq<'a>(r: Raw, name: &str, usage: &str) -> Result<&'a [Raw], Err> {
    if is_seq(r) {
        Ok(items(r))
    } else {
        type_err(format!("{name} requires {usage}"))
    }
}
fn numbers(r: Raw, name: &str, usage: &str) -> Result<Vec<f64>, Err> {
    seq(r, name, usage)?.iter().map(|x| n_of(*x, name, usage)).collect()
}
fn fail<T>(msg: impl Into<String>) -> Result<T, Err> {
    rt_err(msg)
}
fn unique_of(xs: &[Raw]) -> Vec<Raw> {
    let mut out: Vec<Raw> = vec![];
    for x in xs {
        if !out.iter().any(|y| values_equal(*x, *y)) {
            out.push(*x);
        }
    }
    out
}
fn num_input(v: &V, name: &str) -> Result<f64, Err> {
    if v.is_num() {
        Ok(v.f())
    } else {
        type_err(format!("{name} requires Num"))
    }
}
fn math_result(name: &str, x: f64) -> R {
    if x.is_nan() {
        return rt_err(format!("{name} is undefined for this value"));
    }
    check_num(x)
}
const MAX_ITEMS: usize = 100000;

// ---- 数学 ----

b!(b_Sqrt, v, {
    let x = num_input(v, "Sqrt")?;
    if x < 0.0 {
        return rt_err("Sqrt requires a non-negative Num");
    }
    ok_num(x.sqrt())
});

b!(b_Pow, v, {
    if let Some(t) = tup_n(v, 2) {
        if let (Some(a), Some(b)) = (num_of(t[0]), num_of(t[1])) {
            return match pow(a, b) {
                Err(e) if e.msg.starts_with("^") => rt_err("Pow is undefined for this value"),
                r => r,
            };
        }
    }
    type_err("Pow requires (base, exponent) of two Num values")
});

b!(b_Exp, v, {
    let x = num_input(v, "Exp")?;
    math_result("Exp", x.exp())
});

b!(b_Log, v, {
    if let Some(t) = tup_n(v, 2) {
        if let (Some(x), Some(base)) = (num_of(t[0]), num_of(t[1])) {
            if x <= 0.0 {
                return rt_err("Log requires a positive Num");
            }
            if base <= 0.0 || base == 1.0 {
                return rt_err("Log base must be positive and not 1");
            }
            return ok_num(x.ln() / base.ln());
        }
    }
    let x = num_input(v, "Log")?;
    if x <= 0.0 {
        return rt_err("Log requires a positive Num");
    }
    ok_num(x.ln())
});

b!(b_Sin, v, { ok_num(num_input(v, "Sin")?.sin()) });
b!(b_Cos, v, { ok_num(num_input(v, "Cos")?.cos()) });
b!(b_Tan, v, { ok_num(num_input(v, "Tan")?.tan()) });
b!(b_Pi, v, { ok_num(std::f64::consts::PI) });
b!(b_E, v, { ok_num(std::f64::consts::E) });

b!(b_Sign, v, {
    let x = n_of(v.raw(), "Sign", "Num")?;
    ok_num(if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { 0.0 })
});
b!(b_Trunc, v, { ok_num(n_of(v.raw(), "Trunc", "Num")?.trunc()) });

b!(b_Clamp, v, {
    let u = "(Num, min, max)";
    let a = args(v, "Clamp", u, 3, 3)?;
    let (x, lo, hi) = (n_of(a[0], "Clamp", u)?, n_of(a[1], "Clamp", u)?, n_of(a[2], "Clamp", u)?);
    if lo > hi {
        return fail("Clamp requires min <= max");
    }
    ok_num(x.max(lo).min(hi))
});

b!(b_Between, v, {
    let u = "(Num, min, max)";
    let a = args(v, "Between", u, 3, 3)?;
    let (x, lo, hi) = (n_of(a[0], "Between", u)?, n_of(a[1], "Between", u)?, n_of(a[2], "Between", u)?);
    ok_bool(lo <= x && x <= hi)
});

pub fn py_mod(a: f64, b: f64) -> f64 {
    let m = a % b;
    if m != 0.0 && ((b < 0.0) != (m < 0.0)) {
        m + b
    } else if m == 0.0 {
        0.0
    } else {
        m
    }
}

b!(b_Mod, v, {
    let u = "(Num, Num)";
    let a = args(v, "Mod", u, 2, 2)?;
    let (x, y) = (n_of(a[0], "Mod", u)?, n_of(a[1], "Mod", u)?);
    if y == 0.0 {
        return fail("Mod divisor must not be 0");
    }
    ok_num(py_mod(x, y))
});

fn two_whole(v: &V, name: &str) -> Result<(i64, i64), Err> {
    let u = "(whole Num, whole Num)";
    let a = args(v, name, u, 2, 2)?;
    Ok((whole(a[0], name, u)?.abs(), whole(a[1], name, u)?.abs()))
}
fn gcd(a: i64, b: i64) -> i64 {
    if b == 0 {
        a
    } else {
        gcd(b, a % b)
    }
}
b!(b_Gcd, v, {
    let (a, b) = two_whole(v, "Gcd")?;
    ok_num(gcd(a, b) as f64)
});
b!(b_Lcm, v, {
    let (a, b) = two_whole(v, "Lcm")?;
    if a == 0 || b == 0 {
        return ok_num(0.0);
    }
    ok_num((a as i128 / gcd(a, b) as i128 * b as i128) as f64)
});

/// 大きな整数を 10 進の文字列にする（Factorial を正しく丸めるため）
fn big_factorial(n: u32) -> f64 {
    let mut digits: Vec<u32> = vec![1]; // 10^9 ごとの桁（下から）
    for k in 2..=n {
        let mut carry: u64 = 0;
        for d in digits.iter_mut() {
            let x = *d as u64 * k as u64 + carry;
            *d = (x % 1_000_000_000) as u32;
            carry = x / 1_000_000_000;
        }
        while carry > 0 {
            digits.push((carry % 1_000_000_000) as u32);
            carry /= 1_000_000_000;
        }
    }
    let mut s = format!("{}", digits.last().unwrap());
    for d in digits.iter().rev().skip(1) {
        s.push_str(&format!("{d:09}"));
    }
    s.parse().unwrap()
}

b!(b_Factorial, v, {
    let n = whole(v.raw(), "Factorial", "a whole Num")?;
    if !(0..=170).contains(&n) {
        return fail("Factorial requires a whole Num from 0 to 170");
    }
    ok_num(big_factorial(n as u32))
});

b!(b_Product, v, {
    let mut r = 1.0;
    for x in numbers(v.raw(), "Product", "List of Num")? {
        r = check_num(r * x)?.f();
    }
    ok_num(r)
});

fn sorted_nums(mut xs: Vec<f64>) -> Vec<f64> {
    xs.sort_by(|a, b| a.partial_cmp(b).unwrap());
    xs
}

b!(b_Median, v, {
    let xs = sorted_nums(numbers(v.raw(), "Median", "non-empty List of Num")?);
    if xs.is_empty() {
        return fail("Median requires a non-empty List");
    }
    let mid = xs.len() / 2;
    if xs.len() % 2 == 1 {
        ok_num(xs[mid])
    } else {
        ok_num((xs[mid - 1] + xs[mid]) / 2.0)
    }
});

b!(b_Mode, v, {
    let xs = seq(v.raw(), "Mode", "non-empty List")?;
    if xs.is_empty() {
        return fail("Mode requires a non-empty List");
    }
    let (mut best, mut best_count) = (xs[0], 0);
    for x in xs {
        let c = xs.iter().filter(|y| values_equal(*x, **y)).count();
        if c > best_count {
            best = *x;
            best_count = c;
        }
    }
    Ok(sh(best))
});

fn variance(v: &V, name: &str) -> Result<f64, Err> {
    let xs = numbers(v.raw(), name, "non-empty List of Num")?;
    if xs.is_empty() {
        return fail(format!("{name} requires a non-empty List"));
    }
    let mean = xs.iter().sum::<f64>() / xs.len() as f64;
    Ok(xs.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / xs.len() as f64)
}
b!(b_Variance, v, { ok_num(variance(v, "Variance")?) });
b!(b_StdDev, v, { ok_num(variance(v, "StdDev")?.sqrt()) });

b!(b_Cumulative, v, {
    let mut total = 0.0;
    let mut out = vec![];
    for x in numbers(v.raw(), "Cumulative", "List of Num")? {
        total = check_num(total + x)?.f();
        out.push(num(total));
    }
    Ok(V(new_list(out)))
});

b!(b_Atan, v, { ok_num(n_of(v.raw(), "Atan", "Num")?.atan()) });
b!(b_Asin, v, {
    let x = n_of(v.raw(), "Asin", "Num from -1 to 1")?;
    if !(-1.0..=1.0).contains(&x) {
        return fail("Asin requires a Num from -1 to 1");
    }
    ok_num(x.asin())
});
b!(b_Acos, v, {
    let x = n_of(v.raw(), "Acos", "Num from -1 to 1")?;
    if !(-1.0..=1.0).contains(&x) {
        return fail("Acos requires a Num from -1 to 1");
    }
    ok_num(x.acos())
});
b!(b_Atan2, v, {
    let a = args(v, "Atan2", "(y, x)", 2, 2)?;
    ok_num(n_of(a[0], "Atan2", "(y, x)")?.atan2(n_of(a[1], "Atan2", "(y, x)")?))
});
b!(b_Degrees, v, { ok_num(n_of(v.raw(), "Degrees", "Num")? * (180.0 / std::f64::consts::PI)) });
b!(b_Radians, v, { ok_num(n_of(v.raw(), "Radians", "Num")? * (std::f64::consts::PI / 180.0)) });
b!(b_Hypot, v, {
    let a = args(v, "Hypot", "(Num, Num)", 2, 2)?;
    ok_num(n_of(a[0], "Hypot", "(Num, Num)")?.hypot(n_of(a[1], "Hypot", "(Num, Num)")?))
});
b!(b_Cbrt, v, {
    let x = n_of(v.raw(), "Cbrt", "Num")?;
    ok_num(x.abs().powf(1.0 / 3.0).copysign(x))
});
b!(b_Log2, v, {
    let x = n_of(v.raw(), "Log2", "Num")?;
    if x <= 0.0 {
        return fail("Log2 requires a Num greater than 0");
    }
    ok_num(x.log2())
});
b!(b_Log10, v, {
    let x = n_of(v.raw(), "Log10", "Num")?;
    if x <= 0.0 {
        return fail("Log10 requires a Num greater than 0");
    }
    ok_num(x.log10())
});

b!(b_IsPrime, v, {
    let n = whole(v.raw(), "IsPrime", "a whole Num")?;
    if !(0..=1_000_000_000_000).contains(&n) {
        return fail("IsPrime requires a whole Num from 0 to 1000000000000");
    }
    if n < 2 {
        return ok_bool(false);
    }
    let mut d = 2;
    while d * d <= n {
        if n % d == 0 {
            return ok_bool(false);
        }
        d += 1;
    }
    ok_bool(true)
});

b!(b_ToBase, v, {
    let u = "(whole Num, base from 2 to 36)";
    let a = args(v, "ToBase", u, 2, 2)?;
    let n = whole(a[0], "ToBase", u)?;
    let base = whole(a[1], "ToBase", u)?;
    if !(2..=36).contains(&base) {
        return fail("ToBase base must be from 2 to 36");
    }
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut value = n.unsigned_abs();
    let mut out = vec![];
    loop {
        out.push(digits[(value % base as u64) as usize]);
        value /= base as u64;
        if value == 0 {
            break;
        }
    }
    out.reverse();
    ok_str(format!("{}{}", if n < 0 { "-" } else { "" }, String::from_utf8(out).unwrap()))
});

fn parse_int_base(s: &str, base: u32) -> Option<f64> {
    let s = s.trim();
    let (neg, mut body) = match s.strip_prefix('-') {
        Some(r) => (true, r),
        None => (false, s.strip_prefix('+').unwrap_or(s)),
    };
    let lower = body.to_ascii_lowercase();
    for (p, b) in [("0x", 16), ("0o", 8), ("0b", 2)] {
        if base == b && lower.starts_with(p) {
            body = &body[2..];
            body = body.strip_prefix('_').unwrap_or(body);
        }
    }
    if body.is_empty() || body.starts_with('_') || body.ends_with('_') || body.contains("__") {
        return None;
    }
    let mut value: f64 = 0.0;
    let mut exact: u128 = 0;
    let mut overflow = false;
    for c in body.chars() {
        if c == '_' {
            continue;
        }
        let d = c.to_digit(36)?;
        if d >= base {
            return None;
        }
        if !overflow {
            match exact.checked_mul(base as u128).and_then(|x| x.checked_add(d as u128)) {
                Some(x) => exact = x,
                None => overflow = true,
            }
        }
        value = value * base as f64 + d as f64;
    }
    let r = if overflow { value } else { exact as f64 };
    Some(if neg { -r } else { r })
}

b!(b_FromBase, v, {
    let u = "(Str, base from 2 to 36)";
    let a = args(v, "FromBase", u, 2, 2)?;
    let t = text(a[0], "FromBase", u)?;
    let base = whole(a[1], "FromBase", u)?;
    if !(2..=36).contains(&base) {
        return fail("FromBase base must be from 2 to 36");
    }
    match parse_int_base(t, base as u32) {
        Some(x) => ok_num(x),
        None => fail(format!("FromBase cannot read '{t}' in base {base}")),
    }
});

// ---- ビット ----

fn bits(v: &V, name: &str) -> Result<(i64, i64), Err> {
    let u = "(whole Num, whole Num)";
    let a = args(v, name, u, 2, 2)?;
    Ok((whole(a[0], name, u)?, whole(a[1], name, u)?))
}
b!(b_BitAnd, v, {
    let (a, b) = bits(v, "BitAnd")?;
    ok_num((a & b) as f64)
});
b!(b_BitOr, v, {
    let (a, b) = bits(v, "BitOr")?;
    ok_num((a | b) as f64)
});
b!(b_BitXor, v, {
    let (a, b) = bits(v, "BitXor")?;
    ok_num((a ^ b) as f64)
});
b!(b_ShiftLeft, v, {
    let (a, b) = bits(v, "ShiftLeft")?;
    if !(0..=52).contains(&b) {
        return fail("ShiftLeft bits must be from 0 to 52");
    }
    ok_num(((a as i128) << b) as f64)
});
b!(b_ShiftRight, v, {
    let (a, b) = bits(v, "ShiftRight")?;
    if !(0..=52).contains(&b) {
        return fail("ShiftRight bits must be from 0 to 52");
    }
    ok_num((a >> b) as f64)
});

b!(b_Percentile, v, {
    let u = "(non-empty List of Num, p from 0 to 100)";
    let a = args(v, "Percentile", u, 2, 2)?;
    let xs = sorted_nums(numbers(a[0], "Percentile", u)?);
    let p = n_of(a[1], "Percentile", u)?;
    if xs.is_empty() {
        return fail("Percentile requires a non-empty List");
    }
    if !(0.0..=100.0).contains(&p) {
        return fail("Percentile p must be from 0 to 100");
    }
    let pos = (xs.len() - 1) as f64 * p / 100.0;
    let (lo, hi) = (pos.floor() as usize, pos.ceil() as usize);
    ok_num(xs[lo] + (xs[hi] - xs[lo]) * (pos - lo as f64))
});

// ---- 文字列 ----

fn py_is_space(c: char) -> bool {
    c.is_whitespace() || ('\u{1c}'..='\u{1f}').contains(&c)
}

b!(b_Trim, v, {
    if v.is_str() {
        return ok_str(v.s().trim_matches(py_is_space));
    }
    type_err("Trim requires Str")
});
b!(b_TrimStart, v, { ok_str(text(v.raw(), "TrimStart", "Str")?.trim_start_matches(py_is_space)) });
b!(b_TrimEnd, v, { ok_str(text(v.raw(), "TrimEnd", "Str")?.trim_end_matches(py_is_space)) });
b!(b_TrimPrefix, v, {
    let u = "(Str, Str)";
    let a = args(v, "TrimPrefix", u, 2, 2)?;
    let (t, p) = (text(a[0], "TrimPrefix", u)?, text(a[1], "TrimPrefix", u)?);
    ok_str(if !p.is_empty() && t.starts_with(p) { &t[p.len()..] } else { t })
});
b!(b_TrimSuffix, v, {
    let u = "(Str, Str)";
    let a = args(v, "TrimSuffix", u, 2, 2)?;
    let (t, p) = (text(a[0], "TrimSuffix", u)?, text(a[1], "TrimSuffix", u)?);
    ok_str(if !p.is_empty() && t.ends_with(p) { &t[..t.len() - p.len()] } else { t })
});

fn py_upper_first_lower_rest(w: &str) -> String {
    let mut cs = w.chars();
    match cs.next() {
        Some(c) => c.to_uppercase().collect::<String>() + &cs.as_str().to_lowercase(),
        None => String::new(),
    }
}

b!(b_Capitalize, v, { ok_str(py_upper_first_lower_rest(text(v.raw(), "Capitalize", "Str")?)) });

b!(b_TitleCase, v, {
    // [A-Za-z][A-Za-z']* の語ごとに，先頭を大文字，残りを小文字
    let t = text(v.raw(), "TitleCase", "Str")?;
    let cs: Vec<char> = t.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < cs.len() {
        if cs[i].is_ascii_alphabetic() {
            let mut j = i + 1;
            while j < cs.len() && (cs[j].is_ascii_alphabetic() || cs[j] == '\'') {
                j += 1;
            }
            let w: String = cs[i..j].iter().collect();
            out.push_str(&py_upper_first_lower_rest(&w));
            i = j;
        } else {
            out.push(cs[i]);
            i += 1;
        }
    }
    ok_str(out)
});

b!(b_SwapCase, v, {
    let t = text(v.raw(), "SwapCase", "Str")?;
    let mut out = String::new();
    for c in t.chars() {
        if c.is_uppercase() {
            out.extend(c.to_lowercase());
        } else if c.is_lowercase() {
            out.extend(c.to_uppercase());
        } else {
            out.push(c);
        }
    }
    ok_str(out)
});

fn splitlines(t: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let cs: Vec<char> = t.chars().collect();
    let mut i = 0;
    while i < cs.len() {
        let c = cs[i];
        if matches!(c, '\n' | '\r' | '\u{0b}' | '\u{0c}' | '\u{1c}' | '\u{1d}' | '\u{1e}' | '\u{85}' | '\u{2028}' | '\u{2029}') {
            out.push(std::mem::take(&mut cur));
            if c == '\r' && i + 1 < cs.len() && cs[i + 1] == '\n' {
                i += 1;
            }
        } else {
            cur.push(c);
        }
        i += 1;
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

b!(b_Lines, v, { Ok(list_owned(splitlines(text(v.raw(), "Lines", "Str")?).into_iter().map(str_v))) });
b!(b_Words, v, { Ok(list_owned(text(v.raw(), "Words", "Str")?.split(py_is_space).filter(|w| !w.is_empty()).map(str_v))) });
b!(b_Chars, v, { Ok(list_owned(text(v.raw(), "Chars", "Str")?.chars().map(|c| str_v(c.to_string())))) });

b!(b_Center, v, {
    let u = "(Str, width) or (Str, width, fill)";
    let a = args(v, "Center", u, 2, 3)?;
    let t = text(a[0], "Center", u)?;
    let width = whole(a[1], "Center", u)?;
    let fill = if a.len() == 3 { text(a[2], "Center", u)? } else { " " };
    if fill.chars().count() != 1 {
        return type_err("Center fill must be one character");
    }
    let pad = (width - t.chars().count() as i64).max(0) as usize;
    let left = pad / 2;
    ok_str(format!("{}{}{}", fill.repeat(left), t, fill.repeat(pad - left)))
});

b!(b_Truncate, v, {
    let u = "(Str, length) or (Str, length, suffix)";
    let a = args(v, "Truncate", u, 2, 3)?;
    let t = text(a[0], "Truncate", u)?;
    let length = whole(a[1], "Truncate", u)?;
    let suffix = if a.len() == 3 { text(a[2], "Truncate", u)? } else { "…" };
    if length < 0 {
        return fail("Truncate length must not be negative");
    }
    let length = length as usize;
    let tc: Vec<char> = t.chars().collect();
    let sc: Vec<char> = suffix.chars().collect();
    if tc.len() <= length {
        return ok_str(t);
    }
    if length <= sc.len() {
        return ok_str(sc[..length].iter().collect::<String>());
    }
    ok_str(tc[..length - sc.len()].iter().collect::<String>() + suffix)
});

b!(b_Wrap, v, {
    let a = args(v, "Wrap", "(Str, width)", 2, 2)?;
    let t = text(a[0], "Wrap", "(Str, width)")?;
    let width = whole(a[1], "Wrap", "(Str, width)")?;
    if width < 1 {
        return fail("Wrap width must be at least 1");
    }
    let width = width as usize;
    let mut lines: Vec<String> = vec![];
    let mut cur: Vec<char> = vec![];
    for word in t.split(py_is_space).filter(|w| !w.is_empty()) {
        let mut w: Vec<char> = word.chars().collect();
        loop {
            let need = if cur.is_empty() { w.len() } else { cur.len() + 1 + w.len() };
            if need <= width {
                if !cur.is_empty() {
                    cur.push(' ');
                }
                cur.extend(w.iter());
                break;
            }
            if cur.is_empty() {
                // 長すぎる語は切る
                lines.push(w[..width].iter().collect());
                w = w[width..].to_vec();
                if w.is_empty() {
                    break;
                }
                continue;
            }
            let space = width.saturating_sub(cur.len() + 1);
            if w.len() > width && space > 0 {
                cur.push(' ');
                cur.extend(w[..space].iter());
                w = w[space..].to_vec();
            }
            lines.push(cur.iter().collect());
            cur.clear();
        }
    }
    if !cur.is_empty() {
        lines.push(cur.iter().collect());
    }
    Ok(list_owned(lines.into_iter().map(str_v)))
});

b!(b_IsBlank, v, { ok_bool(text(v.raw(), "IsBlank", "Str")?.trim_matches(py_is_space).is_empty()) });

b!(b_Occurrences, v, {
    let u = "(Str, Str)";
    let a = args(v, "Occurrences", u, 2, 2)?;
    let (t, p) = (text(a[0], "Occurrences", u)?, text(a[1], "Occurrences", u)?);
    if p.is_empty() {
        return fail("Occurrences part must not be empty");
    }
    ok_num(t.matches(p).count() as f64)
});

b!(b_CodePoint, v, {
    let t = text(v.raw(), "CodePoint", "a one-character Str")?;
    let mut cs = t.chars();
    match (cs.next(), cs.next()) {
        (Some(c), None) => ok_num(c as u32 as f64),
        _ => type_err("CodePoint requires a one-character Str"),
    }
});

b!(b_FromCodePoint, v, {
    let n = whole(v.raw(), "FromCodePoint", "a whole Num")?;
    match u32::try_from(n).ok().and_then(char::from_u32) {
        Some(c) => ok_str(c.to_string()),
        None => fail("FromCodePoint requires a valid code point"),
    }
});

fn words_of(t: &str) -> Vec<String> {
    // ([a-z0-9])([A-Z]) の間に空白を入れてから，空白・_・- で分ける
    let cs: Vec<char> = t.chars().collect();
    let mut spaced = String::new();
    for (i, c) in cs.iter().enumerate() {
        if i > 0 && c.is_ascii_uppercase() && (cs[i - 1].is_ascii_lowercase() || cs[i - 1].is_ascii_digit()) {
            spaced.push(' ');
        }
        spaced.push(*c);
    }
    spaced.split(|c: char| py_is_space(c) || c == '_' || c == '-').filter(|w| !w.is_empty()).map(String::from).collect()
}
b!(b_SnakeCase, v, {
    ok_str(words_of(text(v.raw(), "SnakeCase", "Str")?).iter().map(|w| w.to_lowercase()).collect::<Vec<_>>().join("_"))
});
b!(b_KebabCase, v, {
    ok_str(words_of(text(v.raw(), "KebabCase", "Str")?).iter().map(|w| w.to_lowercase()).collect::<Vec<_>>().join("-"))
});
b!(b_CamelCase, v, {
    let ws: Vec<String> = words_of(text(v.raw(), "CamelCase", "Str")?).iter().map(|w| w.to_lowercase()).collect();
    let mut out = String::new();
    for (i, w) in ws.iter().enumerate() {
        if i == 0 {
            out.push_str(w);
        } else {
            let mut cs = w.chars();
            if let Some(c) = cs.next() {
                out.extend(c.to_uppercase());
                out.push_str(cs.as_str());
            }
        }
    }
    ok_str(out)
});

b!(b_Distance, v, {
    let u = "(Str, Str)";
    let a = args(v, "Distance", u, 2, 2)?;
    let x: Vec<char> = text(a[0], "Distance", u)?.chars().collect();
    let y: Vec<char> = text(a[1], "Distance", u)?.chars().collect();
    if x.len() * y.len() > 4_000_000 {
        return fail("Distance inputs are too long");
    }
    let mut prev: Vec<usize> = (0..=y.len()).collect();
    for (i, ca) in x.iter().enumerate() {
        let mut row = vec![i + 1];
        for (j, cb) in y.iter().enumerate() {
            let v = (prev[j + 1] + 1).min(row[j] + 1).min(prev[j] + (ca != cb) as usize);
            row.push(v);
        }
        prev = row;
    }
    ok_num(*prev.last().unwrap() as f64)
});

b!(b_StartsWith, v, {
    let t = tup_n(v, 2).ok_or_else(|| Err { ty: "TypeError".into(), msg: "StartsWith requires (Str, Str)".into() })?;
    if !(is_str(t[0]) && is_str(t[1])) {
        return type_err("StartsWith requires (Str, Str)");
    }
    ok_bool(sref(t[0]).starts_with(sref(t[1])))
});
b!(b_EndsWith, v, {
    let t = tup_n(v, 2).ok_or_else(|| Err { ty: "TypeError".into(), msg: "EndsWith requires (Str, Str)".into() })?;
    if !(is_str(t[0]) && is_str(t[1])) {
        return type_err("EndsWith requires (Str, Str)");
    }
    ok_bool(sref(t[0]).ends_with(sref(t[1])))
});

b!(b_IndexOf, v, {
    let t = tup_n(v, 2).ok_or_else(|| Err { ty: "TypeError".into(), msg: "IndexOf requires (List, item) or (Str, Str)".into() })?;
    if is_list(t[0]) {
        return match items(t[0]).iter().position(|x| values_equal(*x, t[1])) {
            Some(i) => ok_num(i as f64),
            None => ok_null(),
        };
    }
    if is_str(t[0]) {
        if !is_str(t[1]) {
            return type_err("IndexOf on Str requires a Str to find");
        }
        let (h, n) = (sref(t[0]), sref(t[1]));
        return match h.find(n) {
            Some(b) => ok_num(h[..b].chars().count() as f64),
            None => ok_null(),
        };
    }
    type_err("IndexOf requires (List, item) or (Str, Str)")
});

b!(b_Prepend, v, {
    match tup_n(v, 2) {
        Some(t) if is_list(t[0]) => Ok(list_of(std::iter::once(&t[1]).chain(items(t[0]).iter()))),
        Some(_) => type_err("Prepend requires (List, item)"),
        None => type_err("Prepend requires (List, item)"),
    }
});

b!(b_Insert, v, {
    let t = match tup_n(v, 3) {
        Some(t) if is_list(t[0]) => t,
        _ => return type_err("Insert requires (List, index, item)"),
    };
    let xs = items(t[0]);
    let w = as_whole_int(t[1], "List indices must be whole Num values")?;
    let pos = if w < 0 { w + xs.len() as i64 + 1 } else { w };
    if pos < 0 || pos > xs.len() as i64 {
        return err("IndexError", format!("Index {w} out of bounds"));
    }
    let p = pos as usize;
    Ok(list_of(xs[..p].iter().chain(std::iter::once(&t[2])).chain(xs[p..].iter())))
});

fn first_last(v: &V, name: &str, last: bool) -> R {
    match v.tag() {
        Some(Tag::List | Tag::Tuple) => {
            let xs = v.items();
            if xs.is_empty() {
                return err("IndexError", format!("{name} requires a non-empty List or Str"));
            }
            Ok(sh(if last { xs[xs.len() - 1] } else { xs[0] }))
        }
        Some(Tag::Str) => {
            let s = v.s();
            let c = if last { s.chars().last() } else { s.chars().next() };
            match c {
                Some(c) => ok_str(c.to_string()),
                None => err("IndexError", format!("{name} requires a non-empty List or Str")),
            }
        }
        _ => type_err(format!("{name} requires List or Str")),
    }
}
b!(b_First, v, { first_last(v, "First", false) });
b!(b_Last, v, { first_last(v, "Last", true) });

b!(b_Repeat, v, {
    let t = tup_n(v, 2).ok_or_else(|| Err { ty: "TypeError".into(), msg: "Repeat requires (Str or List, count)".into() })?;
    let n = as_whole_int(t[1], "Repeat count must be a whole Num")?;
    if n < 0 {
        return rt_err("Repeat count must not be negative");
    }
    if is_str(t[0]) {
        return ok_str(sref(t[0]).repeat(n as usize));
    }
    if is_list(t[0]) {
        let xs = items(t[0]);
        return Ok(list_of((0..n).flat_map(|_| xs.iter())));
    }
    type_err("Repeat requires (Str or List, count)")
});

fn pad(v: &V, name: &str, at_start: bool) -> R {
    if let Some(t) = tup(v) {
        if t.len() == 2 || t.len() == 3 {
            let (s, w) = (t[0], t[1]);
            let fill = if t.len() == 3 { t[2] } else { NULL };
            let fill_ok = t.len() == 2 || is_str(fill);
            if is_str(s) && fill_ok {
                let size = as_whole_int(w, &format!("{name} width must be a whole Num"))?;
                let f = if t.len() == 3 { sref(fill) } else { " " };
                if f.chars().count() != 1 {
                    return type_err(format!("{name} fill must be one character"));
                }
                let padding = f.repeat((size - char_len(s) as i64).max(0) as usize);
                return ok_str(if at_start { padding + sref(s) } else { sref(s).to_string() + &padding });
            }
            if !is_str(s) {
                return type_err(format!("{name} requires Str; convert first: 'value >> Str >> {name}(…)'"));
            }
        }
    }
    type_err(format!("{name} requires (Str, width) or (Str, width, fill)"))
}
b!(b_PadStart, v, { pad(v, "PadStart", true) });
b!(b_PadEnd, v, { pad(v, "PadEnd", false) });

// ---- 正規表現 ----

fn compile_pattern(p: Raw, name: &str) -> Result<regex::Regex, Err> {
    if !is_str(p) {
        return type_err(format!("{name} pattern must be Str"));
    }
    let pat = sref(p);
    regex::Regex::new(pat).or_else(|e| {
        if let Some(msg) = python_regex_error(pat, &e.to_string()) {
            return rt_err(format!("Invalid regular expression for {name}: {msg}"));
        }
        let msg = e.to_string();
        let last = msg.lines().filter(|l| !l.trim().is_empty()).last().unwrap_or("").trim().trim_start_matches("error: ").to_string();
        rt_err(format!("Invalid regular expression for {name}: {last}"))
    })
}

/// よくある書きまちがいは，Python の re と同じメッセージにする
fn python_regex_error(pat: &str, msg: &str) -> Option<String> {
    let cs: Vec<char> = pat.chars().collect();
    if msg.contains("unclosed group") {
        let mut stack = vec![];
        let mut i = 0;
        while i < cs.len() {
            match cs[i] {
                '\\' => i += 1,
                '(' => stack.push(i),
                ')' => {
                    stack.pop();
                }
                _ => {}
            }
            i += 1;
        }
        return stack.last().map(|p| format!("missing ), unterminated subpattern at position {p}"));
    }
    if msg.contains("unopened group") {
        let mut depth = 0i32;
        for (i, c) in cs.iter().enumerate() {
            match c {
                '(' => depth += 1,
                ')' => {
                    depth -= 1;
                    if depth < 0 {
                        return Some(format!("unbalanced parenthesis at position {i}"));
                    }
                }
                _ => {}
            }
        }
    }
    if msg.contains("unclosed character class") {
        let p = cs.iter().position(|c| *c == '[').unwrap_or(0);
        return Some(format!("unterminated character set at position {p}"));
    }
    if msg.contains("repetition operator missing expression") {
        let p = cs.iter().position(|c| matches!(c, '*' | '+' | '?')).unwrap_or(0);
        return Some(format!("nothing to repeat at position {p}"));
    }
    None
}

b!(b_Match, v, {
    let t = tup_n(v, 2).ok_or_else(|| Err { ty: "TypeError".into(), msg: "Match requires (Str, pattern)".into() })?;
    if !is_str(t[0]) {
        return type_err("Match requires (Str, pattern)");
    }
    ok_bool(compile_pattern(t[1], "Match")?.is_match(sref(t[0])))
});

b!(b_FindAll, v, {
    let t = tup_n(v, 2).ok_or_else(|| Err { ty: "TypeError".into(), msg: "FindAll requires (Str, pattern)".into() })?;
    if !is_str(t[0]) {
        return type_err("FindAll requires (Str, pattern)");
    }
    let re = compile_pattern(t[1], "FindAll")?;
    Ok(list_owned(re.find_iter(sref(t[0])).map(|m| str_v(m.as_str()))))
});

b!(b_ReplaceAll, v, {
    let t = match tup_n(v, 3) {
        Some(t) => t,
        None => return type_err("ReplaceAll requires (Str, pattern, replacement)"),
    };
    if !(is_str(t[0]) && is_str(t[2])) {
        return type_err("ReplaceAll requires (Str, pattern, replacement)");
    }
    let re = compile_pattern(t[1], "ReplaceAll")?;
    let rep: Vec<char> = sref(t[2]).chars().collect();
    let groups = re.captures_len() - 1;
    let mut error = None;
    let out = re.replace_all(sref(t[0]), |caps: &regex::Captures| {
        let mut s = String::new();
        let mut i = 0;
        while i < rep.len() {
            if rep[i] == '$' && i + 1 < rep.len() && rep[i + 1] == '$' {
                s.push('$');
                i += 2;
            } else if rep[i] == '$' && i + 1 < rep.len() && rep[i + 1].is_ascii_digit() {
                let mut j = i + 1;
                while j < rep.len() && rep[j].is_ascii_digit() {
                    j += 1;
                }
                let n: usize = rep[i + 1..j].iter().collect::<String>().parse().unwrap_or(usize::MAX);
                if n > groups {
                    error.get_or_insert(n);
                } else {
                    s.push_str(caps.get(n).map(|m| m.as_str()).unwrap_or(""));
                }
                i = j;
            } else {
                s.push(rep[i]);
                i += 1;
            }
        }
        s
    });
    if let Some(n) = error {
        return err("IndexError", format!("ReplaceAll has no group ${n} in the pattern"));
    }
    ok_str(out.into_owned())
});

fn groups_of(re: &regex::Regex, caps: &regex::Captures) -> V {
    if re.captures_len() == 1 {
        return list_owned([str_v(caps.get(0).unwrap().as_str())]);
    }
    list_owned((1..re.captures_len()).map(|i| match caps.get(i) {
        Some(m) => str_v(m.as_str()),
        None => V(NULL),
    }))
}

b!(b_Capture, v, {
    let a = args(v, "Capture", "(Str, pattern)", 2, 2)?;
    let t = text(a[0], "Capture", "(Str, pattern)")?;
    let re = compile_pattern(a[1], "Capture")?;
    match re.captures(t) {
        Some(c) => Ok(groups_of(&re, &c)),
        None => ok_null(),
    }
});

b!(b_CaptureAll, v, {
    let a = args(v, "CaptureAll", "(Str, pattern)", 2, 2)?;
    let t = text(a[0], "CaptureAll", "(Str, pattern)")?;
    let re = compile_pattern(a[1], "CaptureAll")?;
    Ok(list_owned(re.captures_iter(t).map(|c| groups_of(&re, &c))))
});

// ---- 集まり ----

b!(b_Unique, v, {
    if is_seq(v.raw()) {
        return Ok(list_of(unique_of(v.items()).iter()));
    }
    type_err("Unique requires List")
});

b!(b_Flatten, v, {
    if is_seq(v.raw()) {
        let mut out = vec![];
        for x in v.items() {
            if is_seq(*x) {
                out.extend(items(*x).iter().copied());
            } else {
                out.push(*x);
            }
        }
        return Ok(list_of(out.iter()));
    }
    type_err("Flatten requires List")
});

b!(b_Enumerate, v, {
    if is_seq(v.raw()) {
        return Ok(list_owned(v.items().iter().enumerate().map(|(i, x)| list_owned([V(num(i as f64)), sh(*x)]))));
    }
    type_err("Enumerate requires List")
});

b!(b_FromEntries, v, {
    if !is_seq(v.raw()) {
        return type_err("FromEntries requires a List of [key, value] pairs");
    }
    let mut m: IndexMap<String, Raw> = IndexMap::new();
    for e in v.items() {
        if !(is_seq(*e) && items(*e).len() == 2) {
            for x in m.values() {
                dec(*x);
            }
            return type_err("FromEntries requires a List of [key, value] pairs");
        }
        let (k, x) = (items(*e)[0], items(*e)[1]);
        if !is_str(k) {
            for x in m.values() {
                dec(*x);
            }
            return type_err("FromEntries keys must be Str");
        }
        inc(x);
        if let Some(old) = m.insert(sref(k).to_string(), x) {
            dec(old);
        }
    }
    Ok(V(new_dict(m)))
});

b!(b_GetPath, v, {
    let t = match tup(v) {
        Some(t) if t.len() == 2 || t.len() == 3 => t,
        _ => return type_err("GetPath requires (target, path) or (target, path, default)"),
    };
    let default = if t.len() == 3 { t[2] } else { NULL };
    if !is_seq(t[1]) {
        return type_err("GetPath requires (target, path) where path is a List of keys and indices");
    }
    let mut node = t[0];
    for key in items(t[1]) {
        if is_dict(node) && is_str(*key) && dmap(node).contains_key(sref(*key)) {
            node = dmap(node)[sref(*key)];
        } else if is_seq(node) && is_num(*key) {
            let i = as_f64(*key);
            if i.fract() == 0.0 && i >= 0.0 && (i as usize) < items(node).len() {
                node = items(node)[i as usize];
            } else {
                return Ok(sh(default));
            }
        } else {
            return Ok(sh(default));
        }
    }
    Ok(sh(node))
});

fn count_arg(r: Raw, name: &str, usage: &str) -> Result<usize, Err> {
    let n = whole(r, name, usage)?;
    if n < 0 {
        return fail(format!("{name} count must not be negative"));
    }
    Ok(n as usize)
}

fn take_like(v: &V, name: &str, f: fn(usize, usize) -> (usize, usize)) -> R {
    let u = "(List or Str, n)";
    let a = args(v, name, u, 2, 2)?;
    let target = a[0];
    if !(is_seq(target) || is_str(target)) {
        return type_err(format!("{name} requires {u}"));
    }
    let n = count_arg(a[1], name, u)?;
    if is_str(target) {
        let cs: Vec<char> = sref(target).chars().collect();
        let (s, e) = f(cs.len(), n);
        return ok_str(cs[s..e].iter().collect::<String>());
    }
    let xs = items(target);
    let (s, e) = f(xs.len(), n);
    Ok(list_of(xs[s..e].iter()))
}
b!(b_Take, v, { take_like(v, "Take", |len, n| (0, n.min(len))) });
b!(b_Drop, v, { take_like(v, "Drop", |len, n| (n.min(len), len)) });
b!(b_TakeLast, v, { take_like(v, "TakeLast", |len, n| if n == 0 { (0, 0) } else { (len.saturating_sub(n), len) }) });

b!(b_Chunk, v, {
    let a = args(v, "Chunk", "(List, size)", 2, 2)?;
    let xs = seq(a[0], "Chunk", "(List, size)")?;
    let size = whole(a[1], "Chunk", "(List, size)")?;
    if size < 1 {
        return fail("Chunk size must be at least 1");
    }
    Ok(list_owned(xs.chunks(size as usize).map(|c| list_of(c.iter()))))
});

b!(b_Sliding, v, {
    let a = args(v, "Sliding", "(List, size)", 2, 2)?;
    let xs = seq(a[0], "Sliding", "(List, size)")?;
    let size = whole(a[1], "Sliding", "(List, size)")?;
    if size < 1 {
        return fail("Sliding size must be at least 1");
    }
    let size = size as usize;
    if xs.len() < size {
        return Ok(V(new_list(vec![])));
    }
    Ok(list_owned(xs.windows(size).map(|c| list_of(c.iter()))))
});

b!(b_Rotate, v, {
    let a = args(v, "Rotate", "(List, n)", 2, 2)?;
    let xs = seq(a[0], "Rotate", "(List, n)")?;
    let n = whole(a[1], "Rotate", "(List, n)")?;
    if xs.is_empty() {
        return Ok(V(new_list(vec![])));
    }
    let k = n.rem_euclid(xs.len() as i64) as usize;
    Ok(list_of(xs[k..].iter().chain(xs[..k].iter())))
});

b!(b_Compact, v, { Ok(list_of(seq(v.raw(), "Compact", "List")?.iter().filter(|x| **x != NULL))) });

fn two_lists<'a>(v: &'a V, name: &str) -> Result<(&'a [Raw], &'a [Raw]), Err> {
    let a = args(v, name, "(List, List)", 2, 2)?;
    Ok((seq(a[0], name, "(List, List)")?, seq(a[1], name, "(List, List)")?))
}
b!(b_Union, v, {
    let (a, b) = two_lists(v, "Union")?;
    let all: Vec<Raw> = a.iter().chain(b.iter()).copied().collect();
    Ok(list_of(unique_of(&all).iter()))
});
b!(b_Intersect, v, {
    let (a, b) = two_lists(v, "Intersect")?;
    Ok(list_of(unique_of(a).iter().filter(|x| b.iter().any(|y| values_equal(**x, *y)))))
});
b!(b_Difference, v, {
    let (a, b) = two_lists(v, "Difference")?;
    Ok(list_of(a.iter().filter(|x| !b.iter().any(|y| values_equal(**x, *y)))))
});

b!(b_Transpose, v, {
    let rows: Vec<&[Raw]> =
        seq(v.raw(), "Transpose", "List of Lists")?.iter().map(|r| seq(*r, "Transpose", "List of Lists")).collect::<Result<_, _>>()?;
    if rows.is_empty() {
        return Ok(V(new_list(vec![])));
    }
    if rows.iter().any(|r| r.len() != rows[0].len()) {
        return fail("Transpose requires Lists of the same length");
    }
    Ok(list_owned((0..rows[0].len()).map(|i| list_of(rows.iter().map(|r| &r[i])))))
});

b!(b_Cartesian, v, {
    let (a, b) = two_lists(v, "Cartesian")?;
    if a.len() * b.len() > MAX_ITEMS {
        return fail("Cartesian would create too many items");
    }
    Ok(list_owned(a.iter().flat_map(|x| b.iter().map(move |y| list_of([x, y])))))
});

fn comb(n: usize, k: usize) -> f64 {
    let mut r = 1.0f64;
    for i in 0..k {
        r = r * (n - i) as f64 / (i + 1) as f64;
    }
    r
}

b!(b_Combinations, v, {
    let a = args(v, "Combinations", "(List, k)", 2, 2)?;
    let xs = seq(a[0], "Combinations", "(List, k)")?;
    let k = count_arg(a[1], "Combinations", "(List, k)")?;
    if k > xs.len() {
        return Ok(V(new_list(vec![])));
    }
    if comb(xs.len(), k).round() > MAX_ITEMS as f64 {
        return fail("Combinations would create too many items");
    }
    let mut out = vec![];
    let mut idx: Vec<usize> = (0..k).collect();
    loop {
        out.push(list_of(idx.iter().map(|i| &xs[*i])));
        let mut i = k;
        loop {
            if i == 0 {
                return Ok(list_owned(out));
            }
            i -= 1;
            if idx[i] != i + xs.len() - k {
                break;
            }
            if i == 0 && idx[0] == xs.len() - k {
                return Ok(list_owned(out));
            }
        }
        idx[i] += 1;
        for j in i + 1..k {
            idx[j] = idx[j - 1] + 1;
        }
    }
});

b!(b_Tally, v, {
    let xs = seq(v.raw(), "Tally", "List of Str, Num, Bool or null")?;
    let mut m: IndexMap<String, f64> = IndexMap::new();
    for x in xs {
        if is_seq(*x) || is_dict(*x) {
            return type_err("Tally requires List of Str, Num, Bool or null");
        }
        *m.entry(format_value(*x, false)).or_insert(0.0) += 1.0;
    }
    Ok(V(new_dict(m.into_iter().map(|(k, c)| (k, num(c))).collect())))
});

b!(b_CountOf, v, {
    let a = args(v, "CountOf", "(List, item)", 2, 2)?;
    let xs = seq(a[0], "CountOf", "(List, item)")?;
    ok_num(xs.iter().filter(|x| values_equal(**x, a[1])).count() as f64)
});

b!(b_IsEmpty, v, {
    match v.tag() {
        Some(Tag::Special) if v.is_null() => ok_bool(true),
        Some(Tag::List | Tag::Tuple) => ok_bool(v.items().is_empty()),
        Some(Tag::Dict) => ok_bool(v.map().is_empty()),
        Some(Tag::Str) => ok_bool(v.s().is_empty()),
        _ => type_err("IsEmpty requires List, Dict, Str, or null"),
    }
});

fn str_keys(r: Raw, name: &str) -> Result<Vec<String>, Err> {
    let u = "(Dict, List of Str)";
    seq(r, name, u)?.iter().map(|k| text(*k, name, u).map(String::from)).collect()
}
b!(b_Pick, v, {
    let a = args(v, "Pick", "(Dict, List of Str)", 2, 2)?;
    if !is_dict(a[0]) {
        return type_err("Pick requires (Dict, List of Str)");
    }
    let keys = str_keys(a[1], "Pick")?;
    let m: IndexMap<String, Raw> = dmap(a[0])
        .iter()
        .filter(|(k, _)| keys.contains(k))
        .map(|(k, x)| {
            inc(*x);
            (k.clone(), *x)
        })
        .collect();
    Ok(V(new_dict(m)))
});
b!(b_Omit, v, {
    let a = args(v, "Omit", "(Dict, List of Str)", 2, 2)?;
    if !is_dict(a[0]) {
        return type_err("Omit requires (Dict, List of Str)");
    }
    let keys = str_keys(a[1], "Omit")?;
    let m: IndexMap<String, Raw> = dmap(a[0])
        .iter()
        .filter(|(k, _)| !keys.contains(k))
        .map(|(k, x)| {
            inc(*x);
            (k.clone(), *x)
        })
        .collect();
    Ok(V(new_dict(m)))
});

b!(b_Invert, v, {
    if !v.is_dict() {
        return type_err("Invert requires Dict");
    }
    let mut m: IndexMap<String, V> = IndexMap::new();
    for (k, x) in v.map() {
        if *x == NULL || is_seq(*x) || is_dict(*x) {
            return type_err("Invert requires a Dict whose values are Str, Num or Bool");
        }
        m.insert(format_value(*x, false), str_v(k.clone()));
    }
    Ok(dict_owned(m))
});

fn deep_merge(a: Raw, b: Raw) -> Raw {
    let mut m: IndexMap<String, Raw> = dmap(a)
        .iter()
        .map(|(k, x)| {
            inc(*x);
            (k.clone(), *x)
        })
        .collect();
    for (k, x) in dmap(b) {
        let merged = match m.get(k) {
            Some(old) if is_dict(*x) && is_dict(*old) => deep_merge(*old, *x),
            _ => {
                inc(*x);
                *x
            }
        };
        if let Some(old) = m.insert(k.clone(), merged) {
            dec(old);
        }
    }
    new_dict(m)
}
b!(b_DeepMerge, v, {
    let a = args(v, "DeepMerge", "(Dict, Dict)", 2, 2)?;
    if !(is_dict(a[0]) && is_dict(a[1])) {
        return type_err("DeepMerge requires (Dict, Dict)");
    }
    Ok(V(deep_merge(a[0], a[1])))
});

fn set_path(target: Raw, path: &[Raw], value: Raw) -> R {
    let key = path[0];
    let last = path.len() == 1;
    if is_dict(target) {
        if !is_str(key) {
            return type_err("SetPath keys for a Dict must be Str");
        }
        let k = sref(key);
        if !last && !dmap(target).contains_key(k) {
            return err("KeyError", format!("Key '{k}' is not found in dict"));
        }
        let newv = if last { sh(value) } else { set_path(dmap(target)[k], &path[1..], value)? };
        let mut m: IndexMap<String, Raw> = dmap(target)
            .iter()
            .map(|(k, x)| {
                inc(*x);
                (k.clone(), *x)
            })
            .collect();
        if let Some(old) = m.insert(k.to_string(), newv.into_raw()) {
            dec(old);
        }
        return Ok(V(new_dict(m)));
    }
    if is_seq(target) {
        let i = whole(key, "SetPath", "(target, path, value)")?;
        let xs = items(target);
        let pos = if i < 0 { i + xs.len() as i64 } else { i };
        if pos < 0 || pos >= xs.len() as i64 {
            return err("IndexError", format!("Index {i} out of bounds"));
        }
        let p = pos as usize;
        let newv = if last { sh(value) } else { set_path(xs[p], &path[1..], value)? };
        let mut out: Vec<Raw> = xs
            .iter()
            .map(|x| {
                inc(*x);
                *x
            })
            .collect();
        dec(out[p]);
        out[p] = newv.into_raw();
        return Ok(V(new_list(out)));
    }
    type_err("SetPath can only go inside Dict or List")
}
b!(b_SetPath, v, {
    let a = args(v, "SetPath", "(target, path, value)", 3, 3)?;
    let path = seq(a[1], "SetPath", "(target, path, value)")?;
    if path.is_empty() {
        return fail("SetPath requires a non-empty path");
    }
    set_path(a[0], path, a[2])
});

b!(b_Default, v, {
    let a = args(v, "Default", "(value, fallback)", 2, 2)?;
    Ok(sh(if a[0] == NULL { a[1] } else { a[0] }))
});
b!(b_Coalesce, v, {
    let xs: Vec<Raw> = if is_seq(v.raw()) { v.items().to_vec() } else { vec![v.raw()] };
    Ok(sh(xs.into_iter().find(|x| *x != NULL).unwrap_or(NULL)))
});
b!(b_IsNull, v, { ok_bool(v.is_null()) });
b!(b_Compare, v, {
    let a = args(v, "Compare", "(Num, Num) or (Str, Str)", 2, 2)?;
    let ord = if is_num(a[0]) && is_num(a[1]) {
        as_f64(a[0]).partial_cmp(&as_f64(a[1])).unwrap()
    } else if is_str(a[0]) && is_str(a[1]) {
        sref(a[0]).cmp(sref(a[1]))
    } else {
        return type_err("Compare requires (Num, Num) or (Str, Str)");
    };
    ok_num(match ord {
        std::cmp::Ordering::Less => -1.0,
        std::cmp::Ordering::Greater => 1.0,
        _ => 0.0,
    })
});

// ---- 日付（UTC） ----

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}
fn is_leap(y: i64) -> bool {
    y % 4 == 0 && (y % 100 != 0 || y % 400 == 0)
}
fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ => {
            if is_leap(y) {
                29
            } else {
                28
            }
        }
    }
}

struct Dt {
    year: i64,
    month: i64,
    day: i64,
    hour: i64,
    minute: i64,
    second: i64,
    weekday: i64,
}

fn to_dt(r: Raw, name: &str) -> Result<Dt, Err> {
    let ts = n_of(r, name, "a timestamp (Num)")?;
    // マイクロ秒に丸める（Python の fromtimestamp と同じく偶数丸め）
    let us = (ts * 1e6).round_ties_even();
    let secs = (us / 1e6).floor() as i64;
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    if !(1..=9999).contains(&y) {
        return fail(format!("{name} timestamp is out of range"));
    }
    Ok(Dt { year: y, month: m, day: d, hour: rem / 3600, minute: rem % 3600 / 60, second: rem % 60, weekday: (days + 4).rem_euclid(7) })
}

fn make_ts(p: [i64; 6], name: &str) -> R {
    let [y, mo, d, h, mi, s] = p;
    if !(1..=9999).contains(&y) || !(1..=12).contains(&mo) || d < 1 || d > days_in_month(y, mo) || !(0..24).contains(&h) || !(0..60).contains(&mi) || !(0..60).contains(&s) {
        return fail(format!("{name} received a date that does not exist"));
    }
    ok_num((days_from_civil(y, mo, d) * 86400 + h * 3600 + mi * 60 + s) as f64)
}

b!(b_Date, v, {
    let u = "(year, month, day) or (year, month, day, hour, minute, second)";
    let a = args(v, "Date", u, 3, 6)?;
    if a.len() == 4 || a.len() == 5 {
        return type_err(format!("Date requires {u}"));
    }
    let mut p = [0i64; 6];
    for (i, x) in a.iter().enumerate() {
        p[i] = whole(*x, "Date", "whole Nums")?;
    }
    make_ts(p, "Date")
});

b!(b_DateParts, v, {
    let dt = to_dt(v.raw(), "DateParts")?;
    let mut m = IndexMap::new();
    for (k, x) in [
        ("year", dt.year),
        ("month", dt.month),
        ("day", dt.day),
        ("hour", dt.hour),
        ("minute", dt.minute),
        ("second", dt.second),
        ("weekday", dt.weekday),
    ] {
        m.insert(k.to_string(), num(x as f64));
    }
    m.insert("timestamp".to_string(), num(v.f()));
    Ok(V(new_dict(m)))
});

b!(b_FormatDate, v, {
    let a = args(v, "FormatDate", "(timestamp, pattern)", 2, 2)?;
    let dt = to_dt(a[0], "FormatDate")?;
    let pat = text(a[1], "FormatDate", "(timestamp, pattern)")?;
    let mut out = String::new();
    let mut rest = pat;
    while !rest.is_empty() {
        let (tok, val) = if rest.starts_with("YYYY") {
            (4, format!("{:04}", dt.year))
        } else if rest.starts_with("YY") {
            (2, format!("{:02}", dt.year % 100))
        } else if rest.starts_with("MM") {
            (2, format!("{:02}", dt.month))
        } else if rest.starts_with("DD") {
            (2, format!("{:02}", dt.day))
        } else if rest.starts_with("HH") {
            (2, format!("{:02}", dt.hour))
        } else if rest.starts_with("mm") {
            (2, format!("{:02}", dt.minute))
        } else if rest.starts_with("ss") {
            (2, format!("{:02}", dt.second))
        } else {
            let c = rest.chars().next().unwrap();
            out.push(c);
            rest = &rest[c.len_utf8()..];
            continue;
        };
        out.push_str(&val);
        rest = &rest[tok..];
    }
    ok_str(out)
});

b!(b_ParseDate, v, {
    let t = text(v.raw(), "ParseDate", "Str like 2026-11-27 or 2026-11-27 12:30:00")?;
    let re = regex::Regex::new(r"^\s*(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*Z?\s*$").unwrap();
    let Some(c) = re.captures(t) else { return fail(format!("ParseDate cannot read '{t}'")) };
    let mut p = [0i64; 6];
    for i in 0..6 {
        p[i] = c.get(i + 1).map(|m| m.as_str().parse().unwrap_or(0)).unwrap_or(0);
    }
    make_ts(p, "ParseDate")
});

b!(b_AddDays, v, {
    let u = "(timestamp, days)";
    let a = args(v, "AddDays", u, 2, 2)?;
    ok_num(n_of(a[0], "AddDays", u)? + n_of(a[1], "AddDays", u)? * 86400.0)
});

b!(b_AddMonths, v, {
    let a = args(v, "AddMonths", "(timestamp, months)", 2, 2)?;
    let dt = to_dt(a[0], "AddMonths")?;
    let months = whole(a[1], "AddMonths", "(timestamp, months)")?;
    let index = dt.year * 12 + (dt.month - 1) + months;
    let (year, month) = (index.div_euclid(12), index.rem_euclid(12) + 1);
    if !(1..=9999).contains(&year) {
        return fail("AddMonths result is out of range");
    }
    let day = dt.day.min(days_in_month(year, month));
    make_ts([year, month, day, dt.hour, dt.minute, dt.second], "AddMonths")
});

b!(b_DiffDays, v, {
    let u = "(timestamp, timestamp)";
    let a = args(v, "DiffDays", u, 2, 2)?;
    ok_num((n_of(a[1], "DiffDays", u)? - n_of(a[0], "DiffDays", u)?) / 86400.0)
});
b!(b_Weekday, v, { ok_num(to_dt(v.raw(), "Weekday")?.weekday as f64) });
b!(b_DaysInMonth, v, {
    let u = "(year, month)";
    let a = args(v, "DaysInMonth", u, 2, 2)?;
    let (y, m) = (whole(a[0], "DaysInMonth", u)?, whole(a[1], "DaysInMonth", u)?);
    if !((1..=9999).contains(&y) && (1..=12).contains(&m)) {
        return fail("DaysInMonth requires a year from 1 to 9999 and a month from 1 to 12");
    }
    ok_num(days_in_month(y, m) as f64)
});
b!(b_IsLeapYear, v, { ok_bool(is_leap(whole(v.raw(), "IsLeapYear", "a whole Num")?)) });

// ---- 変換 ----

fn csv_field(s: &str) -> String {
    if s.contains(',') || s.contains('"') || s.contains('\n') || s.contains('\r') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

b!(b_ToCsv, v, {
    let rows = seq(v.raw(), "ToCsv", "List of Lists")?;
    let mut out = String::new();
    for r in rows {
        let cells = seq(*r, "ToCsv", "List of Lists")?;
        let line: Vec<String> = cells.iter().map(|c| csv_field(&format_value(*c, false))).collect();
        if cells.len() == 1 && line[0].is_empty() {
            out.push_str("\"\"");
        } else {
            out.push_str(&line.join(","));
        }
        out.push('\n');
    }
    ok_str(out.trim_end_matches('\n'))
});

b!(b_ParseCsv, v, {
    let t = text(v.raw(), "ParseCsv", "Str")?;
    let cs: Vec<char> = t.chars().collect();
    let mut rows: Vec<Vec<String>> = vec![];
    let mut row: Vec<String> = vec![];
    let mut field = String::new();
    let mut i = 0;
    let mut in_quotes = false;
    let mut row_started = false;
    while i < cs.len() {
        let c = cs[i];
        if in_quotes {
            if c == '"' {
                if i + 1 < cs.len() && cs[i + 1] == '"' {
                    field.push('"');
                    i += 1;
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(c);
            }
        } else if c == '"' && field.is_empty() {
            in_quotes = true;
            row_started = true;
        } else if c == ',' {
            row.push(std::mem::take(&mut field));
            row_started = true;
        } else if c == '\n' || c == '\r' {
            if row_started || !field.is_empty() {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
            }
            row_started = false;
            if c == '\r' && i + 1 < cs.len() && cs[i + 1] == '\n' {
                i += 1;
            }
        } else {
            field.push(c);
            row_started = true;
        }
        i += 1;
    }
    if in_quotes {
        return fail("ParseCsv cannot read the CSV: unexpected end of data");
    }
    if row_started || !field.is_empty() {
        row.push(field);
        rows.push(row);
    }
    Ok(list_owned(rows.into_iter().map(|r| list_owned(r.into_iter().map(str_v)))))
});

const B64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

b!(b_Base64Encode, v, {
    let bytes = text(v.raw(), "Base64Encode", "Str")?.as_bytes();
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
        for k in 0..4 {
            if k <= chunk.len() {
                out.push(B64[(n >> (18 - 6 * k) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    ok_str(out)
});

b!(b_Base64Decode, v, {
    let t = text(v.raw(), "Base64Decode", "Str")?;
    let bad = || fail("Base64Decode cannot read the text as Base64 of UTF-8");
    let bytes = t.as_bytes();
    if bytes.len() % 4 != 0 {
        return bad();
    }
    let mut out = vec![];
    for (ci, chunk) in bytes.chunks(4).enumerate() {
        let last = ci == bytes.len() / 4 - 1;
        let mut n = 0u32;
        let mut pad = 0;
        for (k, c) in chunk.iter().enumerate() {
            let d = if *c == b'=' {
                if !last || k < 2 {
                    return bad();
                }
                pad += 1;
                0
            } else {
                if pad > 0 {
                    return bad();
                }
                match B64.iter().position(|x| x == c) {
                    Some(p) => p as u32,
                    None => return bad(),
                }
            };
            n = n << 6 | d;
        }
        let bs = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
        out.extend_from_slice(&bs[..3 - pad]);
    }
    match String::from_utf8(out) {
        Ok(s) => ok_str(s),
        Err(_) => bad(),
    }
});

fn url_quote(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"_.-~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}
fn url_unquote(s: &str, plus: bool) -> String {
    let b = s.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() + 0 && i + 2 <= b.len() - 1 + 0 {
            if let Ok(x) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("zz"), 16) {
                out.push(x);
                i += 3;
                continue;
            }
        }
        out.push(if plus && b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}
b!(b_UrlEncode, v, { ok_str(url_quote(text(v.raw(), "UrlEncode", "Str")?)) });
b!(b_UrlDecode, v, { ok_str(url_unquote(text(v.raw(), "UrlDecode", "Str")?, false)) });
b!(b_EscapeHtml, v, {
    let t = text(v.raw(), "EscapeHtml", "Str")?;
    ok_str(t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#x27;"))
});
b!(b_QueryString, v, {
    if !v.is_dict() {
        return type_err("QueryString requires Dict");
    }
    let mut pairs = vec![];
    for (k, x) in v.map() {
        if is_seq(*x) || is_dict(*x) {
            return type_err("QueryString requires a Dict whose values are not List or Dict");
        }
        pairs.push(format!("{}={}", url_quote(k), url_quote(&format_value(*x, false))));
    }
    ok_str(pairs.join("&"))
});
b!(b_ParseQuery, v, {
    let t = text(v.raw(), "ParseQuery", "Str")?.trim_start_matches('?');
    let mut m: IndexMap<String, V> = IndexMap::new();
    for part in t.split('&') {
        if part.is_empty() {
            continue;
        }
        let (k, x) = part.split_once('=').unwrap_or((part, ""));
        m.insert(url_unquote(k, true), str_v(url_unquote(x, true)));
    }
    Ok(dict_owned(m))
});
b!(b_Basename, v, {
    let t = text(v.raw(), "Basename", "Str")?.trim_end_matches('/');
    ok_str(t.rsplit('/').next().unwrap_or(""))
});
b!(b_Dirname, v, {
    let t = text(v.raw(), "Dirname", "Str")?.trim_end_matches('/');
    ok_str(match t.rfind('/') {
        Some(i) => &t[..i],
        None => "",
    })
});
b!(b_Extension, v, {
    let t = text(v.raw(), "Extension", "Str")?.trim_end_matches('/');
    let name = t.rsplit('/').next().unwrap_or("");
    if name.trim_matches('.').contains('.') && !name.starts_with('.') {
        return ok_str(&name[name.rfind('.').unwrap()..]);
    }
    ok_str("")
});
b!(b_JoinPath, v, {
    let xs: Vec<Raw> = if is_seq(v.raw()) { v.items().to_vec() } else { vec![v.raw()] };
    let parts: Vec<&str> = xs.iter().map(|x| text(*x, "JoinPath", "List of Str")).collect::<Result<_, _>>()?;
    let joined = parts.iter().filter(|p| !p.is_empty()).copied().collect::<Vec<_>>().join("/");
    let mut out = String::new();
    for c in joined.chars() {
        if c == '/' && out.ends_with('/') {
            continue;
        }
        out.push(c);
    }
    ok_str(out)
});

// ---- SHA-256 ----

fn sha256(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
        0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
        0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
        0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
        0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
        0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let mut msg = data.to_vec();
    let bitlen = (data.len() as u64) * 8;
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bitlen.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let mut a = h;
        for i in 0..64 {
            let s1 = a[4].rotate_right(6) ^ a[4].rotate_right(11) ^ a[4].rotate_right(25);
            let ch = (a[4] & a[5]) ^ (!a[4] & a[6]);
            let t1 = a[7].wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a[0].rotate_right(2) ^ a[0].rotate_right(13) ^ a[0].rotate_right(22);
            let maj = (a[0] & a[1]) ^ (a[0] & a[2]) ^ (a[1] & a[2]);
            let t2 = s0.wrapping_add(maj);
            a = [t1.wrapping_add(t2), a[0], a[1], a[2], a[3].wrapping_add(t1), a[4], a[5], a[6]];
        }
        for i in 0..8 {
            h[i] = h[i].wrapping_add(a[i]);
        }
    }
    h.iter().map(|x| format!("{x:08x}")).collect()
}
b!(b_Sha256, v, { ok_str(sha256(text(v.raw(), "Sha256", "Str")?.as_bytes())) });

// ---- JSON ----

fn py_float_repr(x: f64) -> String {
    let sci = format!("{x:e}");
    let (mant, exp) = sci.split_once('e').unwrap();
    let exp: i32 = exp.parse().unwrap();
    if (-4..16).contains(&exp) {
        let s = format!("{x}");
        if s.contains('.') {
            s
        } else {
            format!("{s}.0")
        }
    } else {
        let sign = if exp < 0 { '-' } else { '+' };
        format!("{mant}e{sign}{:02}", exp.abs())
    }
}

pub(crate) fn to_json(v: Raw, out: &mut String) -> Result<(), Err> {
    match tag_of(v) {
        None => {
            let x = as_f64(v);
            if x == 0.0 {
                out.push('0');
            } else if x.fract() == 0.0 && x.abs() < 1e21 {
                out.push_str(&format!("{x:.0}"));
            } else {
                out.push_str(&py_float_repr(x));
            }
        }
        Some(Tag::Special) => out.push_str(if v == NULL {
            "null"
        } else if v == TRUE {
            "true"
        } else {
            "false"
        }),
        Some(Tag::Str) => json_quote(sref(v), out),
        Some(Tag::List | Tag::Tuple) => {
            out.push('[');
            for (i, x) in items(v).iter().enumerate() {
                if i > 0 {
                    out.push_str(", ");
                }
                to_json(*x, out)?;
            }
            out.push(']');
        }
        Some(Tag::Dict) => {
            out.push('{');
            for (i, (k, x)) in dmap(v).iter().enumerate() {
                if i > 0 {
                    out.push_str(", ");
                }
                json_quote(k, out);
                out.push_str(": ");
                to_json(*x, out)?;
            }
            out.push('}');
        }
        _ => return type_err(format!("Cannot convert {} to JSON", type_name(v))),
    }
    Ok(())
}

b!(b_ToJson, v, {
    let mut s = String::new();
    to_json(v.raw(), &mut s)?;
    ok_str(s)
});

pub(crate) struct JsonParser<'a> {
    pub(crate) s: &'a [u8],
    pub(crate) text: &'a str,
    pub(crate) i: usize,
}

impl JsonParser<'_> {
    fn err<T>(&self, what: &str) -> Result<T, Err> {
        let before = &self.text[..self.i.min(self.text.len())];
        let line = before.matches('\n').count() + 1;
        let col_start = before.rfind('\n').map(|p| p + 1).unwrap_or(0);
        let col = self.text[col_start..self.i.min(self.text.len())].chars().count() + 1;
        let ch = before.chars().count();
        rt_err(format!("FromJson failed: {what}: line {line} column {col} (char {ch})"))
    }
    pub(crate) fn ws(&mut self) {
        while self.i < self.s.len() && matches!(self.s[self.i], b' ' | b'\t' | b'\n' | b'\r') {
            self.i += 1;
        }
    }
    pub(crate) fn value(&mut self) -> R {
        self.ws();
        if self.i >= self.s.len() {
            return self.err("Expecting value");
        }
        match self.s[self.i] {
            b'{' => {
                self.i += 1;
                let mut m: IndexMap<String, V> = IndexMap::new();
                self.ws();
                if self.i < self.s.len() && self.s[self.i] == b'}' {
                    self.i += 1;
                    return Ok(dict_owned(m));
                }
                loop {
                    self.ws();
                    if self.i >= self.s.len() || self.s[self.i] != b'"' {
                        return self.err("Expecting property name enclosed in double quotes");
                    }
                    let k = self.string()?;
                    self.ws();
                    if self.i >= self.s.len() || self.s[self.i] != b':' {
                        return self.err("Expecting ':' delimiter");
                    }
                    self.i += 1;
                    let x = self.value()?;
                    m.insert(k, x);
                    self.ws();
                    match self.s.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b'}') => {
                            self.i += 1;
                            return Ok(dict_owned(m));
                        }
                        _ => return self.err("Expecting ',' delimiter"),
                    }
                }
            }
            b'[' => {
                self.i += 1;
                let mut xs = vec![];
                self.ws();
                if self.i < self.s.len() && self.s[self.i] == b']' {
                    self.i += 1;
                    return Ok(list_owned(xs));
                }
                loop {
                    xs.push(self.value()?);
                    self.ws();
                    match self.s.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b']') => {
                            self.i += 1;
                            return Ok(list_owned(xs));
                        }
                        _ => return self.err("Expecting ',' delimiter"),
                    }
                }
            }
            b'"' => Ok(str_v(self.string()?)),
            b't' if self.s[self.i..].starts_with(b"true") => {
                self.i += 4;
                ok_bool(true)
            }
            b'f' if self.s[self.i..].starts_with(b"false") => {
                self.i += 5;
                ok_bool(false)
            }
            b'n' if self.s[self.i..].starts_with(b"null") => {
                self.i += 4;
                ok_null()
            }
            b'-' | b'0'..=b'9' => {
                let start = self.i;
                if self.s[self.i] == b'-' {
                    self.i += 1;
                }
                let ds = self.i;
                while self.i < self.s.len() && self.s[self.i].is_ascii_digit() {
                    self.i += 1;
                }
                if self.i == ds {
                    self.i = start;
                    return self.err("Expecting value");
                }
                if self.i < self.s.len() && self.s[self.i] == b'.' && self.s.get(self.i + 1).is_some_and(|c| c.is_ascii_digit()) {
                    self.i += 1;
                    while self.i < self.s.len() && self.s[self.i].is_ascii_digit() {
                        self.i += 1;
                    }
                }
                if self.i < self.s.len() && (self.s[self.i] == b'e' || self.s[self.i] == b'E') {
                    let save = self.i;
                    self.i += 1;
                    if self.i < self.s.len() && (self.s[self.i] == b'+' || self.s[self.i] == b'-') {
                        self.i += 1;
                    }
                    let es = self.i;
                    while self.i < self.s.len() && self.s[self.i].is_ascii_digit() {
                        self.i += 1;
                    }
                    if self.i == es {
                        self.i = save;
                    }
                }
                let t = &self.text[start..self.i];
                ok_num(t.parse::<f64>().unwrap())
            }
            _ => self.err("Expecting value"),
        }
    }
    fn string(&mut self) -> Result<String, Err> {
        let start = self.i;
        self.i += 1;
        let mut out = String::new();
        loop {
            if self.i >= self.s.len() {
                self.i = start;
                return self.err("Unterminated string starting at");
            }
            let c = self.s[self.i];
            match c {
                b'"' => {
                    self.i += 1;
                    return Ok(out);
                }
                b'\\' => {
                    let e = self.s.get(self.i + 1).copied();
                    self.i += 2;
                    match e {
                        Some(b'"') => out.push('"'),
                        Some(b'\\') => out.push('\\'),
                        Some(b'/') => out.push('/'),
                        Some(b'b') => out.push('\u{8}'),
                        Some(b'f') => out.push('\u{c}'),
                        Some(b'n') => out.push('\n'),
                        Some(b'r') => out.push('\r'),
                        Some(b't') => out.push('\t'),
                        Some(b'u') => {
                            let hex = |p: &Self, at: usize| {
                                p.text.get(at..at + 4).and_then(|h| u32::from_str_radix(h, 16).ok())
                            };
                            let Some(mut cp) = hex(self, self.i) else {
                                self.i -= 2;
                                return self.err("Invalid \\uXXXX escape");
                            };
                            self.i += 4;
                            if (0xD800..0xDC00).contains(&cp) && self.s[self.i..].starts_with(b"\\u") {
                                if let Some(lo) = hex(self, self.i + 2) {
                                    if (0xDC00..0xE000).contains(&lo) {
                                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                                        self.i += 6;
                                    }
                                }
                            }
                            out.push(char::from_u32(cp).unwrap_or('\u{FFFD}'));
                        }
                        _ => {
                            self.i -= 2;
                            return self.err("Invalid \\escape");
                        }
                    }
                }
                c if c < 0x20 => return self.err("Invalid control character at"),
                _ => {
                    let ch = self.text[self.i..].chars().next().unwrap();
                    out.push(ch);
                    self.i += ch.len_utf8();
                }
            }
        }
    }
}

b!(b_FromJson, v, {
    if !v.is_str() {
        return type_err("FromJson requires Str");
    }
    let mut p = JsonParser { s: v.s().as_bytes(), text: v.s(), i: 0 };
    let x = p.value()?;
    p.ws();
    if p.i < p.s.len() {
        return p.err("Extra data");
    }
    Ok(x)
});

// ---- テスト ----

fn show_value(v: Raw) -> String {
    let t = format_value(v, true);
    if t.chars().count() > 200 {
        t.chars().take(197).collect::<String>() + "..."
    } else {
        t
    }
}

fn difference_hint(expected: Raw, actual: Raw) -> Option<String> {
    let (et, at) = (type_name(expected), type_name(actual));
    if et != at {
        let mut hint = crate::host::tr(format!("型がちがいます（期待した型: {et}、実際の型: {at}）。"), format!("The types differ (expected type: {et}, actual type: {at}). "));
        let pair = [et, at];
        if pair.contains(&"Num") && pair.contains(&"Str") {
            hint.push_str(&crate::host::tr("数と文字列は、見た目が同じでも別の値です。Num や Str で型をそろえてから比べましょう。", "A number and a string are different values even when they look the same. Convert with Num or Str before comparing."));
        } else if pair.contains(&"List") && pair.contains(&"Tuple") {
            hint.push_str(&crate::host::tr("値リスト (…) と List […] は別の値です。List で List に変換できます。", "A value list (…) and a List […] are different values. Convert with List."));
        }
        return Some(hint);
    }
    match et {
        "Num" => {
            let (e, a) = (as_f64(expected), as_f64(actual));
            if (e - a).abs() <= 1e-9 * 1f64.max(e.abs()).max(a.abs()) {
                return Some(crate::host::tr("小数の計算では、ごく小さな誤差が出ることがあります。Round で桁をそろえてから比べましょう（例: @ >> Round(2)）。", "Decimal arithmetic can leave a tiny error. Round both values before comparing (for example @ >> Round(2))."));
            }
            None
        }
        "Str" => {
            let (e, a) = (sref(expected), sref(actual));
            if e.trim_matches(py_is_space) == a.trim_matches(py_is_space) {
                return Some(crate::host::tr("前やうしろの空白や改行がちがいます。Trim で取り除けます。", "Leading or trailing spaces or newlines differ. Trim removes them."));
            }
            if e.to_lowercase() == a.to_lowercase() {
                return Some(crate::host::tr("大文字と小文字がちがいます。", "Upper and lower case differ."));
            }
            None
        }
        "List" | "Tuple" => {
            let (e, a) = (items(expected), items(actual));
            if e.len() != a.len() {
                return Some(crate::host::tr(format!("要素の数がちがいます（期待: {} 個、実際: {} 個）。", e.len(), a.len()), format!("The number of items differs (expected: {}, actual: {}).", e.len(), a.len())));
            }
            for (i, (w, g)) in e.iter().zip(a.iter()).enumerate() {
                if !values_equal(*w, *g) {
                    return Some(crate::host::tr(format!("添字 {i} の要素がちがいます（期待: {}、実際: {}）。", show_value(*w), show_value(*g)), format!("The item at index {i} differs (expected: {}, actual: {}).", show_value(*w), show_value(*g))));
                }
            }
            None
        }
        "Dict" => {
            let (e, a) = (dmap(expected), dmap(actual));
            let missing: Vec<String> = e.keys().filter(|k| !a.contains_key(*k)).map(|k| format!("\"{k}\"")).collect();
            if !missing.is_empty() {
                return Some(crate::host::tr(format!("キー {} がありません。", missing.join("、")), format!("Missing key {}.", missing.join(", "))));
            }
            let extra: Vec<String> = a.keys().filter(|k| !e.contains_key(*k)).map(|k| format!("\"{k}\"")).collect();
            if !extra.is_empty() {
                return Some(crate::host::tr(format!("期待していないキー {} があります。", extra.join("、")), format!("Unexpected key {}.", extra.join(", "))));
            }
            for (k, w) in e {
                if !values_equal(*w, a[k]) {
                    return Some(crate::host::tr(format!("キー \"{k}\" の値がちがいます（期待: {}、実際: {}）。", show_value(*w), show_value(a[k])), format!("The value of key \"{k}\" differs (expected: {}, actual: {}).", show_value(*w), show_value(a[k]))));
                }
            }
            None
        }
        _ => None,
    }
}

b!(b_Expect, v, {
    let t = match tup(v) {
        Some(t) if t.len() == 2 || t.len() == 3 => t,
        _ => return type_err("Expect requires (actual, expected) or (actual, expected, message)"),
    };
    let (actual, expected) = (t[0], t[1]);
    let note = if t.len() == 3 { Some(t[2]) } else { None };
    if let Some(n) = note {
        if n != NULL && !is_str(n) {
            return type_err("Expect message must be Str");
        }
    }
    if values_equal(actual, expected) {
        return Ok(sh(actual));
    }
    let mut lines = vec![];
    if let Some(n) = note {
        if is_str(n) && !sref(n).is_empty() {
            lines.push(sref(n).to_string());
        }
    }
    lines.push(crate::host::tr("期待した値と、実際の値がちがいます。", "The actual value is not the expected value."));
    lines.push(crate::host::tr(format!("  期待した値: {}", show_value(expected)), format!("  expected: {}", show_value(expected))));
    lines.push(crate::host::tr(format!("  実際の値:   {}", show_value(actual)), format!("  actual:   {}", show_value(actual))));
    if let Some(h) = difference_hint(expected, actual) {
        lines.push(crate::host::tr(format!("  ヒント: {h}"), format!("  hint: {h}")));
    }
    err("AssertionError", lines.join("\n"))
});

b!(b_Assert, v, {
    let (cond, note) = if v.is_tuple() {
        let t = v.items();
        if t.len() != 2 {
            return type_err("Assert requires a Bool, or (condition, message)");
        }
        if !is_str(t[1]) {
            return type_err("Assert message must be Str");
        }
        (t[0], Some(sref(t[1])))
    } else {
        (v.raw(), None)
    };
    if !is_bool(cond) {
        return type_err(format!(
            "Assert requires Bool, got {}; compare values (==, <, in …) before Assert",
            type_name(cond)
        ));
    }
    if cond == TRUE {
        return ok_bool(true);
    }
    err(
        "AssertionError",
        match note {
            Some(n) if !n.is_empty() => n.to_string(),
            _ => crate::host::tr("条件が true になりませんでした（false でした）。", "The condition was not true (it was false)."),
        },
    )
});

/// ExpectError のエラーにならなかったとき（コード生成から呼ぶ）。result は借りて見る
#[no_mangle]
pub extern "C" fn rt_expect_error_none(result: Raw, wanted: Raw) -> Raw {
    let mut lines = vec![crate::host::tr("エラーになるはずでしたが、エラーになりませんでした。", "Expected an error, but there was none.")];
    if is_str(wanted) && !sref(wanted).is_empty() {
        lines.push(crate::host::tr(format!("  期待したエラー: {}", sref(wanted)), format!("  expected error: {}", sref(wanted))));
    }
    lines.push(crate::host::tr(format!("  実際の結果:     {}", show_value(result)), format!("  actual result:  {}", show_value(result))));
    raise(Err { ty: "AssertionError".into(), msg: lines.join("\n") })
}

/// ExpectError: err は Catch と同じ Dict（借りて見る）。分類がちがえば AssertionError
#[no_mangle]
pub extern "C" fn rt_expect_error_check(errd: Raw, wanted: Raw) -> Raw {
    if is_str(wanted) && !sref(wanted).is_empty() {
        let m = dmap(errd);
        let ty = sref(m["type"]);
        if ty != sref(wanted) {
            return raise(Err {
                ty: "AssertionError".into(),
                msg: crate::host::tr(
                    format!(
                        "エラーにはなりましたが、エラーの分類がちがいます。\n  期待したエラー: {}\n  実際のエラー:   {}: {}",
                        sref(wanted),
                        ty,
                        sref(m["message"])
                    ),
                    format!(
                        "It raised an error, but of a different type.\n  expected error: {}\n  actual error:   {}: {}",
                        sref(wanted),
                        ty,
                        sref(m["message"])
                    ),
                ),
            });
        }
    }
    inc(errd);
    errd
}
