//! 構文解析。popcorn_lang/parser.py を一行ずつ写したもの。
//!
//! 同じ入力から同じ構文木（`ast::Node::to_json`）と同じエラーメッセージを出すことを目標にしている。
//! 食い違いは compiler/conformance/check_ast.py で見つける。

use std::collections::{HashMap, HashSet};

use crate::ast::{Kind, Lit, Node, Param, StrPart};
use crate::lexer::{Lexer, Part, TokValue, Token, TT};

pub type PResult<T> = Result<T, String>;

const SIMPLE_STREAM_NAMES: [&str; 8] = ["Map", "Filter", "Count", "Sort", "SortDesc", "Group", "Any", "All"];
const BARE_STREAM_NAMES: [&str; 4] = ["Sort", "SortDesc", "Any", "All"];
pub const SPECIAL_FORMS: [&str; 15] = [
    "Map", "Filter", "Count", "Reduce", "Sort", "SortDesc", "Group", "Fork", "Update", "Any", "All", "Check", "Loop", "Try",
    "Catch",
];

fn is_special_form(name: &str) -> bool {
    SPECIAL_FORMS.contains(&name)
}

fn not_shorthand(name: &str) -> bool {
    is_special_form(name) || name == "Return" || name == "Break"
}

fn token_symbol(tt: TT) -> Option<&'static str> {
    Some(match tt {
        TT::Dot => "'.'",
        TT::Comma => "','",
        TT::Colon => "':'",
        TT::DoubleColon => "'::'",
        TT::LParen => "'('",
        TT::RParen => "')'",
        TT::LBracket => "'['",
        TT::RBracket => "']'",
        TT::LBrace => "'{'",
        TT::RBrace => "'}'",
        TT::StreamOp => "'>>'",
        TT::String => "a string",
        TT::InterpString => "a string",
        TT::Number => "a number",
        TT::Variable => "a name",
        TT::Verb => "a process name",
        TT::ImplicitVar => "'@'",
        TT::Operator => "an operator",
        _ => return None,
    })
}

fn describe_value(v: &TokValue) -> String {
    match v {
        TokValue::Num(n) if n.fract() == 0.0 && n.is_finite() => format!("{n:.0}"),
        other => other.to_string(),
    }
}

fn describe_token(tok: Option<&Token>) -> String {
    let Some(tok) = tok else { return "the end of the file".into() };
    if matches!(tok.tt, TT::Variable | TT::Verb | TT::Number | TT::Operator | TT::StreamOp) || tok.tt.is_keyword() {
        return format!("'{}'", describe_value(&tok.value));
    }
    if matches!(tok.tt, TT::String | TT::InterpString) {
        return "a string".into();
    }
    match token_symbol(tok.tt) {
        Some(s) => s.into(),
        None => format!("'{}'", tok.value),
    }
}

fn loc(tok: Option<&Token>) -> String {
    match tok {
        Some(t) => format!("at line {}, column {}", t.line, t.column),
        None => "at EOF".into(),
    }
}

/// 構文木のノードが，ブロックで終わる形か（文末の `.` を省ける）
fn ends_with_block(node: &Node) -> bool {
    match &node.kind {
        Kind::Check { .. } | Kind::Loop { .. } | Kind::Stream { .. } | Kind::TryCatch { .. } | Kind::FunctionDef { .. } => true,
        Kind::Call { block_arg, .. } => block_arg.is_some(),
        _ => false,
    }
}

fn implicit(line: usize, column: usize) -> Node {
    Node::new(line, column, Kind::Implicit)
}

fn pipeline(line: usize, column: usize, nodes: Vec<Node>, ops: Vec<&str>) -> Node {
    Node::new(line, column, Kind::Pipeline { nodes, ops: ops.into_iter().map(String::from).collect(), op_positions: vec![] })
}

fn block(line: usize, column: usize, pipelines: Vec<Node>) -> Node {
    Node::new(line, column, Kind::Block { pipelines })
}

pub struct Parser {
    tokens: Vec<Token>,
    pos: usize,
    line_starts: HashSet<usize>,
    line_indent: HashMap<usize, usize>,
    layouts: Vec<Option<usize>>,
    inline_bodies: HashSet<usize>,
}

pub fn parse_source(source: &str) -> PResult<Node> {
    let tokens = Lexer::new(source).tokenize().map_err(|e| e.0)?;
    Parser::new(tokens).parse()
}

impl Parser {
    pub fn new(tokens: Vec<Token>) -> Parser {
        let mut line_starts = HashSet::new();
        let mut line_indent = HashMap::new();
        let mut prev_line = None;
        for (index, tok) in tokens.iter().enumerate() {
            if Some(tok.line) != prev_line {
                line_starts.insert(index);
                line_indent.entry(tok.line).or_insert(tok.column);
            }
            prev_line = Some(tok.line);
        }
        Parser { tokens, pos: 0, line_starts, line_indent, layouts: vec![], inline_bodies: HashSet::new() }
    }

    fn dedent_at(&self, index: usize) -> Option<Token> {
        match self.layouts.last() {
            None | Some(None) => return None,
            _ => {}
        }
        let tok = &self.tokens[index];
        let dedent = || Token { tt: TT::Dedent, value: TokValue::Str(String::new()), line: tok.line, column: tok.column };
        if matches!(tok.tt, TT::RBrace | TT::RParen | TT::RBracket) {
            return Some(dedent());
        }
        if !self.line_starts.contains(&index) {
            return None;
        }
        for indent in self.layouts.iter().rev() {
            match indent {
                None => break,
                Some(i) => {
                    if tok.column <= *i {
                        return Some(dedent());
                    }
                }
            }
        }
        None
    }

    fn current(&self) -> Option<Token> {
        if self.pos < self.tokens.len() {
            if let Some(d) = self.dedent_at(self.pos) {
                return Some(d);
            }
            return Some(self.tokens[self.pos].clone());
        }
        None
    }

    fn cur_tt(&self) -> Option<TT> {
        self.current().map(|t| t.tt)
    }

    fn is(&self, tt: TT) -> bool {
        self.cur_tt() == Some(tt)
    }

