//! コード生成: 構文木 → WebAssembly（WAT のテキスト）。
//!
//! できたモジュールは，ランタイム（poprt.wasm）のメモリと `rt_*`・`b_*` を "rt" から import する。
//! 評価の手順は popcorn_lang/evaluator.py をそのまま写す（環境 Environment を，静的に決まる「スコープ」に置きかえる）。
//!
//! 値の持ち主: 式のコードは，持ち主ごとの値を 1 つスタックに残す。変数を読むときは `$dup`，
//! 要らなくなった値は `$drop`。エラー・Break・Return は「印」（Signal）の値として返り，
//! 呼び出しのあとで調べて，Try の Catch へ飛ぶか，関数から返す。

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fmt::Write as _;

use crate::ast::*;

pub const NULL: &str = "0xFFF8000000000000";
pub const FALSE: &str = "0xFFF8000000000001";
pub const TRUE: &str = "0xFFF8000000000002";
pub const UNDEF: &str = "0xFFF8000000000003";
pub const SIG_ERROR: &str = "0xFFFE000000000000";
pub const SIG_BREAK: &str = "0xFFFE000000000001";

const MAX_CALL_DEPTH: i32 = 10000;

/// ランタイムの関数と型
const RT_SIGS: &[(&str, &str)] = &[
    ("rt_inc", "(param i64)"),
    ("rt_dec", "(param i64)"),
    ("rt_alloc", "(param i32) (result i32)"),
    ("rt_free", "(param i32 i32)"),
    ("rt_str_static", "(param i32 i32) (result i64)"),
    ("rt_list_new", "(result i64)"),
    ("rt_tuple_new", "(result i64)"),
    ("rt_seq_push", "(param i64 i64) (result i64)"),
    ("rt_dict_new", "(result i64)"),
    ("rt_dict_put", "(param i64 i64 i64) (result i64)"),
    ("rt_seq_len", "(param i64) (result i32)"),
    ("rt_seq_get", "(param i64 i32) (result i64)"),
    ("rt_strbuf_new", "(result i64)"),
    ("rt_strbuf_push", "(param i64 i64) (result i64)"),
    ("rt_strbuf_push_fixed", "(param i64 i64 i32) (result i64)"),
    ("rt_strbuf_finish", "(param i64) (result i64)"),
    ("rt_arith", "(param i32 i64 i64) (result i64)"),
    ("rt_neg", "(param i64) (result i64)"),
    ("rt_not", "(param i64) (result i64)"),
    ("rt_cmp", "(param i32 i64 i64) (result i64)"),
    ("rt_index", "(param i64 i64) (result i64)"),
    ("rt_bool", "(param i64 i32) (result i32)"),
    ("rt_expect_list", "(param i64 i32) (result i64)"),
    ("rt_destructure", "(param i64 i32 i32) (result i64)"),
    ("rt_sort", "(param i64 i64 i32) (result i64)"),
    ("rt_group_add", "(param i64 i64 i64) (result i64)"),
    ("rt_update_path", "(param i64 i64 i64) (result i64)"),
    ("rt_raise", "(param i64 i64) (result i64)"),
    ("rt_err_prefix", "(param i64)"),
    ("rt_raise_name", "(param i32 i64) (result i64)"),
    ("rt_err_line", "(param i32 i32)"),
    ("rt_err_dict", "(result i64)"),
    ("rt_jump", "(param i32 i64 i32) (result i64)"),
    ("rt_jump_origin", "(result i32)"),
    ("rt_jump_take", "(result i64)"),
    ("rt_closure_new", "(param i32 i32 i32 i32) (result i64)"),
    ("rt_closure_push", "(param i64 i64) (result i64)"),
    ("rt_closure_env", "(param i64 i32) (result i64)"),
    ("rt_closure_func", "(param i64) (result i32)"),
    ("rt_closure_origin", "(param i64) (result i32)"),
    ("rt_is_closure", "(param i64) (result i32)"),
    ("rt_finish", "(param i64 i32) (result i32)"),
    ("rt_too_deep", "(result i64)"),
    ("rt_tuple_len", "(param i64) (result i32)"),
    ("rt_named_get", "(param i64 i64) (result i64)"),
    ("rt_count_err", "(param i64 i64 i64 i32 i64 i32) (result i64)"),
    ("rt_expects1", "(param i64 i64) (result i64)"),
    ("rt_tap", "(param i64 i32 i64)"),
    ("rt_pos_get", "(param i64 i32) (result i64)"),
    ("rt_rest", "(param i64 i32 i64 i64) (result i64)"),
    ("rt_expect_error_none", "(param i64 i64) (result i64)"),
    ("rt_expect_error_check", "(param i64 i64) (result i64)"),
];

/// ランタイムの小さな関数（WAT で書いて，生成するモジュールに入れる）
const PRELUDE: &str = r#"
  (func $dup (param $v i64) (result i64) (local $p i32) (local $rc i32)
    local.get $v
    i64.const 0xFFF9000000000000
    i64.ge_u
    local.get $v
    i64.const 0xFFFE000000000000
    i64.lt_u
    i32.and
    if
      local.get $v
      i32.wrap_i64
      local.tee $p
      i32.load
      local.tee $rc
      i32.const -1
      i32.ne
      if
        local.get $p
        local.get $rc
        i32.const 1
        i32.add
        i32.store
      end
    end
    local.get $v)
  (func $drop (param $v i64) (local $p i32) (local $rc i32)
    local.get $v
    i64.const 0xFFF9000000000000
    i64.ge_u
    local.get $v
    i64.const 0xFFFE000000000000
    i64.lt_u
    i32.and
    if
      local.get $v
      i32.wrap_i64
      local.tee $p
      i32.load
      local.tee $rc
      i32.const -1
      i32.eq
      if
        return
      end
      local.get $rc
      i32.const 1
      i32.le_u
      if
        local.get $v
        call $rt_dec
        return
      end
      local.get $p
      local.get $rc
      i32.const 1
      i32.sub
      i32.store
    end)
  (func $both_num (param $a i64) (param $b i64) (result i32)
    local.get $a
    i64.const 51
    i64.shr_u
    i64.const 0x1FFF
    i64.ne
    local.get $b
    i64.const 51
    i64.shr_u
    i64.const 0x1FFF
    i64.ne
    i32.and)
  (func $box (param $r f64) (result i64)
    local.get $r
    f64.const 0
    f64.add
    i64.reinterpret_f64)
  (func $finite (param $r f64) (result i32)
    local.get $r
    local.get $r
    f64.sub
    f64.const 0
    f64.eq)
  (func $truth (param $v i64) (param $m i32) (result i32)
    local.get $v
    i64.const 0xFFF8000000000002
    i64.eq
    if
      i32.const 1
      return
    end
    local.get $v
    i64.const 0xFFF8000000000001
    i64.eq
    if
      i32.const 0
      return
    end
    local.get $v
    local.get $m
    call $rt_bool)
  (func $bool (param $b i32) (result i64)
    i64.const 0xFFF8000000000002
    i64.const 0xFFF8000000000001
    local.get $b
    select)
  (func $mkstr (param $off i32) (param $len i32) (result i64) (local $p i32) (local $r i64)
    local.get $len
    call $rt_alloc
    local.set $p
    local.get $p
    local.get $off
    local.get $len
    memory.init $strings
    local.get $p
    local.get $len
    call $rt_str_static
    local.set $r
    local.get $p
    local.get $len
    call $rt_free
    local.get $r)
"#;

/// 算術の速い道（両方が数なら，その場で計算する）。(名前, f64 の命令, rt_arith の番号)
const FAST_ARITH: &[(&str, &str, i32)] = &[("add", "f64.add", 0), ("sub", "f64.sub", 1), ("mul", "f64.mul", 2), ("div", "f64.div", 3)];
/// 比べる演算子の速い道。(名前, f64 の命令, rt_cmp の番号)
const FAST_CMP: &[(&str, &str, i32)] =
    &[("eq", "f64.eq", 0), ("ne", "f64.ne", 1), ("lt", "f64.lt", 2), ("gt", "f64.gt", 3), ("le", "f64.le", 4), ("ge", "f64.ge", 5)];

