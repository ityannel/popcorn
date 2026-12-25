//! PopCorn のランタイム。wasm32 向けにビルドし，popc がコード生成した関数と 1 つのモジュールに結合する。
//!
//! 受け渡しの決まり:
//! * 値はすべて i64（value.rs）。
//! * `rt_*` と `b_*`（標準処理）は，受け取った値の持ち主になる（要らなくなれば dec する）。
//!   返す値の持ち主は呼んだ側。
//! * 失敗すると SIG_ERROR を返し，中身は err.rs の状態にしまう。

pub mod builtins;
pub mod err;
pub mod format;
pub mod host;
pub mod io;
pub mod ops;
pub mod stdlib;
pub mod value;

use err::*;
use format::*;
use value::*;

// ---- メモリと値の基本 ----

#[no_mangle]
pub extern "C" fn rt_inc(v: Raw) {
    inc(v)
}

#[no_mangle]
pub extern "C" fn rt_dec(v: Raw) {
    dec(v)
}

#[no_mangle]
pub extern "C" fn rt_alloc(len: i32) -> i32 {
    let mut buf = Vec::<u8>::with_capacity(len.max(1) as usize);
    let p = buf.as_mut_ptr();
    std::mem::forget(buf);
    p as usize as i32
}

#[no_mangle]
pub extern "C" fn rt_free(ptr: i32, len: i32) {
    unsafe { drop(Vec::from_raw_parts(ptr as usize as *mut u8, 0, len.max(1) as usize)) }
}

/// ソースに書いた文字列（消えない値）を作る
#[no_mangle]
pub extern "C" fn rt_str_static(ptr: i32, len: i32) -> Raw {
    let bytes = unsafe { std::slice::from_raw_parts(ptr as usize as *const u8, len as usize) };
    let s = String::from_utf8_lossy(bytes).into_owned();
    let v = new_str(s);
    make_immortal(v);
    v
}

#[no_mangle]
pub extern "C" fn rt_list_new() -> Raw {
    new_list(Vec::new())
}

#[no_mangle]
pub extern "C" fn rt_tuple_new() -> Raw {
    new_tuple(Vec::new())
}

/// List・Tuple の末尾に足す（作っている途中の値に使う。参照が 1 つなら，その場で）
#[no_mangle]
pub extern "C" fn rt_seq_push(seq: Raw, v: Raw) -> Raw {
    let seq = unique_seq(seq);
    list_obj_mut(seq).items.push(v);
    seq
}

/// 参照が 1 つの List・Tuple にする（ほかにも参照があれば複製する）
pub fn unique_seq(seq: Raw) -> Raw {
    if is_unique(seq) {
        return seq;
    }
    let items: Vec<Raw> = list_obj(seq).items.iter().map(|x| {
        inc(*x);
        *x
    }).collect();
    let copy = if tag_of(seq) == Some(Tag::Tuple) { new_tuple(items) } else { new_list(items) };
    dec(seq);
    copy
}

pub fn unique_dict(d: Raw) -> Raw {
    if is_unique(d) {
        return d;
    }
    let map = dict_obj(d).map.iter().map(|(k, x)| {
        inc(*x);
        (k.clone(), *x)
    }).collect();
    let copy = new_dict(map);
    dec(d);
    copy
}

#[no_mangle]
pub extern "C" fn rt_dict_new() -> Raw {
    new_dict(Default::default())
}

#[no_mangle]
pub extern "C" fn rt_dict_put(d: Raw, key: Raw, v: Raw) -> Raw {
    let d = unique_dict(d);
    let k = V(key);
    if let Some(old) = dict_obj_mut(d).map.insert(k.s().to_string(), v) {
        dec(old);
    }
    d
}

/// List・Tuple の長さ（借りて見る）
#[no_mangle]
pub extern "C" fn rt_seq_len(v: Raw) -> i32 {
    list_obj(v).items.len() as i32
}

