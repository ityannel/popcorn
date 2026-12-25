//! 標準処理（popcorn_lang/pop_builtins.py と pop_stdlib.py）。
//!
//! どれも `b_<名前>(値) -> 値`。補助引数があるときは，値は `(左の値, 引数, ...)` の Tuple。
//! 受け取った値の持ち主になり，返す値の持ち主は呼んだ側（lib.rs の決まり）。

use indexmap::IndexMap;

use crate::err::*;
use crate::format::*;
use crate::io::write_out;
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

// ---- 小さな道具 ----

/// Tuple なら中身
pub fn tup(v: &V) -> Option<&[Raw]> {
    if v.is_tuple() {
        Some(v.items())
    } else {
        None
    }
}

/// ちょうど n 個の Tuple なら中身
pub fn tup_n(v: &V, n: usize) -> Option<&[Raw]> {
    tup(v).filter(|t| t.len() == n)
}

pub fn is_str(r: Raw) -> bool {
    tag_of(r) == Some(Tag::Str)
}
pub fn is_list(r: Raw) -> bool {
    tag_of(r) == Some(Tag::List)
}
pub fn is_tuple(r: Raw) -> bool {
    tag_of(r) == Some(Tag::Tuple)
}
pub fn is_seq(r: Raw) -> bool {
    matches!(tag_of(r), Some(Tag::List | Tag::Tuple))
}
pub fn is_dict(r: Raw) -> bool {
    tag_of(r) == Some(Tag::Dict)
}
pub fn is_bool(r: Raw) -> bool {
    r == TRUE || r == FALSE
}
pub fn sref<'a>(r: Raw) -> &'a str {
    &str_obj(r).s
}
pub fn items<'a>(r: Raw) -> &'a [Raw] {
    &list_obj(r).items
}
pub fn dmap<'a>(r: Raw) -> &'a IndexMap<String, Raw> {
    &dict_obj(r).map
}
/// 借りた値の，新しい持ち主
pub fn sh(r: Raw) -> V {
    V::share(r)
}
pub fn ok_str(s: impl Into<String>) -> R {
    Ok(V(new_str(s.into())))
}
pub fn ok_num(x: f64) -> R {
    check_num(x)
}
pub fn ok_bool(b: bool) -> R {
    Ok(V(boolean(b)))
}
pub fn ok_null() -> R {
    Ok(V(NULL))
}
/// 借りた値の並びから List を作る
pub fn list_of<'a>(it: impl IntoIterator<Item = &'a Raw>) -> V {
    V(new_list(
        it.into_iter()
            .map(|x| {
                inc(*x);
                *x
            })
            .collect(),
    ))
}
/// 持ち主ごとの値の並びから List を作る
pub fn list_owned(it: impl IntoIterator<Item = V>) -> V {
    V(new_list(it.into_iter().map(V::into_raw).collect()))
}
pub fn dict_owned(map: IndexMap<String, V>) -> V {
    V(new_dict(map.into_iter().map(|(k, v)| (k, v.into_raw())).collect()))
}
pub fn str_v(s: impl Into<String>) -> V {
    V(new_str(s.into()))
}
pub fn char_len(r: Raw) -> usize {
    str_obj(r).chars as usize
}
/// 数か（Bool は含まない）
pub fn num_of(r: Raw) -> Option<f64> {
    if is_num(r) {
        Some(as_f64(r))
    } else {
        None
    }
}
/// `_items_of`: 値リストなら List と同じに扱う
fn items_of(v: &V) -> Option<&[Raw]> {
    if v.is_list() || v.is_tuple() {
        Some(v.items())
    } else {
        None
    }
}
fn all_num(xs: &[Raw]) -> bool {
    xs.iter().all(|x| is_num(*x))
}
fn all_str(xs: &[Raw]) -> bool {
    xs.iter().all(|x| is_str(*x))
}
pub fn shown_key(r: Raw) -> String {
    if is_str(r) {
        sref(r).to_string()
    } else {
        format_value(r, true)
    }
}
/// 負の添字はうしろから。範囲の外なら None
fn norm_index(i: i64, len: usize) -> Option<usize> {
    let pos = if i < 0 { i + len as i64 } else { i };
    if pos < 0 || pos >= len as i64 {
        None
    } else {
        Some(pos as usize)
    }
}
fn index_err<T>(i: i64) -> Result<T, Err> {
    err("IndexError", format!("Index {i} out of bounds"))
}
pub fn chars_of(s: &str) -> Vec<char> {
    s.chars().collect()
}