fn prelude_ops() -> String {
    let mut s = String::new();
    for (name, ins, code) in FAST_ARITH {
        let _ = write!(
            s,
            r#"
  (func $op_{name} (param $a i64) (param $b i64) (result i64) (local $r f64)
    local.get $a
    local.get $b
    call $both_num
    if
      local.get $a
      f64.reinterpret_i64
      local.get $b
      f64.reinterpret_i64
      {ins}
      local.tee $r
      call $finite
      if
        local.get $r
        call $box
        return
      end
    end
    i32.const {code}
    local.get $a
    local.get $b
    call $rt_arith)"#
        );
    }
    // ~/（割って小数点以下を捨てる）
    s.push_str(
        r#"
  (func $op_tdiv (param $a i64) (param $b i64) (result i64) (local $r f64)
    local.get $a
    local.get $b
    call $both_num
    if
      local.get $a
      f64.reinterpret_i64
      local.get $b
      f64.reinterpret_i64
      f64.div
      f64.trunc
      local.tee $r
      call $finite
      if
        local.get $r
        call $box
        return
      end
    end
    i32.const 9
    local.get $a
    local.get $b
    call $rt_arith)"#,
    );
    for (name, ins, code) in FAST_CMP {
        let _ = write!(
            s,
            r#"
  (func $op_{name} (param $a i64) (param $b i64) (result i64)
    local.get $a
    local.get $b
    call $both_num
    if
      local.get $a
      f64.reinterpret_i64
      local.get $b
      f64.reinterpret_i64
      {ins}
      call $bool
      return
    end
    i32.const {code}
    local.get $a
    local.get $b
    call $rt_cmp)"#
        );
    }
    s.push_str(
        r#"
  (func $op_neg (param $a i64) (result i64)
    local.get $a
    i64.const 51
    i64.shr_u
    i64.const 0x1FFF
    i64.ne
    if
      local.get $a
      f64.reinterpret_i64
      f64.neg
      call $box
      return
    end
    local.get $a
    call $rt_neg)"#,
    );
    s
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum ScopeKind {
    Main,
    Call,
    Child,
    LoopIter,
    ClosureArg,
}

struct Var {
    name: String,
    slot: String,
    global: bool,
    definite: bool,
}

struct Scope {
    kind: ScopeKind,
    vars: Vec<Var>,
    /// 処理引数（名前 → クロージャを持つ local）
    procs: Vec<(String, String)>,
    cur: String,
    cur_global: bool,
    cond_base: usize,
    /// くり返しの深さ（Loop・Map などの中で作られたか）
    rep: usize,
}

#[derive(Clone, PartialEq)]
enum FnKind {
    Main,
    User(String),
    Closure,
}

struct Func {
    kind: FnKind,
    locals: Vec<(String, &'static str)>,
    code: String,
    scopes: Vec<Scope>,
    catches: Vec<String>,
    /// (Break で抜ける先, Loop のスコープの位置)
    loops: Vec<(String, usize)>,
    /// (外側の関数の local, この関数の local)
    captures: Vec<(String, String)>,
    cond_depth: usize,
    /// エラーの行（いちばん内側の Pipeline）
    lines: Vec<(usize, usize)>,
    n: usize,
}

impl Func {
    fn new(kind: FnKind) -> Func {
        Func {
            kind,
            locals: vec![("$sig".into(), "i64")],
            code: String::new(),
            scopes: vec![],
            catches: vec![],
            loops: vec![],
            captures: vec![],
            cond_depth: 0,
            lines: vec![],
            n: 0,
        }
    }
}

#[derive(Clone)]
struct UserFn {
    params: Vec<Param>,
    wat: String,
}

/// `Use` が読むファイルの探し方（CLI はディスク，Playground はブラウザの中のファイル）
pub trait ModuleLoader {
    /// 書かれたパスを，ファイルを一意に表す key にする
    fn resolve(&self, path: &str, importer: Option<&str>) -> String;
    /// 中身。読めなければ Err（かっこの中に出す説明）
    fn read(&self, key: &str) -> Result<String, String>;
    /// エラーに出すときのファイルの名前
    fn display(&self, key: &str) -> String {
        key.to_string()
    }
}

/// ディスクのファイル
pub struct FileLoader;

impl ModuleLoader for FileLoader {
    fn resolve(&self, path: &str, importer: Option<&str>) -> String {
        let cwd = std::env::current_dir().unwrap_or_default();
        let base = match importer {
            Some(i) => {
                let p = std::path::Path::new(i);
                let abs = if p.is_absolute() { p.to_path_buf() } else { cwd.join(p) };
                abs.parent().map(|x| x.to_path_buf()).unwrap_or(cwd.clone())
            }
            None => cwd,
        };
        normpath(&base.join(path).to_string_lossy())
    }
    fn read(&self, key: &str) -> Result<String, String> {
        match std::fs::read_to_string(key) {
            Ok(s) => Ok(s),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(format!("no such file: {key}")),
            Err(e) => {
                let text = e.to_string();
                let text = text.split(" (os error").next().unwrap_or(&text).to_string();
                Err(match e.raw_os_error() {
                    Some(code) => format!("[Errno {code}] {text}: '{key}'"),
                    None => text,
                })
            }
        }
    }
    fn display(&self, key: &str) -> String {
        let cwd = normpath(&std::env::current_dir().unwrap_or_default().to_string_lossy());
        relpath(key, &cwd)
    }
}

/// Playground のファイル（パス → 中身）
pub struct VirtualLoader {
    pub files: HashMap<String, String>,
}

impl ModuleLoader for VirtualLoader {
    fn resolve(&self, path: &str, importer: Option<&str>) -> String {
        let joined = if let Some(p) = path.strip_prefix('/') {
            p.trim_start_matches('/').to_string()
        } else {
            let dir = importer.and_then(|i| i.rsplit_once('/').map(|(d, _)| d.to_string())).unwrap_or_default();
            if dir.is_empty() { path.to_string() } else { format!("{dir}/{path}") }
        };
        normpath(&joined)
    }
    fn read(&self, key: &str) -> Result<String, String> {
        self.files
            .iter()
            .find(|(k, _)| normpath(k.trim_start_matches('/')) == key)
            .map(|(_, v)| v.clone())
            .ok_or_else(|| format!("no file '{key}' in the Playground"))
    }
}

/// `a/./b/../c` → `a/c`（Python の normpath）
pub fn normpath(p: &str) -> String {
    let abs = p.starts_with('/');
    let mut parts: Vec<&str> = vec![];
    for c in p.split('/') {
        match c {
            "" | "." => {}
            ".." => {
                if parts.last().is_some_and(|x| *x != "..") {
                    parts.pop();
                } else if !abs {
                    parts.push("..");
                }
            }
            _ => parts.push(c),
        }
    }
    let body = parts.join("/");
    if abs {
        format!("/{body}")
    } else if body.is_empty() {
        ".".into()
    } else {
        body
    }
}

/// base から見た path（Python の os.path.relpath）
fn relpath(path: &str, base: &str) -> String {
    let a: Vec<&str> = path.split('/').filter(|x| !x.is_empty()).collect();
    let b: Vec<&str> = base.split('/').filter(|x| !x.is_empty()).collect();
    let common = a.iter().zip(b.iter()).take_while(|(x, y)| x == y).count();
    let mut out: Vec<&str> = vec![".."; b.len() - common];
    out.extend(&a[common..]);
    if out.is_empty() { ".".into() } else { out.join("/") }
}

/// 読んだファイル（コンパイルは 1 回だけ）
struct Loaded {
    id: usize,
    shown: String,
    exports: Vec<(String, UserFn)>,
}

/// `Use` 1 つぶんの，本体の始めにすること
enum UseStep {
    /// ファイルの本体を（まだなら）動かす
    Run { id: usize, shown: String },
    /// エラーを起こす
    Raise { ty: &'static str, msg: String },
}

/// 値が `@` を書きかえない・名前を束縛しない式か（子の環境を作らずに計算してよいか）
fn is_simple(node: &Node) -> bool {
    match &node.kind {
        Kind::Literal(Lit::List(items)) => items.iter().all(is_simple),
        Kind::Literal(_) | Kind::Variable(_) | Kind::Implicit => true,
        Kind::Binary { left, right, .. } => is_simple(left) && is_simple(right),
        Kind::Unary { right, .. } => is_simple(right),
        Kind::Index { target, index } => is_simple(target) && is_simple(index),
        Kind::Dict { values, .. } => values.iter().all(is_simple),
        Kind::Interp(parts) => parts.iter().all(|p| match p {
            StrPart::Text(_) => true,
            StrPart::Expr(e) => is_simple(e),
        }),
        Kind::Fixed { expr, .. } => is_simple(expr),
        _ => false,
    }
}

/// 名前を最後に読むところを集める（後ろから，生きている名前を数える）。
/// くり返す部分（Loop・Map の本体，クロージャ）は別の範囲として調べ，外からは「全部読む」とみなす
fn last_uses(node: &Node, live: &mut HashSet<String>, out: &mut HashSet<*const Node>, user: &HashSet<String>) {
    let repeated = |n: &Node, live: &mut HashSet<String>, out: &mut HashSet<*const Node>| {
        let mut inner = HashSet::new();
        last_uses(n, &mut inner, out, user);
        live.extend(inner);
    };
    match &node.kind {
        Kind::Variable(name) => {
            if !live.contains(name) {
                out.insert(node as *const Node);
                live.insert(name.clone());
            }
        }
        Kind::Bind { target } => {
            if !matches!(target.kind, Kind::Variable(_)) {
                let mut inner = HashSet::new();
                last_uses(target, &mut inner, &mut HashSet::new(), user);
                live.extend(inner);
            }
        }
        Kind::Check { branches, .. } => {
            let live_out = live.clone();
            let mut l = live_out.clone();
            for br in branches.iter().rev() {
                let Kind::Branch { condition, block } = &br.kind else { continue };
                let mut lb = live_out.clone();
                last_uses(block, &mut lb, out, user);
                lb.extend(l);
                if let Some(c) = condition {
                    last_uses(c, &mut lb, out, user);
                }
                l = lb;
            }
            *live = l;
        }
        Kind::TryCatch { try_block, catch_block, .. } => {
            let mut lc = live.clone();
            last_uses(catch_block, &mut lc, out, user);
            live.extend(lc);
            last_uses(try_block, live, out, user);
        }
        Kind::Loop { block, .. } => repeated(block, live, out),
        Kind::BlockArg { .. } => repeated(node_children_first(node), live, out),
        Kind::Stream { block, init, labeled, .. } => {
            if let Some(l) = labeled {
                for n in l.iter().rev() {
                    repeated(n, live, out);
                }
            }
            repeated(block, live, out);
            if let Some(i) = init {
                last_uses(i, live, out, user);
            }
        }
        Kind::FunctionDef { block, .. } => {
            let mut inner = HashSet::new();
            last_uses(block, &mut inner, out, user);
        }
        Kind::Call { name, args, block_arg } if user.contains(name) => {
            // 利用者の関数への引数は，処理引数としてくり返し呼ばれることがある
            // （その中では値を手放さない）
            let mut none = HashSet::new();
            if let Some(b) = block_arg {
                repeated(b, live, &mut none);
            }
            if let Some(a) = args {
                for n in a.iter().rev() {
                    repeated(n, live, &mut none);
                }
            }
        }
        _ => {
            let mut kids: Vec<&Node> = vec![];
            node.for_each_child(&mut |c| kids.push(unsafe { &*(c as *const Node) }));
            for c in kids.into_iter().rev() {
                last_uses(c, live, out, user);
            }
        }
    }
}

fn node_children_first(node: &Node) -> &Node {
    match &node.kind {
        Kind::BlockArg { block, .. } => block,
        _ => node,
    }
}

/// その式が，計算を始めたときの `@` を読むか（大きめに見積もってよい）
fn reads_cur(node: &Node) -> bool {
    match &node.kind {
        Kind::Implicit => true,
        Kind::Variable(_) | Kind::Use { .. } | Kind::FunctionDef { .. } => false,
        Kind::Literal(Lit::List(items)) => items.iter().any(reads_cur),
        Kind::Literal(_) => false,
        Kind::Dict { values, .. } => values.iter().any(reads_cur),
        Kind::Binary { left, right, .. } => reads_cur(left) || reads_cur(right),
        Kind::Unary { right, .. } => reads_cur(right),
        Kind::Index { target, index } => reads_cur(target) || reads_cur(index),
        Kind::Interp(parts) => parts.iter().any(|p| match p {
            StrPart::Text(_) => false,
            StrPart::Expr(e) => reads_cur(e),
        }),
        Kind::Fixed { expr, .. } => reads_cur(expr),
        Kind::Pipeline { nodes, .. } => nodes.first().is_some_and(reads_cur),
        Kind::Grouped { pipeline } => reads_cur(pipeline),
        Kind::Conditional { pipeline, condition } => reads_cur(condition) || reads_cur(pipeline),
        Kind::Block { pipelines } => {
            pipelines.iter().all(|p| matches!(p.kind, Kind::Conditional { .. })) || pipelines.iter().any(reads_cur)
        }
        Kind::ArgList(items) => items.iter().any(reads_cur),
        _ => true,
    }
}

/// 名前を束縛するところをすべて集める（大きめに見積もってよい）
fn collect_binds(node: &Node, out: &mut BTreeSet<String>) {
    match &node.kind {
        Kind::Bind { target } => {
            if let Kind::Variable(n) = &target.kind {
                out.insert(n.clone());
            }
        }
        Kind::Destructure(names) => {
            out.extend(names.iter().cloned());
        }
        _ => {}
    }
    node.for_each_child(&mut |c| collect_binds(c, out));
}

fn wat_str_bytes(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 3);
    for b in bytes {
        let _ = write!(s, "\\{:02x}", b);
    }
    s
}

pub struct Compiler {
    fns: Vec<Func>,
    done: Vec<String>,
    table: Vec<String>,
    strings: Vec<u8>,
    str_ids: HashMap<String, usize>,
    str_list: Vec<(usize, usize)>,
    builtins: HashSet<String>,
    used_builtins: BTreeSet<String>,
    user: HashMap<String, UserFn>,
    /// いまコンパイルしているファイルの名前の前置き（本体は ""）
    prefix: String,
    loader: Box<dyn ModuleLoader>,
    loaded: HashMap<String, Loaded>,
    loading: Vec<String>,
    /// ファイルの本体の数
    n_modules: usize,
    global_names: BTreeSet<String>,
    global_ids: HashMap<String, usize>,
    fn_caps: BTreeMap<String, BTreeSet<String>>,
    fn_ids: HashMap<String, usize>,
    label_n: usize,
    /// いま計算している式が，パイプラインの段階そのものか
    stage_pos: bool,
    /// くり返しの深さ
    rep: usize,
    /// 名前を最後に読むところ（ここで値を手放してよい）
    last_uses: HashSet<*const Node>,
    pub errors: Vec<String>,
}

pub fn compile(program: &Node, builtins: HashSet<String>) -> Result<String, String> {
    compile_with(program, builtins, Box::new(FileLoader), None)
}

/// file は本体のファイルの key（`Use` のパスはそのフォルダーから探す）
pub fn compile_with(
    program: &Node,
    builtins: HashSet<String>,
    loader: Box<dyn ModuleLoader>,
    file: Option<String>,
) -> Result<String, String> {
    let mut c = Compiler {
        fns: vec![],
        done: vec![],
        table: vec![],
        strings: vec![],
        str_ids: HashMap::new(),
        str_list: vec![],
        builtins,
        used_builtins: BTreeSet::new(),
        user: HashMap::new(),
        prefix: String::new(),
        loader,
        loaded: HashMap::new(),
        loading: vec![],
        n_modules: 0,
        global_names: BTreeSet::new(),
        global_ids: HashMap::new(),
        fn_caps: BTreeMap::new(),
        fn_ids: HashMap::new(),
        label_n: 0,
        stage_pos: false,
        rep: 0,
        last_uses: HashSet::new(),
        errors: vec![],
    };
    c.program(program, file.as_deref(), "$main_body")?;
    if !c.errors.is_empty() {
        return Err(c.errors.join("\n"));
    }
    Ok(c.module())
}

impl Compiler {
    // ---- 出力の道具 ----

    fn f(&mut self) -> &mut Func {
        self.fns.last_mut().unwrap()
    }

    fn e(&mut self, s: &str) {
        let f = self.f();
        f.code.push_str("    ");
        f.code.push_str(s);
        f.code.push('\n');
    }

    fn local(&mut self, ty: &'static str) -> String {
        let f = self.f();
        f.n += 1;
        let name = format!("$l{}", f.n);
        f.locals.push((name.clone(), ty));
        name
    }

    fn label(&mut self) -> String {
        self.label_n += 1;
        format!("$L{}", self.label_n)
    }

    fn unsupported(&mut self, what: &str, node: &Node) {
        let msg = format!("popc: {what} is not supported yet (line {})", node.line);
        if !self.errors.contains(&msg) {
            self.errors.push(msg);
        }
    }

    /// ソースの文字列（消えない値）の global
    fn str_global(&mut self, s: &str) -> String {
        if let Some(id) = self.str_ids.get(s) {
            return format!("$s{id}");
        }
        let id = self.str_list.len();
        let off = self.strings.len();
        self.strings.extend_from_slice(s.as_bytes());
        self.str_list.push((off, s.len()));
        self.str_ids.insert(s.to_string(), id);
        format!("$s{id}")
    }

    fn push_str(&mut self, s: &str) {
        let g = self.str_global(s);
        self.e(&format!("global.get {g}"));
    }

    fn global_var(&mut self, name: &str) -> String {
        let key = format!("{}{name}", self.prefix);
        self.global_key(&key)
    }

    fn global_key(&mut self, key: &str) -> String {
        let n = self.global_ids.len();
        let id = *self.global_ids.entry(key.to_string()).or_insert(n);
        format!("$g{id}")
    }

    fn line(&self) -> (usize, usize) {
        self.fns.last().unwrap().lines.last().copied().unwrap_or((0, 0))
    }

    fn drop_v(&mut self) {
        self.e("call $drop");
    }

    // ---- エラーと印 ----

    /// 直前の呼び出しの値（スタックの上）が印なら，Catch へ飛ぶか関数から返す
    fn chk(&mut self) {
        let (l, c) = self.line();
        self.chk_at(l, c, None, false);
    }

    /// origin: ブロック引数を渡した呼び出しなら，その印の local（その呼び出しへ戻ってきた Break / Return を受け取る）。
    /// plain_jumps: 処理引数の呼び出し（戻り先のない Break / Return をここで受け取る）
    fn chk_at(&mut self, line: usize, col: usize, origin: Option<&str>, plain_jumps: bool) {
        self.e("local.tee $sig");
        self.e("i64.const 48");
        self.e("i64.shr_u");
        self.e("i64.const 0xFFFE");
        self.e("i64.eq");
        self.e("if");
        self.e(&format!("i32.const {line}"));
        self.e(&format!("i32.const {col}"));
        self.e("call $rt_err_line");
        if origin.is_some() || plain_jumps {
            self.e("local.get $sig");
            self.e(&format!("i64.const {SIG_ERROR}"));
            self.e("i64.ne");
            self.e("if");
            self.e("call $rt_jump_origin");
            match origin {
                Some(o) => self.e(&format!("local.get {o}")),
                None => self.e("i32.const 0"),
            }
            self.e("i32.eq");
            self.e("if");
            self.e("local.get $sig");
            self.e(&format!("i64.const {SIG_BREAK}"));
            self.e("i64.eq");
            self.e("if");
            self.e("call $rt_jump_take");
            if origin.is_some() || !self.fns.last().unwrap().loops.is_empty() {
                self.jump(true);
            } else {
                self.e("local.set $sig");
                self.e("i32.const 1");
                self.e("local.get $sig");
                self.e("i32.const 0");
                self.e("call $rt_jump");
                self.e("return");
            }
            self.e("else");
            self.e("call $rt_jump_take");
            if origin.is_some() || matches!(self.fns.last().unwrap().kind, FnKind::User(_)) {
                self.jump(false);
            } else {
                self.e("local.set $sig");
                self.e("i32.const 2");
                self.e("local.get $sig");
                self.e("i32.const 0");
                self.e("call $rt_jump");
                self.e("return");
            }
            self.e("end");
            self.e("end");
            self.e("end");
        }
        if let Some(catch) = self.fns.last().unwrap().catches.last().cloned() {
            self.e("local.get $sig");
            self.e(&format!("i64.const {SIG_ERROR}"));
            self.e("i64.eq");
            self.e(&format!("br_if {catch}"));
        }
        self.e("local.get $sig");
        self.e("return");
        self.e("end");
        self.e("local.get $sig");
    }

    /// 直前の rt_bool / $truth の値（i32）が -1 ならエラー
    fn chk_i32(&mut self) {
        let t = self.local("i32");
        self.e(&format!("local.tee {t}"));
        self.e("i32.const -1");
        self.e("i32.eq");
        self.e("if");
        self.e(&format!("i64.const {SIG_ERROR}"));
        self.chk();
        self.e("drop");
        self.e("end");
        self.e(&format!("local.get {t}"));
    }

    /// エラーを起こす（スタックは変えない。実行はここから先へ進まない）
    fn raise(&mut self, ty: &str, msg: &str) {
        self.push_str(ty);
        self.push_str(msg);
        self.e("call $rt_raise");
        self.chk();
        self.e("drop");
    }

    /// エラーを起こして，値の形のスタックにする（式の代わりに使う）
    fn raise_value(&mut self, ty: &str, msg: &str) {
        self.raise(ty, msg);
        self.e(&format!("i64.const {NULL}"));
    }

    // ---- スコープ ----

    fn push_scope(&mut self, kind: ScopeKind, cur: String) {
        let f = self.f();
        let cond_base = f.cond_depth;
        let rep = self.rep;
        let f = self.f();
        f.scopes.push(Scope { kind, vars: vec![], procs: vec![], cur, cur_global: false, cond_base, rep });
    }

    /// 新しいスコープを作り，スタックの上の値（持ち主ごと）を `@` にする
    fn enter(&mut self, kind: ScopeKind) {
        let cur = self.local("i64");
        self.e(&format!("local.set {cur}"));
        self.push_scope(kind, cur);
    }

    /// スコープの値を手放すコード（スコープは残す）
    fn emit_scope_drops(&mut self, index: usize) {
        let f = self.fns.last().unwrap();
        let s = &f.scopes[index];
        let mut slots: Vec<String> = s.vars.iter().filter(|v| !v.global).map(|v| v.slot.clone()).collect();
        slots.extend(s.procs.iter().map(|p| p.1.clone()));
        if !s.cur_global {
            slots.push(s.cur.clone());
        }
        for slot in slots {
            self.e(&format!("local.get {slot}"));
            self.e("call $drop");
            self.e(&format!("i64.const {UNDEF}"));
            self.e(&format!("local.set {slot}"));
        }
    }

    fn exit(&mut self) {
        let i = self.fns.last().unwrap().scopes.len() - 1;
        self.emit_scope_drops(i);
        self.f().scopes.pop();
    }

    fn cur(&self) -> String {
        self.fns.last().unwrap().scopes.last().unwrap().cur.clone()
    }

    fn get_cur(&mut self) {
        let c = self.cur();
        self.e(&format!("local.get {c}"));
        self.e("call $dup");
    }

    /// スタックの上の値（持ち主ごと）を `@` にする
    fn set_cur(&mut self) {
        let c = self.cur();
        let t = self.local("i64");
        self.e(&format!("local.set {t}"));
        self.e(&format!("local.get {c}"));
        self.e("call $drop");
        self.e(&format!("local.get {t}"));
        self.e(&format!("local.set {c}"));
    }

    /// スタックの上の値（持ち主ごと）を，いまのスコープの名前に結び付ける（値はスタックから消える）
    fn bind(&mut self, name: &str) {
        let (fi, si) = (self.fns.len() - 1, self.fns.last().unwrap().scopes.len() - 1);
        let definite = {
            let f = &self.fns[fi];
            f.cond_depth == f.scopes[si].cond_base
        };
        let existing = self.fns[fi].scopes[si].vars.iter().position(|v| v.name == name);
        let (slot, global) = match existing {
            Some(i) => {
                let v = &mut self.fns[fi].scopes[si].vars[i];
                v.definite |= definite;
                (v.slot.clone(), v.global)
            }
            None => {
                let global = self.fns[fi].scopes[si].kind == ScopeKind::Main;
                let slot = if global { self.global_var(name) } else { self.local("i64") };
                self.fns[fi].scopes[si].vars.push(Var { name: name.to_string(), slot: slot.clone(), global, definite });
                (slot, global)
            }
        };
        let (get, set) = if global { ("global.get", "global.set") } else { ("local.get", "local.set") };
        self.e(&format!("{get} {slot}"));
        self.e("call $drop");
        self.e(&format!("{set} {slot}"));
    }

    fn bind_proc(&mut self, name: &str) {
        let slot = self.local("i64");
        self.e(&format!("local.set {slot}"));
        self.f().scopes.last_mut().unwrap().procs.push((name.to_string(), slot));
    }

    /// `as a` / `as (a, b)`: スタックの上の値（持ち主ごと）を別名に結び付ける
    fn bind_aliases(&mut self, names: &[String]) {
        if names.is_empty() {
            self.drop_v();
            return;
        }
        if names.len() == 1 {
            self.bind(&names[0]);
            return;
        }
        self.e(&format!("i32.const {}", names.len()));
        self.e("i32.const 1");
        self.e("call $rt_destructure");
        self.chk();
        let t = self.local("i64");
        self.e(&format!("local.set {t}"));
        for (i, n) in names.iter().enumerate() {
            self.e(&format!("local.get {t}"));
            self.e(&format!("i32.const {i}"));
            self.e("call $rt_seq_get");
            self.bind(n);
        }
        self.e(&format!("local.get {t}"));
        self.drop_v();
    }

    /// 別名を，いまの `@` から結び付ける
    fn bind_aliases_from_cur(&mut self, names: &[String]) {
        if !names.is_empty() {
            self.get_cur();
            self.bind_aliases(names);
        }
    }

    /// 外側の関数の local を，この関数（クロージャ）へ持ちこむ
    fn capture(&mut self, k: usize, j: usize, slot: &str) -> String {
        if k == j {
            return slot.to_string();
        }
        let outer = self.capture(k - 1, j, slot);
        if let Some((_, mine)) = self.fns[k].captures.iter().find(|(o, _)| *o == outer) {
            return mine.clone();
        }
        let f = &mut self.fns[k];
        f.n += 1;
        let mine = format!("$l{}", f.n);
        f.locals.push((mine.clone(), "i64"));
        f.captures.push((outer, mine.clone()));
        mine
    }

    /// 名前を読むコード（値は新しい持ち主）
    fn read_var(&mut self, name: &str) {
        enum Cand {
            Local(String),
            Global(String),
            FnGlobal(String),
        }
        let mut cands: Vec<Cand> = vec![];
        let k = self.fns.len() - 1;
        let mut j = k;
        'outer: loop {
            let nscopes = self.fns[j].scopes.len();
            for si in (0..nscopes).rev() {
                let (found, kind) = {
                    let s = &self.fns[j].scopes[si];
                    (s.vars.iter().find(|v| v.name == name).map(|v| (v.slot.clone(), v.global, v.definite)), s.kind)
                };
                if let Some((slot, global, definite)) = found {
                    if global {
                        cands.push(Cand::Global(slot));
                    } else {
                        let s = self.capture(k, j, &slot);
                        cands.push(Cand::Local(s));
                    }
                    if definite {
                        break 'outer;
                    }
                }
                if kind == ScopeKind::Call {
                    if self.global_names.contains(name) {
                        let FnKind::User(fname) = self.fns[j].kind.clone() else { unreachable!() };
                        let key = format!("{}{name}", self.prefix);
                        self.fn_caps.entry(fname.clone()).or_default().insert(key);
                        cands.push(Cand::FnGlobal(fname));
                    }
                    break 'outer;
                }
            }
            if self.fns[j].kind == FnKind::Closure && j > 0 {
                j -= 1;
            } else {
                break;
            }
        }
        let n = cands.len();
        let last_definite = matches!(cands.last(), Some(Cand::Local(_)) | Some(Cand::Global(_)))
            && n > 0
            && self.is_definite_last(name);
        let emit_get = |c: &mut Compiler, cand: &Cand| match cand {
            Cand::Local(s) => c.e(&format!("local.get {s}")),
            Cand::Global(s) => c.e(&format!("global.get {s}")),
            Cand::FnGlobal(f) => {
                let fid = c.fn_id(f);
                let g = c.global_var(name);
                let cap = format!("$cap{fid}_{}", &g[2..]);
                c.e(&format!("global.get $def{fid}"));
                c.e("if (result i64)");
                c.e(&format!("global.get {cap}"));
                c.e("else");
                c.e(&format!("global.get {g}"));
                c.e("end");
            }
        };
        if n == 1 && last_definite {
            emit_get(self, &cands[0]);
            self.e("call $dup");
            return;
        }
        let done = self.label();
        let t = self.local("i64");
        self.e(&format!("block {done} (result i64)"));
        for cand in &cands {
            emit_get(self, cand);
            self.e(&format!("local.tee {t}"));
            self.e(&format!("local.get {t}"));
            self.e(&format!("i64.const {UNDEF}"));
            self.e("i64.ne");
            self.e(&format!("br_if {done}"));
            self.e("drop");
        }
        self.e("i32.const 0");
        self.push_str(name);
        self.e("call $rt_raise_name");
        self.chk();
        self.e("end");
        self.e("call $dup");
    }

    /// 最後に読むところで，名前の値を持ち主ごと取り出す（できたら true）
    fn move_var(&mut self, name: &str) -> bool {
        let rep = self.rep;
        let f = self.fns.last().unwrap();
        for s in f.scopes.iter().rev() {
            if let Some(v) = s.vars.iter().find(|v| v.name == name) {
                if v.global || !v.definite || s.rep != rep {
                    return false;
                }
                let slot = v.slot.clone();
                self.e(&format!("local.get {slot}"));
                self.e(&format!("i64.const {UNDEF}"));
                self.e(&format!("local.set {slot}"));
                return true;
            }
            if s.kind == ScopeKind::Call {
                return false;
            }
        }
        false
    }

    fn is_definite_last(&self, name: &str) -> bool {
        // read_var で最後に見つけた候補が「必ず束縛済み」か（候補が 1 つのときだけ使う）
        let k = self.fns.len() - 1;
        let mut j = k;
        loop {
            for s in self.fns[j].scopes.iter().rev() {
                if let Some(v) = s.vars.iter().find(|v| v.name == name) {
                    if v.definite {
                        return true;
                    }
                }
                if s.kind == ScopeKind::Call {
                    return false;
                }
            }
            if self.fns[j].kind == FnKind::Closure && j > 0 {
                j -= 1;
            } else {
                return false;
            }
        }
    }

    fn fn_id(&mut self, name: &str) -> usize {
        let n = self.fn_ids.len();
        *self.fn_ids.entry(name.to_string()).or_insert(n)
    }

    /// 処理引数の名前を探す（クロージャを持つ local）
    fn find_proc(&mut self, name: &str) -> Option<String> {
        let k = self.fns.len() - 1;
        let mut j = k;
        loop {
            let nscopes = self.fns[j].scopes.len();
            for si in (0..nscopes).rev() {
                let (found, kind) = {
                    let s = &self.fns[j].scopes[si];
                    (s.procs.iter().rev().find(|p| p.0 == name).map(|p| p.1.clone()), s.kind)
                };
                if let Some(slot) = found {
                    return Some(self.capture(k, j, &slot));
                }
                if kind == ScopeKind::Call {
                    return None;
                }
            }
            if self.fns[j].kind == FnKind::Closure && j > 0 {
                j -= 1;
            } else {
                return None;
            }
        }
    }

    /// Break / Return がここから届く先があるか（静的に）
    fn jump_target_exists(&self, is_break: bool) -> bool {
        let mut j = self.fns.len() - 1;
        loop {
            for s in self.fns[j].scopes.iter().rev() {
                if is_break && s.kind == ScopeKind::LoopIter {
                    return true;
                }
                if s.kind == ScopeKind::Call {
                    return !is_break;
                }
            }
            if self.fns[j].kind == FnKind::Closure && j > 0 {
                j -= 1;
            } else {
                return false;
            }
        }
    }

    /// Break（true）/ Return（false）。スタックの上の値（持ち主ごと）を運ぶ。このあとは実行されない
    fn jump(&mut self, is_break: bool) {
        let f = self.fns.last().unwrap();
        if is_break {
            if let Some((label, scope_i)) = f.loops.last().cloned() {
                let n = f.scopes.len();
                for i in (scope_i..n).rev() {
                    self.emit_scope_drops(i);
                }
                self.e(&format!("br {label}"));
                return;
            }
        } else if matches!(f.kind, FnKind::User(_)) {
            let n = f.scopes.len();
            for i in (0..n).rev() {
                self.emit_scope_drops(i);
            }
            self.e("return");
            return;
        }
        if f.kind == FnKind::Closure && self.jump_target_exists(is_break) {
            let t = self.local("i64");
            self.e(&format!("local.set {t}"));
            self.e(&format!("i32.const {}", if is_break { 1 } else { 2 }));
            self.e(&format!("local.get {t}"));
            self.e("local.get $clo");
            self.e("call $rt_closure_origin");
            self.e("call $rt_jump");
            self.e("return");
            return;
        }
        self.drop_v();
        let msg = if is_break { "Break can only be used inside Loop" } else { "Return can only be used inside a pop function" };
        self.raise("RuntimeError", msg);
        self.e("unreachable");
    }

    // ---- プログラム ----

    /// ファイル 1 つ（本体か，`Use` で読んだもの）をコンパイルする
    fn program(&mut self, program: &Node, file: Option<&str>, body_name: &str) -> Result<(), String> {
        let Kind::Program { statements } = &program.kind else { unreachable!() };
        let local_names: Vec<String> = statements
            .iter()
            .filter_map(|st| if let Kind::FunctionDef { name, .. } = &st.kind { Some(name.clone()) } else { None })
            .collect();
        // 先に `Use` のファイルを読む（そのファイルの関数を，この中から呼べるように）
        let mut steps: Vec<(UseStep, (usize, usize))> = vec![];
        let mut imported: HashMap<String, UserFn> = HashMap::new();
        let mut origins: HashMap<String, (String, String)> = HashMap::new();
        for st in statements {
            let Kind::Use { path, names } = &st.kind else { continue };
            let at = (st.line, st.column);
            let key = self.loader.resolve(path, file);
            if let Some(i) = self.loading.iter().position(|k| *k == key) {
                let mut chain: Vec<String> = self.loading[i..].iter().map(|k| self.loader.display(k)).collect();
                chain.push(self.loader.display(&key));
                steps.push((UseStep::Raise { ty: "RuntimeError", msg: format!("Files use each other in a circle: {}", chain.join(" -> ")) }, at));
                break;
            }
            if !self.loaded.contains_key(&key) {
                let source = match self.loader.read(&key) {
                    Ok(s) => s,
                    Err(detail) => {
                        steps.push((UseStep::Raise { ty: "IOError", msg: format!("Use: cannot read '{path}' ({detail})") }, at));
                        break;
                    }
                };
                let shown = self.loader.display(&key);
                let module = crate::parser::parse_source(&source).map_err(|m| format!("SyntaxError: {shown}: {m}"))?;
                // 構文木は最後まで使う（last_uses が場所を覚えている）
                let module: &'static Node = Box::leak(Box::new(module));
                let id = self.n_modules;
                self.n_modules += 1;
                let saved = (
                    std::mem::replace(&mut self.prefix, format!("m{id}:")),
                    std::mem::take(&mut self.user),
                    std::mem::take(&mut self.global_names),
                );
                self.loading.push(key.clone());
                let r = self.program(module, Some(&key), &format!("$mod{id}_body"));
                self.loading.pop();
                let exports: Vec<(String, UserFn)> = {
                    let Kind::Program { statements } = &module.kind else { unreachable!() };
                    statements
                        .iter()
                        .filter_map(|st| if let Kind::FunctionDef { name, .. } = &st.kind { Some(name.clone()) } else { None })
                        .filter_map(|n| self.user.get(&n).map(|u| (n, u.clone())))
                        .collect()
                };
                (self.prefix, self.user, self.global_names) = saved;
                r?;
                self.loaded.insert(key.clone(), Loaded { id, shown, exports });
            }
            let m = &self.loaded[&key];
            steps.push((UseStep::Run { id: m.id, shown: m.shown.clone() }, at));
            let all: Vec<String> = m.exports.iter().map(|(n, _)| n.clone()).collect();
            let wanted = names.clone().unwrap_or(all);
            let mut bad = None;
            for n in wanted {
                let Some((_, uf)) = m.exports.iter().find(|(x, _)| *x == n) else {
                    bad = Some(format!("'{path}' has no function '{n}'"));
                    break;
                };
                if local_names.contains(&n) {
                    bad = Some(format!(
                        "Function '{n}' is defined in this file and also comes from '{path}'; rename one, or choose names with Use(...)"
                    ));
                    break;
                }
                if let Some((k, p)) = origins.get(&n) {
                    if *k != key {
                        bad = Some(format!("Function '{n}' comes from both '{p}' and '{path}'; choose names with Use(...)"));
                        break;
                    }
                }
                origins.insert(n.clone(), (key.clone(), path.clone()));
                imported.insert(n, uf.clone());
            }
            if let Some(msg) = bad {
                steps.push((UseStep::Raise { ty: "NameError", msg }, at));
                break;
            }
        }
        let mut names = BTreeSet::new();
        for st in statements {
            if !matches!(st.kind, Kind::FunctionDef { .. }) {
                collect_binds(st, &mut names);
            }
        }
        self.global_names = names;
        let user_names: HashSet<String> = local_names.iter().cloned().chain(imported.keys().cloned()).collect();
        let mut live = HashSet::new();
        last_uses(program, &mut live, &mut self.last_uses, &user_names);
        self.user = imported;
        for st in statements {
            if let Kind::FunctionDef { name, params, .. } = &st.kind {
                let id = self.fn_id(&format!("{}{name}", self.prefix));
                self.user.insert(name.clone(), UserFn { params: params.clone(), wat: format!("$u{id}") });
            }
        }
        for st in statements {
            if let Kind::FunctionDef { name, params, block } = &st.kind {
                self.user_function(name, params, block);
            }
        }
        // 本体
        self.fns.push(Func::new(FnKind::Main));
        let cur = self.local("i64");
        self.push_scope(ScopeKind::Main, cur.clone());
        let gnames: Vec<String> = self.global_names.iter().cloned().collect();
        for n in gnames {
            let slot = self.global_var(&n);
            self.f().scopes[0].vars.push(Var { name: n, slot, global: true, definite: false });
        }
        let result = self.local("i64");
        self.e(&format!("i64.const {NULL}"));
        self.e(&format!("local.set {result}"));
        // `Use` のファイルの本体を動かす（1 回だけ）
        for (step, at) in steps {
            self.f().lines.push(at);
            match step {
                UseStep::Raise { ty, msg } => self.raise(ty, &msg),
                UseStep::Run { id, shown } => {
                    self.e(&format!("global.get $done{id}"));
                    self.e("i32.eqz");
                    self.e("if");
                    self.e("i32.const 1");
                    self.e(&format!("global.set $done{id}"));
                    self.e(&format!("call $mod{id}_body"));
                    let t = self.local("i64");
                    self.e(&format!("local.tee {t}"));
                    self.e("i64.const 48");
                    self.e("i64.shr_u");
                    self.e("i64.const 0xFFFE");
                    self.e("i64.eq");
                    self.e("if");
                    self.push_str(&shown);
                    self.e("call $rt_err_prefix");
                    self.e(&format!("local.get {t}"));
                    self.e("return");
                    self.e("end");
                    self.e(&format!("local.get {t}"));
                    self.drop_v();
                    self.e("end");
                }
            }
            self.f().lines.pop();
        }
        for st in statements {
            match &st.kind {
                Kind::Use { .. } => {}
                Kind::FunctionDef { name, .. } => {
                    let fid = self.fn_id(&format!("{}{name}", self.prefix));
                    let caps: Vec<String> = self.fn_caps.get(&format!("{}{name}", self.prefix)).map(|s| s.iter().cloned().collect()).unwrap_or_default();
                    for x in caps {
                        let g = self.global_key(&x);
                        self.e(&format!("global.get {g}"));
                        self.e("call $dup");
                        self.e(&format!("global.set $cap{fid}_{}", &g[2..]));
                    }
                    self.e("i32.const 1");
                    self.e(&format!("global.set $def{fid}"));
                }
                _ => {
                    self.e(&format!("i64.const {NULL}"));
                    self.set_cur();
                    self.statement(st);
                    self.keep_result(&result);
                }
            }
        }
        self.e(&format!("local.get {result}"));
        let f = self.fns.pop().unwrap();
        self.finish_fn(f, body_name, "(result i64)", "");
        Ok(())
    }

    /// 文の値（スキップなら UNDEF）がスタックにある。スキップでなければ result にする
    fn keep_result(&mut self, result: &str) {
        let t = self.local("i64");
        self.e(&format!("local.tee {t}"));
        self.e(&format!("i64.const {UNDEF}"));
        self.e("i64.ne");
        self.e("if");
        self.e(&format!("local.get {result}"));
        self.e("call $drop");
        self.e(&format!("local.get {t}"));
        self.e(&format!("local.set {result}"));
        self.e("end");
    }

    fn finish_fn(&mut self, f: Func, name: &str, sig: &str, entry: &str) {
        let mut s = String::new();
        let _ = writeln!(s, "  (func {name} {sig}");
        for (l, ty) in &f.locals {
            let _ = writeln!(s, "    (local {l} {ty})");
        }
        // local は UNDEF から始める（束縛される前に読まれたことが分かるように）
        for (l, ty) in &f.locals {
            if *ty == "i64" {
                let _ = writeln!(s, "    i64.const {UNDEF}\n    local.set {l}");
            }
        }
        s.push_str(entry);
        s.push_str(&f.code);
        s.push_str("  )\n");
        self.done.push(s);
    }

    // ---- 関数 ----

    fn user_function(&mut self, name: &str, params: &[Param], block: &Node) {
        let key = format!("{}{name}", self.prefix);
        let id = self.fn_id(&key);
        self.fns.push(Func::new(FnKind::User(key)));
        self.push_scope(ScopeKind::Call, "$cur".into());
        self.f().lines.push((block.line, block.column));
        self.bind_params(name, params, block);
        if !reads_cur(block) {
            self.kill_cur(true);
        }
        self.block(block);
        let t = self.local("i64");
        self.e(&format!("local.set {t}"));
        self.exit();
        self.e("local.get $named");
        self.drop_v();
        self.e(&format!("local.get {t}"));
        let f = self.fns.pop().unwrap();
        // $cur と $named は引数なので，UNDEF から始めない
        self.finish_fn(f, &format!("$u{id}_body"), "(param $cur i64) (param $named i64) (result i64)", "");
        let wrapper = format!(
            r#"  (func $u{id} (param $cur i64) (param $named i64) (result i64) (local $r i64)
    global.get $depth
    i32.const {MAX_CALL_DEPTH}
    i32.ge_s
    if
      local.get $cur
      call $drop
      local.get $named
      call $drop
      call $rt_too_deep
      return
    end
    global.get $depth
    i32.const 1
    i32.add
    global.set $depth
    local.get $cur
    local.get $named
    call $u{id}_body
    global.get $depth
    i32.const 1
    i32.sub
    global.set $depth
  )
"#
        );
        self.done.push(wrapper);
    }

    /// 呼び出しの値を引数に結び付ける（evaluator.py の _bind_params）
    fn bind_params(&mut self, fname: &str, params: &[Param], block: &Node) {
        if params.is_empty() {
            return;
        }
        let has_rest = params.last().unwrap().rest;
        let fixed: Vec<&Param> = if has_rest { params[..params.len() - 1].iter().collect() } else { params.iter().collect() };
        let single = params.len() == 1 && !has_rest;
        let fname_g = self.str_global(fname);
        let npos = self.local("i32");
        if single {
            self.e("local.get $cur");
            self.e("call $rt_tuple_len");
            self.e("i32.const 0");
            self.e("i32.ge_s");
            self.e("if");
            self.e(&format!("global.get {fname_g}"));
            self.e("local.get $cur");
            self.e("call $rt_expects1");
            self.chk();
            self.e("return");
            self.e("end");
            self.e("i32.const 1");
            self.e(&format!("local.set {npos}"));
        } else {
            self.e("local.get $cur");
            self.e("call $rt_tuple_len");
            self.e(&format!("local.tee {npos}"));
            self.e("i32.const 0");
            self.e("i32.lt_s");
            self.e("if");
            self.e("i32.const 1");
            self.e(&format!("local.set {npos}"));
            self.e("end");
        }
        let names: Vec<String> = fixed.iter().map(|p| p.name.clone()).collect();
        let defaults: String = fixed.iter().map(|p| if p.default.is_some() { '1' } else { '0' }).collect();
        let names_g = self.str_global(&names.join(","));
        let defaults_g = self.str_global(&defaults);
        let count_err = |c: &mut Compiler| {
            c.e(&format!("global.get {fname_g}"));
            c.e(&format!("global.get {names_g}"));
            c.e(&format!("global.get {defaults_g}"));
            c.e(&format!("i32.const {}", has_rest as i32));
            c.e("local.get $named");
            c.e(&format!("local.get {npos}"));
            c.e("call $rt_count_err");
            c.chk();
            c.e("return");
        };
        if !has_rest {
            self.e(&format!("local.get {npos}"));
            self.e(&format!("i32.const {}", fixed.len()));
            self.e("i32.gt_s");
            self.e("if");
            count_err(self);
            self.e("end");
        }
        let simple = fixed.iter().all(|p| p.kind == "any" && p.default.is_none());
        for (i, p) in fixed.iter().enumerate() {
            let v = self.local("i64");
            let pname_g = self.str_global(&p.name);
            // 位置の値
            self.e(&format!("local.get {npos}"));
            self.e(&format!("i32.const {i}"));
            self.e("i32.gt_s");
            self.e("if");
            self.e("local.get $cur");
            self.e(&format!("i32.const {i}"));
            self.e("call $rt_pos_get");
            self.e(&format!("local.set {v}"));
            if !simple || p.kind == "process" {
                self.e("local.get $named");
                self.e(&format!("global.get {pname_g}"));
                self.e("call $rt_named_get");
                self.e(&format!("i64.const {UNDEF}"));
                self.e("i64.ne");
                self.e("if");
                self.raise("TypeError", &format!("'{}' of '{fname}' is given twice (in parentheses and as a block)", p.name));
                self.e("end");
            }
            self.e("else");
            self.e("local.get $named");
            self.e(&format!("global.get {pname_g}"));
            self.e("call $rt_named_get");
            self.e(&format!("local.tee {v}"));
            self.e(&format!("i64.const {UNDEF}"));
            self.e("i64.eq");
            self.e("if");
            match &p.default {
                Some(d) => {
                    if p.kind == "process" {
                        self.closure(d, &[], None);
                        self.e(&format!("local.set {v}"));
                    } else {
                        // 既定値の式: 前の引数の名前が使える。`@` は 1 番目の値
                        self.e("local.get $cur");
                        self.e("i32.const 0");
                        self.e("call $rt_pos_get");
                        self.enter(ScopeKind::Child);
                        self.expr(d);
                        self.e(&format!("local.set {v}"));
                        self.exit();
                    }
                }
                None => count_err(self),
            }
            self.e("end");
            self.e("end");
            // 種類の検査
            self.e(&format!("local.get {v}"));
            self.e("call $rt_is_closure");
            if p.kind == "process" {
                self.e("i32.eqz");
                self.e("if");
                self.raise("TypeError", &format!("Pass '{}' of '{fname}' in parentheses: '>> {fname}(…)'", p.name));
                self.e("end");
                self.e(&format!("local.get {v}"));
                self.bind_proc(&p.name);
            } else {
                self.e("if");
                self.raise("TypeError", &format!("'{}' of '{fname}' is a value, not a process", p.name));
                self.e("end");
                self.e(&format!("local.get {v}"));
                self.bind(&p.name);
            }
        }
        if has_rest {
            let rest = params.last().unwrap();
            let rest_g = self.str_global(&rest.name);
            self.e("local.get $cur");
            self.e(&format!("i32.const {}", fixed.len()));
            self.e(&format!("global.get {fname_g}"));
            self.e(&format!("global.get {rest_g}"));
            self.e("call $rt_rest");
            self.chk();
            self.bind(&rest.name);
        }
        let _ = block;
    }

    /// 処理引数（クロージャ）を作る。値をスタックに残す
    fn closure(&mut self, body: &Node, aliases: &[String], origin: Option<&str>) {
        let idx = self.table.len();
        let wat = format!("$c{idx}");
        self.table.push(wat.clone());
        let line = self.line();
        let mut f = Func::new(FnKind::Closure);
        f.lines.push(line);
        self.fns.push(f);
        self.push_scope(ScopeKind::ClosureArg, "$arg".into());
        self.bind_aliases_from_cur(aliases);
        self.expr(body);
        let t = self.local("i64");
        self.e(&format!("local.set {t}"));
        self.exit();
        let caps = self.fns.last().unwrap().captures.clone();
        for (_, mine) in &caps {
            self.e(&format!("local.get {mine}"));
            self.e("call $drop");
        }
        self.e(&format!("local.get {t}"));
        let f = self.fns.pop().unwrap();
        let mut entry = String::new();
        for (i, (_, mine)) in caps.iter().enumerate() {
            let _ = writeln!(entry, "    local.get $clo\n    i32.const {i}\n    call $rt_closure_env\n    local.set {mine}");
        }
        self.finish_fn(f, &wat, "(param $clo i64) (param $arg i64) (result i64)", &entry);
        // 作るコード
        self.e(&format!("i32.const {idx}"));
        self.e(&format!("i32.const {}", caps.len()));
        self.e(&format!("i32.const {}", aliases.len()));
        match origin {
            Some(o) => self.e(&format!("local.get {o}")),
            None => self.e("i32.const 0"),
        }
        self.e("call $rt_closure_new");
        for (outer, _) in &caps {
            self.e(&format!("local.get {outer}"));
            self.e("call $dup");
            self.e("call $rt_closure_push");
        }
    }

    // ---- 文と式 ----

    /// 文（スキップされたら UNDEF を残す）
    fn statement(&mut self, node: &Node) {
        if let Kind::Conditional { pipeline, condition } = &node.kind {
            self.f().lines.push((node.line, node.column));
            self.expr(condition);
            self.e("i32.const 0");
            self.e("call $truth");
            self.chk_i32();
            self.e("if (result i64)");
            self.f().cond_depth += 1;
            self.expr(pipeline);
            self.f().cond_depth -= 1;
            self.e("else");
            self.e(&format!("i64.const {UNDEF}"));
            self.e("end");
            self.f().lines.pop();
        } else {
            self.expr(node);
        }
    }

    fn block(&mut self, node: &Node) {
        let Kind::Block { pipelines } = &node.kind else {
            self.expr(node);
            return;
        };
        let is_cond = |p: &Node| matches!(p.kind, Kind::Conditional { .. });
        let n = pipelines.len();
        // 最後の「スキップされない文」。それより前の文の値は使われない
        let last_nc = pipelines.iter().rposition(|p| !is_cond(p));
        // 入力の値を最後に使う文（0 は `@` をそのまま使う）
        let last_reader = (1..n).rev().find(|&i| reads_cur(&pipelines[i]));
        let need_input = last_reader.is_some() || last_nc.is_none();
        let result = self.local("i64");
        let input = self.local("i64");
        if need_input {
            self.get_cur();
            self.e(&format!("local.set {input}"));
        }
        if last_nc.is_none() {
            // すべてスキップされたら，入力の値がブロックの値
            self.e(&format!("local.get {input}"));
            self.e("call $dup");
        } else {
            self.e(&format!("i64.const {UNDEF}"));
        }
        self.e(&format!("local.set {result}"));
        for (i, st) in pipelines.iter().enumerate() {
            let reads = reads_cur(st);
            if i > 0 {
                self.kill_cur(true);
                if reads {
                    self.e(&format!("local.get {input}"));
                    if Some(i) == last_reader && last_nc.is_some() {
                        self.e(&format!("i64.const {UNDEF}"));
                        self.e(&format!("local.set {input}"));
                    } else {
                        self.e("call $dup");
                    }
                    self.set_cur();
                }
            } else if !reads {
                self.kill_cur(true);
            }
            self.statement(st);
            if last_nc.is_some_and(|l| i < l) {
                self.drop_v();
            } else {
                self.keep_result(&result);
            }
        }
        if need_input {
            self.e(&format!("local.get {input}"));
            self.drop_v();
        }
        self.e(&format!("local.get {result}"));
    }

    fn expr(&mut self, node: &Node) {
        let sp = std::mem::take(&mut self.stage_pos);
        match &node.kind {
            Kind::Literal(lit) => self.literal(lit, node),
            Kind::Dict { keys, values } => {
                let saved = self.save_cur_if(values.iter().any(|v| matches!(v.kind, Kind::Pipeline { .. })));
                self.e("call $rt_dict_new");
                for (k, v) in keys.iter().zip(values) {
                    self.push_str(k);
                    self.restore_cur_for(&saved, v);
                    self.expr(v);
                    self.e("call $rt_dict_put");
                }
                self.drop_saved(saved);
            }
            Kind::Variable(name) => {
                if !(self.last_uses.contains(&(node as *const Node)) && self.move_var(name)) {
                    self.read_var(name)
                }
            }
            Kind::Implicit => self.get_cur(),
            Kind::Binary { left, op, right } => self.binary(left, op, right),
            Kind::Unary { op, right } => {
                self.expr(right);
                if op == "-" {
                    self.e("call $op_neg");
                } else {
                    self.e("call $rt_not");
                }
                self.chk();
            }
            Kind::Index { target, index } => {
                self.expr(target);
                self.expr(index);
                self.e("call $rt_index");
                self.chk();
            }
            Kind::Interp(parts) => {
                self.e("call $rt_strbuf_new");
                for part in parts {
                    match part {
                        StrPart::Text(t) => {
                            self.push_str(t);
                            self.e("call $rt_strbuf_push");
                        }
                        StrPart::Expr(e) => {
                            let (inner, digits) = match &e.kind {
                                Kind::Fixed { expr, digits } => (&**expr, Some(*digits)),
                                _ => (e, None),
                            };
                            self.in_child_with_cur(inner);
                            match digits {
                                Some(d) => {
                                    self.e(&format!("i32.const {d}"));
                                    self.e("call $rt_strbuf_push_fixed");
                                    self.chk();
                                }
                                None => self.e("call $rt_strbuf_push"),
                            }
                        }
                    }
                }
                self.e("call $rt_strbuf_finish");
            }
            Kind::Fixed { expr, digits } => {
                self.e("call $rt_strbuf_new");
                self.in_child_with_cur(expr);
                self.e(&format!("i32.const {digits}"));
                self.e("call $rt_strbuf_push_fixed");
                self.chk();
                self.e("call $rt_strbuf_finish");
            }
            Kind::Bind { target } => match &target.kind {
                Kind::Variable(name) => {
                    self.take_cur(sp);
                    let t = self.local("i64");
                    self.e(&format!("local.tee {t}"));
                    self.e("call $dup");
                    self.bind(name);
                    self.e(&format!("local.get {t}"));
                }
                Kind::Index { .. } => self.raise_value("RuntimeError", "Collection assignment is not supported; use Set or Update"),
                _ => self.raise_value("RuntimeError", "Invalid bind target"),
            },
            Kind::Destructure(names) => {
                self.get_cur();
                self.e(&format!("i32.const {}", names.len()));
                self.e("i32.const 0");
                self.e("call $rt_destructure");
                self.chk();
                let t = self.local("i64");
                self.e(&format!("local.set {t}"));
                for (i, n) in names.iter().enumerate() {
                    self.e(&format!("local.get {t}"));
                    self.e(&format!("i32.const {i}"));
                    self.e("call $rt_seq_get");
                    self.bind(n);
                }
                self.e(&format!("local.get {t}"));
            }
            Kind::Grouped { pipeline } => {
                let saved = self.local("i64");
                self.get_cur();
                self.e(&format!("local.set {saved}"));
                self.expr(pipeline);
                self.e(&format!("local.get {saved}"));
                self.set_cur();
            }
            Kind::Pipeline { .. } => self.pipeline(node),
            Kind::Conditional { .. } => self.statement(node),
            Kind::Block { .. } => self.block(node),
            Kind::ArgList(items) => {
                self.e("call $rt_tuple_new");
                for item in items {
                    self.in_child_with_cur(item);
                    self.e("call $rt_seq_push");
                }
            }
            Kind::Call { name, args, block_arg } => self.call(node, name, args.as_deref(), block_arg.as_deref(), sp),
            Kind::Check { branches, alias_names } => self.check(branches, alias_names, sp),
            Kind::Loop { block, alias_names } => self.loop_block(block, alias_names, sp),
            Kind::TryCatch { try_block, catch_block, try_aliases, catch_aliases } => {
                self.try_catch(try_block, catch_block, try_aliases, catch_aliases, sp)
            }
            Kind::Break | Kind::Return => {
                self.take_cur(sp);
                self.jump(matches!(node.kind, Kind::Break));
                self.e(&format!("i64.const {NULL}"));
            }
            Kind::Stream { .. } => self.raise_value("RuntimeError", "No eval method for StreamBlockNode"),
            _ => {
                self.unsupported(&format!("{:?}", std::mem::discriminant(&node.kind)), node);
                self.e(&format!("i64.const {NULL}"));
            }
        }
    }

    /// 子の環境（`@` は親と同じ値）で式を計算する。名前を束縛しない式なら，そのまま計算する
    fn in_child_with_cur(&mut self, node: &Node) {
        if is_simple(node) {
            self.expr(node);
            return;
        }
        self.get_cur();
        self.enter(ScopeKind::Child);
        self.expr(node);
        let t = self.local("i64");
        self.e(&format!("local.set {t}"));
        self.exit();
        self.e(&format!("local.get {t}"));
    }

    fn save_cur_if(&mut self, needed: bool) -> Option<String> {
        if !needed {
            return None;
        }
        let t = self.local("i64");
        self.get_cur();
        self.e(&format!("local.set {t}"));
        Some(t)
    }

    fn restore_cur_for(&mut self, saved: &Option<String>, item: &Node) {
        if let Some(t) = saved {
            if matches!(item.kind, Kind::Pipeline { .. }) {
                self.e(&format!("local.get {t}"));
                self.e("call $dup");
                self.set_cur();
            }
        }
    }

    fn drop_saved(&mut self, saved: Option<String>) {
        if let Some(t) = saved {
            self.e(&format!("local.get {t}"));
            self.drop_v();
        }
    }

    fn literal(&mut self, lit: &Lit, node: &Node) {
        match lit {
            Lit::Num(x) => {
                let x = if *x == 0.0 { 0.0 } else { *x };
                self.e(&format!("i64.const {}", x.to_bits() as i64));
            }
            Lit::Str(s) => self.push_str(s),
            Lit::Bool(b) => self.e(&format!("i64.const {}", if *b { TRUE } else { FALSE })),
            Lit::Null => self.e(&format!("i64.const {NULL}")),
            Lit::List(items) => {
                let saved = self.save_cur_if(items.iter().any(|v| matches!(v.kind, Kind::Pipeline { .. })));
                self.e("call $rt_list_new");
                for item in items {
                    self.restore_cur_for(&saved, item);
                    self.expr(item);
                    self.e("call $rt_seq_push");
                }
                self.drop_saved(saved);
                let _ = node;
            }
        }
    }

    fn binary(&mut self, left: &Node, op: &str, right: &Node) {
        if op == "and" || op == "or" {
            let msg = if op == "and" { 2 } else { 3 };
            self.expr(left);
            self.e(&format!("i32.const {msg}"));
            self.e("call $truth");
            self.chk_i32();
            if op == "or" {
                self.e("i32.eqz");
            }
            self.e("if (result i64)");
            self.f().cond_depth += 1;
            self.expr(right);
            self.e(&format!("i32.const {msg}"));
            self.e("call $truth");
            self.chk_i32();
            self.e("call $bool");
            self.f().cond_depth -= 1;
            self.e("else");
            self.e(&format!("i64.const {}", if op == "and" { FALSE } else { TRUE }));
            self.e("end");
            return;
        }
        self.expr(left);
        self.expr(right);
        let arith = ["+", "-", "*", "/", "%", "^", "~+", "~-", "~*", "~/", "~%", "~^"];
        match op {
            "+" => self.e("call $op_add"),
            "-" => self.e("call $op_sub"),
            "*" => self.e("call $op_mul"),
            "/" => self.e("call $op_div"),
            "~/" => self.e("call $op_tdiv"),
            "==" => self.e("call $op_eq"),
            "!=" => self.e("call $op_ne"),
            "<" => self.e("call $op_lt"),
            ">" => self.e("call $op_gt"),
            "<=" => self.e("call $op_le"),
            ">=" => self.e("call $op_ge"),
            "in" | "not in" => {
                let t = self.local("i64");
                let u = self.local("i64");
                self.e(&format!("local.set {u}"));
                self.e(&format!("local.set {t}"));
                self.e(&format!("i32.const {}", if op == "in" { 6 } else { 7 }));
                self.e(&format!("local.get {t}"));
                self.e(&format!("local.get {u}"));
                self.e("call $rt_cmp");
            }
            _ => {
                let code = arith.iter().position(|o| *o == op).unwrap_or(0);
                let t = self.local("i64");
                let u = self.local("i64");
                self.e(&format!("local.set {u}"));
                self.e(&format!("local.set {t}"));
                self.e(&format!("i32.const {code}"));
                self.e(&format!("local.get {t}"));
                self.e(&format!("local.get {u}"));
                self.e("call $rt_arith");
            }
        }
        self.chk();
    }

    // ---- パイプライン ----

    fn pipeline(&mut self, node: &Node) {
        let Kind::Pipeline { nodes, .. } = &node.kind else { unreachable!() };
        self.f().lines.push((node.line, node.column));
        self.stages(node, nodes.len());
        self.f().lines.pop();
    }

    /// nodes[0..end] を計算して，値をスタックに残す（evaluator.py の _eval_stages_until）
    fn stages(&mut self, node: &Node, end: usize) {
        let Kind::Pipeline { nodes, ops, op_positions } = &node.kind else { unreachable!() };
        let mut fallback_at = None;
        if end >= 2 {
            for j in (0..=end - 2).rev() {
                if j < ops.len() && ops[j] == ">!>" {
                    fallback_at = Some(j);
                    break;
                }
            }
        }
        let start = match fallback_at {
            None => {
                self.stage(&nodes[0]);
                0 + 1
            }
            Some(fa) => {
                let done = self.label();
                let catch = self.label();
                self.e(&format!("block {done} (result i64)"));
                self.e(&format!("block {catch}"));
                self.f().catches.push(catch.clone());
                self.f().cond_depth += 1;
                self.stages(node, fa + 1);
                self.f().cond_depth -= 1;
                self.f().catches.pop();
                self.e(&format!("br {done}"));
                self.e("end");
                self.e("call $rt_err_dict");
                self.enter(ScopeKind::Child);
                self.expr(&nodes[fa + 1]);
                let t = self.local("i64");
                self.e(&format!("local.set {t}"));
                self.exit();
                self.e(&format!("local.get {t}"));
                self.e("end");
                fa + 2
            }
        };
        // ここでスタックに今の値がある。`@` にする（値の持ち主は `@`）
        self.set_cur();
        for i in start..end {
            let n = &nodes[i];
            let op = if i >= 1 && i - 1 < ops.len() { ops[i - 1].as_str() } else { ">>" };
            if op == ">?>" {
                let (line, _) = op_positions.get(i - 1).copied().unwrap_or((node.line, node.column));
                let label = stage_label(&nodes[i - 1]);
                let c = self.cur();
                self.e(&format!("local.get {c}"));
                self.e(&format!("i32.const {line}"));
                if label.is_empty() {
                    self.e(&format!("i64.const {NULL}"));
                } else {
                    self.push_str(&label);
                }
                self.e("call $rt_tap");
            }
            if let Kind::Stream { .. } = &n.kind {
                self.stream(n);
            } else {
                self.stage_pos = true;
                self.expr(n);
                self.stage_pos = false;
            }
            self.set_cur();
        }
        self.get_cur();
    }

    fn stage(&mut self, n: &Node) {
        self.stage_pos = true;
        self.expr(n);
        self.stage_pos = false;
    }

    /// パイプラインの段階として，いまの `@` を読む（このあと `@` は書きかえられるので，持ち主ごと取り出してよい）
    fn take_cur(&mut self, stage: bool) {
        if stage {
            let c = self.cur();
            self.e(&format!("local.get {c}"));
            self.e(&format!("i64.const {UNDEF}"));
            self.e(&format!("local.set {c}"));
        } else {
            self.get_cur();
        }
    }

    /// 段階の呼び出しで，値を作り終えたあと `@` を手放す（呼ばれた側で値を書きかえられるように）
    fn kill_cur(&mut self, stage: bool) {
        if stage {
            let c = self.cur();
            self.e(&format!("local.get {c}"));
            self.e("call $drop");
            self.e(&format!("i64.const {UNDEF}"));
            self.e(&format!("local.set {c}"));
        }
    }

    // ---- 呼び出し ----

    fn call(&mut self, node: &Node, name: &str, args: Option<&[Node]>, block_arg: Option<&Node>, sp: bool) {
        let (line, col) = (node.line, node.column);
        // 0. 処理引数
        if let Some(slot) = self.find_proc(name) {
            if args.is_some() || block_arg.is_some() {
                self.raise_value("RuntimeError", &format!("Process parameter '{name}' does not take extra arguments"));
                return;
            }
            self.e(&format!("local.get {slot}"));
            self.take_cur(sp);
            self.e(&format!("local.get {slot}"));
            self.e("call $rt_closure_func");
            self.e("call_indirect (type $clo)");
            let (l, c) = self.line();
            self.chk_at(l, c, None, true);
            return;
        }
        // 1. ユーザーの関数
        if let Some(uf) = self.user.get(name) {
            let params = uf.params.clone();
            let wat = uf.wat.clone();
            let process_positions: HashSet<usize> =
                params.iter().enumerate().filter(|(_, p)| p.kind == "process").map(|(i, _)| i).collect();
            // 呼んだ側で分かる検査（ブロック引数）
            let origin = if block_arg.is_some() { Some(self.local("i32")) } else { None };
            self.call_value(args, &process_positions);
            match block_arg {
                None => self.e(&format!("i64.const {NULL}")),
                Some(ba) => {
                    let o = origin.clone().unwrap();
                    self.e("global.get $origins");
                    self.e("i32.const 1");
                    self.e("i32.add");
                    self.e(&format!("local.tee {o}"));
                    self.e("global.set $origins");
                    if !self.named_block_args(name, &params, args, ba, &o) {
                        return;
                    }
                }
            }
            self.kill_cur(sp);
            self.e(&format!("call {wat}"));
            let (l, c) = self.line();
            self.chk_at(l, c, origin.as_deref(), false);
            return;
        }
        // 2. 標準処理
        match name {
            "Return" | "Break" if args.is_none() && block_arg.is_none() => {
                self.take_cur(sp);
                self.jump(name == "Break");
                self.e(&format!("i64.const {NULL}"));
                return;
            }
            _ => {}
        }
        if name == "ExpectError" {
            if block_arg.is_some() {
                self.raise_value("TypeError", "'ExpectError' does not take a ':' block");
                return;
            }
            self.expect_error(node, args);
            return;
        }
        if self.builtins.contains(name) {
            if block_arg.is_some() {
                self.raise_value("TypeError", &format!("'{name}' does not take a ':' block"));
                return;
            }
            self.call_value(args, &HashSet::new());
            self.kill_cur(sp);
            self.used_builtins.insert(name.to_string());
            self.e(&format!("call $b_{name}"));
            self.chk_at(line, col, None, false);
            return;
        }
        if KNOWN_BUILTINS.contains(&name) {
            self.unsupported(&format!("standard process '{name}'"), node);
            self.e(&format!("i64.const {NULL}"));
            return;
        }
        if args.is_some() {
            // 補助引数は（ほかの言語と同じく）計算してからエラーにする
            self.call_value(args, &HashSet::new());
            self.drop_v();
        }
        self.e("i32.const 1");
        self.push_str(name);
        self.e("call $rt_raise_name");
        self.chk();
    }

    /// `value >> ExpectError(式)` / `ExpectError(式, "TypeError")`（式は Try のように計算する）
    fn expect_error(&mut self, node: &Node, args: Option<&[Node]>) {
        let (line, col) = (node.line, node.column);
        let args = match args {
            Some(a) if a.len() == 1 || a.len() == 2 => a,
            Some(a) => {
                // 引数を計算してから，形のエラー
                for x in a.iter().skip(2) {
                    self.in_child_with_cur(x);
                    self.drop_v();
                }
                self.raise_value("TypeError", "ExpectError requires an expression in parentheses: '>> ExpectError(…)'");
                return;
            }
            None => {
                let c = self.cur();
                self.e(&format!("local.get {c}"));
                self.e("call $rt_tuple_len");
                self.e("i32.const 2");
                self.e("i32.sub");
                self.e("i32.const 2");
                self.e("i32.lt_u");
                self.e("if");
                self.raise("TypeError", "Pass the expression of ExpectError in parentheses: '>> ExpectError(…)'");
                self.e("end");
                self.raise_value("TypeError", "ExpectError requires an expression in parentheses: '>> ExpectError(…)'");
                return;
            }
        };
        let v = self.local("i64");
        let w = self.local("i64");
        self.get_cur();
        self.e(&format!("local.set {v}"));
        if args.len() == 2 {
            self.in_child_with_cur(&args[1]);
            self.e(&format!("local.tee {w}"));
            self.e("i64.const 48");
            self.e("i64.shr_u");
            self.e("i64.const 0xFFF9");
            self.e("i64.ne");
            self.e(&format!("local.get {w}"));
            self.e(&format!("i64.const {NULL}"));
            self.e("i64.ne");
            self.e("i32.and");
            self.e("if");
            self.raise("TypeError", "ExpectError error type must be Str (for example \"TypeError\")");
            self.e("end");
        } else {
            self.e(&format!("i64.const {NULL}"));
            self.e(&format!("local.set {w}"));
        }
        let done = self.label();
        let catch = self.label();
        self.e(&format!("block {done} (result i64)"));
        self.e(&format!("block {catch}"));
        self.e(&format!("local.get {v}"));
        self.e("call $dup");
        self.enter(ScopeKind::Child);
        self.f().catches.push(catch.clone());
        self.expr(&args[0]);
        self.f().catches.pop();
        let t = self.local("i64");
        self.e(&format!("local.set {t}"));
        let si = self.fns.last().unwrap().scopes.len() - 1;
        self.emit_scope_drops(si);
        self.e(&format!("local.get {t}"));
        self.e(&format!("local.get {w}"));
        self.e("call $rt_expect_error_none");
        self.chk_at(line, col, None, false);
        self.e(&format!("br {done}"));
        self.e("end");
        self.exit();
        self.e("call $rt_err_dict");
        self.e(&format!("local.tee {t}"));
        self.e(&format!("local.get {w}"));
        self.e("call $rt_expect_error_check");
        self.chk_at(line, col, None, false);
        self.e(&format!("local.get {t}"));
        self.drop_v();
        self.e("end");
        self.e(&format!("local.get {v}"));
        self.drop_v();
        self.e(&format!("local.get {w}"));
        self.drop_v();
    }

    /// 呼び出しの値（`@`，または `(@, 引数, ...)`）をスタックに残す
    fn call_value(&mut self, args: Option<&[Node]>, process_positions: &HashSet<usize>) {
        let Some(args) = args else {
            self.get_cur();
            return;
        };
        self.e("call $rt_tuple_new");
        self.get_cur();
        self.e("call $rt_seq_push");
        for (i, a) in args.iter().enumerate() {
            if process_positions.contains(&(i + 1)) {
                self.closure(a, &[], None);
            } else {
                self.in_child_with_cur(a);
            }
            self.e("call $rt_seq_push");
        }
    }

    /// `:` のブロックを，名前ごとの処理（Dict）にしてスタックに残す。続けられないとき false
    fn named_block_args(&mut self, fname: &str, params: &[Param], args: Option<&[Node]>, ba: &Node, origin: &str) -> bool {
        let Kind::BlockArg { aliases, block } = &ba.kind else { unreachable!() };
        if params.is_empty() {
            self.drop_v();
            self.raise_value("TypeError", &format!("'{fname}' has no process parameter to take a ':' block"));
            return false;
        }
        let has_rest = params.last().unwrap().rest;
        let fixed = if has_rest { &params[..params.len() - 1] } else { params };
        // 位置の値の数（`@` が Tuple のときは実行してみないと分からないが，ここでは 1 とみなす）
        let npos = args.map(|a| a.len() + 1).unwrap_or(1);
        let open: Vec<&Param> = fixed.iter().enumerate().filter(|(i, p)| p.kind == "process" && *i >= npos).map(|(_, p)| p).collect();
        if open.is_empty() {
            self.drop_v();
            self.raise_value("TypeError", &format!("'{fname}' has no process parameter left to take a ':' block"));
            return false;
        }
        let names: HashSet<&str> = open.iter().map(|p| p.name.as_str()).collect();
        let Kind::Block { pipelines } = &block.kind else { unreachable!() };
        let mut sections: Vec<(String, &Node)> = vec![];
        let mut ok = true;
        for st in pipelines {
            match section_call(st) {
                Some((n, b)) if names.contains(n.as_str()) && !sections.iter().any(|(m, _)| *m == n) => sections.push((n, b)),
                _ => {
                    ok = false;
                    break;
                }
            }
        }
        self.e("call $rt_dict_new");
        if ok && !sections.is_empty() && aliases.is_empty() {
            for (n, b) in sections {
                let Kind::BlockArg { aliases: a2, block: b2 } = &b.kind else { unreachable!() };
                self.push_str(&n);
                self.closure(b2, a2, Some(origin));
                self.e("call $rt_dict_put");
            }
        } else {
            self.push_str(&open[0].name);
            self.closure(block, aliases, Some(origin));
            self.e("call $rt_dict_put");
        }
        true
    }

    // ---- 制御のブロック ----

    fn check(&mut self, branches: &[Node], aliases: &[String], sp: bool) {
        let val = self.local("i64");
        self.take_cur(sp);
        self.e(&format!("local.set {val}"));
        let done = self.label();
        self.e(&format!("block {done} (result i64)"));
        for br in branches {
            let Kind::Branch { condition, block } = &br.kind else { unreachable!() };
            self.e(&format!("local.get {val}"));
            self.e("call $dup");
            self.enter(ScopeKind::Child);
            self.bind_aliases_from_cur(aliases);
            match condition {
                None => {
                    self.block(block);
                    let t = self.local("i64");
                    self.e(&format!("local.set {t}"));
                    self.exit();
                    self.e(&format!("local.get {t}"));
                }
                Some(c) => {
                    self.f().lines.push((br.line, br.column));
                    self.expr(c);
                    self.e("i32.const 1");
                    self.e("call $truth");
                    self.chk_i32();
                    self.f().lines.pop();
                    self.e("if");
                    self.block(block);
                    let t = self.local("i64");
                    self.e(&format!("local.set {t}"));
                    let si = self.fns.last().unwrap().scopes.len() - 1;
                    self.emit_scope_drops(si);
                    self.e(&format!("local.get {t}"));
                    self.e(&format!("br {done}"));
                    self.e("end");
                    self.exit();
                }
            }
        }
        self.e("end");
        self.e(&format!("local.get {val}"));
        self.drop_v();
    }

    fn loop_block(&mut self, block: &Node, aliases: &[String], sp: bool) {
        let val = self.local("i64");
        self.take_cur(sp);
        self.e(&format!("local.set {val}"));
        let brk = self.label();
        let top = self.label();
        self.e(&format!("block {brk} (result i64)"));
        self.rep += 1;
        self.e(&format!("loop {top}"));
        // val は持ち主ごと `@` へ移す（くり返しの終わりに，ブロックの値を入れ直す）
        self.e(&format!("local.get {val}"));
        self.e(&format!("i64.const {UNDEF}"));
        self.e(&format!("local.set {val}"));
        self.enter(ScopeKind::LoopIter);
        let si = self.fns.last().unwrap().scopes.len() - 1;
        self.f().loops.push((brk.clone(), si));
        self.bind_aliases_from_cur(aliases);
        if !reads_cur(block) {
            self.kill_cur(true);
        }
        self.block(block);
        let t = self.local("i64");
        self.e(&format!("local.set {t}"));
        self.f().loops.pop();
        self.exit();
        self.rep -= 1;
        self.e(&format!("local.get {val}"));
        self.drop_v();
        self.e(&format!("local.get {t}"));
        self.e(&format!("local.set {val}"));
        self.e(&format!("br {top}"));
        self.e("end");
        self.e("unreachable");
        self.e("end");
        self.e(&format!("local.get {val}"));
        self.drop_v();
        // Break のあと val は前の値のまま。持ち主はもう手放した
        self.e(&format!("i64.const {UNDEF}"));
        self.e(&format!("local.set {val}"));
    }

    fn try_catch(&mut self, try_block: &Node, catch_block: &Node, try_aliases: &[String], catch_aliases: &[String], sp: bool) {
        let val = self.local("i64");
        self.take_cur(sp);
        self.e(&format!("local.set {val}"));
        let done = self.label();
        let catch = self.label();
        self.e(&format!("block {done} (result i64)"));
        self.e(&format!("block {catch}"));
        self.e(&format!("local.get {val}"));
        self.e("call $dup");
        self.enter(ScopeKind::Child);
        self.f().catches.push(catch.clone());
        self.bind_aliases_from_cur(try_aliases);
        self.block(try_block);
        self.f().catches.pop();
        let t = self.local("i64");
        self.e(&format!("local.set {t}"));
        let si = self.fns.last().unwrap().scopes.len() - 1;
        self.emit_scope_drops(si);
        self.e(&format!("local.get {t}"));
        self.e(&format!("br {done}"));
        self.e("end");
        // エラーのとき: Try のスコープの値を手放す
        self.exit();
        self.e("call $rt_err_dict");
        self.enter(ScopeKind::Child);
        self.bind_aliases_from_cur(catch_aliases);
        self.block(catch_block);
        let t2 = self.local("i64");
        self.e(&format!("local.set {t2}"));
        self.exit();
        self.e(&format!("local.get {t2}"));
        self.e("end");
        self.e(&format!("local.get {val}"));
        self.drop_v();
    }

    // ---- ストリーム ----

    fn stream(&mut self, n: &Node) {
        let Kind::Stream { stream_type, var_names, block, init, labeled } = &n.kind else { unreachable!() };
        let st = stream_type.as_str();
        self.f().lines.push((n.line, n.column));
        self.rep += 1;
        match st {
            "Fork" => self.fork(var_names, block, labeled.as_deref()),
            "Update" => self.update(var_names, block),
            _ => self.list_stream(st, var_names, block, init.as_deref()),
        }
        self.rep -= 1;
        self.f().lines.pop();
    }

    fn list_stream(&mut self, st: &str, aliases: &[String], block: &Node, init: Option<&Node>) {
        let msg = match st {
            "Map" => 0,
            "Filter" => 1,
            "Count" => 2,
            "Any" => 3,
            "All" => 4,
            "Reduce" => 5,
            "Sort" => 6,
            "SortDesc" => 7,
            "Group" => 8,
            _ => {
                self.raise_value("RuntimeError", &format!("Unknown stream block type {st}"));
                return;
            }
        };
        let lst = self.local("i64");
        let len = self.local("i32");
        let i = self.local("i32");
        let out = self.local("i64");
        self.take_cur(true);
        self.e(&format!("i32.const {msg}"));
        self.e("call $rt_expect_list");
        self.chk();
        self.e(&format!("local.tee {lst}"));
        self.e("call $rt_seq_len");
        self.e(&format!("local.set {len}"));
        self.e("i32.const 0");
        self.e(&format!("local.set {i}"));
        let done = self.label();
        // 結果の入れ物
        match st {
            "Map" | "Filter" | "Sort" | "SortDesc" => {
                self.e("call $rt_list_new");
                self.e(&format!("local.set {out}"));
            }
            "Count" => {
                self.e("i64.const 0");
                self.e(&format!("local.set {out}"));
            }
            "Group" => {
                self.e("call $rt_dict_new");
                self.e(&format!("local.set {out}"));
            }
            "Any" | "All" => {}
            "Reduce" => match init {
                Some(e) => {
                    self.e(&format!("local.get {lst}"));
                    self.e("call $dup");
                    self.enter(ScopeKind::Child);
                    self.expr(e);
                    self.e(&format!("local.set {out}"));
                    self.exit();
                }
                None => {
                    self.e(&format!("local.get {len}"));
                    self.e("i32.eqz");
                    self.e("if");
                    self.e(&format!("local.get {lst}"));
                    self.drop_v();
                    self.raise("RuntimeError", "Reduce stream requires non-empty list");
                    self.e("end");
                    self.e(&format!("local.get {lst}"));
                    self.e("i32.const 0");
                    self.e("call $rt_seq_get");
                    self.e(&format!("local.set {out}"));
                    self.e("i32.const 1");
                    self.e(&format!("local.set {i}"));
                }
            },
            _ => unreachable!(),
        }
        let result_ty = if st == "Any" || st == "All" { "(result i64)" } else { "" };
        let top = self.label();
        self.e(&format!("block {done} {result_ty}"));
        self.e(&format!("loop {top}"));
        self.e(&format!("local.get {i}"));
        self.e(&format!("local.get {len}"));
        self.e("i32.ge_s");
        if result_ty.is_empty() {
            self.e(&format!("br_if {done}"));
        } else {
            self.e("if");
            self.e(&format!("i64.const {}", if st == "Any" { FALSE } else { TRUE }));
            self.e(&format!("br {done}"));
            self.e("end");
        }
        // 要素の `@`
        if st == "Reduce" {
            self.e("call $rt_tuple_new");
            self.e(&format!("local.get {out}"));
            self.e("call $rt_seq_push");
            self.e(&format!("local.get {lst}"));
            self.e(&format!("local.get {i}"));
            self.e("call $rt_seq_get");
            self.e("call $rt_seq_push");
            self.e(&format!("i64.const {UNDEF}"));
            self.e(&format!("local.set {out}"));
        } else {
            self.e(&format!("local.get {lst}"));
            self.e(&format!("local.get {i}"));
            self.e("call $rt_seq_get");
        }
        self.enter(ScopeKind::Child);
        self.bind_aliases_from_cur(aliases);
        match st {
            "Map" => {
                self.e(&format!("local.get {out}"));
                self.block(block);
                self.e("call $rt_seq_push");
                self.e(&format!("local.set {out}"));
            }
            "Reduce" => {
                self.block(block);
                self.e(&format!("local.set {out}"));
            }
            "Filter" | "Count" | "Any" | "All" => {
                self.block(block);
                self.e(&format!("i32.const {}", match st { "Filter" => 4, "Count" => 5, "Any" => 6, _ => 7 }));
                self.e("call $truth");
                self.chk_i32();
                match st {
                    "Filter" => {
                        self.e("if");
                        self.e(&format!("local.get {out}"));
                        self.e(&format!("local.get {lst}"));
                        self.e(&format!("local.get {i}"));
                        self.e("call $rt_seq_get");
                        self.e("call $rt_seq_push");
                        self.e(&format!("local.set {out}"));
                        self.e("end");
                    }
                    "Count" => {
                        self.e("if");
                        self.e(&format!("local.get {out}"));
                        self.e("i64.const 1");
                        self.e("i64.add");
                        self.e(&format!("local.set {out}"));
                        self.e("end");
                    }
                    _ => {
                        if st == "All" {
                            self.e("i32.eqz");
                        }
                        self.e("if");
                        let si = self.fns.last().unwrap().scopes.len() - 1;
                        self.emit_scope_drops(si);
                        self.e(&format!("local.get {lst}"));
                        self.drop_v();
                        self.e(&format!("i64.const {}", if st == "Any" { TRUE } else { FALSE }));
                        self.e(&format!("br {done}"));
                        self.e("end");
                    }
                }
            }
            "Sort" | "SortDesc" => {
                self.e(&format!("local.get {out}"));
                self.block(block);
                self.e("call $rt_seq_push");
                self.e(&format!("local.set {out}"));
            }
            "Group" => {
                self.e(&format!("local.get {out}"));
                self.block(block);
                self.e(&format!("local.get {lst}"));
                self.e(&format!("local.get {i}"));
                self.e("call $rt_seq_get");
                self.e("call $rt_group_add");
                self.chk();
                self.e(&format!("local.set {out}"));
            }
            _ => unreachable!(),
        }
        self.exit();
        self.e(&format!("local.get {i}"));
        self.e("i32.const 1");
        self.e("i32.add");
        self.e(&format!("local.set {i}"));
        self.e(&format!("br {top}"));
        self.e("end");
        if result_ty.is_empty() {
            self.e("end");
        } else {
            self.e("unreachable");
            self.e("end");
            // Any / All はここで値がスタックにある（lst は終わりまで来たときだけ手放していない）
            let t = self.local("i64");
            self.e(&format!("local.set {t}"));
            self.e(&format!("local.get {i}"));
            self.e(&format!("local.get {len}"));
            self.e("i32.ge_s");
            self.e("if");
            self.e(&format!("local.get {lst}"));
            self.drop_v();
            self.e("end");
            self.e(&format!("local.get {t}"));
            return;
        }
        match st {
            "Sort" | "SortDesc" => {
                self.e(&format!("local.get {lst}"));
                self.e(&format!("local.get {out}"));
                self.e(&format!("i32.const {}", (st == "SortDesc") as i32));
                self.e("call $rt_sort");
                self.chk();
            }
            "Count" => {
                self.e(&format!("local.get {lst}"));
                self.drop_v();
                self.e(&format!("local.get {out}"));
                self.e("f64.convert_i64_s");
                self.e("i64.reinterpret_f64");
            }
            _ => {
                self.e(&format!("local.get {lst}"));
                self.drop_v();
                self.e(&format!("local.get {out}"));
            }
        }
    }

    fn fork(&mut self, aliases: &[String], block: &Node, labeled: Option<&[Node]>) {
        let val = self.local("i64");
        self.take_cur(true);
        self.e(&format!("local.set {val}"));
        let entries: Vec<(Option<String>, &Node)> = match labeled {
            Some(es) => es
                .iter()
                .map(|e| {
                    let Kind::ForkEntry { label, statement } = &e.kind else { unreachable!() };
                    (Some(label.clone()), &**statement)
                })
                .collect(),
            None => {
                let Kind::Block { pipelines } = &block.kind else { unreachable!() };
                pipelines.iter().map(|p| (None, p)).collect()
            }
        };
        self.e(if labeled.is_some() { "call $rt_dict_new" } else { "call $rt_list_new" });
        for (label, st) in entries {
            if let Some(l) = &label {
                self.push_str(l);
            }
            self.e(&format!("local.get {val}"));
            self.e("call $dup");
            self.enter(ScopeKind::Child);
            self.bind_aliases_from_cur(aliases);
            self.statement(st);
            let t = self.local("i64");
            self.e(&format!("local.set {t}"));
            self.exit();
            self.e(&format!("local.get {t}"));
            self.e(&format!("i64.const {UNDEF}"));
            self.e("i64.eq");
            self.e("if (result i64)");
            self.e(&format!("i64.const {NULL}"));
            self.e("else");
            self.e(&format!("local.get {t}"));
            self.e("end");
            self.e(if label.is_some() { "call $rt_dict_put" } else { "call $rt_seq_push" });
        }
        self.e(&format!("local.get {val}"));
        self.drop_v();
    }

    fn update(&mut self, aliases: &[String], block: &Node) {
        let d = self.local("i64");
        self.take_cur(true);
        self.e(&format!("local.tee {d}"));
        self.e("i64.const 48");
        self.e("i64.shr_u");
        self.e("i64.const 0xFFFB");
        self.e("i64.ne");
        self.e("if");
        self.raise("TypeError", "Update stream requires a dictionary");
        self.e("end");
        if aliases.len() > 1 {
            self.raise("TypeError", "Update alias cannot destructure a Dict");
        }
        let var = aliases.first().cloned().unwrap_or_default();
        let Kind::Block { pipelines } = &block.kind else { unreachable!() };
        for st in pipelines {
            let Kind::Pipeline { nodes, ops, op_positions } = &st.kind else {
                self.raise("RuntimeError", "Update statement must be 'value >> @::field'");
                continue;
            };
            if nodes.len() < 2 {
                self.raise("RuntimeError", "Update statement must be 'value >> @::field'");
                continue;
            }
            let mut target = nodes.last().unwrap();
            if let Kind::Bind { target: t } = &target.kind {
                target = t;
            }
            let Some(path) = update_target_path(target, &var) else {
                self.raise(
                    "RuntimeError",
                    "Update target must be @::field or the block value name followed by ::field (nested fields like @::a::b are allowed)",
                );
                continue;
            };
            let value_pipeline = Node::new(
                st.line,
                st.column,
                Kind::Pipeline {
                    nodes: nodes[..nodes.len() - 1].to_vec(),
                    ops: ops[..ops.len().saturating_sub(1)].to_vec(),
                    op_positions: op_positions[..op_positions.len().saturating_sub(1)].to_vec(),
                },
            );
            self.e(&format!("local.get {d}"));
            self.e("call $rt_list_new");
            for k in &path {
                self.push_str(k);
                self.e("call $rt_seq_push");
            }
            self.e(&format!("local.get {d}"));
            self.e("call $dup");
            self.enter(ScopeKind::Child);
            if !var.is_empty() {
                self.e(&format!("local.get {d}"));
                self.e("call $dup");
                self.bind(&var);
            }
            self.expr(&value_pipeline);
            let t = self.local("i64");
            self.e(&format!("local.set {t}"));
            self.exit();
            self.e(&format!("local.get {t}"));
            self.e("call $rt_update_path");
            self.chk();
            self.e(&format!("local.set {d}"));
        }
        self.e(&format!("local.get {d}"));
    }

    // ---- モジュール ----

    fn module(&mut self) -> String {
        let mut m = String::new();
        m.push_str("(module\n");
        m.push_str("  (import \"rt\" \"memory\" (memory 1))\n");
        for (name, sig) in RT_SIGS {
            let _ = writeln!(m, "  (import \"rt\" \"{name}\" (func ${name} {sig}))");
        }
        for b in &self.used_builtins {
            let _ = writeln!(m, "  (import \"rt\" \"b_{b}\" (func $b_{b} (param i64) (result i64)))");
        }
        m.push_str("  (type $clo (func (param i64 i64) (result i64)))\n");
        let _ = writeln!(m, "  (table {} funcref)", self.table.len());
        if !self.table.is_empty() {
            let _ = writeln!(m, "  (elem (i32.const 0) func {})", self.table.join(" "));
        }
        m.push_str("  (global $depth (mut i32) (i32.const 0))\n");
        m.push_str("  (global $origins (mut i32) (i32.const 0))\n");
        for i in 0..self.n_modules {
            let _ = writeln!(m, "  (global $done{i} (mut i32) (i32.const 0))");
        }
        for (_, id) in self.global_ids.iter() {
            let _ = writeln!(m, "  (global $g{id} (mut i64) (i64.const {UNDEF}))");
        }
        for (fname, fid) in self.fn_ids.iter() {
            let _ = writeln!(m, "  (global $def{fid} (mut i32) (i32.const 0))");
            if let Some(caps) = self.fn_caps.get(fname) {
                for x in caps {
                    let id = self.global_ids[x];
                    let _ = writeln!(m, "  (global $cap{fid}_{id} (mut i64) (i64.const {UNDEF}))");
                }
            }
        }
        for i in 0..self.str_list.len() {
            let _ = writeln!(m, "  (global $s{i} (mut i64) (i64.const 0))");
        }
        let _ = writeln!(m, "  (data $strings \"{}\")", wat_str_bytes(&self.strings));
        m.push_str(PRELUDE);
        m.push_str(&prelude_ops());
        m.push('\n');
        for f in &self.done {
            m.push_str(f);
        }
        // 入り口: 文字列を作ってから本体を動かす
        m.push_str("  (func (export \"run\") (param $mode i32) (result i32)\n");
        for (i, (off, len)) in self.str_list.iter().enumerate() {
            let _ = writeln!(m, "    i32.const {off}\n    i32.const {len}\n    call $mkstr\n    global.set $s{i}");
        }
        m.push_str("    call $main_body\n    local.get $mode\n    call $rt_finish)\n");
        m.push_str(")\n");
        m
    }
}