    fn at_end(&self, end_set: &[TT]) -> bool {
        match self.current() {
            None => end_set.contains(&TT::Dedent),
            Some(c) => end_set.contains(&c.tt),
        }
    }

    fn peek(&self, offset: usize) -> Option<&Token> {
        self.tokens.get(self.pos + offset)
    }

    fn advance(&mut self) {
        if self.pos < self.tokens.len() {
            let tt = self.tokens[self.pos].tt;
            if matches!(tt, TT::LParen | TT::LBracket | TT::LBrace) {
                self.layouts.push(None);
            } else if matches!(tt, TT::RParen | TT::RBracket | TT::RBrace) && self.layouts.contains(&None) {
                while let Some(top) = self.layouts.pop() {
                    if top.is_none() {
                        break;
                    }
                }
            }
        }
        self.pos += 1;
    }

    fn matches(&mut self, tt: TT) -> bool {
        if self.is(tt) {
            self.advance();
            true
        } else {
            false
        }
    }

    fn expect(&mut self, tt: TT) -> PResult<Token> {
        let curr = self.current();
        if let Some(c) = &curr {
            if c.tt == tt {
                self.advance();
                return Ok(c.clone());
            }
        }
        let expected = token_symbol(tt).map(String::from).unwrap_or_else(|| tt.name().to_string());
        Err(format!("Expected {expected}, but got {} {}", describe_token(curr.as_ref()), loc(curr.as_ref())))
    }

    // ---- ブロックの本体: `:` と字下げ ----

    fn open_body(&mut self, what: &str, allow_inline: bool) -> PResult<()> {
        let curr = self.current();
        if let Some(c) = curr.as_ref().filter(|c| c.tt == TT::Colon) {
            self.advance();
            self.layouts.push(Some(*self.line_indent.get(&c.line).unwrap_or(&c.column)));
            let nxt = self.current();
            if !allow_inline {
                if let Some(n) = nxt.as_ref().filter(|n| n.tt != TT::Dedent && n.line == c.line) {
                    let hint = if SIMPLE_STREAM_NAMES.contains(&what) {
                        format!("; for one expression, write '{what} (...)'")
                    } else {
                        String::new()
                    };
                    return Err(format!(
                        "Write the body of {what} on the next line, indented{hint} at line {}, column {}",
                        n.line, n.column
                    ));
                }
            }
            match &nxt {
                None => {
                    return Err(format!("Expected an indented body after ':' in {what} at line {}, column {}", c.line, c.column))
                }
                Some(n) if n.tt == TT::Dedent => {
                    return Err(format!("Expected an indented body after ':' in {what} at line {}, column {}", c.line, c.column))
                }
                Some(n) => {
                    if n.line == c.line {
                        self.inline_bodies.insert(self.layouts.len());
                    }
                }
            }
            return Ok(());
        }
        if let Some(c) = curr.as_ref().filter(|c| c.tt == TT::LBrace) {
            return Err(format!(
                "Blocks are written with ':' and indentation, not braces: start {what} with ':' at line {}, column {}",
                c.line, c.column
            ));
        }
        Err(format!("Expected ':' to start {what}, but got {} {}", describe_token(curr.as_ref()), loc(curr.as_ref())))
    }

    fn close_body(&mut self) -> PResult<()> {
        if let Some(c) = self.current() {
            if c.tt != TT::Dedent {
                return Err(format!("Unexpected token {} ({}) at line {}, column {}", c.tt.name(), c.value, c.line, c.column));
            }
        }
        self.inline_bodies.remove(&self.layouts.len());
        self.layouts.pop();
        Ok(())
    }

    fn parse_body(&mut self, what: &str, allow_inline: bool) -> PResult<Node> {
        self.open_body(what, allow_inline)?;
        let b = self.parse_block(&[TT::Dedent])?;
        self.close_body()?;
        Ok(b)
    }

    fn expect_statement_end(&mut self) -> PResult<()> {
        let curr = self.current();
        if let Some(c) = &curr {
            if c.tt == TT::Dot {
                self.advance();
                return Ok(());
            }
        }
        let prev = if self.pos > 0 { self.tokens.get(self.pos - 1) } else { None };
        let newline = match (&curr, prev) {
            (None, _) => true,
            (Some(c), Some(p)) => c.line > p.line,
            _ => false,
        };
        if newline {
            let (l, c) = prev.map(|p| (p.line, p.column)).unwrap_or((1, 1));
            return Err(format!("Missing '.' at the end of the statement at line {l}, column {c}"));
        }
        let c = curr.unwrap();
        if c.tt == TT::Operator {
            let v = c.value.to_string();
            return Err(format!(
                "A pipeline cannot be followed by '{v}'; to calculate with its result, wrap the pipeline in ( ), like '([1, 2] >> Max) {v} 1' at line {}, column {}",
                c.line, c.column
            ));
        }
        Err(format!(
            "Expected '.' at the end of the statement, but got {} at line {}, column {}",
            describe_token(Some(&c)),
            c.line,
            c.column
        ))
    }

    pub fn parse(mut self) -> PResult<Node> {
        let mut statements = vec![];
        while self.current().is_some() {
            statements.push(self.parse_top_level_statement()?);
        }
        let (line, col) = statements.first().map(|s| (s.line, s.column)).unwrap_or((1, 1));
        Ok(Node::new(line, col, Kind::Program { statements }))
    }

    fn is_function_def(&self) -> bool {
        let Some(curr) = self.current() else { return false };
        if curr.tt == TT::Pop {
            return true;
        }
        if curr.tt == TT::LParen {
            let mut p = self.pos + 1;
            let mut depth = 1;
            while p < self.tokens.len() {
                match self.tokens[p].tt {
                    TT::LParen => depth += 1,
                    TT::RParen => {
                        depth -= 1;
                        if depth == 0 {
                            return p + 2 < self.tokens.len()
                                && self.tokens[p + 1].tt == TT::StreamOp
                                && self.tokens[p + 1].text() == ">>"
                                && self.tokens[p + 2].tt == TT::Pop;
                        }
                    }
                    _ => {}
                }
                p += 1;
            }
        }
        false
    }

