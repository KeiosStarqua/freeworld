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
fn sign_action(domain: &str, seed: u8, realm: &str, parent: &str, action: Action) -> Packet {
    let key = SigningKey::from_bytes(&[seed; 32]);
    let pk = hex::encode(key.verifying_key().to_bytes());
    let m = serde_json::to_string(&(domain, pk, realm, parent, action)).unwrap();
    let s = hex::encode(key.sign(m.as_bytes()).to_bytes());
    Packet { m, s }
}

#[test]
fn ws1_canonical_gather_craft_build_beyond_legacy_map() {
    let domain = "freeworld/v1/ws1-0123456789abcdef-e1";
    let (mut wood, mut stone, mut site) = (None, None, None);
    for x in 73..260 {
        for z in -100..=100 {
            let t = canonical::tile_rule(x, z);
            if t.water || t.structure {
                continue;
            }
            if wood.is_none() && matches!(t.resource, canonical::RESOURCE_PINE | canonical::RESOURCE_BROADLEAF) {
                wood = Some((x, z));
            }
            if stone.is_none() && t.resource == canonical::RESOURCE_STONE {
                stone = Some((x, z));
            }
            if site.is_none() && t.resource == 0 && t.height > 0 && t.height < 64 {
                site = Some((x, z));
            }
            if wood.is_some() && stone.is_some() && site.is_some() {
                break;
            }
        }
        if wood.is_some() && stone.is_some() && site.is_some() {
            break;
        }
    }
    let (wx, wz) = wood.expect("canonical wood beyond the legacy map");
    let (sx, sz) = stone.expect("canonical stone beyond the legacy map");
    let (bx, bz) = site.expect("canonical build site beyond the legacy map");
    let mut log = Log::default();
    let mut events = Vec::new();
    let mut parent = "root".to_string();
    for action in [
        Action::Gather(wx, wz),
        Action::Craft("plank".into()),
        Action::Gather(sx, sz),
        Action::Build(bx, bz, "hut".into(), String::new()),
    ] {
        let p = sign_action(domain, 9, "haven", &parent, action);
        parent = p.id();
        events.push(p);
    }
    log.append(domain, events, true).unwrap();
    let view = log.view(domain).unwrap();
    assert!(view.rejected.is_empty(), "{:?}", view.rejected);
    let realm = &view.game.realms["haven"];
    assert!(realm.buildings.contains_key(&format!("{bx},{bz}")));
    assert!(wx > 72 && sx > 72 && bx > 72);
    let pk = hex::encode(SigningKey::from_bytes(&[9u8; 32]).verifying_key().to_bytes());
    assert!(view.game.players[&pk].homes.contains_key("haven"));
}

#[test]
fn ws1_competing_gather_on_canonical_entity_converges() {
    let domain = "freeworld/v1/ws1-0123456789abcdef-e1";
    let (wx, wz) = (2, 7);
    assert!(canonical::tile_rule(wx, wz).resource > 0);
    let a = sign_action(domain, 1, "haven", "root", Action::Gather(wx, wz));
    let b = sign_action(domain, 2, "haven", "root", Action::Gather(wx, wz));
    let mut forward = Log::default();
    forward
        .append(domain, vec![a.clone(), b.clone(), b.clone()], true)
        .unwrap();
    let view = forward.view(domain).unwrap();
    assert_eq!(view.rejected.len(), 1);
    assert_eq!(view.game.players.len(), 1);
    let mut reverse = Log::default();
    reverse.append(domain, vec![b, a], true).unwrap();
    assert_eq!(json(&view), json(&reverse.view(domain).unwrap()));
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