// ---- 10 進の丸め（Python の Decimal(repr(x)).quantize と同じ） ----

#[derive(Clone, Copy, PartialEq)]
pub enum Rounding {
    HalfUp,
    Floor,
    Ceiling,
}

/// x を 10^-digits の桁に丸めた値を，(負か, 整数の数字列 K) で返す。値は K × 10^-digits
fn quantize(x: f64, digits: i64, mode: Rounding) -> (bool, String) {
    let neg = x.is_sign_negative();
    if x == 0.0 {
        return (neg, "0".into());
    }
    let sci = format!("{:e}", x.abs());
    let (mant, exp) = sci.split_once('e').unwrap();
    let m: String = mant.chars().filter(|c| *c != '.').collect();
    let exp: i64 = exp.parse().unwrap();
    // 最後の桁の位
    let p = exp - (m.len() as i64 - 1);
    let t = -digits;
    if p >= t {
        let mut k = m.clone();
        k.push_str(&"0".repeat((p - t) as usize));
        return (neg, k);
    }
    let drop = (t - p) as usize;
    let padded = if m.len() <= drop { format!("{}{}", "0".repeat(drop + 1 - m.len()), m) } else { m };
    let (kept, dropped) = padded.split_at(padded.len() - drop);
    let nonzero = dropped.bytes().any(|b| b != b'0');
    let up = match mode {
        Rounding::HalfUp => dropped.as_bytes()[0] >= b'5',
        Rounding::Floor => neg && nonzero,
        Rounding::Ceiling => !neg && nonzero,
    };
    let mut k: Vec<u8> = kept.bytes().collect();
    if up {
        let mut i = k.len();
        loop {
            if i == 0 {
                k.insert(0, b'1');
                break;
            }
            i -= 1;
            if k[i] == b'9' {
                k[i] = b'0';
            } else {
                k[i] += 1;
                break;
            }
        }
    }
    let s = String::from_utf8(k).unwrap();
    let s = s.trim_start_matches('0');
    (neg, if s.is_empty() { "0".into() } else { s.to_string() })
}

/// `x >> Fixed(digits)` の文字列
pub fn fixed(x: f64, digits: i64) -> Result<String, Err> {
    if !(0..=100).contains(&digits) {
        return type_err("Fixed digits must be a whole number from 0 to 100");
    }
    let (neg, k) = quantize(x, digits, Rounding::HalfUp);
    let d = digits as usize;
    let mut body = if d == 0 {
        k.clone()
    } else {
        let padded = if k.len() <= d { format!("{}{}", "0".repeat(d + 1 - k.len()), k) } else { k.clone() };
        let (a, b) = padded.split_at(padded.len() - d);
        format!("{a}.{b}")
    };
    let zero = k == "0";
    if neg && !zero {
        body.insert(0, '-');
    }
    Ok(body)
}

const MAX_ROUND_DIGITS: i64 = 308;