    fn expect_dot_or_block_end(&mut self, pipeline: &Node) -> bool {
        if self.is(TT::Dot) {
            self.advance();
            return true;
        }
        if let Kind::Pipeline { nodes, .. } = &pipeline.kind {
            if let Some(last) = nodes.last() {
                return ends_with_block(last);
            }
        }
        false
    }

    fn parse_top_level_statement(&mut self) -> PResult<Node> {
        if self.is_function_def() {
            return self.parse_function_def();
        }
        if self.is_use_statement() {
            return self.parse_use();
        }
        self.parse_statement(&[])
    }

    fn is_use_statement(&self) -> bool {
        let Some(curr) = self.current() else { return false };
        if !matches!(curr.tt, TT::String | TT::InterpString) {
            return false;
        }
        match (self.peek(1), self.peek(2)) {
            (Some(a), Some(v)) => a.tt == TT::StreamOp && a.text() == ">>" && v.tt == TT::Verb && v.text() == "Use",
            _ => false,
        }
    }

    fn parse_use(&mut self) -> PResult<Node> {
        let path_tok = self.current().unwrap();
        let (line, col) = (path_tok.line, path_tok.column);
        if path_tok.tt != TT::String {
            return Err(format!(
                "The file name for Use cannot contain {{...}}; write it as it is (for example \"lib/math.pop\") at line {line}, column {col}"
            ));
        }
        if path_tok.text().trim().is_empty() {
            return Err(format!("The file name for Use is empty at line {line}, column {col}"));
        }
        self.advance();
        self.expect_plain_pipe()?;
        self.expect(TT::Verb)?;
        let mut names = None;
        if self.matches(TT::LParen) {
            let mut list = vec![];
            loop {
                let tok = self.current();
                match &tok {
                    Some(t) if t.tt == TT::Verb => list.push(t.text().to_string()),
                    _ => {
                        return Err(format!(
                            "Use(...) takes the names of the processes to use, like Use(Square, Cube) {}",
                            loc(tok.as_ref())
                        ))
                    }
                }
                self.advance();
                if self.matches(TT::RParen) {
                    break;
                }
                self.expect(TT::Comma)?;
                if self.matches(TT::RParen) {
                    break;
                }
            }
            names = Some(list);
        }
        if let Some(tok) = self.current() {
            if tok.tt == TT::StreamOp {
                return Err(format!(
                    "Use is a statement of its own; nothing can follow it with '>>' at line {}, column {}",
                    tok.line, tok.column
                ));
            }
            if tok.tt == TT::When {
                return Err(format!(
                    "Use cannot be conditional ('when'); files are read before the program runs at line {}, column {}",
                    tok.line, tok.column
                ));
            }
            self.expect(TT::Dot)?;
        }
        Ok(Node::new(line, col, Kind::Use { path: path_tok.text().to_string(), names }))
    }

    fn parse_statement(&mut self, end_set: &[TT]) -> PResult<Node> {
        if self.is_function_def() {
            let c = self.current().unwrap();
            return Err(format!("Function definitions are only allowed at top level at line {}, column {}", c.line, c.column));
        }
        let pipeline = self.parse_pipeline()?;
        if self.is(TT::When) {
            if self.inline_bodies.contains(&self.layouts.len()) {
                let tok = self.current().unwrap();
                return Err(format!(
                    "A one-line ':' body cannot end with 'when'; start the next branch on a new line, or write the body on the next line at line {}, column {}",
                    tok.line, tok.column
                ));
            }
            self.advance();
            let cond = self.parse_expression()?;
            let make = |p: Node, c: Node| Node::new(p.line, p.column, Kind::Conditional { pipeline: p.boxed(), condition: c.boxed() });
            if self.matches(TT::Dot) {
                return Ok(make(pipeline, cond));
            }
            if !end_set.is_empty() && self.at_end(end_set) {
                return Ok(make(pipeline, cond));
            }
            self.expect_statement_end()?;
            // Python 版と同じく，ここまで来たら `.` を読んだあと（下の検査へ進む）
        }
        if self.expect_dot_or_block_end(&pipeline) {
            return Ok(pipeline);
        }
        if !end_set.is_empty() && self.at_end(end_set) {
            return Ok(pipeline);
        }
        self.reject_branch_on_body_line(end_set, &[TT::Else])?;
        self.expect_statement_end()?;
        Ok(pipeline)
    }

    fn reject_branch_on_body_line(&self, end_tokens: &[TT], kinds: &[TT]) -> PResult<()> {
        if end_tokens.contains(&TT::Dedent) {
            if let Some(tok) = self.current() {
                if kinds.contains(&tok.tt) {
                    return Err(format!(
                        "A ':' body runs to the end of its line; start '{}' on a new line at line {}, column {}",
                        tok.value, tok.line, tok.column
                    ));
                }
            }
        }
        Ok(())
    }

    fn parse_block(&mut self, end_tokens: &[TT]) -> PResult<Node> {
        let mut pipelines = vec![];
        let (line, col) = self.current().map(|c| (c.line, c.column)).unwrap_or((1, 1));
        while let Some(c) = self.current() {
            if end_tokens.contains(&c.tt) {
                break;
            }
            self.reject_branch_on_body_line(end_tokens, &[TT::When, TT::Else])?;
            pipelines.push(self.parse_statement(end_tokens)?);
        }
        Ok(block(line, col, pipelines))
    }

    fn parse_optional_alias_clause(&mut self) -> PResult<Vec<String>> {
        if !self.matches(TT::As) {
            return Ok(vec![]);
        }
        let Some(curr) = self.current() else { return Err("Expected alias name after 'as' at EOF".into()) };
        if curr.tt == TT::Variable {
            self.advance();
            return Ok(vec![curr.text().to_string()]);
        }
        if curr.tt == TT::LParen {
            self.advance();
            let mut names = vec![];
            let first = self.current();
            match &first {
                Some(f) if f.tt == TT::Variable => names.push(f.text().to_string()),
                _ => return Err(format!("Expected lowercase variable name in alias {}", loc(first.as_ref()))),
            }
            self.advance();
            while self.matches(TT::Comma) {
                let tok = self.current();
                match &tok {
                    Some(t) if t.tt == TT::Variable => names.push(t.text().to_string()),
                    _ => return Err(format!("Expected lowercase variable name in alias {}", loc(tok.as_ref()))),
                }
                self.advance();
            }
            self.expect(TT::RParen)?;
            return Ok(names);
        }
        Err(format!(
            "Expected alias variable name or '(a, b)' after 'as', got {} at line {}, column {}",
            describe_token(Some(&curr)),
            curr.line,
            curr.column
        ))
    }

