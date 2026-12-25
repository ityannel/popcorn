use std::process::ExitCode;

fn usage() -> ExitCode {
    eprintln!("usage: popc (ast | wat | run [--result]) <file.pop> [args...]");
    ExitCode::from(2)
}

fn main() -> ExitCode {
    // 深い再帰のために，大きなスタックのスレッドで動かす
    std::thread::Builder::new()
        .stack_size(256 << 20)
        .spawn(real_main)
        .unwrap()
        .join()
        .unwrap()
}

fn real_main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        return usage();
    }
    let result_mode = args.iter().take_while(|a| a.starts_with("--") || *a == &args[0]).any(|a| a == "--result");
    // ファイル名のあとの引数は，プログラムの `Args` になる
    let Some(fi) = args.iter().skip(1).position(|a| !a.starts_with("--")).map(|i| i + 1) else {
        return usage();
    };
    let file = args[fi].clone();
    let script_args: Vec<String> = args[fi + 1..].to_vec();
    let source = match std::fs::read_to_string(&file) {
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
        "wat" => match popc::compile_file_to_wat(&source, &file) {
            Ok(w) => {
                print!("{w}");
                ExitCode::SUCCESS
            }
            Err(e) => {
                println!("{e}");
                ExitCode::from(1)
            }
        },
        "run" => {
            let wasm = match popc::compile_file(&source, &file) {
                Ok(w) => w,
                Err(e) => {
                    if result_mode && e.starts_with("SyntaxError") {
                        println!("--- error\n{e}");
                    } else {
                        println!("{e}");
                    }
                    return ExitCode::from(1);
                }
            };
            match popc::run::run(&wasm, if result_mode { 1 } else { 0 }, script_args) {
                Ok(code) => ExitCode::from(code as u8),
                Err(e) => {
                    println!("popc: {e:?}");
                    ExitCode::from(70)
                }
            }
        }
        _ => usage(),
    }
}