fn round_to_digits(v: &V, name: &str, mode: Rounding) -> R {
    let (x, digits) = if let Some([a, b]) = tup_n(v, 2).map(|t| [t[0], t[1]]) {
        match (num_of(a), num_of(b)) {
            (Some(x), Some(d)) => {
                if d.fract() != 0.0 {
                    return type_err(format!("{name} digits must be a whole number (Num)"));
                }
                (x, d as i64)
            }
            _ => return type_err(format!("{name} requires Num or (Num, digits)")),
        }
    } else if v.is_num() {
        (v.f(), 0)
    } else {
        return type_err(format!("{name} requires Num or (Num, digits)"));
    };
    if digits > MAX_ROUND_DIGITS {
        return ok_num(x);
    }
    let digits = digits.max(-MAX_ROUND_DIGITS);
    let (neg, k) = quantize(x, digits, mode);
    let text = format!("{}{}e{}", if neg { "-" } else { "" }, k, -digits);
    ok_num(text.parse::<f64>().unwrap())
}

// ---- 型 ----

b!(b_Type, v, { ok_str(type_name(v.raw())) });

b!(b_Num, v, {
    if v.is_num() {
        return ok_num(v.f());
    }
    if v.is_str() && is_decimal_literal(v.s()) {
        return ok_num(v.s().parse::<f64>().unwrap_or(f64::NAN));
    }
    let shown = shown_key(v.raw());
    type_err(format!("Cannot cast '{shown}' ({}) to Num", type_name(v.raw())))
});

/// `[+-]?(?:\d+(?:\.\d*)?|\.\d+)`（\d は Unicode の数字。Python の float も受け付ける）
fn is_decimal_literal(s: &str) -> bool {
    let b: Vec<char> = s.chars().collect();
    let mut i = 0;
    if i < b.len() && (b[i] == '+' || b[i] == '-') {
        i += 1;
    }
    let digit = |c: char| c.is_ascii_digit();
    let start = i;
    while i < b.len() && digit(b[i]) {
        i += 1;
    }
    let int_digits = i - start;
    if i < b.len() && b[i] == '.' {
        i += 1;
        let fs = i;
        while i < b.len() && digit(b[i]) {
            i += 1;
        }
        if int_digits == 0 && i == fs {
            return false;
        }
    } else if int_digits == 0 {
        return false;
    }
    i == b.len()
}

b!(b_Str, v, { ok_str(format_value(v.raw(), false)) });

b!(b_List, v, {
    if v.is_list() {
        return Ok(v.clone());
    }
    if v.is_tuple() {
        return Ok(list_of(v.items()));
    }
    type_err(format!("Expected List or Tuple, got {}", type_name(v.raw())))
});

b!(b_Dict, v, {
    if v.is_dict() {
        return Ok(v.clone());
    }
    type_err(format!("Expected Dict, got {}", type_name(v.raw())))
});

b!(b_Bool, v, {
    if v.is_bool() {
        return Ok(v.clone());
    }
    if v.is_num() {
        if v.f() == 1.0 {
            return ok_bool(true);
        }
        if v.f() == 0.0 {
            return ok_bool(false);
        }
    }
    type_err("Bool accepts only true, false, 1, or 0")
});

// ---- 数 ----

b!(b_Add, v, {
    if let Some(t) = tup_n(v, 2) {
        let (a, b) = (sh(t[0]), sh(t[1]));
        if (a.is_num() && b.is_num()) || (a.is_str() && b.is_str()) || (a.is_list() && b.is_list()) {
            return arith("+", &a, &b);
        }
    }
    type_err("Add requires (left, right) of Num values, Str values, or List values")
});

fn sum_of(xs: &[Raw]) -> Result<f64, Err> {
    let mut total = 0.0;
    for x in xs {
        total = check_num(total + as_f64(*x))?.f();
    }
    Ok(total)
}

b!(b_Sum, v, {
    match items_of(v) {
        Some(xs) if all_num(xs) => ok_num(sum_of(xs)?),
        _ => type_err("Sum requires a List of Num values"),
    }
});