    fn parse_short_body(&mut self, name: &str, alias_names: &[String], allow_paren: bool) -> PResult<Option<Node>> {
        let Some(curr) = self.current() else { return Ok(None) };
        let (line, col) = (curr.line, curr.column);
        if allow_paren && curr.tt == TT::LParen {
            let expr = self.parse_base_primary()?;
            return Ok(Some(block(line, col, vec![pipeline(line, col, vec![expr], vec![])])));
        }
        if curr.tt == TT::Verb && alias_names.is_empty() {
            if not_shorthand(curr.text()) {
                return Err(format!(
                    "'{name} {}' is not allowed as a process-name body; write a block: '{name}:' at line {line}, column {col}",
                    curr.text()
                ));
            }
            let stage = self.parse_stream_block_or_call(false, false)?;
            return Ok(Some(block(line, col, vec![pipeline(line, col, vec![implicit(line, col), stage], vec![">>"])])));
        }
        Ok(None)
    }

    fn parse_stream_block_or_call(&mut self, allow_block: bool, inline_block: bool) -> PResult<Node> {
        let curr = self.current().unwrap();
        let (line, col) = (curr.line, curr.column);
        let name = curr.text().to_string();
        let n = name.as_str();

        if SIMPLE_STREAM_NAMES.contains(&n) {
            self.advance();
            let alias_names = self.parse_optional_alias_clause()?;
            let mut body = self.parse_short_body(n, &alias_names, true)?;
            if body.is_none() && BARE_STREAM_NAMES.contains(&n) && alias_names.is_empty() && !self.is(TT::Colon) {
                body = Some(block(line, col, vec![pipeline(line, col, vec![implicit(line, col)], vec![])]));
            }
            let body = match body {
                Some(b) => b,
                None => self.parse_body(n, false)?,
            };
            return Ok(Node::new(
                line,
                col,
                Kind::Stream { stream_type: name, var_names: alias_names, block: body.boxed(), init: None, labeled: None },
            ));
        }

        if n == "Loop" {
            self.advance();
            let alias_names = self.parse_optional_alias_clause()?;
            let body = self.parse_body("Loop", false)?;
            return Ok(Node::new(line, col, Kind::Loop { block: body.boxed(), alias_names }));
        }

        if n == "Reduce" {
            self.advance();
            let mut init = None;
            if self.matches(TT::LParen) {
                init = Some(self.parse_expression()?.boxed());
                self.expect(TT::RParen)?;
            }
            let alias_names = self.parse_optional_alias_clause()?;
            let body = match self.parse_short_body("Reduce", &alias_names, false)? {
                Some(b) => b,
                None => self.parse_body("Reduce", false)?,
            };
            return Ok(Node::new(
                line,
                col,
                Kind::Stream { stream_type: name, var_names: alias_names, block: body.boxed(), init, labeled: None },
            ));
        }

        if n == "Fork" {
            self.advance();
            let alias_names = self.parse_optional_alias_clause()?;
            if self.is(TT::LParen) {
                self.advance();
                let mut branches = vec![];
                loop {
                    let tok = self.current();
                    match &tok {
                        None => return Err(format!("Fork(...) requires at least one branch {}", loc(None))),
                        Some(t) if t.tt == TT::RParen => {
                            return Err(format!("Fork(...) requires at least one branch {}", loc(Some(t))))
                        }
                        Some(t) if t.tt == TT::Variable && self.peek(1).map(|p| p.tt) == Some(TT::Colon) => {
                            return Err(format!(
                                "Fork(...) cannot have labels; write labeled branches as a block 'Fork:' at line {}, column {}",
                                t.line, t.column
                            ))
                        }
                        _ => {}
                    }
                    branches.push(self.parse_pipeline()?);
                    if self.matches(TT::RParen) {
                        break;
                    }
                    self.expect(TT::Comma)?;
                    if self.matches(TT::RParen) {
                        break;
                    }
                }
                return Ok(Node::new(
                    line,
                    col,
                    Kind::Stream {
                        stream_type: name,
                        var_names: alias_names,
                        block: block(line, col, branches).boxed(),
                        init: None,
                        labeled: None,
                    },
                ));
            }
            self.open_body("Fork", false)?;
            let end = [TT::Dedent];
            if self.at_end(&end) {
                return Err(format!("Fork requires at least one branch at line {line}, column {col}"));
            }
            let labeled_here = |p: &Parser| {
                p.cur_tt() == Some(TT::Variable) && p.peek(1).map(|t| t.tt) == Some(TT::Colon)
            };
            if labeled_here(self) {
                let mut entries = vec![];
                while !self.at_end(&end) && self.current().is_some() {
                    let tok = self.current().unwrap();
                    if !labeled_here(self) {
                        return Err(format!(
                            "Cannot mix labeled and unlabeled branches in Fork at line {}, column {}",
                            tok.line, tok.column
                        ));
                    }
                    self.advance();
                    self.advance();
                    let stmt = self.parse_statement(&end)?;
                    entries.push(Node::new(tok.line, tok.column, Kind::ForkEntry { label: tok.text().to_string(), statement: stmt.boxed() }));
                }
                self.close_body()?;
                return Ok(Node::new(
                    line,
                    col,
                    Kind::Stream {
                        stream_type: name,
                        var_names: alias_names,
                        block: block(line, col, vec![]).boxed(),
                        init: None,
                        labeled: Some(entries),
                    },
                ));
            }
            let mut pipelines = vec![];
            while !self.at_end(&end) && self.current().is_some() {
                let tok = self.current().unwrap();
                if labeled_here(self) {
                    return Err(format!(
                        "Cannot mix labeled and unlabeled branches in Fork at line {}, column {}",
                        tok.line, tok.column
                    ));
                }
                pipelines.push(self.parse_statement(&end)?);
            }
            self.close_body()?;
            return Ok(Node::new(
                line,
                col,
                Kind::Stream {
                    stream_type: name,
                    var_names: alias_names,
                    block: block(line, col, pipelines).boxed(),
                    init: None,
                    labeled: None,
                },
            ));
        }

        if n == "Update" {
            self.advance();
            let alias_names = self.parse_optional_alias_clause()?;
            let body = self.parse_body("Update", false)?;
            return Ok(Node::new(
                line,
                col,
                Kind::Stream { stream_type: name, var_names: alias_names, block: body.boxed(), init: None, labeled: None },
            ));
        }

        if n == "Check" {
            self.advance();
            let alias_names = self.parse_optional_alias_clause()?;
            self.open_body("Check", false)?;
            let mut branches = vec![];
            while self.is(TT::When) {
                let w = self.current().unwrap();
                self.advance();
                let cond = self.parse_expression()?;
                let b = self.parse_body("a when branch", true)?;
                branches.push(Node::new(w.line, w.column, Kind::Branch { condition: Some(cond.boxed()), block: b.boxed() }));
            }
            if branches.is_empty() {
                return Err(format!("Check requires at least one 'when' branch at line {line}, column {col}"));
            }
            if !self.is(TT::Else) {
                return Err(format!("Check requires a final else branch at line {line}, column {col}"));
            }
            let e = self.current().unwrap();
            self.advance();
            let else_block = self.parse_body("the else branch", true)?;
            branches.push(Node::new(e.line, e.column, Kind::Branch { condition: None, block: else_block.boxed() }));
            self.close_body()?;
            return Ok(Node::new(line, col, Kind::Check { branches, alias_names }));
        }

        if n == "Try" {
            self.advance();
            let try_aliases = self.parse_optional_alias_clause()?;
            let try_block = self.parse_body("Try", false)?;
            let catch_tok = self.current();
            match &catch_tok {
                Some(t) if t.tt == TT::Verb && t.text() == "Catch" => {}
                _ => return Err(format!("Try requires a matching Catch block {}", loc(catch_tok.as_ref()))),
            }
            self.advance();
            let catch_aliases = self.parse_optional_alias_clause()?;
            let catch_block = self.parse_body("Catch", false)?;
            return Ok(Node::new(
                line,
                col,
                Kind::TryCatch { try_block: try_block.boxed(), catch_block: catch_block.boxed(), try_aliases, catch_aliases },
            ));
        }

        if n == "Catch" {
            return Err(format!("Catch must immediately follow a Try block at line {line}, column {col}"));
        }

        if n == "Return" || n == "Break" {
            self.advance();
            if self.is(TT::LParen) {
                return Err(format!("{n} does not accept extra arguments at line {line}, column {col}"));
            }
            return Ok(Node::new(line, col, if n == "Return" { Kind::Return } else { Kind::Break }));
        }

        if n == "Use" {
            return Err(format!(
                "Use is written on its own line at the top of the file, like \"lib/math.pop\" >> Use. (not inside a block, and the file name must be written directly as a string) at line {line}, column {col}"
            ));
        }

        // ProcessCall = ProcessName [ "(" ArgumentList ")" ]
        self.advance();
        let mut extra_args = None;
        if self.matches(TT::LParen) {
            if self.is(TT::RParen) {
                return Err(format!("Argument list cannot be empty at line {line}, column {col}"));
            }
            let mut args = vec![];
            loop {
                args.push(self.parse_argument()?);
                if self.matches(TT::RParen) {
                    break;
                }
                self.expect(TT::Comma)?;
                if self.matches(TT::RParen) {
                    break;
                }
            }
            extra_args = Some(args);
        }
        let mut block_arg = None;
        if allow_block && matches!(self.cur_tt(), Some(TT::Colon | TT::As | TT::LBrace)) {
            let alias_names = self.parse_optional_alias_clause()?;
            if !alias_names.is_empty() || self.is(TT::Colon) {
                let b = self.parse_body(n, inline_block)?;
                block_arg = Some(Node::new(line, col, Kind::BlockArg { aliases: alias_names, block: b.boxed() }).boxed());
            }
        }
        Ok(Node::new(line, col, Kind::Call { name, args: extra_args, block_arg }))
    }