/// `Name:` / `Name as x:` の節なら (名前, BlockArg)
fn section_call(st: &Node) -> Option<(String, &Node)> {
    let Kind::Pipeline { nodes, ops, .. } = &st.kind else { return None };
    if nodes.len() != 2 || ops.len() != 1 || ops[0] != ">>" {
        return None;
    }
    if !matches!(nodes[0].kind, Kind::Implicit) {
        return None;
    }
    let Kind::Call { name, args, block_arg } = &nodes[1].kind else { return None };
    if args.is_some() {
        return None;
    }
    block_arg.as_ref().map(|b| (name.clone(), &**b))
}

fn update_target_path(target: &Node, var: &str) -> Option<Vec<String>> {
    let mut path = vec![];
    let mut node = target;
    while let Kind::Index { target, index } = &node.kind {
        let Kind::Literal(Lit::Str(s)) = &index.kind else { return None };
        path.push(s.clone());
        node = target;
    }
    if path.is_empty() {
        return None;
    }
    path.reverse();
    match &node.kind {
        Kind::Implicit => Some(path),
        Kind::Variable(n) if !var.is_empty() && n == var => Some(path),
        _ => None,
    }
}

fn stage_label(node: &Node) -> String {
    match &node.kind {
        Kind::Stream { stream_type, .. } => stream_type.clone(),
        Kind::Call { name, .. } => name.clone(),
        Kind::Variable(n) => n.clone(),
        Kind::Bind { target } => match &target.kind {
            Kind::Variable(n) => n.clone(),
            _ => String::new(),
        },
        Kind::Check { .. } => "Check".into(),
        Kind::Loop { .. } => "Loop".into(),
        Kind::TryCatch { .. } => "Try".into(),
        _ => String::new(),
    }
}