/// List・Tuple の i 番目（借りて見る。返す値は新しい持ち主）
#[no_mangle]
pub extern "C" fn rt_seq_get(v: Raw, i: i32) -> Raw {
    let x = list_obj(v).items[i as usize];
    inc(x);
    x
}

// ---- 補間文字列 ----

#[no_mangle]
pub extern "C" fn rt_strbuf_new() -> Raw {
    new_str(String::new())
}

#[no_mangle]
pub extern "C" fn rt_strbuf_push(buf: Raw, v: Raw) -> Raw {
    let v = V(v);
    let buf = unique_str(buf);
    let so = unsafe { &mut *(payload(buf) as usize as *mut StrObj) };
    format_into(v.raw(), false, &mut so.s);
    buf
}

#[no_mangle]
pub extern "C" fn rt_strbuf_push_fixed(buf: Raw, v: Raw, digits: i32) -> Raw {
    let v = V(v);
    if !v.is_num() {
        dec(buf);
        return raise(Err {
            ty: "TypeError".into(),
            msg: format!("'{{...:{digits}}}' in a string needs a Num, got {}", type_name(v.raw())),
        });
    }
    let fixed = match builtins::fixed(v.f(), digits as i64) {
        Ok(s) => s,
        Err(e) => {
            dec(buf);
            return raise(e);
        }
    };
    let buf = unique_str(buf);
    let so = unsafe { &mut *(payload(buf) as usize as *mut StrObj) };
    so.s.push_str(&fixed);
    buf
}

#[no_mangle]
pub extern "C" fn rt_strbuf_finish(buf: Raw) -> Raw {
    let so = unsafe { &mut *(payload(buf) as usize as *mut StrObj) };
    so.chars = if so.s.is_ascii() { so.s.len() } else { so.s.chars().count() } as u32;
    buf
}

fn unique_str(s: Raw) -> Raw {
    if is_unique(s) {
        return s;
    }
    let copy = new_str(str_obj(s).s.clone());
    dec(s);
    copy
}

// ---- 演算子 ----

const ARITH_OPS: [&str; 12] = ["+", "-", "*", "/", "%", "^", "~+", "~-", "~*", "~/", "~%", "~^"];

#[no_mangle]
pub extern "C" fn rt_arith(op: i32, a: Raw, b: Raw) -> Raw {
    let (a, b) = (V(a), V(b));
    let op = ARITH_OPS[op as usize];
    out(if op.starts_with('~') { ops::trunc_arith(op, &a, &b) } else { ops::arith(op, &a, &b) })
}

#[no_mangle]
pub extern "C" fn rt_neg(a: Raw) -> Raw {
    let a = V(a);
    if a.is_num() {
        return num(-a.f());
    }
    raise(Err { ty: "TypeError".into(), msg: format!("Cannot negate non-number: {}", type_name(a.raw())) })
}

#[no_mangle]
pub extern "C" fn rt_not(a: Raw) -> Raw {
    match a {
        TRUE => FALSE,
        FALSE => TRUE,
        _ => {
            dec(a);
            raise(Err { ty: "TypeError".into(), msg: "not requires Bool".into() })
        }
    }
}

/// 0 ==, 1 !=, 2 <, 3 >, 4 <=, 5 >=, 6 in, 7 not in
#[no_mangle]
pub extern "C" fn rt_cmp(op: i32, a: Raw, b: Raw) -> Raw {
    let (a, b) = (V(a), V(b));
    out(match op {
        0 => Ok(V(boolean(ops::values_equal(a.raw(), b.raw())))),
        1 => Ok(V(boolean(!ops::values_equal(a.raw(), b.raw())))),
        2 => ops::compare("<", &a, &b),
        3 => ops::compare(">", &a, &b),
        4 => ops::compare("<=", &a, &b),
        5 => ops::compare(">=", &a, &b),
        6 => ops::contains_value(b.raw(), a.raw()).map(|r| V(boolean(r))),
        _ => ops::contains_value(b.raw(), a.raw()).map(|r| V(boolean(!r))),
    })
}