    fn parse_argument(&mut self) -> PResult<Node> {
        let pipe = self.parse_pipeline()?;
        Ok(unwrap_single(pipe))
    }

    fn expect_plain_pipe(&mut self) -> PResult<()> {
        let tok = self.expect(TT::StreamOp)?;
        if tok.text() != ">>" {
            return Err(format!("Expected '>>' here, got '{}' at line {}, column {}", tok.text(), tok.line, tok.column));
        }
        Ok(())
    }

    fn is_head_block_call(&self) -> bool {
        let Some(curr) = self.current() else { return false };
        if curr.tt != TT::Verb {
            return false;
        }
        let v = curr.text();
        if is_special_form(v) && v != "Check" {
            return false;
        }
        if matches!(v, "Return" | "Break" | "Use") {
            return false;
        }
        let mut p = self.pos + 1;
        if v != "Check" && p < self.tokens.len() && self.tokens[p].tt == TT::LParen {
            let mut depth = 0;
            while p < self.tokens.len() {
                match self.tokens[p].tt {
                    TT::LParen => depth += 1,
                    TT::RParen => {
                        depth -= 1;
                        if depth == 0 {
                            p += 1;
                            break;
                        }
                    }
                    _ => {}
                }
                p += 1;
            }
        }
        p < self.tokens.len() && matches!(self.tokens[p].tt, TT::Colon | TT::As)
    }

