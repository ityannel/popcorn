//! 値の表現。どの値も 64 ビット 1 つ（NaN ボックス化）で表す。
//!
//! * `Num` は倍精度の数そのもの。PopCorn では NaN を作らない（作る計算はエラー）ので，
//!   負の quiet NaN の範囲（上位 13 ビットがすべて 1）を，ほかの型の印に使える。
//! * 印つきの値: 上位 16 ビットが 0xFFF8 | 型の番号，下位 32 ビットが中身（ポインタなど）。
//!
//! 参照カウント: ヒープの値（Str・List・Dict・Tuple・Closure）は先頭に参照カウントを持つ。
//! 関数どうしの受け渡しは「持ち主ごと渡す」（受け取った側が要らなくなったら dec する）。

use indexmap::IndexMap;

pub type Raw = i64;

const TAG_SHIFT: u32 = 48;
const TAG_BASE: u64 = 0xFFF8;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u64)]
pub enum Tag {
    Special = 0, // null / false / true / 未定義
    Str = 1,
    List = 2,
    Dict = 3,
    Tuple = 4,
    Closure = 5,
    Signal = 6, // エラー・Break・Return が上へ伝わっている印
}

pub const NULL: Raw = make_tagged(Tag::Special, 0);
pub const FALSE: Raw = make_tagged(Tag::Special, 1);
pub const TRUE: Raw = make_tagged(Tag::Special, 2);
/// まだ束縛されていない名前の印（値としては外へ出ない）
pub const UNDEF: Raw = make_tagged(Tag::Special, 3);
/// 処理引数を渡さなかった印など
pub const SIG_ERROR: Raw = make_tagged(Tag::Signal, 0);
pub const SIG_BREAK: Raw = make_tagged(Tag::Signal, 1);
pub const SIG_RETURN: Raw = make_tagged(Tag::Signal, 2);

pub const fn make_tagged(tag: Tag, payload: u32) -> Raw {
    (((TAG_BASE | tag as u64) << TAG_SHIFT) | payload as u64) as i64
}

#[inline]
pub fn is_tagged(v: Raw) -> bool {
    ((v as u64) >> 51) == 0x1FFF
}

#[inline]
pub fn tag_of(v: Raw) -> Option<Tag> {
    if !is_tagged(v) {
        return None;
    }
    Some(match ((v as u64) >> TAG_SHIFT) & 0x7 {
        0 => Tag::Special,
        1 => Tag::Str,
        2 => Tag::List,
        3 => Tag::Dict,
        4 => Tag::Tuple,
        5 => Tag::Closure,
        _ => Tag::Signal,
    })
}

#[inline]
pub fn payload(v: Raw) -> u32 {
    v as u64 as u32
}

#[inline]
pub fn is_num(v: Raw) -> bool {
    !is_tagged(v)
}

#[inline]
pub fn num(x: f64) -> Raw {
    // -0.0 は 0.0 にそろえる（Python 版の _check_finite と同じ）
    let x = if x == 0.0 { 0.0 } else { x };
    x.to_bits() as i64
}

#[inline]
pub fn as_f64(v: Raw) -> f64 {
    f64::from_bits(v as u64)
}

#[inline]
pub fn boolean(b: bool) -> Raw {
    if b {
        TRUE
    } else {
        FALSE
    }
}

#[inline]
pub fn is_heap(v: Raw) -> bool {
    matches!(tag_of(v), Some(Tag::Str | Tag::List | Tag::Dict | Tag::Tuple | Tag::Closure))
}

#[inline]
pub fn is_signal(v: Raw) -> bool {
    tag_of(v) == Some(Tag::Signal)
}

// ---- ヒープの値 ----

/// 参照カウントがこの値のものは消さない（ソースに書いた文字列など）
pub const IMMORTAL: u32 = u32::MAX;

#[repr(C)]
pub struct StrObj {
    pub rc: u32,
    /// コードポイントの数（すべて ASCII なら bytes の長さと同じ）
    pub chars: u32,
    pub s: String,
}

#[repr(C)]
pub struct ListObj {
    pub rc: u32,
    pub items: Vec<Raw>,
}

#[repr(C)]
pub struct DictObj {
    pub rc: u32,
    pub map: IndexMap<String, Raw>,
}

#[repr(C)]
pub struct ClosureObj {
    pub rc: u32,
    /// 関数表（table）の番号
    pub func: u32,
    /// 書いた場所で捕まえた値
    pub env: Vec<Raw>,
    /// `as` の名前の数（0 なら分解しない）
    pub aliases: u32,
    /// Break / Return を戻す先の印（0 はなし）
    pub origin: u32,
}

#[inline]
fn ptr_of<T>(v: Raw) -> *mut T {
    payload(v) as usize as *mut T
}

pub fn new_str(s: String) -> Raw {
    let chars = if s.is_ascii() { s.len() } else { s.chars().count() } as u32;
    let b = Box::new(StrObj { rc: 1, chars, s });
    make_tagged(Tag::Str, Box::into_raw(b) as usize as u32)
}

pub fn new_list(items: Vec<Raw>) -> Raw {
    let b = Box::new(ListObj { rc: 1, items });
    make_tagged(Tag::List, Box::into_raw(b) as usize as u32)
}