#[no_mangle]
pub extern "C" fn rt_index(t: Raw, i: Raw) -> Raw {
    let (t, i) = (V(t), V(i));
    out(ops::index(&t, &i))
}

const BOOL_MESSAGES: [&str; 12] = [
    "when condition must return Bool",
    "Check predicate must return Bool",
    "and requires Bool operands",
    "or requires Bool operands",
    "Filter block must return Bool",
    "Count block must return Bool",
    "Any block must return Bool",
    "All block must return Bool",
    "not requires Bool",
    "Assert requires Bool",
    "Condition must be Bool",
    "Expected Bool",
];

/// Bool なら 1 / 0。そうでなければエラーにして -1（値は手放す）
#[no_mangle]
pub extern "C" fn rt_bool(v: Raw, msg: i32) -> i32 {
    match v {
        TRUE => 1,
        FALSE => 0,
        _ => {
            dec(v);
            raise(Err { ty: "TypeError".into(), msg: BOOL_MESSAGES[msg as usize].into() });
            -1
        }
    }
}

const LIST_MESSAGES: [&str; 10] = [
    "Map stream requires a list",
    "Filter stream requires a list",
    "Count stream requires a list",
    "Any stream requires a list",
    "All stream requires a list",
    "Reduce stream requires a list",
    "Sort stream requires a list",
    "SortDesc stream requires a list",
    "Group stream requires a list",
    "Reduce stream requires non-empty list",
];

/// List でなければエラー（値は手放す）
#[no_mangle]
pub extern "C" fn rt_expect_list(v: Raw, msg: i32) -> Raw {
    if tag_of(v) == Some(Tag::List) {
        return v;
    }
    dec(v);
    raise(Err { ty: "TypeError".into(), msg: LIST_MESSAGES[msg as usize].into() })
}

/// 分解束縛・`as (a, b)` の検査。kind 0: 束縛（`>> (a, b)`），1: 別名（`as (a, b)`）
#[no_mangle]
pub extern "C" fn rt_destructure(v: Raw, n: i32, kind: i32) -> Raw {
    if !matches!(tag_of(v), Some(Tag::List | Tag::Tuple)) {
        dec(v);
        let msg = if kind == 0 { "Destructuring bind requires a Tuple or List" } else { "Destructuring alias requires a Tuple or List" };
        return raise(Err { ty: "TypeError".into(), msg: msg.into() });
    }
    let len = list_obj(v).items.len();
    if len != n as usize {
        dec(v);
        let what = if kind == 0 { "bind" } else { "alias" };
        return raise(Err { ty: "RuntimeError".into(), msg: format!("Destructuring {what} expects {n} values, got {len}") });
    }
    v
}

/// Sort / SortDesc: キーの List で並べかえた新しい List
#[no_mangle]
pub extern "C" fn rt_sort(items: Raw, keys: Raw, desc: i32) -> Raw {
    let (items, keys) = (V(items), V(keys));
    match ops::sorted_order(keys.items(), desc != 0) {
        Ok(order) => new_list(order.into_iter().map(|i| {
            let x = items.items()[i];
            inc(x);
            x
        }).collect()),
        Err(e) => raise(e),
    }
}

/// Group: キーごとの List に足す
#[no_mangle]
pub extern "C" fn rt_group_add(d: Raw, key: Raw, item: Raw) -> Raw {
    if tag_of(key) != Some(Tag::Str) {
        dec(d);
        dec(key);
        dec(item);
        return raise(Err { ty: "TypeError".into(), msg: "Group block must return Str".into() });
    }
    let k = V(key);
    let d = unique_dict(d);
    let map = &mut dict_obj_mut(d).map;
    match map.get_mut(k.s()) {
        Some(list) => {
            *list = rt_seq_push(*list, item);
        }
        None => {
            map.insert(k.s().to_string(), new_list(vec![item]));
        }
    }
    d
}