    fn parse_pipeline(&mut self) -> PResult<Node> {
        let Some(curr) = self.current() else { return Err("Unexpected end of input".into()) };
        let (line, col) = (curr.line, curr.column);
        let mut nodes = vec![];
        let mut ops = vec![];
        let mut op_positions = vec![];
        if self.is_head_block_call() {
            nodes.push(implicit(line, col));
            ops.push(">>".to_string());
            op_positions.push((line, col));
            nodes.push(self.parse_stream_block_or_call(true, true)?);
        } else {
            nodes.push(self.parse_expression()?);
        }
        while self.is(TT::StreamOp) {
            let op_tok = self.current().unwrap();
            let op = op_tok.text().to_string();
            ops.push(op.clone());
            op_positions.push((op_tok.line, op_tok.column));
            self.advance();
            let curr = self.current();
            match &curr {
                None => return Err(format!("Expected pipeline stage after '{op}' {}", loc(None))),
                Some(c) if matches!(c.tt, TT::Dot | TT::When) => {
                    return Err(format!("Expected pipeline stage after '{op}' {}", loc(Some(c))))
                }
                _ => {}
            }
            let curr = curr.unwrap();
            let step = if op == ">!>" {
                self.parse_expression()?
            } else if curr.tt == TT::Verb {
                self.parse_stream_block_or_call(true, false)?
            } else {
                let step = self.parse_expression()?;
                match &step.kind {
                    Kind::Variable(_) | Kind::Index { .. } => Node::new(step.line, step.column, Kind::Bind { target: step.clone().boxed() }),
                    Kind::ArgList(items) if items.iter().all(|i| matches!(i.kind, Kind::Variable(_))) => {
                        let names = items
                            .iter()
                            .map(|i| match &i.kind {
                                Kind::Variable(n) => n.clone(),
                                _ => unreachable!(),
                            })
                            .collect();
                        Node::new(step.line, step.column, Kind::Destructure(names))
                    }
                    _ => step,
                }
            };
            nodes.push(step);
        }
        Ok(Node::new(line, col, Kind::Pipeline { nodes, ops, op_positions }))
    }

    pub fn parse_expression(&mut self) -> PResult<Node> {
        self.parse_or()
    }

    fn parse_or(&mut self) -> PResult<Node> {
        let mut left = self.parse_and()?;
        while self.is(TT::Or) {
            let tok = self.current().unwrap();
            self.advance();
            let right = self.parse_and()?;
            left = Node::new(tok.line, tok.column, Kind::Binary { left: left.boxed(), op: "or".into(), right: right.boxed() });
        }
        Ok(left)
    }

    fn parse_and(&mut self) -> PResult<Node> {
        let mut left = self.parse_not()?;
        while self.is(TT::And) {
            let tok = self.current().unwrap();
            self.advance();
            let right = self.parse_not()?;
            left = Node::new(tok.line, tok.column, Kind::Binary { left: left.boxed(), op: "and".into(), right: right.boxed() });
        }
        Ok(left)
    }

    fn parse_not(&mut self) -> PResult<Node> {
        if let Some(c) = self.current().filter(|c| c.tt == TT::Not) {
            self.advance();
            let right = self.parse_not()?;
            return Ok(Node::new(c.line, c.column, Kind::Unary { op: "not".into(), right: right.boxed() }));
        }
        self.parse_comp()
    }

    fn is_comp_token(&self) -> bool {
        let Some(tok) = self.current() else { return false };
        match tok.tt {
            TT::In => true,
            TT::Not => self.peek(1).map(|t| t.tt) == Some(TT::In),
            TT::Operator => matches!(tok.text(), "==" | "!=" | ">" | "<" | ">=" | "<="),
            _ => false,
        }
    }

    fn parse_comp(&mut self) -> PResult<Node> {
        let left = self.parse_additive()?;
        self.reject_stray_tilde()?;
        if self.is_comp_token() {
            let tok = self.current().unwrap();
            let mut op = tok.text().to_string();
            self.advance();
            if tok.tt == TT::Not {
                self.advance();
                op = "not in".into();
            }
            let right = self.parse_additive()?;
            self.reject_stray_tilde()?;
            if self.is_comp_token() {
                let nxt = self.current().unwrap();
                return Err(format!(
                    "Comparison operator '{}' is non-associative at line {}, column {}",
                    nxt.value, nxt.line, nxt.column
                ));
            }
            return Ok(Node::new(tok.line, tok.column, Kind::Binary { left: left.boxed(), op, right: right.boxed() }));
        }
        Ok(left)
    }

    fn reject_stray_tilde(&self) -> PResult<()> {
        if let Some(c) = self.current() {
            if c.tt == TT::Operator && c.text() == "~" && self.pos > 0 && c.line == self.tokens[self.pos - 1].line {
                return Err(format!(
                    "After a value, '~' must be directly followed by + - * / % or ^, like 'a ~/ b' at line {}, column {}",
                    c.line, c.column
                ));
            }
        }
        Ok(())
    }

    fn cur_op_in(&self, ops: &[&str]) -> bool {
        matches!(self.current(), Some(c) if c.tt == TT::Operator && ops.contains(&c.text()))
    }

    fn parse_additive(&mut self) -> PResult<Node> {
        let mut left = self.parse_multiplicative()?;
        while self.cur_op_in(&["+", "-", "~+", "~-"]) {
            let tok = self.current().unwrap();
            self.advance();
            let right = self.parse_multiplicative()?;
            left = Node::new(tok.line, tok.column, Kind::Binary { left: left.boxed(), op: tok.text().into(), right: right.boxed() });
        }
        Ok(left)
    }

    fn parse_multiplicative(&mut self) -> PResult<Node> {
        let mut left = self.parse_unary()?;
        while self.cur_op_in(&["*", "/", "%", "~*", "~/", "~%"]) {
            let tok = self.current().unwrap();
            self.advance();
            let right = self.parse_unary()?;
            left = Node::new(tok.line, tok.column, Kind::Binary { left: left.boxed(), op: tok.text().into(), right: right.boxed() });
        }
        Ok(left)
    }

    fn parse_unary(&mut self) -> PResult<Node> {
        let Some(curr) = self.current() else { return Err("Unexpected end of input".into()) };
        if (curr.tt == TT::Operator && curr.text() == "-") || curr.tt == TT::Not {
            let op = if curr.tt == TT::Operator { "-" } else { "not" };
            self.advance();
            let right = self.parse_unary()?;
            return Ok(Node::new(curr.line, curr.column, Kind::Unary { op: op.into(), right: right.boxed() }));
        }
        if curr.tt == TT::Operator && curr.text().starts_with('~') {
            return Err(format!(
                "'~' cannot be put before a value; to drop the fraction, write 'x >> Trunc' at line {}, column {}",
                curr.line, curr.column
            ));
        }
        self.parse_power()
    }