b!(b_Average, v, {
    let xs = match items_of(v) {
        Some(xs) if all_num(xs) => xs,
        _ => return type_err("Average requires a List of Num values"),
    };
    if xs.is_empty() {
        return rt_err("Average requires a non-empty List");
    }
    ok_num(sum_of(xs)? / xs.len() as f64)
});

fn max_min(v: &V, name: &str, want_max: bool) -> R {
    let xs = match items_of(v) {
        Some(xs) => xs,
        None => return type_err(format!("{name} requires a List of Num or Str values")),
    };
    if xs.is_empty() {
        return rt_err(format!("{name} requires a non-empty List"));
    }
    if all_num(xs) {
        let mut best = as_f64(xs[0]);
        for x in &xs[1..] {
            let y = as_f64(*x);
            if (want_max && y > best) || (!want_max && y < best) {
                best = y;
            }
        }
        return ok_num(best);
    }
    if all_str(xs) {
        let mut best = xs[0];
        for x in &xs[1..] {
            let (a, b) = (sref(*x), sref(best));
            if (want_max && a > b) || (!want_max && a < b) {
                best = *x;
            }
        }
        return Ok(sh(best));
    }
    type_err(format!("{name} requires a List of Num or Str values"))
}

b!(b_Max, v, { max_min(v, "Max", true) });
b!(b_Min, v, { max_min(v, "Min", false) });
b!(b_Round, v, { round_to_digits(v, "Round", Rounding::HalfUp) });
b!(b_Floor, v, { round_to_digits(v, "Floor", Rounding::Floor) });
b!(b_Ceil, v, { round_to_digits(v, "Ceil", Rounding::Ceiling) });

b!(b_Abs, v, {
    if v.is_num() {
        return ok_num(v.f().abs());
    }
    type_err("Abs requires Num")
});

b!(b_Range, v, {
    if let Some(t) = tup_n(v, 2) {
        let start = as_whole_int(t[0], "Range requires two whole Num values")?;
        let end = as_whole_int(t[1], "Range requires two whole Num values")?;
        if start > end {
            return Ok(V(new_list(Vec::new())));
        }
        return Ok(V(new_list((start..=end).map(|x| num(x as f64)).collect())));
    }
    type_err("Range requires (start, end) of two whole Num values")
});

// ---- 文字列 ----

b!(b_Uppercase, v, {
    if v.is_str() {
        return ok_str(v.s().to_uppercase());
    }
    type_err("Uppercase requires Str")
});

b!(b_Lowercase, v, {
    if v.is_str() {
        return ok_str(v.s().to_lowercase());
    }
    type_err("Lowercase requires Str")
});

b!(b_Split, v, {
    if let Some(t) = tup_n(v, 2) {
        if is_str(t[0]) && is_str(t[1]) {
            let (text, d) = (sref(t[0]), sref(t[1]));
            if d.is_empty() {
                return Ok(list_owned(text.chars().map(|c| str_v(c.to_string()))));
            }
            return Ok(list_owned(text.split(d).map(str_v)));
        }
    }
    type_err("Split requires (Str, Str)")
});

b!(b_Replace, v, {
    if let Some(t) = tup_n(v, 3) {
        if is_str(t[0]) && is_str(t[1]) && is_str(t[2]) {
            return ok_str(sref(t[0]).replace(sref(t[1]), sref(t[2])));
        }
    }
    type_err("Replace requires (Str, Str, Str)")
});

b!(b_Join, v, {
    if let Some(t) = tup_n(v, 2) {
        if is_list(t[0]) && is_str(t[1]) {
            let parts: Vec<String> = items(t[0]).iter().map(|x| format_value(*x, false)).collect();
            return ok_str(parts.join(sref(t[1])));
        }
    }
    type_err("Join requires (List, Str)")
});

