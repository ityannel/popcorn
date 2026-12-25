//! 字句解析。popcorn_lang/lexer.py と同じトークン列を作る。
//!
//! 列番号は Python と同じく文字（コードポイント）単位で数える。

use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TT {
    Number,
    String,
    InterpString,
    Verb,
    Variable,
    StreamOp,
    DoubleColon,
    Operator,
    Dot,
    Colon,
    ImplicitVar,
    LBracket,
    RBracket,
    LBrace,
    RBrace,
    LParen,
    RParen,
    Comma,
    // キーワード
    When,
    Else,
    As,
    Pop,
    True,
    False,
    Null,
    And,
    Or,
    Not,
    In,
    /// 構文解析が字下げブロックの終わりに作る仮のトークン
    Dedent,
}

impl TT {
    /// Python 版のトークンの種類の名前（エラーメッセージに出る）
    pub fn name(self) -> &'static str {
        match self {
            TT::Number => "NUMBER",
            TT::String => "STRING",
            TT::InterpString => "INTERP_STRING",
            TT::Verb => "VERB",
            TT::Variable => "VARIABLE",
            TT::StreamOp => "STREAM_OP",
            TT::DoubleColon => "DOUBLE_COLON",
            TT::Operator => "OPERATOR",
            TT::Dot => "DOT",
            TT::Colon => "COLON",
            TT::ImplicitVar => "IMPLICIT_VAR",
            TT::LBracket => "LBRACKET",
            TT::RBracket => "RBRACKET",
            TT::LBrace => "LBRACE",
            TT::RBrace => "RBRACE",
            TT::LParen => "LPAREN",
            TT::RParen => "RPAREN",
            TT::Comma => "COMMA",
            TT::When => "WHEN",
            TT::Else => "ELSE",
            TT::As => "AS",
            TT::Pop => "POP",
            TT::True => "TRUE",
            TT::False => "FALSE",
            TT::Null => "NULL",
            TT::And => "AND",
            TT::Or => "OR",
            TT::Not => "NOT",
            TT::In => "IN",
            TT::Dedent => "DEDENT",
        }
    }

    pub fn is_keyword(self) -> bool {
        matches!(
            self,
            TT::When
                | TT::Else
                | TT::As
                | TT::Pop
                | TT::True
                | TT::False
                | TT::Null
                | TT::And
                | TT::Or
                | TT::Not
                | TT::In
        )
    }
}

fn keyword(word: &str) -> Option<TT> {
    Some(match word {
        "when" => TT::When,
        "else" => TT::Else,
        "as" => TT::As,
        "pop" => TT::Pop,
        "true" => TT::True,
        "false" => TT::False,
        "null" => TT::Null,
        "and" => TT::And,
        "or" => TT::Or,
        "not" => TT::Not,
        "in" => TT::In,
        _ => return None,
    })
}

/// 補間文字列の部品
#[derive(Clone, Debug, PartialEq)]
pub enum Part {
    Text(String),
    /// 式のソース・その行・列・`:桁数`
    Expr { src: String, line: usize, column: usize, digits: Option<u32> },
}

#[derive(Clone, Debug, PartialEq)]
pub enum TokValue {
    Str(String),
    Num(f64),
    Parts(Vec<Part>),
}

impl TokValue {
    pub fn as_str(&self) -> &str {
        match self {
            TokValue::Str(s) => s,
            _ => "",
        }
    }
}