    fn parse_power(&mut self) -> PResult<Node> {
        let base = self.parse_postfix()?;
        if let Some(c) = self.current().filter(|c| c.tt == TT::Operator && matches!(c.text(), "^" | "~^")) {
            self.advance();
            let right = self.parse_unary()?;
            return Ok(Node::new(c.line, c.column, Kind::Binary { left: base.boxed(), op: c.text().into(), right: right.boxed() }));
        }
        Ok(base)
    }

    fn parse_base_primary(&mut self) -> PResult<Node> {
        let Some(curr) = self.current() else { return Err("Unexpected end of input".into()) };
        let (line, col) = (curr.line, curr.column);
        match curr.tt {
            TT::Number => {
                self.advance();
                let TokValue::Num(n) = curr.value else { unreachable!() };
                Ok(Node::new(line, col, Kind::Literal(Lit::Num(n))))
            }
            TT::String => {
                self.advance();
                Ok(Node::new(line, col, Kind::Literal(Lit::Str(curr.text().to_string()))))
            }
            TT::InterpString => {
                self.advance();
                let TokValue::Parts(segs) = &curr.value else { unreachable!() };
                let mut parts = vec![];
                for seg in segs {
                    match seg {
                        Part::Text(t) => parts.push(StrPart::Text(t.clone())),
                        Part::Expr { src, line: el, column: ec, digits } => {
                            let sub_tokens = Lexer::with_offset(src, *el, *ec).tokenize().map_err(|e| e.0)?;
                            if sub_tokens.is_empty() {
                                return Err(format!("Empty interpolation at line {el}, column {ec}"));
                            }
                            let mut sub = Parser::new(sub_tokens);
                            let mut sub_pipe = sub.parse_pipeline()?;
                            if let Some(extra) = sub.current() {
                                return Err(format!(
                                    "Unexpected token {} ({}) in interpolation at line {}, column {}",
                                    extra.tt.name(),
                                    extra.value,
                                    extra.line,
                                    extra.column
                                ));
                            }
                            if let Some(d) = digits {
                                sub_pipe = Node::new(*el, *ec, Kind::Fixed { expr: sub_pipe.boxed(), digits: *d });
                            }
                            parts.push(StrPart::Expr(sub_pipe));
                        }
                    }
                }
                Ok(Node::new(line, col, Kind::Interp(parts)))
            }
            TT::True | TT::False | TT::Null => {
                self.advance();
                let lit = match curr.tt {
                    TT::Null => Lit::Null,
                    TT::True => Lit::Bool(true),
                    _ => Lit::Bool(false),
                };
                Ok(Node::new(line, col, Kind::Literal(lit)))
            }
            TT::Variable => {
                self.advance();
                Ok(Node::new(line, col, Kind::Variable(curr.text().to_string())))
            }
            TT::ImplicitVar => {
                self.advance();
                Ok(implicit(line, col))
            }
            TT::LBracket | TT::LBrace | TT::LParen => self.parse_bracketed_primary(&curr),
            TT::Verb => {
                if is_special_form(curr.text()) {
                    return Err(format!("Cannot call '{}' without '>>' at line {line}, column {col}", curr.text()));
                }
                let stage = self.parse_stream_block_or_call(false, false)?;
                Ok(Node::new(line, col, Kind::Grouped { pipeline: pipeline(line, col, vec![implicit(line, col), stage], vec![">>"]).boxed() }))
            }
            _ => Err(format!("Unexpected token {} ({}) at line {line}, column {col}", curr.tt.name(), curr.value)),
        }
    }

    fn parse_bracketed_primary(&mut self, curr: &Token) -> PResult<Node> {
        let (line, col) = (curr.line, curr.column);
        match curr.tt {
            TT::LBracket => {
                self.advance();
                let mut items = vec![];
                if self.matches(TT::RBracket) {
                    return Ok(Node::new(line, col, Kind::Literal(Lit::List(items))));
                }
                loop {
                    items.push(self.parse_argument()?);
                    if self.matches(TT::RBracket) {
                        break;
                    }
                    self.expect(TT::Comma)?;
                    if self.matches(TT::RBracket) {
                        break;
                    }
                }
                Ok(Node::new(line, col, Kind::Literal(Lit::List(items))))
            }
            TT::LBrace => {
                self.advance();
                let mut keys = vec![];
                let mut values = vec![];
                if self.matches(TT::RBrace) {
                    return Ok(Node::new(line, col, Kind::Dict { keys, values }));
                }
                loop {
                    let k = self.expect(TT::String)?;
                    keys.push(k.text().to_string());
                    self.expect(TT::Colon)?;
                    values.push(self.parse_argument()?);
                    if self.matches(TT::RBrace) {
                        break;
                    }
                    self.expect(TT::Comma)?;
                    if self.matches(TT::RBrace) {
                        break;
                    }
                }
                Ok(Node::new(line, col, Kind::Dict { keys, values }))
            }
            _ => {
                self.advance();
                let first = self.parse_pipeline()?;
                let first_expr = unwrap_single(first);
                if self.is(TT::Comma) {
                    let mut items = vec![first_expr];
                    while self.is(TT::Comma) {
                        self.advance();
                        if self.is(TT::RParen) {
                            break;
                        }
                        items.push(self.parse_argument()?);
                    }
                    self.expect(TT::RParen)?;
                    if items.len() < 2 {
                        return Err(format!("A value list requires at least two values at line {line}, column {col}"));
                    }
                    return Ok(Node::new(line, col, Kind::ArgList(items)));
                }
                self.expect(TT::RParen)?;
                Ok(first_expr)
            }
        }
    }