/// Update の `>> @::a::b`: path（Str の List）の位置を value にした新しい Dict
#[no_mangle]
pub extern "C" fn rt_update_path(d: Raw, path: Raw, value: Raw) -> Raw {
    let path = V(path);
    let keys: Vec<String> = path.items().iter().map(|k| str_obj(*k).s.clone()).collect();
    out(set_dict_path(V(d), &keys, V(value)))
}

fn set_dict_path(d: V, path: &[String], value: V) -> R {
    let d = V(unique_dict(d.into_raw()));
    let key = &path[0];
    if path.len() == 1 {
        if let Some(old) = dict_obj_mut(d.raw()).map.insert(key.clone(), value.into_raw()) {
            dec(old);
        }
        return Ok(d);
    }
    let inner = match dict_obj_mut(d.raw()).map.get_mut(key) {
        Some(slot) => {
            let x = *slot;
            if tag_of(x) != Some(Tag::Dict) {
                return type_err(format!(
                    "Update cannot set a field inside '{key}' because it is {}, not Dict",
                    type_name(x)
                ));
            }
            *slot = NULL;
            V(x)
        }
        None => V(new_dict(Default::default())),
    };
    let updated = set_dict_path(inner, &path[1..], value)?;
    if let Some(old) = dict_obj_mut(d.raw()).map.insert(key.clone(), updated.into_raw()) {
        dec(old);
    }
    Ok(d)
}

// ---- エラーと印 ----

/// エラーを起こす（ty と msg は Str の値）
#[no_mangle]
pub extern "C" fn rt_raise(ty: Raw, msg: Raw) -> Raw {
    let (ty, msg) = (V(ty), V(msg));
    raise(Err { ty: ty.s().to_string(), msg: msg.s().to_string() })
}

/// `NameError` などを，名前を埋めて起こす。code 0: 値の名前，1: 関数の名前
#[no_mangle]
pub extern "C" fn rt_raise_name(code: i32, name: Raw) -> Raw {
    let name = V(name);
    let msg = match code {
        0 => format!("Variable '{}' is not defined.", name.s()),
        _ => {
            if name.s() == "Div" {
                "Div was removed; write 'a ~/ b' instead".to_string()
            } else {
                format!("Function '{}' is not defined.", name.s())
            }
        }
    };
    raise(Err { ty: "NameError".into(), msg })
}

/// エラーに行番号がまだなければ付ける
#[no_mangle]
pub extern "C" fn rt_err_line(line: i32, column: i32) {
    note_line(line as u32, column as u32)
}

/// いまのエラーを `{"type": …, "message": …}` にして取り出す（Catch・`>!>`）
#[no_mangle]
pub extern "C" fn rt_err_dict() -> Raw {
    let (e, _, _) = take_error().unwrap_or((Err { ty: "RuntimeError".into(), msg: String::new() }, 0, 0));
    let mut map = indexmap::IndexMap::new();
    map.insert("type".to_string(), new_str(e.ty));
    map.insert("message".to_string(), new_str(e.msg));
    new_dict(map)
}

/// 印の種類: 0 エラー，1 Break，2 Return
#[no_mangle]
pub extern "C" fn rt_sig_kind(v: Raw) -> i32 {
    payload(v) as i32
}

/// Break / Return の値と戻り先をしまって，印を返す
#[no_mangle]
pub extern "C" fn rt_jump(kind: i32, v: Raw, origin: i32) -> Raw {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        s.payload = v;
        s.origin = origin as u32;
    });
    if kind == 1 {
        SIG_BREAK
    } else {
        SIG_RETURN
    }
}

#[no_mangle]
pub extern "C" fn rt_jump_origin() -> i32 {
    STATE.with(|s| s.borrow().origin as i32)
}

#[no_mangle]
pub extern "C" fn rt_jump_take() -> Raw {
    STATE.with(|s| std::mem::replace(&mut s.borrow_mut().payload, NULL))
}

