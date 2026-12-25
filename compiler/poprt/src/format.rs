//! `Str` 変換（仕様 3 章「`Str` 変換の出力ルール」）と型名。

use crate::value::*;

pub fn type_name(v: Raw) -> &'static str {
    match tag_of(v) {
        None => "Num",
        Some(Tag::Str) => "Str",
        Some(Tag::List) => "List",
        Some(Tag::Dict) => "Dict",
        Some(Tag::Tuple) => "Tuple",
        Some(Tag::Closure) => "Process",
        Some(Tag::Signal) => "Signal",
        Some(Tag::Special) => {
            if v == NULL {
                "Null"
            } else if v == TRUE || v == FALSE {
                "Bool"
            } else {
                "Undefined"
            }
        }
    }
}

/// 最短で元に戻せる 10 進の数字列と指数（d.ddd × 10^exp の形）
fn shortest_digits(x: f64) -> (String, i32) {
    let sci = format!("{:e}", x.abs());
    let (mant, exp) = sci.split_once('e').unwrap();
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    (digits, exp.parse().unwrap())
}

/// Num の Str 変換。JavaScript の数の表記と同じ。
pub fn format_num(x: f64) -> String {
    if x == 0.0 {
        return "0".into();
    }
    if x.fract() == 0.0 && x.abs() < 1e21 {
        return format!("{x:.0}");
    }
    let (digits, exp) = shortest_digits(x);
    let sign = if x < 0.0 { "-" } else { "" };
    let mag = x.abs();
    if (1e-6..1e21).contains(&mag) {
        // 指数を使わずに書く
        let n = digits.len() as i32;
        let body = if exp < 0 {
            format!("0.{}{}", "0".repeat((-exp - 1) as usize), digits)
        } else if exp + 1 >= n {
            format!("{}{}", digits, "0".repeat((exp + 1 - n) as usize))
        } else {
            let (a, b) = digits.split_at((exp + 1) as usize);
            format!("{a}.{b}")
        };
        return format!("{sign}{body}");
    }
    let mant = if digits.len() > 1 { format!("{}.{}", &digits[..1], &digits[1..]) } else { digits.clone() };
    let esign = if exp >= 0 { '+' } else { '-' };
    format!("{sign}{mant}e{esign}{}", exp.abs())
}

/// Python の json.dumps(s, ensure_ascii=False) と同じ書き方
pub fn json_quote(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0C}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

pub fn format_into(v: Raw, nested: bool, out: &mut String) {
    match tag_of(v) {
        None => out.push_str(&format_num(as_f64(v))),
        Some(Tag::Special) => out.push_str(if v == NULL {
            "null"
        } else if v == TRUE {
            "true"
        } else if v == FALSE {
            "false"
        } else {
            "undefined"
        }),
        Some(Tag::Str) => {
            if nested {
                json_quote(&str_obj(v).s, out)
            } else {
                out.push_str(&str_obj(v).s)
            }
        }
        Some(Tag::List) | Some(Tag::Tuple) => {
            let tuple = tag_of(v) == Some(Tag::Tuple);
            out.push(if tuple { '(' } else { '[' });
            for (i, item) in list_obj(v).items.iter().enumerate() {
                if i > 0 {
                    out.push_str(", ");
                }
                format_into(*item, true, out);
            }
            out.push(if tuple { ')' } else { ']' });
        }
        Some(Tag::Dict) => {
            out.push('{');
            for (i, (k, item)) in dict_obj(v).map.iter().enumerate() {
                if i > 0 {
                    out.push_str(", ");
                }
                json_quote(k, out);
                out.push_str(": ");
                format_into(*item, true, out);
            }
            out.push('}');
        }
        Some(Tag::Closure) => out.push_str("<process>"),
        Some(Tag::Signal) => out.push_str("<signal>"),
    }
}

pub fn format_value(v: Raw, nested: bool) -> String {
    let mut s = String::new();
    format_into(v, nested, &mut s);
    s
}

#[cfg(test)]
mod tests {
    use super::format_num;

    #[test]
    fn numbers_like_javascript() {
        assert_eq!(format_num(42.0), "42");
        assert_eq!(format_num(3.14), "3.14");
        assert_eq!(format_num(0.000001), "0.000001");
        assert_eq!(format_num(1e-7), "1e-7");
        assert_eq!(format_num(1.5e22), "1.5e+22");
        assert_eq!(format_num(1e21), "1e+21");
        assert_eq!(format_num(123456789012345678.0), "123456789012345680");
        assert_eq!(format_num(-2.5), "-2.5");
        assert_eq!(format_num(0.1 + 0.2), "0.30000000000000004");
        assert_eq!(format_num(1.5e-5), "0.000015");
    }
}