b!(b_Fixed, v, {
    let t = match tup_n(v, 2) {
        Some(t) if is_num(t[0]) && is_num(t[1]) => t,
        _ => return type_err("Fixed requires (Num, digits): 'x >> Fixed(2)'"),
    };
    let d = as_f64(t[1]);
    if d.fract() != 0.0 || !(0.0..=100.0).contains(&d) {
        return type_err("Fixed digits must be a whole number from 0 to 100");
    }
    ok_str(fixed(as_f64(t[0]), d as i64)?)
});

b!(b_Format, v, {
    let t = match tup(v) {
        Some(t) if t.len() >= 2 && is_str(t[0]) => t,
        _ => return type_err("Format requires (template, value, ...)"),
    };
    let values: Vec<String> = t[1..].iter().map(|x| format_value(*x, false)).collect();
    let tpl: Vec<char> = sref(t[0]).chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < tpl.len() {
        let c = tpl[i];
        if c == '{' && i + 1 < tpl.len() && tpl[i + 1] == '{' {
            out.push('{');
            i += 2;
        } else if c == '}' && i + 1 < tpl.len() && tpl[i + 1] == '}' {
            out.push('}');
            i += 2;
        } else if c == '{' {
            let mut j = i + 1;
            while j < tpl.len() && tpl[j].is_ascii_digit() {
                j += 1;
            }
            if j > i + 1 && j < tpl.len() && tpl[j] == '}' {
                let digits: String = tpl[i + 1..j].iter().collect();
                let index: usize = digits.parse().unwrap_or(usize::MAX);
                if index >= values.len() {
                    return err(
                        "IndexError",
                        format!("Format has no value for {{{digits}}} ({} value(s) given)", values.len()),
                    );
                }
                out.push_str(&values[index]);
                i = j + 1;
            } else {
                out.push(c);
                i += 1;
            }
        } else {
            out.push(c);
            i += 1;
        }
    }
    ok_str(out)
});

// ---- 集まり ----

b!(b_Length, v, {
    match v.tag() {
        Some(Tag::List | Tag::Tuple) => ok_num(v.items().len() as f64),
        Some(Tag::Dict) => ok_num(v.map().len() as f64),
        Some(Tag::Str) => ok_num(char_len(v.raw()) as f64),
        _ => type_err(format!("Cannot get length of {}", type_name(v.raw()))),
    }
});

b!(b_Reverse, v, {
    if v.is_list() {
        return Ok(list_of(v.items().iter().rev()));
    }
    if v.is_str() {
        return ok_str(v.s().chars().rev().collect::<String>());
    }
    type_err("Reverse requires List or Str")
});

b!(b_Get, v, {
    let t = match tup(v) {
        Some(t) if t.len() == 2 || t.len() == 3 => t,
        _ => return type_err("Get requires (target, key) or (target, key, default)"),
    };
    let (target, key) = (t[0], t[1]);
    let default = t.get(2).copied();
    if is_seq(target) {
        let i = as_whole_int(key, "List indices must be whole Num values")?;
        let xs = items(target);
        return match norm_index(i, xs.len()) {
            Some(p) => Ok(sh(xs[p])),
            None => match default {
                Some(d) => Ok(sh(d)),
                None => index_err(i),
            },
        };
    }
    if is_dict(target) {
        if !is_str(key) {
            return type_err("Dict keys must be Str");
        }
        return match dmap(target).get(sref(key)) {
            Some(x) => Ok(sh(*x)),
            None => match default {
                Some(d) => Ok(sh(d)),
                None => err("KeyError", format!("Key '{}' not found in dict", sref(key))),
            },
        };
    }
    if is_str(target) {
        let i = as_whole_int(key, "Str indices must be whole Num values")?;
        let cs = chars_of(sref(target));
        return match norm_index(i, cs.len()) {
            Some(p) => ok_str(cs[p].to_string()),
            None => match default {
                Some(d) => Ok(sh(d)),
                None => index_err(i),
            },
        };
    }
    if target == NULL {
        if let Some(d) = default {
            return Ok(sh(d));
        }
    }
    type_err(format!("Cannot get '{}' from {}", shown_key(key), type_name(target)))
});

