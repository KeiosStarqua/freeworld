use super::*;
use std::collections::HashMap;

#[derive(Default)]
struct Mem(HashMap<Vec<u8>, Vec<u8>>);
impl Secrets for Mem {
    fn get(&self, key: &[u8]) -> Option<Vec<u8>> {
        self.0.get(key).cloned()
    }
    fn set(&mut self, key: &[u8], value: &[u8]) -> bool {
        self.0.insert(key.to_vec(), value.to_vec());
        true
    }
    fn remove(&mut self, key: &[u8]) -> bool {
        self.0.remove(key).is_some()
    }
}

const TOKEN: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_";
fn s(v: Vec<u8>) -> String {
    String::from_utf8(v).unwrap()
}
fn set(t: &str) -> Vec<u8> {
    format!("{{\"op\":\"set\",\"token\":\"{t}\"}}").into_bytes()
}

#[test]
fn token_length_is_43() {
    assert_eq!(TOKEN.len(), 43);
}

#[test]
fn set_get_clear_roundtrip() {
    let mut m = Mem::default();
    let app = Some(&[1u8; 32][..]);
    assert_eq!(s(handle(&mut m, app, br#"{"op":"get"}"#)), r#"{"ok":true,"token":null}"#);
    assert_eq!(s(handle(&mut m, app, &set(TOKEN))), r#"{"ok":true}"#);
    assert_eq!(
        s(handle(&mut m, app, br#"{"op":"get"}"#)),
        format!("{{\"ok\":true,\"token\":\"{TOKEN}\"}}")
    );
    assert_eq!(s(handle(&mut m, app, br#"{"op":"clear"}"#)), r#"{"ok":true}"#);
    assert_eq!(s(handle(&mut m, app, br#"{"op":"clear"}"#)), r#"{"ok":true}"#);
    assert_eq!(s(handle(&mut m, app, br#"{"op":"get"}"#)), r#"{"ok":true,"token":null}"#);
}

#[test]
fn slots_are_per_app() {
    let mut m = Mem::default();
    handle(&mut m, Some(&[1u8; 32][..]), &set(TOKEN));
    assert_eq!(
        s(handle(&mut m, Some(&[2u8; 32][..]), br#"{"op":"get"}"#)),
        r#"{"ok":true,"token":null}"#
    );
}

#[test]
fn rejects_missing_origin_without_touching_secrets() {
    let mut m = Mem::default();
    assert_eq!(s(handle(&mut m, None, &set(TOKEN))), r#"{"ok":false,"error":"origin"}"#);
    assert!(m.0.is_empty());
}

#[test]
fn rejects_bad_requests() {
    let mut m = Mem::default();
    let app = Some(&[1u8; 32][..]);
    for raw in [
        &b""[..],
        b"not json",
        br#"{"op":"nope"}"#,
        br#"{"op":"get","extra":1}"#,
        br#"{"op":"set"}"#,
        &[0xff, 0xfe][..],
    ] {
        assert_eq!(s(handle(&mut m, app, raw)), r#"{"ok":false,"error":"request"}"#);
    }
    for t in ["", "short", &TOKEN.replace('a', "+"), &format!("{TOKEN}x")] {
        assert_eq!(s(handle(&mut m, app, &set(t))), r#"{"ok":false,"error":"token"}"#);
    }
    assert_eq!(s(handle(&mut m, app, &vec![b' '; 300])), r#"{"ok":false,"error":"size"}"#);
    assert!(m.0.is_empty());
}

#[test]
fn corrupt_stored_value_reads_as_null() {
    let mut m = Mem::default();
    let app = &[1u8; 32][..];
    m.0.insert(secret_key(app), b"bad".to_vec());
    assert_eq!(s(handle(&mut m, Some(app), br#"{"op":"get"}"#)), r#"{"ok":true,"token":null}"#);
}
