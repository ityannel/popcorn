//! 演算子・等価性・添字（evaluator.py の _apply_operator・_values_equal・eval_IndexAccessNode）。

use std::cmp::Ordering;

use crate::err::*;
use crate::format::*;
use crate::value::*;

pub fn values_equal(a: Raw, b: Raw) -> bool {
    if is_num(a) && is_num(b) {
        return as_f64(a) == as_f64(b);
    }
    let (ta, tb) = (tag_of(a), tag_of(b));
    if ta != tb {
        return false;
    }
    match ta {
        Some(Tag::Str) => str_obj(a).s == str_obj(b).s,
        Some(Tag::List) | Some(Tag::Tuple) => {
            let (x, y) = (&list_obj(a).items, &list_obj(b).items);
            x.len() == y.len() && x.iter().zip(y.iter()).all(|(p, q)| values_equal(*p, *q))
        }
        Some(Tag::Dict) => {
            let (x, y) = (&dict_obj(a).map, &dict_obj(b).map);
            x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| values_equal(*v, *w)))
        }
        _ => a == b,
    }
}

pub fn contains_value(target: Raw, item: Raw) -> Result<bool, Err> {
    match tag_of(target) {
        Some(Tag::List) => Ok(list_obj(target).items.iter().any(|e| values_equal(*e, item))),
        Some(Tag::Dict) => {
            if tag_of(item) != Some(Tag::Str) {
                return type_err("Dict key for Contains/in must be Str");
            }
            Ok(dict_obj(target).map.contains_key(&str_obj(item).s))
        }
        Some(Tag::Str) => {
            if tag_of(item) != Some(Tag::Str) {
                return type_err("Substring for Contains/in must be Str");
            }
            Ok(str_obj(target).s.contains(str_obj(item).s.as_str()))
        }
        _ => type_err("Contains/in requires List, Dict, or Str"),
    }
}

/// 小数部のない数を整数にする
pub fn as_whole_int(v: Raw, msg: &str) -> Result<i64, Err> {
    if !is_num(v) {
        return type_err(msg);
    }
    let x = as_f64(v);
    if x.fract() != 0.0 || !x.is_finite() {
        return type_err(msg);
    }
    Ok(x as i64)
}

pub fn arith(op: &str, a: &V, b: &V) -> R {
    let both_num = a.is_num() && b.is_num();
    match op {
        "+" => {
            if both_num {
                return check_num(a.f() + b.f());
            }
            if a.is_str() && b.is_str() {
                let mut s = String::with_capacity(a.s().len() + b.s().len());
                s.push_str(a.s());
                s.push_str(b.s());
                return Ok(V(new_str(s)));
            }
            if a.is_list() && b.is_list() {
                let mut items = Vec::with_capacity(a.items().len() + b.items().len());
                for x in a.items().iter().chain(b.items().iter()) {
                    inc(*x);
                    items.push(*x);
                }
                return Ok(V(new_list(items)));
            }
            type_err("+ requires Num values, two Str values, or two List values")
        }
        "-" => {
            if both_num {
                return check_num(a.f() - b.f());
            }
            type_err("- requires Num values")
        }
        "*" => {
            if both_num {
                return check_num(a.f() * b.f());
            }
            type_err("* requires Num values")
        }
        "/" => {
            if !both_num {
                return type_err("/ requires Num values");
            }
            if b.f() == 0.0 {
                return rt_err("Division by zero");
            }
            check_num(a.f() / b.f())
        }
        "%" => {
            if !both_num {
                return type_err("% requires Num values");
            }
            if b.f() == 0.0 {
                return rt_err("Modulo by zero");
            }
            check_num((a.f() % b.f()) + 0.0)
        }
        "^" => {
            if !both_num {
                return type_err("^ requires Num values");
            }
            pow(a.f(), b.f())
        }
        _ => rt_err(format!("Unknown operator {op}")),
    }
}

/// Python の math.pow と同じ場合分け
pub fn pow(x: f64, y: f64) -> R {
    let r = x.powf(y);
    if r.is_nan() || (x == 0.0 && y < 0.0) {
        return rt_err("^ is undefined for this value");
    }
    if r.is_infinite() {
        return rt_err("Numeric result is NaN or Infinity");
    }
    check_num(r)
}

/// `~+` など。計算してから小数点以下を捨てる
pub fn trunc_arith(op: &str, a: &V, b: &V) -> R {
    if !(a.is_num() && b.is_num()) {
        return type_err(format!("{op} requires Num values"));
    }
    let r = arith(&op[1..], a, b)?;
    Ok(V(num(r.f().trunc())))
}