/// 受け取った Tuple の要素を，持ち主ごと取り出す（Tuple の参照が 1 つなら複製しない）
fn take_items(v: V) -> Vec<V> {
    if is_unique(v.raw()) {
        let items = std::mem::take(&mut list_obj_mut(v.raw()).items);
        items.into_iter().map(V).collect()
    } else {
        v.items().iter().map(|x| sh(*x)).collect()
    }
}

/// 参照が 1 つならその場で書き換えられる List・Dict
fn unique_list(v: V) -> V {
    V(crate::unique_seq(v.into_raw()))
}
fn unique_dict(v: V) -> V {
    V(crate::unique_dict(v.into_raw()))
}

#[no_mangle]
pub extern "C" fn b_Set(raw: Raw) -> Raw {
    let v = V(raw);
    out(set_impl(v))
}

fn set_impl(v: V) -> R {
    if v.is_tuple() && v.items().len() == 3 {
        let mut parts = take_items(v).into_iter();
        let (target, key, value) = (parts.next().unwrap(), parts.next().unwrap(), parts.next().unwrap());
        if target.is_dict() {
            if !key.is_str() {
                return type_err("Dict keys must be Str");
            }
            let d = unique_dict(target);
            let old = dict_obj_mut(d.raw()).map.insert(key.s().to_string(), value.into_raw());
            if let Some(o) = old {
                dec(o);
            }
            return Ok(d);
        }
        if target.is_list() {
            let i = as_whole_int(key.raw(), "List indices must be whole Num values")?;
            let p = match norm_index(i, target.items().len()) {
                Some(p) => p,
                None => return index_err(i),
            };
            let l = unique_list(target);
            let slot = &mut list_obj_mut(l.raw()).items[p];
            let old = std::mem::replace(slot, value.into_raw());
            dec(old);
            return Ok(l);
        }
        return type_err("Set target must be List or Dict");
    }
    type_err("Set requires (target, key, value)")
}

b!(b_Remove, v, {
    if let Some(t) = tup_n(v, 2) {
        let (target, key) = (t[0], t[1]);
        if is_dict(target) && is_str(key) {
            let mut m: IndexMap<String, Raw> = IndexMap::new();
            for (k, x) in dmap(target) {
                if k != sref(key) {
                    inc(*x);
                    m.insert(k.clone(), *x);
                }
            }
            return Ok(V(new_dict(m)));
        }
        if is_list(target) {
            let i = as_whole_int(key, "List indices must be whole Num values")?;
            let xs = items(target);
            let p = match norm_index(i, xs.len()) {
                Some(p) => p,
                None => return index_err(i),
            };
            return Ok(list_of(xs[..p].iter().chain(xs[p + 1..].iter())));
        }
    }
    type_err("Remove requires (Dict, Str) or (List, index)")
});

b!(b_Keys, v, {
    if v.is_dict() {
        return Ok(list_owned(v.map().keys().map(|k| str_v(k.clone()))));
    }
    type_err("Keys requires Dict")
});

b!(b_Values, v, {
    if v.is_dict() {
        return Ok(list_of(v.map().values()));
    }
    type_err("Values requires Dict")
});

b!(b_Entries, v, {
    if v.is_dict() {
        return Ok(list_owned(v.map().iter().map(|(k, x)| list_owned([str_v(k.clone()), sh(*x)]))));
    }
    type_err("Entries requires Dict")
});

b!(b_Merge, v, {
    if let Some(t) = tup_n(v, 2) {
        if is_dict(t[0]) && is_dict(t[1]) {
            let mut m: IndexMap<String, Raw> = IndexMap::new();
            for (k, x) in dmap(t[0]).iter().chain(dmap(t[1]).iter()) {
                inc(*x);
                if let Some(old) = m.insert(k.clone(), *x) {
                    dec(old);
                }
            }
            return Ok(V(new_dict(m)));
        }
    }
    type_err("Merge requires (Dict, Dict)")
});