/// インタプリタにある標準処理の名前（まだランタイムにないものを「未対応」と分けるため）
pub const KNOWN_BUILTINS: &[&str] = &[
    "Abs", "Acos", "Add", "AddDays", "AddMonths", "All", "Any", "Append", "Args", "Array", "Ask", "AskJson", "Asin", "Assert",
    "Atan", "Atan2", "Average", "Base64Decode", "Base64Encode", "Basename", "Between", "BitAnd", "BitOr", "BitXor", "Bool",
    "CamelCase", "Capitalize", "Capture", "CaptureAll", "Cartesian", "Cbrt", "Ceil", "Center", "Chars", "Chunk", "Clamp",
    "Coalesce", "CodePoint", "Combinations", "Compact", "Compare", "Contains", "Cos", "CountOf", "Cumulative", "Date",
    "DateParts", "DaysInMonth", "Debug", "DeepMerge", "Default", "Degrees", "Dict", "DiffDays", "Difference", "Dirname",
    "Display", "Distance", "Drop", "E", "EndsWith", "Entries", "Enumerate", "Env", "EscapeHtml", "Exp", "Expect",
    "ExpectError", "Extension", "Factorial", "Fetch", "FindAll", "First", "Fixed", "Flatten", "Floor", "Format", "FormatDate",
    "FromBase", "FromCodePoint", "FromEntries", "FromJson", "Gcd", "Get", "GetPath", "HttpRequest", "Hypot", "IndexOf",
    "Input", "Insert", "Intersect", "Invert", "IsBlank", "IsEmpty", "IsLeapYear", "IsNull", "IsPrime", "Join", "JoinPath",
    "KebabCase", "Keys", "Last", "Lcm", "Length", "Lines", "List", "Log", "Log10", "Log2", "Lowercase", "Match", "Max",
    "Median", "Merge", "Min", "Mod", "Mode", "Now", "Num", "Occurrences", "Omit", "PadEnd", "PadStart", "ParseCsv",
    "ParseDate", "ParseQuery", "Percentile", "Pi", "Pick", "Pow", "PostFetch", "Prepend", "Product", "QueryString",
    "Radians", "Random", "Range", "ReadFile", "Remove", "Repeat", "Replace", "ReplaceAll", "Reverse", "Rotate", "Round",
    "Sample", "Set", "SetPath", "Sha256", "ShiftLeft", "ShiftRight", "Shuffle", "Sign", "Sin", "Sleep", "Slice", "Sliding",
    "SnakeCase", "Split", "Sqrt", "StartsWith", "StdDev", "Str", "Sum", "SwapCase", "Take", "TakeLast", "Tally", "Tan",
    "Throw", "TitleCase", "ToBase", "ToCsv", "ToJson", "Transpose", "Trim", "TrimEnd", "TrimPrefix", "TrimStart",
    "TrimSuffix", "Trunc", "Truncate", "Type", "Union", "Unique", "Uppercase", "UrlDecode", "UrlEncode", "Uuid", "Values",
    "Variance", "Weekday", "Words", "Wrap", "WriteFile", "Zip",
];