pub fn new_tuple(items: Vec<Raw>) -> Raw {
    let b = Box::new(ListObj { rc: 1, items });
    make_tagged(Tag::Tuple, Box::into_raw(b) as usize as u32)
}

pub fn new_dict(map: IndexMap<String, Raw>) -> Raw {
    let b = Box::new(DictObj { rc: 1, map });
    make_tagged(Tag::Dict, Box::into_raw(b) as usize as u32)
}

pub fn new_closure(func: u32, env: Vec<Raw>, aliases: u32, origin: u32) -> Raw {
    let b = Box::new(ClosureObj { rc: 1, func, env, aliases, origin });
    make_tagged(Tag::Closure, Box::into_raw(b) as usize as u32)
}

// 借りて見る（参照カウントは変えない）
pub fn str_obj<'a>(v: Raw) -> &'a StrObj {
    unsafe { &*ptr_of::<StrObj>(v) }
}
pub fn list_obj<'a>(v: Raw) -> &'a ListObj {
    unsafe { &*ptr_of::<ListObj>(v) }
}
pub fn list_obj_mut<'a>(v: Raw) -> &'a mut ListObj {
    unsafe { &mut *ptr_of::<ListObj>(v) }
}
pub fn dict_obj<'a>(v: Raw) -> &'a DictObj {
    unsafe { &*ptr_of::<DictObj>(v) }
}
pub fn dict_obj_mut<'a>(v: Raw) -> &'a mut DictObj {
    unsafe { &mut *ptr_of::<DictObj>(v) }
}
pub fn closure_obj<'a>(v: Raw) -> &'a ClosureObj {
    unsafe { &*ptr_of::<ClosureObj>(v) }
}

fn rc_ptr(v: Raw) -> *mut u32 {
    ptr_of::<u32>(v)
}

#[inline]
pub fn inc(v: Raw) {
    if is_heap(v) {
        unsafe {
            let p = rc_ptr(v);
            if *p != IMMORTAL {
                *p += 1;
            }
        }
    }
}

#[inline]
pub fn dec(v: Raw) {
    if is_heap(v) {
        unsafe {
            let p = rc_ptr(v);
            let rc = *p;
            if rc == IMMORTAL {
                return;
            }
            if rc <= 1 {
                free(v);
            } else {
                *p = rc - 1;
            }
        }
    }
}

/// 参照が 1 つだけ（その場で書き換えてよい）か
#[inline]
pub fn is_unique(v: Raw) -> bool {
    is_heap(v) && unsafe { *rc_ptr(v) == 1 }
}

pub fn make_immortal(v: Raw) {
    if is_heap(v) {
        unsafe { *rc_ptr(v) = IMMORTAL }
    }
}

fn free(v: Raw) {
    unsafe {
        match tag_of(v) {
            Some(Tag::Str) => drop(Box::from_raw(ptr_of::<StrObj>(v))),
            Some(Tag::List | Tag::Tuple) => {
                let b = Box::from_raw(ptr_of::<ListObj>(v));
                for item in b.items.iter() {
                    dec(*item);
                }
            }
            Some(Tag::Dict) => {
                let b = Box::from_raw(ptr_of::<DictObj>(v));
                for item in b.map.values() {
                    dec(*item);
                }
            }
            Some(Tag::Closure) => {
                let b = Box::from_raw(ptr_of::<ClosureObj>(v));
                for item in b.env.iter() {
                    dec(*item);
                }
            }
            _ => {}
        }
    }
}

/// 持ち主ごと受け取った値。スコープを出ると dec する。
pub struct V(pub Raw);

impl V {
    #[inline]
    pub fn raw(&self) -> Raw {
        self.0
    }
    /// 持ち主を手放して中身を返す（dec しない）
    #[inline]
    pub fn into_raw(self) -> Raw {
        let r = self.0;
        std::mem::forget(self);
        r
    }
    /// 借りている値から，新しい持ち主を作る
    #[inline]
    pub fn share(v: Raw) -> V {
        inc(v);
        V(v)
    }
    pub fn tag(&self) -> Option<Tag> {
        tag_of(self.0)
    }
    pub fn is_num(&self) -> bool {
        is_num(self.0)
    }
    pub fn f(&self) -> f64 {
        as_f64(self.0)
    }
    pub fn is_str(&self) -> bool {
        self.tag() == Some(Tag::Str)
    }
    pub fn is_list(&self) -> bool {
        self.tag() == Some(Tag::List)
    }
    pub fn is_tuple(&self) -> bool {
        self.tag() == Some(Tag::Tuple)
    }
    pub fn is_dict(&self) -> bool {
        self.tag() == Some(Tag::Dict)
    }
    pub fn is_bool(&self) -> bool {
        self.0 == TRUE || self.0 == FALSE
    }
    pub fn is_null(&self) -> bool {
        self.0 == NULL
    }
    pub fn s(&self) -> &str {
        &str_obj(self.0).s
    }
    pub fn items(&self) -> &[Raw] {
        &list_obj(self.0).items
    }
    pub fn map(&self) -> &IndexMap<String, Raw> {
        &dict_obj(self.0).map
    }
}

impl Drop for V {
    #[inline]
    fn drop(&mut self) {
        dec(self.0)
    }
}

impl Clone for V {
    fn clone(&self) -> V {
        V::share(self.0)
    }
}