/// Return と Break が，行き先のないところまで来たとき
#[no_mangle]
pub extern "C" fn rt_stray_jump(kind: i32) -> Raw {
    let v = rt_jump_take();
    dec(v);
    let msg = if kind == 1 { "Break can only be used inside Loop" } else { "Return can only be used inside a pop function" };
    raise(Err { ty: "RuntimeError".into(), msg: msg.into() })
}

// ---- 処理引数（クロージャ） ----

#[no_mangle]
pub extern "C" fn rt_closure_new(func: i32, n: i32, aliases: i32, origin: i32) -> Raw {
    new_closure(func as u32, Vec::with_capacity(n as usize), aliases as u32, origin as u32)
}

#[no_mangle]
pub extern "C" fn rt_closure_push(c: Raw, v: Raw) -> Raw {
    let co = unsafe { &mut *(payload(c) as usize as *mut ClosureObj) };
    co.env.push(v);
    c
}

#[no_mangle]
pub extern "C" fn rt_closure_env(c: Raw, i: i32) -> Raw {
    let x = closure_obj(c).env[i as usize];
    inc(x);
    x
}

#[no_mangle]
pub extern "C" fn rt_closure_func(c: Raw) -> i32 {
    closure_obj(c).func as i32
}

#[no_mangle]
pub extern "C" fn rt_closure_origin(c: Raw) -> i32 {
    closure_obj(c).origin as i32
}

#[no_mangle]
pub extern "C" fn rt_is_closure(v: Raw) -> i32 {
    (tag_of(v) == Some(Tag::Closure)) as i32
}

/// 型の名前（`(Num) 42` の表示などに使う）を Str で返す
#[no_mangle]
pub extern "C" fn rt_type_name(v: Raw) -> Raw {
    let v = V(v);
    new_str(type_name(v.raw()).to_string())
}

/// プログラムの終わり。mode 1 なら最後の値も表示する。終了コードを返す
#[no_mangle]
pub extern "C" fn rt_finish(v: Raw, mode: i32) -> i32 {
    io::flush();
    if is_signal(v) {
        match payload(v) {
            0 => {
                let (e, line, _col) = take_error().unwrap_or((Err { ty: "RuntimeError".into(), msg: String::new() }, 0, 0));
                if mode == 1 {
                    io::write_out(&format!("--- error\n{}: {}\n", e.ty, e.msg));
                } else if mode == 2 {
                    // Playground: エラーは別の出口（3: メッセージ，4: 行）へ渡す
                    io::flush();
                    io::write_fd(3, &format!("{}: {}", e.ty, e.msg));
                    if line > 0 {
                        io::write_fd(4, &line.to_string());
                    }
                } else {
                    io::write_out(&format!("{}: {}\n", e.ty, e.msg));
                    if line > 0 {
                        io::write_err(&format!("  (line {line})\n"));
                    }
                }
            }
            kind => {
                let x = rt_stray_jump(kind as i32);
                return rt_finish(x, mode);
            }
        }
        io::flush();
        return 1;
    }
    if mode == 1 {
        io::write_out(&format!("--- result\n({}) {}\n", type_name(v), format_value(v, false)));
    }
    dec(v);
    io::flush();
    0
}

// ---- 関数の呼び出し ----

#[no_mangle]
pub extern "C" fn rt_too_deep() -> Raw {
    raise(Err {
        ty: "RuntimeError".into(),
        msg: "Recursion is too deep (more than 10000 nested function calls); check that the function has a case that stops calling itself".into(),
    })
}

/// Tuple なら長さ，そうでなければ -1（借りて見る）
#[no_mangle]
pub extern "C" fn rt_tuple_len(v: Raw) -> i32 {
    if tag_of(v) == Some(Tag::Tuple) {
        list_obj(v).items.len() as i32
    } else {
        -1
    }
}

/// `:` のブロックで渡された処理（名前 → 処理の Dict）から取り出す。なければ UNDEF（借りて見る）
#[no_mangle]
pub extern "C" fn rt_named_get(named: Raw, key: Raw) -> Raw {
    if tag_of(named) != Some(Tag::Dict) {
        return UNDEF;
    }
    match dict_obj(named).map.get(&str_obj(key).s) {
        Some(x) => {
            inc(*x);
            *x
        }
        None => UNDEF,
    }
}