/// Python の `str(value)` と同じ書き方
impl fmt::Display for TokValue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TokValue::Str(s) => write!(f, "{s}"),
            TokValue::Num(n) => write!(f, "{}", py_float_str(*n)),
            TokValue::Parts(parts) => {
                write!(f, "[")?;
                for (i, p) in parts.iter().enumerate() {
                    if i > 0 {
                        write!(f, ", ")?;
                    }
                    match p {
                        Part::Text(t) => write!(f, "('text', {})", py_str_repr(t))?,
                        Part::Expr { src, line, column, digits } => {
                            let d = digits.map(|d| d.to_string()).unwrap_or_else(|| "None".into());
                            write!(f, "('expr', {}, {line}, {column}, {d})", py_str_repr(src))?
                        }
                    }
                }
                write!(f, "]")
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Token {
    pub tt: TT,
    pub value: TokValue,
    pub line: usize,
    pub column: usize,
}

impl Token {
    pub fn text(&self) -> &str {
        self.value.as_str()
    }
}

#[derive(Debug, Clone)]
pub struct LexError(pub String);

/// Python の `repr(float)` / `str(float)`
pub fn py_float_str(x: f64) -> String {
    if x.is_nan() {
        return "nan".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "inf".into() } else { "-inf".into() };
    }
    if x == 0.0 {
        return if x.is_sign_negative() { "-0.0".into() } else { "0.0".into() };
    }
    // Rust の `{:e}` は最短の桁を出す（例: 1.5e-7）
    let sci = format!("{x:e}");
    let (mant, exp) = sci.split_once('e').unwrap();
    let exp: i32 = exp.parse().unwrap();
    if (-4..16).contains(&exp) {
        let s = format!("{x}");
        if s.contains('.') { s } else { format!("{s}.0") }
    } else {
        let sign = if exp < 0 { '-' } else { '+' };
        format!("{mant}e{sign}{:02}", exp.abs())
    }
}

/// Python の `repr(str)`（よく使う範囲だけ）
pub fn py_str_repr(s: &str) -> String {
    let quote = if s.contains('\'') && !s.contains('"') { '"' } else { '\'' };
    let mut out = String::new();
    out.push(quote);
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c == quote => {
                out.push('\\');
                out.push(c);
            }
            c => out.push(c),
        }
    }
    out.push(quote);
    out
}

fn escape(c: char) -> Option<char> {
    Some(match c {
        'n' => '\n',
        't' => '\t',
        'r' => '\r',
        '\\' => '\\',
        '"' => '"',
        '\'' => '\'',
        _ => return None,
    })
}

/// Python の `str.isdigit()` に近いもの（ASCII と全角の数字）
fn digit_value(c: char) -> Option<u32> {
    match c {
        '0'..='9' => Some(c as u32 - '0' as u32),
        '\u{FF10}'..='\u{FF19}' => Some(c as u32 - 0xFF10),
        _ => None,
    }
}

fn is_digit(c: char) -> bool {
    digit_value(c).is_some()
}

/// `{x:8}` の末尾の `:桁数`。見つかれば（`:` の位置, 桁数）
fn format_digits(src: &[char]) -> Option<(usize, String)> {
    let mut end = src.len();
    while end > 0 && src[end - 1].is_whitespace() {
        end -= 1;
    }
    let mut start = end;
    while start > 0 && is_digit(src[start - 1]) {
        start -= 1;
    }
    if start == end {
        return None;
    }
    let mut colon = start;
    while colon > 0 && src[colon - 1].is_whitespace() {
        colon -= 1;
    }
    if colon == 0 || src[colon - 1] != ':' {
        return None;
    }
    let colon = colon - 1;
    if colon > 0 && src[colon - 1] == ':' {
        return None;
    }
    let digits: String = src[start..end].iter().map(|c| char::from_digit(digit_value(*c).unwrap(), 10).unwrap()).collect();
    Some((colon, digits))
}

pub struct Lexer {
    code: Vec<char>,
    i: usize,
    line: usize,
    col: usize,
}

impl Lexer {
    pub fn new(code: &str) -> Self {
        Self::with_offset(code, 1, 1)
    }

    pub fn with_offset(code: &str, line: usize, col: usize) -> Self {
        Lexer { code: code.chars().collect(), i: 0, line, col }
    }

    fn advance(&mut self) -> char {
        let ch = self.code[self.i];
        self.i += 1;
        if ch == '\n' {
            self.line += 1;
            self.col = 1;
        } else {
            self.col += 1;
        }
        ch
    }

    fn peek_at(&self, k: usize) -> Option<char> {
        self.code.get(k).copied()
    }

    fn unclosed(line: usize, col: usize) -> LexError {
        LexError(format!("Unclosed string literal at line {line}, column {col}"))
    }

