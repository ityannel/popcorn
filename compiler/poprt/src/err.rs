//! エラーと，上へ伝わる印（Signal）。
//!
//! Rust 側の処理は `R`（成功なら値，失敗なら Err）を返す。コード生成した側との境目で，
//! Err をエラーの状態にしまい，`SIG_ERROR` を返す。

use std::cell::RefCell;

use crate::value::*;

#[derive(Debug, Clone)]
pub struct Err {
    pub ty: String,
    pub msg: String,
}

pub type R = Result<V, Err>;

pub fn err<T>(ty: &str, msg: impl Into<String>) -> Result<T, Err> {
    Err(Err { ty: ty.to_string(), msg: msg.into() })
}

pub fn type_err<T>(msg: impl Into<String>) -> Result<T, Err> {
    err("TypeError", msg)
}

pub fn rt_err<T>(msg: impl Into<String>) -> Result<T, Err> {
    err("RuntimeError", msg)
}

pub struct State {
    pub error: Option<Err>,
    pub line: u32,
    pub column: u32,
    /// Break / Return が運ぶ値
    pub payload: Raw,
    /// Break / Return を戻す先
    pub origin: u32,
}

thread_local! {
    pub static STATE: RefCell<State> = const { RefCell::new(State { error: None, line: 0, column: 0, payload: NULL, origin: 0 }) };
}

/// Err を状態にしまって，印を返す
pub fn raise(e: Err) -> Raw {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        s.error = Some(e);
        s.line = 0;
        s.column = 0;
    });
    SIG_ERROR
}

/// R をコード生成した側へ返す形にする
#[inline]
pub fn out(r: R) -> Raw {
    match r {
        Ok(v) => v.into_raw(),
        Err(e) => raise(e),
    }
}

pub fn take_error() -> Option<(Err, u32, u32)> {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        let (l, c) = (s.line, s.column);
        s.error.take().map(|e| (e, l, c))
    })
}

pub fn note_line(line: u32, column: u32) {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        if s.line == 0 {
            s.line = line;
            s.column = column;
        }
    })
}

/// 数の結果を確かめる（NaN と無限大はエラー）
#[inline]
pub fn check_num(x: f64) -> R {
    if x.is_finite() {
        Ok(V(num(if x == 0.0 { 0.0 } else { x })))
    } else {
        rt_err("Numeric result is NaN or Infinity")
    }
}