pub fn compare(op: &str, a: &V, b: &V) -> R {
    let ord = if a.is_num() && b.is_num() {
        a.f().partial_cmp(&b.f()).unwrap_or(Ordering::Equal)
    } else if a.is_str() && b.is_str() {
        a.s().cmp(b.s())
    } else {
        return type_err(format!("{op} requires two Num or two Str values"));
    };
    let r = match op {
        ">" => ord == Ordering::Greater,
        "<" => ord == Ordering::Less,
        ">=" => ord != Ordering::Less,
        _ => ord != Ordering::Greater,
    };
    Ok(V(boolean(r)))
}

pub fn index(target: &V, idx: &V) -> R {
    match target.tag() {
        Some(Tag::List) | Some(Tag::Tuple) => {
            let i = as_whole_int(idx.raw(), "List indices must be whole Num values")?;
            let items = target.items();
            let pos = if i < 0 { i + items.len() as i64 } else { i };
            if pos < 0 || pos >= items.len() as i64 {
                return err("IndexError", format!("Index {i} out of bounds"));
            }
            Ok(V::share(items[pos as usize]))
        }
        Some(Tag::Str) => {
            let i = as_whole_int(idx.raw(), "Str indices must be whole Num values")?;
            let so = str_obj(target.raw());
            let n = so.chars as i64;
            let pos = if i < 0 { i + n } else { i };
            if pos < 0 || pos >= n {
                return err("IndexError", format!("Index {i} out of bounds"));
            }
            let c = if so.s.len() as u32 == so.chars {
                so.s[pos as usize..pos as usize + 1].to_string()
            } else {
                so.s.chars().nth(pos as usize).unwrap().to_string()
            };
            Ok(V(new_str(c)))
        }
        Some(Tag::Dict) => {
            if !idx.is_str() {
                return type_err("Dict keys must be Str");
            }
            match target.map().get(idx.s()) {
                Some(v) => Ok(V::share(*v)),
                None => err("KeyError", format!("Key '{}' is not defined", idx.s())),
            }
        }
        _ => {
            let shown = if idx.is_str() { idx.s().to_string() } else { format_value(idx.raw(), true) };
            type_err(format!("Cannot access index/key '{shown}' on {}", type_name(target.raw())))
        }
    }
}

// ---- Sort のキー ----

fn sort_key_kind(k: Raw) -> Result<u8, Err> {
    match tag_of(k) {
        None => Ok(0),
        Some(Tag::Str) => Ok(1),
        Some(Tag::List) | Some(Tag::Tuple) => Ok(2),
        _ => type_err(format!("Sort keys must be Num, Str, or a List of them; got {}", type_name(k))),
    }
}

pub fn compare_sort_keys(a: Raw, b: Raw) -> Result<Ordering, Err> {
    let (ka, kb) = (sort_key_kind(a)?, sort_key_kind(b)?);
    if ka != kb {
        return type_err(format!("Sort keys cannot be compared: {} and {}", type_name(a), type_name(b)));
    }
    match ka {
        0 => Ok(as_f64(a).partial_cmp(&as_f64(b)).unwrap_or(Ordering::Equal)),
        1 => Ok(str_obj(a).s.cmp(&str_obj(b).s)),
        _ => {
            let (x, y) = (&list_obj(a).items, &list_obj(b).items);
            for (p, q) in x.iter().zip(y.iter()) {
                let r = compare_sort_keys(*p, *q)?;
                if r != Ordering::Equal {
                    return Ok(r);
                }
            }
            Ok(x.len().cmp(&y.len()))
        }
    }
}

/// キーで安定ソートした順番（添字の並び）を返す
pub fn sorted_order(keys: &[Raw], descending: bool) -> Result<Vec<usize>, Err> {
    // 比べられない組があれば先に見つける（Python 版はソートの途中でエラーになる）
    for k in keys {
        sort_key_kind(*k)?;
    }
    let mut order: Vec<usize> = (0..keys.len()).collect();
    let mut error = None;
    order.sort_by(|&i, &j| {
        if error.is_some() {
            return Ordering::Equal;
        }
        match compare_sort_keys(keys[i], keys[j]) {
            Ok(o) => {
                if descending {
                    o.reverse()
                } else {
                    o
                }
            }
            Err(e) => {
                error = Some(e);
                Ordering::Equal
            }
        }
    });
    if let Some(e) = error {
        return Err(e);
    }
    Ok(order)
}