    fn parse_postfix(&mut self) -> PResult<Node> {
        let (line, col) = self.current().map(|c| (c.line, c.column)).unwrap_or((1, 1));
        let mut node = self.parse_base_primary()?;
        loop {
            match self.cur_tt() {
                Some(TT::LBracket) => {
                    self.advance();
                    let idx = self.parse_expression()?;
                    self.expect(TT::RBracket)?;
                    node = Node::new(line, col, Kind::Index { target: node.boxed(), index: idx.boxed() });
                }
                Some(TT::DoubleColon) => {
                    self.advance();
                    let prop = self.current();
                    match &prop {
                        Some(p) if matches!(p.tt, TT::Variable | TT::Verb) || p.tt.is_keyword() => {
                            self.advance();
                            let idx = Node::new(p.line, p.column, Kind::Literal(Lit::Str(p.text().to_string())));
                            node = Node::new(line, col, Kind::Index { target: node.boxed(), index: idx.boxed() });
                        }
                        _ => {
                            return Err(format!(
                                "Expected property name after ::, got {} {}",
                                describe_token(prop.as_ref()),
                                loc(prop.as_ref())
                            ))
                        }
                    }
                }
                _ => break,
            }
        }
        Ok(node)
    }

    fn parse_param(&mut self, params: &[Param]) -> PResult<Param> {
        let tok = self.current();
        let nxt_tt = self.peek(1).map(|t| t.tt);
        let ends = |tt: Option<TT>| tt.is_none() || matches!(tt, Some(TT::Comma | TT::RParen));
        if let Some(t) = &tok {
            if t.tt == TT::Variable && ends(nxt_tt) {
                self.advance();
                return Ok(Param { kind: "any", name: t.text().into(), default: None, rest: false });
            }
            if t.tt == TT::Verb && ends(nxt_tt) {
                check_process_param_name(t, params)?;
                self.advance();
                return Ok(Param { kind: "process", name: t.text().into(), default: None, rest: false });
            }
            if t.tt == TT::LBracket
                && !params.is_empty()
                && nxt_tt == Some(TT::Variable)
                && self.peek(2).map(|p| p.tt) == Some(TT::RBracket)
            {
                let name = self.peek(1).unwrap().text().to_string();
                self.advance();
                self.advance();
                self.advance();
                return Ok(Param { kind: "any", name, default: None, rest: true });
            }
            if !params.is_empty() && !matches!(t.tt, TT::Comma | TT::RParen) {
                let default = self.parse_expression()?;
                let arrow = self.current();
                match &arrow {
                    Some(a) if a.tt == TT::StreamOp && a.text() == ">>" => {}
                    _ => return Err(format!("A parameter with a default is written 'value >> name' {}", loc(arrow.as_ref()))),
                }
                self.advance();
                let name_tok = self.current();
                if let Some(nt) = &name_tok {
                    if nt.tt == TT::Variable {
                        self.advance();
                        return Ok(Param { kind: "any", name: nt.text().into(), default: Some(default), rest: false });
                    }
                    if nt.tt == TT::Verb {
                        check_process_param_name(nt, params)?;
                        self.advance();
                        return Ok(Param { kind: "process", name: nt.text().into(), default: Some(default), rest: false });
                    }
                }
                return Err(format!(
                    "Expected parameter name after '>>', got {} {}",
                    describe_token(name_tok.as_ref()),
                    loc(name_tok.as_ref())
                ));
            }
        }
        Err(format!("Expected parameter name in function def, got {} {}", describe_token(tok.as_ref()), loc(tok.as_ref())))
    }

    fn parse_function_def(&mut self) -> PResult<Node> {
        let curr = self.current().unwrap();
        let (line, col) = (curr.line, curr.column);
        let mut params: Vec<Param> = vec![];
        if self.matches(TT::LParen) {
            if self.is(TT::RParen) {
                return Err(format!("Parameter list cannot be empty at line {line}, column {col}"));
            }
            loop {
                let p = self.parse_param(&params)?;
                params.push(p);
                if self.matches(TT::Comma) {
                    continue;
                }
                break;
            }
            check_param_order(&params, line, col)?;
            self.expect(TT::RParen)?;
            self.expect_plain_pipe()?;
        }
        self.expect(TT::Pop)?;
        let name = self.expect(TT::Verb)?.text().to_string();
        let body = self.parse_body(&format!("function '{name}'"), true)?;
        Ok(Node::new(line, col, Kind::FunctionDef { name, params, block: body.boxed() }))
    }
}

fn unwrap_single(pipe: Node) -> Node {
    let (line, column) = (pipe.line, pipe.column);
    match pipe.kind {
        Kind::Pipeline { mut nodes, ops, op_positions } => {
            if nodes.len() == 1 {
                nodes.pop().unwrap()
            } else {
                Node::new(line, column, Kind::Grouped { pipeline: Node::new(line, column, Kind::Pipeline { nodes, ops, op_positions }).boxed() })
            }
        }
        other => Node::new(line, column, other),
    }
}

fn check_process_param_name(tok: &Token, params: &[Param]) -> PResult<()> {
    if params.is_empty() {
        return Err(format!(
            "The first parameter (the value that flows in) cannot be a process parameter at line {}, column {}",
            tok.line, tok.column
        ));
    }
    if not_shorthand(tok.text()) {
        return Err(format!("'{}' cannot be a parameter name at line {}, column {}", tok.text(), tok.line, tok.column));
    }
    Ok(())
}

fn check_param_order(params: &[Param], line: usize, col: usize) -> PResult<()> {
    let mut seen = HashSet::new();
    for (index, p) in params.iter().enumerate() {
        if !seen.insert(p.name.clone()) {
            return Err(format!("Parameter '{}' is written twice at line {line}, column {col}", p.name));
        }
        if p.rest && index != params.len() - 1 {
            return Err(format!("'[{}]' must be the last parameter at line {line}, column {col}", p.name));
        }
    }
    if let Some(last) = params.last() {
        if last.rest && params.iter().any(|p| p.default.is_some()) {
            return Err(format!(
                "A function cannot have both '[{}]' and parameters with defaults at line {line}, column {col}",
                last.name
            ));
        }
    }
    let mut defaults_started = false;
    for p in params {
        if p.rest {
            continue;
        }
        if p.default.is_some() {
            defaults_started = true;
        } else if defaults_started && p.kind != "process" {
            return Err(format!(
                "Parameter '{}' needs a default because an earlier parameter has one at line {line}, column {col}",
                p.name
            ));
        }
    }
    Ok(())
}