    fn scan_nested_string(&mut self, quote: char, start_line: usize, start_col: usize) -> Result<(), LexError> {
        self.advance();
        let n = self.code.len();
        while self.i < n {
            let c = self.code[self.i];
            if c == '\\' && quote != '`' {
                self.advance();
                if self.i >= n {
                    return Err(Self::unclosed(start_line, start_col));
                }
                self.advance();
            } else if c == quote {
                self.advance();
                return Ok(());
            } else if quote == '`' && c == '\n' {
                break;
            } else {
                self.advance();
            }
        }
        Err(Self::unclosed(start_line, start_col))
    }

    fn scan_string(&mut self) -> Result<Token, LexError> {
        let (start_line, start_col) = (self.line, self.col);
        let quote = self.advance();
        let mut parts: Vec<Part> = Vec::new();
        let mut buf = String::new();
        let mut has_interp = false;
        let n = self.code.len();
        while self.i < n {
            let ch = self.code[self.i];
            if ch == quote {
                self.advance();
                if has_interp {
                    if !buf.is_empty() {
                        parts.push(Part::Text(std::mem::take(&mut buf)));
                    }
                    return Ok(Token { tt: TT::InterpString, value: TokValue::Parts(parts), line: start_line, column: start_col });
                }
                return Ok(Token { tt: TT::String, value: TokValue::Str(buf), line: start_line, column: start_col });
            }
            if ch == '\\' {
                let (el, ec) = (self.line, self.col);
                self.advance();
                if self.i >= n {
                    return Err(Self::unclosed(start_line, start_col));
                }
                let esc = self.advance();
                match escape(esc) {
                    Some(c) => buf.push(c),
                    None => return Err(LexError(format!("Unknown escape sequence '\\{esc}' at line {el}, column {ec}"))),
                }
                continue;
            }
            if ch == '{' {
                if self.peek_at(self.i + 1) == Some('{') {
                    self.advance();
                    self.advance();
                    buf.push('{');
                    continue;
                }
                // `{0}` のように数字だけを囲んだものは補間しない（Format の位置プレースホルダ）
                let mut j = self.i + 1;
                while j < n && self.code[j].is_ascii_digit() {
                    j += 1;
                }
                if j > self.i + 1 && j < n && self.code[j] == '}' {
                    while self.i <= j {
                        let c = self.advance();
                        buf.push(c);
                    }
                    continue;
                }
                if !buf.is_empty() {
                    parts.push(Part::Text(std::mem::take(&mut buf)));
                }
                has_interp = true;
                let (open_line, open_col) = (self.line, self.col);
                self.advance();
                let expr_start = self.i;
                let (expr_line, expr_col) = (self.line, self.col);
                let mut depth = 1;
                while self.i < n && depth > 0 {
                    let c = self.code[self.i];
                    if c == '{' {
                        depth += 1;
                        self.advance();
                    } else if c == '}' {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                        self.advance();
                    } else if c == '"' || c == '\'' || c == '`' {
                        let (l, cc) = (self.line, self.col);
                        self.scan_nested_string(c, l, cc)?;
                    } else if c == '/' && self.peek_at(self.i + 1) == Some('/') {
                        while self.i < n && self.code[self.i] != '\n' {
                            self.advance();
                        }
                    } else {
                        self.advance();
                    }
                }
                if depth != 0 {
                    return Err(LexError(format!("Unclosed interpolation at line {open_line}, column {open_col}")));
                }
                let mut expr_chars: Vec<char> = self.code[expr_start..self.i].to_vec();
                self.advance(); // '}'
                let mut digits = None;
                if let Some((colon, d)) = format_digits(&expr_chars) {
                    let value: u64 = d.parse().unwrap_or(u64::MAX);
                    if value > 100 {
                        return Err(LexError(format!(
                            "Digits after ':' in interpolation must be from 0 to 100 at line {open_line}, column {open_col}"
                        )));
                    }
                    digits = Some(value as u32);
                    expr_chars.truncate(colon);
                }
                parts.push(Part::Expr { src: expr_chars.into_iter().collect(), line: expr_line, column: expr_col, digits });
                continue;
            }
            if ch == '}' {
                if self.peek_at(self.i + 1) == Some('}') {
                    self.advance();
                    self.advance();
                    buf.push('}');
                    continue;
                }
                return Err(LexError(format!(
                    "Unescaped '}}' at line {}, column {}; use '}}}}' for a literal brace",
                    self.line, self.col
                )));
            }
            let c = self.advance();
            buf.push(c);
        }
        Err(Self::unclosed(start_line, start_col))
    }