b!(b_Contains, v, {
    if let Some(t) = tup_n(v, 2) {
        return ok_bool(contains_value(t[0], t[1])?);
    }
    type_err("Contains requires (target, item)")
});

#[no_mangle]
pub extern "C" fn b_Append(raw: Raw) -> Raw {
    let v = V(raw);
    if v.is_tuple() && v.items().len() == 2 && is_list(v.items()[0]) {
        let mut parts = take_items(v).into_iter();
        let (target, item) = (parts.next().unwrap(), parts.next().unwrap());
        let l = unique_list(target);
        list_obj_mut(l.raw()).items.push(item.into_raw());
        return l.into_raw();
    }
    raise(Err { ty: "TypeError".into(), msg: "Append requires (List, item)".into() })
}

b!(b_Slice, v, {
    let t = match tup(v) {
        Some(t) if t.len() == 2 || t.len() == 3 => t,
        _ => return type_err("Slice requires (target, end) or (target, start, end)"),
    };
    let target = t[0];
    if !(is_list(target) || is_str(target)) {
        return type_err("Slice target must be List or Str");
    }
    let msg = "Slice indices must be whole Num values";
    let (start, end) = if t.len() == 2 {
        (0, as_whole_int(t[1], msg)?)
    } else {
        (as_whole_int(t[1], msg)?, as_whole_int(t[2], msg)?)
    };
    let size = if is_str(target) { char_len(target) } else { items(target).len() } as i64;
    let ns = if start < 0 { start + size } else { start };
    let ne = if end < 0 { end + size } else { end };
    if ns > ne {
        return err("IndexError", format!("Invalid Slice range ({start}, {end}): start comes after end"));
    }
    let ns = ns.clamp(0, size) as usize;
    let ne = ne.clamp(0, size) as usize;
    if is_str(target) {
        return ok_str(sref(target).chars().skip(ns).take(ne - ns).collect::<String>());
    }
    Ok(list_of(items(target)[ns..ne].iter()))
});

b!(b_Array, v, {
    let msg = "Array dimensions must be whole Num values";
    let dims: Vec<i64> = if v.is_num() {
        vec![as_whole_int(v.raw(), msg)?]
    } else if v.is_list() {
        v.items().iter().map(|d| as_whole_int(*d, msg)).collect::<Result<_, _>>()?
    } else {
        return type_err("Array requires a non-negative whole Num or List of whole Nums");
    };
    if dims.is_empty() || dims.iter().any(|d| *d < 0) {
        return type_err("Array dimensions must be non-negative whole Num values");
    }
    fn make(d: &[i64]) -> Raw {
        if d.len() == 1 {
            return new_list(vec![num(0.0); d[0] as usize]);
        }
        new_list((0..d[0]).map(|_| make(&d[1..])).collect())
    }
    Ok(V(make(&dims)))
});

b!(b_Zip, v, {
    if let Some(t) = tup(v) {
        if !t.is_empty() && t.iter().all(|x| is_list(*x)) {
            let n = t.iter().map(|x| items(*x).len()).min().unwrap();
            return Ok(list_owned((0..n).map(|i| list_of(t.iter().map(|x| &items(*x)[i])))));
        }
    }
    type_err("Zip requires a non-empty Tuple of Lists")
});

// ---- 表示と制御 ----

b!(b_Display, v, {
    let mut s = format_value(v.raw(), false);
    s.push('\n');
    write_out(&s);
    Ok(v.clone())
});

b!(b_Debug, v, {
    let s = format!("[DEBUG] ({}) {}\n", type_name(v.raw()), format_value(v.raw(), false));
    write_out(&s);
    Ok(v.clone())
});

b!(b_Throw, v, { err("UserError", format_value(v.raw(), false)) });
