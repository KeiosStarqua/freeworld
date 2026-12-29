use super::*;
use ed25519_dalek::{Signer, SigningKey};
pub const DOMAIN: &str = "freeworld/v1/test";
pub fn signed(seed: u8, x: i32, z: i32) -> Packet {
    let key = SigningKey::from_bytes(&[seed; 32]);
    let pk = hex::encode(key.verifying_key().to_bytes());
    let m = serde_json::to_string(&(DOMAIN, pk, "haven", "root", Action::Gather(x, z))).unwrap();
    let s = hex::encode(key.sign(m.as_bytes()).to_bytes());
    Packet { m, s }
}
#[test]
fn competing_harvest_cannot_duplicate_items() {
    let a = signed(1, 0, 7);
    let b = signed(2, 0, 7);
    let mut log = Log::default();
    log.append(DOMAIN, vec![a.clone(), b.clone(), b.clone()], true)
        .unwrap();
    let view = log.view(DOMAIN).unwrap();
    assert_eq!(view.rejected.len(), 1);
    assert_eq!(view.game.players.len(), 1);
    let mut reverse = Log::default();
    reverse.append(DOMAIN, vec![b, a], true).unwrap();
    assert_eq!(json(&view), json(&reverse.view(DOMAIN).unwrap()));
}
#[test]
fn malicious_coordinates_do_not_allocate_or_overflow() {
    for (x, z) in [(i32::MIN, 0), (0, i32::MAX), (73, 72), (0, -73)] {
        let mut log = Log::default();
        log.append(DOMAIN, vec![signed(3, x, z)], true).unwrap();
        assert!(log.view(DOMAIN).unwrap().game.players.is_empty());
    }
}
#[test]
fn invalid_profiles_rejected() {
    for s in [
        "freeworld/v1/",
        "freeworld/v1/world/2/4/0/open",
        "freeworld/v1/world/42/8/4/town",
        "no",
    ] {
        assert!(profile::parse(s).is_err());
    }
}
#[test]
fn ws1_game_domain_profile_parses() {
    for d in [
        "freeworld/v1/ws1-0123456789abcdef-e1",
        "freeworld/v1/ws1-0123456789abcdef-e4294967295",
    ] {
        let p = profile::parse(d).unwrap();
        assert_eq!((p.seed, p.yield_rate, p.grow, p.commons), (7351, 1, 2, false));
    }
}
