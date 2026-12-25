//! 出力。ホスト（Wasmtime の CLI やブラウザ）の `host.write` を呼ぶ。

use std::cell::RefCell;

#[link(wasm_import_module = "host")]
extern "C" {
    fn host_write(fd: i32, ptr: i32, len: i32);
}

thread_local! {
    static OUT: RefCell<String> = const { RefCell::new(String::new()) };
}

fn raw_write(fd: i32, s: &str) {
    if s.is_empty() {
        return;
    }
    unsafe { host_write(fd, s.as_ptr() as usize as i32, s.len() as i32) }
}

pub fn write_out(s: &str) {
    OUT.with(|o| {
        let mut o = o.borrow_mut();
        o.push_str(s);
        if o.len() > 8192 {
            raw_write(1, &o);
            o.clear();
        }
    })
}

pub fn flush() {
    OUT.with(|o| {
        let mut o = o.borrow_mut();
        raw_write(1, &o);
        o.clear();
    })
}

pub fn write_fd(fd: i32, s: &str) {
    raw_write(fd, s)
}

pub fn write_err(s: &str) {
    flush();
    raw_write(2, s);
}

#[no_mangle]
pub extern "C" fn rt_flush() {
    flush()
}