    fn scan_plain_string(&mut self) -> Result<Token, LexError> {
        let (start_line, start_col) = (self.line, self.col);
        let quote = self.advance();
        let mut buf = String::new();
        let n = self.code.len();
        while self.i < n {
            let ch = self.code[self.i];
            if ch == quote {
                self.advance();
                return Ok(Token { tt: TT::String, value: TokValue::Str(buf), line: start_line, column: start_col });
            }
            if ch == '\\' {
                let (el, ec) = (self.line, self.col);
                self.advance();
                if self.i >= n {
                    return Err(Self::unclosed(start_line, start_col));
                }
                let esc = self.advance();
                match escape(esc) {
                    Some(c) => buf.push(c),
                    None => return Err(LexError(format!("Unknown escape sequence '\\{esc}' at line {el}, column {ec}"))),
                }
                continue;
            }
            let c = self.advance();
            buf.push(c);
        }
        Err(Self::unclosed(start_line, start_col))
    }

    fn scan_raw_string(&mut self) -> Result<Token, LexError> {
        let (start_line, start_col) = (self.line, self.col);
        self.advance();
        let mut buf = String::new();
        let n = self.code.len();
        while self.i < n {
            let ch = self.code[self.i];
            if ch == '`' {
                self.advance();
                return Ok(Token { tt: TT::String, value: TokValue::Str(buf), line: start_line, column: start_col });
            }
            if ch == '\n' {
                break;
            }
            let c = self.advance();
            buf.push(c);
        }
        Err(Self::unclosed(start_line, start_col))
    }

    fn starts_with(&self, at: usize, s: &str) -> bool {
        let mut k = at;
        for c in s.chars() {
            if self.code.get(k) != Some(&c) {
                return false;
            }
            k += 1;
        }
        true
    }

