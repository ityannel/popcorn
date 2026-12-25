//! 構文木。popcorn_lang/ast_nodes.py と同じ形にして，`to_json` で同じ JSON を出す
//! （Python 版の `popcorn --ast` と突き合わせて，構文解析が同じかを確かめるため）。

use serde_json::{json, Map, Value};

#[derive(Clone, Debug, PartialEq)]
pub enum Lit {
    Num(f64),
    Str(String),
    Bool(bool),
    Null,
    /// `[ ... ]`（Python 版では LiteralNode の値が List）
    List(Vec<Node>),
}

#[derive(Clone, Debug, PartialEq)]
pub enum StrPart {
    Text(String),
    Expr(Node),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Param {
    /// "any" または "process"
    pub kind: &'static str,
    pub name: String,
    pub default: Option<Node>,
    pub rest: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Node {
    pub line: usize,
    pub column: usize,
    pub kind: Kind,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Program { statements: Vec<Node> },
    Pipeline { nodes: Vec<Node>, ops: Vec<String>, op_positions: Vec<(usize, usize)> },
    Conditional { pipeline: Box<Node>, condition: Box<Node> },
    Grouped { pipeline: Box<Node> },
    Block { pipelines: Vec<Node> },
    Literal(Lit),
    Dict { keys: Vec<String>, values: Vec<Node> },
    Variable(String),
    Implicit,
    Binary { left: Box<Node>, op: String, right: Box<Node> },
    BlockArg { aliases: Vec<String>, block: Box<Node> },
    Call { name: String, args: Option<Vec<Node>>, block_arg: Option<Box<Node>> },
    ArgList(Vec<Node>),
    Index { target: Box<Node>, index: Box<Node> },
    Bind { target: Box<Node> },
    Destructure(Vec<String>),
    Interp(Vec<StrPart>),
    Fixed { expr: Box<Node>, digits: u32 },
    ForkEntry { label: String, statement: Box<Node> },
    Branch { condition: Option<Box<Node>>, block: Box<Node> },
    Check { branches: Vec<Node>, alias_names: Vec<String> },
    Stream { stream_type: String, var_names: Vec<String>, block: Box<Node>, init: Option<Box<Node>>, labeled: Option<Vec<Node>> },
    Loop { block: Box<Node>, alias_names: Vec<String> },
    TryCatch { try_block: Box<Node>, catch_block: Box<Node>, try_aliases: Vec<String>, catch_aliases: Vec<String> },
    Break,
    Return,
    FunctionDef { name: String, params: Vec<Param>, block: Box<Node> },
    Use { path: String, names: Option<Vec<String>> },
    Unary { op: String, right: Box<Node> },
}

impl Node {
    pub fn new(line: usize, column: usize, kind: Kind) -> Node {
        Node { line, column, kind }
    }

    pub fn boxed(self) -> Box<Node> {
        Box::new(self)
    }

    pub fn to_json(&self) -> Value {
        let mut m = Map::new();
        let ty = match &self.kind {
            Kind::Program { .. } => "Program",
            Kind::Pipeline { .. } => "Pipeline",
            Kind::Conditional { .. } => "ConditionalStatementNode",
            Kind::Grouped { .. } => "GroupedPipelineNode",
            Kind::Block { .. } => "BlockNode",
            Kind::Literal(_) => "LiteralNode",
            Kind::Dict { .. } => "DictNode",
            Kind::Variable(_) => "VariableNode",
            Kind::Implicit => "ImplicitVariableNode",
            Kind::Binary { .. } => "ExpressionNode",
            Kind::BlockArg { .. } => "BlockArgNode",
            Kind::Call { .. } => "FunctionCallNode",
            Kind::ArgList(_) => "ArgumentListNode",
            Kind::Index { .. } => "IndexAccessNode",
            Kind::Bind { .. } => "BindNode",
            Kind::Destructure(_) => "DestructuringBindNode",
            Kind::Interp(_) => "InterpolatedStringNode",
            Kind::Fixed { .. } => "FixedDigitsNode",
            Kind::ForkEntry { .. } => "ForkEntryNode",
            Kind::Branch { .. } => "Branch",
            Kind::Check { .. } => "CheckBlock",
            Kind::Stream { .. } => "StreamBlockNode",
            Kind::Loop { .. } => "LoopBlock",
            Kind::TryCatch { .. } => "TryCatchBlock",
            Kind::Break => "BreakNode",
            Kind::Return => "ReturnNode",
            Kind::FunctionDef { .. } => "FunctionDefNode",
            Kind::Use { .. } => "UseNode",
            Kind::Unary { .. } => "UnaryOpNode",
        };
        m.insert("type".into(), json!(ty));
        m.insert("line".into(), json!(self.line));
        m.insert("column".into(), json!(self.column));
        let list = |v: &Vec<Node>| Value::Array(v.iter().map(Node::to_json).collect());
        let strs = |v: &Vec<String>| json!(v);
        let single_alias = |v: &Vec<String>| if v.len() == 1 { json!(v[0]) } else { Value::Null };
        match &self.kind {
            Kind::Program { statements } => {
                m.insert("statements".into(), list(statements));
            }
            Kind::Pipeline { nodes, ops, op_positions } => {
                m.insert("nodes".into(), list(nodes));
                m.insert("ops".into(), strs(ops));
                m.insert("op_positions".into(), json!(op_positions.iter().map(|(l, c)| json!([l, c])).collect::<Vec<_>>()));
            }
            Kind::Conditional { pipeline, condition } => {
                m.insert("pipeline".into(), pipeline.to_json());
                m.insert("condition".into(), condition.to_json());
            }
            Kind::Grouped { pipeline } => {
                m.insert("pipeline".into(), pipeline.to_json());
            }
            Kind::Block { pipelines } => {
                m.insert("pipelines".into(), list(pipelines));
            }
            Kind::Literal(lit) => {
                let v = match lit {
                    Lit::Num(n) => json!(n),
                    Lit::Str(s) => json!(s),
                    Lit::Bool(b) => json!(b),
                    Lit::Null => Value::Null,
                    Lit::List(items) => list(items),
                };
                m.insert("value".into(), v);
            }
            Kind::Dict { keys, values } => {
                m.insert("keys".into(), strs(keys));
                m.insert("values".into(), list(values));
            }
            Kind::Variable(name) => {
                m.insert("name".into(), json!(name));
            }
            Kind::Implicit => {
                m.insert("name".into(), json!("@"));
            }
            Kind::Binary { left, op, right } => {
                m.insert("left".into(), left.to_json());
                m.insert("operator".into(), json!(op));
                m.insert("right".into(), right.to_json());
            }
            Kind::BlockArg { aliases, block } => {
                m.insert("aliases".into(), strs(aliases));
                m.insert("block".into(), block.to_json());
            }
            Kind::Call { name, args, block_arg } => {
                m.insert("name".into(), json!(name));
                m.insert("args".into(), args.as_ref().map(list).unwrap_or(Value::Null));
                m.insert("block_arg".into(), block_arg.as_ref().map(|b| b.to_json()).unwrap_or(Value::Null));
            }
            Kind::ArgList(items) => {
                m.insert("items".into(), list(items));
            }
            Kind::Index { target, index } => {
                m.insert("target".into(), target.to_json());
                m.insert("index".into(), index.to_json());
            }
            Kind::Bind { target } => {
                m.insert("target".into(), target.to_json());
                m.insert("type_name".into(), Value::Null);
            }
            Kind::Destructure(targets) => {
                m.insert("targets".into(), strs(targets));
            }
            Kind::Interp(parts) => {
                let v: Vec<Value> = parts
                    .iter()
                    .map(|p| match p {
                        StrPart::Text(t) => json!(t),
                        StrPart::Expr(n) => n.to_json(),
                    })
                    .collect();
                m.insert("parts".into(), Value::Array(v));
            }
            Kind::Fixed { expr, digits } => {
                m.insert("expr".into(), expr.to_json());
                m.insert("digits".into(), json!(digits));
            }
            Kind::ForkEntry { label, statement } => {
                m.insert("label".into(), json!(label));
                m.insert("statement".into(), statement.to_json());
            }
            Kind::Branch { condition, block } => {
                m.insert("condition".into(), condition.as_ref().map(|c| c.to_json()).unwrap_or(Value::Null));
                m.insert("block".into(), block.to_json());
                m.insert("mode".into(), json!(if condition.is_some() { "predicate" } else { "else" }));
            }
            Kind::Check { branches, alias_names } => {
                m.insert("branches".into(), list(branches));
                m.insert("alias".into(), single_alias(alias_names));
                m.insert("alias_names".into(), strs(alias_names));
            }
            Kind::Stream { stream_type, var_names, block, init, labeled } => {
                m.insert("stream_type".into(), json!(stream_type));
                m.insert("var_names".into(), strs(var_names));
                m.insert("block".into(), block.to_json());
                m.insert("init_expr".into(), init.as_ref().map(|i| i.to_json()).unwrap_or(Value::Null));
                m.insert("labeled_entries".into(), labeled.as_ref().map(list).unwrap_or(Value::Null));
            }
            Kind::Loop { block, alias_names } => {
                m.insert("block".into(), block.to_json());
                m.insert("alias".into(), single_alias(alias_names));
                m.insert("alias_names".into(), strs(alias_names));
            }
            Kind::TryCatch { try_block, catch_block, try_aliases, catch_aliases } => {
                m.insert("try_block".into(), try_block.to_json());
                m.insert("catch_block".into(), catch_block.to_json());
                m.insert("try_alias_names".into(), strs(try_aliases));
                m.insert("catch_alias_names".into(), strs(catch_aliases));
            }
            Kind::Break | Kind::Return => {}
            Kind::FunctionDef { name, params, block } => {
                m.insert("name".into(), json!(name));
                let ps: Vec<Value> = params
                    .iter()
                    .map(|p| {
                        json!({
                            "type_name": p.kind,
                            "name": p.name,
                            "default": p.default.as_ref().map(|d| d.to_json()).unwrap_or(Value::Null),
                            "rest": p.rest,
                        })
                    })
                    .collect();
                m.insert("params".into(), Value::Array(ps));
                m.insert("block".into(), block.to_json());
            }
            Kind::Use { path, names } => {
                m.insert("path".into(), json!(path));
                m.insert("names".into(), names.as_ref().map(|n| json!(n)).unwrap_or(Value::Null));
            }
            Kind::Unary { op, right } => {
                m.insert("operator".into(), json!(op));
                m.insert("right".into(), right.to_json());
            }
        }
        Value::Object(m)
    }
}

impl Node {
    /// すぐ下の子をすべて訪ねる
    pub fn for_each_child(&self, f: &mut dyn FnMut(&Node)) {
        match &self.kind {
            Kind::Program { statements } => statements.iter().for_each(|n| f(n)),
            Kind::Pipeline { nodes, .. } => nodes.iter().for_each(|n| f(n)),
            Kind::Conditional { pipeline, condition } => {
                f(condition);
                f(pipeline);
            }
            Kind::Grouped { pipeline } => f(pipeline),
            Kind::Block { pipelines } => pipelines.iter().for_each(|n| f(n)),
            Kind::Literal(Lit::List(items)) => items.iter().for_each(|n| f(n)),
            Kind::Literal(_) => {}
            Kind::Dict { values, .. } => values.iter().for_each(|n| f(n)),
            Kind::Variable(_) | Kind::Implicit | Kind::Break | Kind::Return | Kind::Destructure(_) | Kind::Use { .. } => {}
            Kind::Binary { left, right, .. } => {
                f(left);
                f(right);
            }
            Kind::BlockArg { block, .. } => f(block),
            Kind::Call { args, block_arg, .. } => {
                if let Some(a) = args {
                    a.iter().for_each(|n| f(n));
                }
                if let Some(b) = block_arg {
                    f(b);
                }
            }
            Kind::ArgList(items) => items.iter().for_each(|n| f(n)),
            Kind::Index { target, index } => {
                f(target);
                f(index);
            }
            Kind::Bind { target } => f(target),
            Kind::Interp(parts) => parts.iter().for_each(|p| {
                if let StrPart::Expr(e) = p {
                    f(e)
                }
            }),
            Kind::Fixed { expr, .. } => f(expr),
            Kind::ForkEntry { statement, .. } => f(statement),
            Kind::Branch { condition, block } => {
                if let Some(c) = condition {
                    f(c);
                }
                f(block);
            }
            Kind::Check { branches, .. } => branches.iter().for_each(|n| f(n)),
            Kind::Stream { block, init, labeled, .. } => {
                if let Some(i) = init {
                    f(i);
                }
                f(block);
                if let Some(l) = labeled {
                    l.iter().for_each(|n| f(n));
                }
            }
            Kind::Loop { block, .. } => f(block),
            Kind::TryCatch { try_block, catch_block, .. } => {
                f(try_block);
                f(catch_block);
            }
            Kind::FunctionDef { block, .. } => f(block),
            Kind::Unary { right, .. } => f(right),
        }
    }
}
