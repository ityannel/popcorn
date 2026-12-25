use std::process::ExitCode;

fn usage() -> ExitCode {
    eprintln!("usage: popc ast <file.pop>");
    ExitCode::from(2)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        return usage();
    }
    let source = match std::fs::read_to_string(&args[1]) {
        Ok(s) => s,
        Err(e) => {
            println!("IOError: {e}");
            return ExitCode::from(1);
        }
    };
    match args[0].as_str() {
        // `popcorn --ast` と同じ JSON を出す
        "ast" => {
            let out = match popc::parser::parse_source(&source) {
                Ok(node) => node.to_json(),
                Err(msg) => serde_json::json!({ "error": msg }),
            };
            println!("{}", serde_json::to_string(&out).unwrap());
            ExitCode::SUCCESS
        }
        _ => usage(),
    }
}