    pub fn tokenize(mut self) -> Result<Vec<Token>, LexError> {
        let mut tokens = Vec::new();
        let n = self.code.len();
        while self.i < n {
            let ch = self.code[self.i];
            if matches!(ch, ' ' | '\t' | '\r' | '\n') {
                self.advance();
                continue;
            }
            // コメント
            if ch == '/' && self.peek_at(self.i + 1) == Some('/') {
                let line_start = self.code[..self.i].iter().rposition(|c| *c == '\n').map(|p| p + 1).unwrap_or(0);
                let block = self.starts_with(self.i, "//:") && self.code[line_start..self.i].iter().all(|c| c.is_whitespace());
                while self.i < n && self.code[self.i] != '\n' {
                    self.advance();
                }
                if block {
                    // `//:` の行より深く字下げした行（と空行）は，まとめてコメント
                    let head = &self.code[line_start..self.i];
                    let base = head.iter().take_while(|c| c.is_whitespace()).count();
                    while self.i < n {
                        let end = self.code[self.i + 1..].iter().position(|c| *c == '\n').map(|p| p + self.i + 1).unwrap_or(n);
                        let body = &self.code[(self.i + 1).min(n)..end];
                        let indent = body.iter().take_while(|c| c.is_whitespace()).count();
                        if indent < body.len() && indent <= base {
                            break;
                        }
                        while self.i < end {
                            self.advance();
                        }
                    }
                }
                continue;
            }
            let (sl, sc) = (self.line, self.col);
            if ch == '"' {
                tokens.push(self.scan_string()?);
                continue;
            }
            if ch == '\'' {
                tokens.push(self.scan_plain_string()?);
                continue;
            }
            if ch == '`' {
                tokens.push(self.scan_raw_string()?);
                continue;
            }
            if is_digit(ch) {
                let mut raw = String::new();
                while self.i < n && is_digit(self.code[self.i]) {
                    let c = self.advance();
                    raw.push(char::from_digit(digit_value(c).unwrap(), 10).unwrap());
                }
                if self.i + 1 < n && self.code[self.i] == '.' && is_digit(self.code[self.i + 1]) {
                    self.advance();
                    raw.push('.');
                    while self.i < n && is_digit(self.code[self.i]) {
                        let c = self.advance();
                        raw.push(char::from_digit(digit_value(c).unwrap(), 10).unwrap());
                    }
                }
                tokens.push(Token { tt: TT::Number, value: TokValue::Num(raw.parse().unwrap()), line: sl, column: sc });
                continue;
            }
            if ch.is_ascii_alphabetic() || ch == '_' {
                let mut word = String::new();
                while self.i < n && (self.code[self.i].is_ascii_alphanumeric() || self.code[self.i] == '_') {
                    word.push(self.advance());
                }
                let tt = if word.chars().next().unwrap().is_ascii_uppercase() {
                    TT::Verb
                } else if let Some(k) = keyword(&word) {
                    k
                } else {
                    TT::Variable
                };
                tokens.push(Token { tt, value: TokValue::Str(word), line: sl, column: sc });
                continue;
            }
            if self.starts_with(self.i, ">?>") || self.starts_with(self.i, ">!>") {
                let op: String = self.code[self.i..self.i + 3].iter().collect();
                for _ in 0..3 {
                    self.advance();
                }
                tokens.push(Token { tt: TT::StreamOp, value: TokValue::Str(op), line: sl, column: sc });
                continue;
            }
            let two: String = self.code[self.i..(self.i + 2).min(n)].iter().collect();
            if two == ">>" {
                self.advance();
                self.advance();
                tokens.push(Token { tt: TT::StreamOp, value: TokValue::Str(two), line: sl, column: sc });
                continue;
            }
            if two == "::" {
                self.advance();
                self.advance();
                tokens.push(Token { tt: TT::DoubleColon, value: TokValue::Str(two), line: sl, column: sc });
                continue;
            }
            if matches!(two.as_str(), "==" | "!=" | ">=" | "<=") {
                self.advance();
                self.advance();
                tokens.push(Token { tt: TT::Operator, value: TokValue::Str(two), line: sl, column: sc });
                continue;
            }
            // `~/` など。単独の `~` は構文解析でエラーにする
            if ch == '~' {
                let next = self.peek_at(self.i + 1);
                let is_op = matches!(next, Some('+' | '-' | '*' | '/' | '%' | '^')) && !self.starts_with(self.i + 1, "//");
                let op = if is_op { two.clone() } else { "~".to_string() };
                for _ in op.chars() {
                    self.advance();
                }
                tokens.push(Token { tt: TT::Operator, value: TokValue::Str(op), line: sl, column: sc });
                continue;
            }
            let single = match ch {
                '.' => Some(TT::Dot),
                ':' => Some(TT::Colon),
                '@' => Some(TT::ImplicitVar),
                '[' => Some(TT::LBracket),
                ']' => Some(TT::RBracket),
                '{' => Some(TT::LBrace),
                '}' => Some(TT::RBrace),
                '(' => Some(TT::LParen),
                ')' => Some(TT::RParen),
                ',' => Some(TT::Comma),
                _ => None,
            };
            if let Some(tt) = single {
                self.advance();
                tokens.push(Token { tt, value: TokValue::Str(ch.to_string()), line: sl, column: sc });
                continue;
            }
            if matches!(ch, '+' | '-' | '*' | '/' | '%' | '^' | '>' | '<') {
                self.advance();
                tokens.push(Token { tt: TT::Operator, value: TokValue::Str(ch.to_string()), line: sl, column: sc });
                continue;
            }
            return Err(LexError(format!("Unexpected character {} on line {sl}, column {sc}", py_str_repr(&ch.to_string()))));
        }
        Ok(tokens)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn floats_like_python() {
        assert_eq!(py_float_str(1.0), "1.0");
        assert_eq!(py_float_str(3.14), "3.14");
        assert_eq!(py_float_str(1e16), "1e+16");
        assert_eq!(py_float_str(1.5e-7), "1.5e-07");
        assert_eq!(py_float_str(0.0001), "0.0001");
    }

    #[test]
    fn interpolation_digits() {
        let toks = Lexer::new("\"{x:8}\"").tokenize().unwrap();
        match &toks[0].value {
            TokValue::Parts(p) => assert_eq!(p[0], Part::Expr { src: "x".into(), line: 1, column: 3, digits: Some(8) }),
            _ => panic!(),
        }
    }
}
