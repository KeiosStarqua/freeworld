//! Tiny synchronous JSON ABI. No imported JS or ambient entropy.
use super::*;
use serde_json::{json, Value};
use std::cell::RefCell;
thread_local! {
 static LOG:RefCell<Log>=RefCell::new(Log::default());
 static OUT:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
}
#[derive(Deserialize)]
struct Request {
    domain: String,
    op: String,
    seed: Option<u32>,
    events: Option<Vec<Packet>>,
}
fn dispatch(r: Request) -> Result<Value> {
    match r.op.as_str() {
        "grid" => Ok(json!(terrain::grid(r.seed.ok_or("Seed required")?))),
        "book" => Ok(json!({"craft":game::recipes(),"build":game::costs()})),
        "merge" | "try" | "reset" => LOG.with(|l| {
            let mut log = if r.op == "reset" {
                Log::default()
            } else {
                l.borrow().clone()
            };
            let batch = r.events.unwrap_or_default();
            let check = if r.op == "try" {
                batch.first().map(Packet::id)
            } else {
                None
            };
            log.append(&r.domain, batch, true)?;
            let view = log.view(&r.domain)?;
            if let Some(id) = check {
                if let Some(reason) = view.rejected.get(&id) {
                    return Ok(json!({"error":reason}));
                }
                if !view.game.history.iter().any(|e| e.0 == id) {
                    return Err("Waiting for a previous action");
                }
            }
            let result = json!({"view":view,"events":log.events()});
            *l.borrow_mut() = log;
            Ok(result)
        }),
        _ => Err("Bad operation"),
    }
}
#[no_mangle]
pub extern "C" fn reserve(n: usize) -> *mut u8 {
    let b = vec![0u8; n].into_boxed_slice();
    Box::into_raw(b) as *mut u8
}
#[no_mangle]
pub unsafe extern "C" fn run(ptr: *mut u8, n: usize) -> *const u8 {
    let bytes = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, n));
    let result = serde_json::from_slice(&bytes)
        .map_err(|_| "Bad request")
        .and_then(dispatch)
        .unwrap_or_else(|e| json!({"error":e}));
    OUT.with(|out| {
        *out.borrow_mut() = json(&result);
        out.borrow().as_ptr()
    })
}
#[no_mangle]
pub extern "C" fn size() -> usize {
    OUT.with(|o| o.borrow().len())
}