/// 引数の数が合わないときのエラー。names は "a,b"，defaults は "01"（既定値があれば 1）
#[no_mangle]
pub extern "C" fn rt_count_err(fname: Raw, names: Raw, defaults: Raw, has_rest: i32, named: Raw, npos: i32) -> Raw {
    let name = &str_obj(fname).s;
    let names_s = &str_obj(names).s;
    let names: Vec<&str> = if names_s.is_empty() { vec![] } else { names_s.split(',').collect() };
    let defaults: Vec<u8> = str_obj(defaults).s.bytes().collect();
    let in_named = |n: &str| tag_of(named) == Some(Tag::Dict) && dict_obj(named).map.contains_key(n);
    let low = names.iter().enumerate().filter(|(i, n)| defaults[*i] == b'0' && !in_named(n)).count();
    let expect = if has_rest != 0 {
        format!("at least {low} values")
    } else if low == names.len() {
        format!("{low} value{}", if low == 1 { "" } else { "s" })
    } else {
        format!("{low} to {} values", names.len())
    };
    raise(Err { ty: "RuntimeError".into(), msg: format!("Function '{name}' expects {expect}, got {npos}") })
}

/// 引数が 1 つの関数に Tuple を渡したとき（借りて見る）
#[no_mangle]
pub extern "C" fn rt_expects1(fname: Raw, cur: Raw) -> Raw {
    let n = list_obj(cur).items.len();
    raise(Err { ty: "RuntimeError".into(), msg: format!("Function '{}' expects 1 value, got {n}", str_obj(fname).s) })
}

/// `>?>`: いま流れている値を，場所といっしょに表示する（値は借りて見る）
#[no_mangle]
pub extern "C" fn rt_tap(v: Raw, line: i32, label: Raw) {
    let after = if tag_of(label) == Some(Tag::Str) && !str_obj(label).s.is_empty() {
        format!(" after {}", str_obj(label).s)
    } else {
        String::new()
    };
    io::write_out(&format!("[>?> line {line}{after}] ({}) {}\n", type_name(v), format_value(v, false)));
}

/// 値リストの要素を取り出す。Tuple でなければ，その値そのもの（借りて見る。返す値は新しい持ち主）
#[no_mangle]
pub extern "C" fn rt_pos_get(cur: Raw, i: i32) -> Raw {
    let x = if tag_of(cur) == Some(Tag::Tuple) { list_obj(cur).items[i as usize] } else { cur };
    inc(x);
    x
}

/// 値リストの i 番目から後ろを List にする（`[rest]`）。処理が混じっていれば -1 を返さず SIG_ERROR
#[no_mangle]
pub extern "C" fn rt_rest(cur: Raw, from: i32, fname: Raw, pname: Raw) -> Raw {
    let items: Vec<Raw> = if tag_of(cur) == Some(Tag::Tuple) {
        list_obj(cur).items.iter().skip(from as usize).copied().collect()
    } else if from == 0 {
        vec![cur]
    } else {
        vec![]
    };
    if items.iter().any(|x| tag_of(*x) == Some(Tag::Closure)) {
        return raise(Err {
            ty: "TypeError".into(),
            msg: format!("'[{}]' of '{}' takes values", str_obj(pname).s, str_obj(fname).s),
        });
    }
    for x in &items {
        inc(*x);
    }
    new_list(items)
}

/// `Use` で読んだファイルの中のエラーに，ファイルの名前を前につける（すでについていれば何もしない）
#[no_mangle]
pub extern "C" fn rt_err_prefix(shown: Raw) {
    let shown = V(shown);
    let prefix = format!("{}: ", shown.s());
    STATE.with(|s| {
        if let Some(e) = s.borrow_mut().error.as_mut() {
            if !e.msg.starts_with(&prefix) {
                e.msg = format!("{prefix}{}", e.msg);
            }
        }
    });
}
