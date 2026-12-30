//! WSv1 game contract state: wire-compatible with the legacy signed packet log.
use std::collections::BTreeSet;

use freeworld_world_game::{fingerprint, json, project, state_packets, Log, Packet};
use freeworld_world_types::game_domain;

use crate::params::Params;
use crate::state::UpdateKind;

fn game_domain_for(params: &Params) -> Result<String, &'static str> {
    match params {
        Params::Game {
            world_id, epoch, ..
        } => Ok(game_domain(world_id, *epoch)),
        _ => Err("Not a game contract"),
    }
}

pub fn validate_game_state(params: &Params, state: &[u8]) -> Result<(), &'static str> {
    let domain = game_domain_for(params)?;
    let mut log = Log::default();
    log.append(&domain, state_packets(state)?, true)?;
    if project(&log, &domain)? != state {
        return Err("Invalid game state");
    }
    Ok(())
}

pub fn update_game_state(
    params: &Params,
    current: &[u8],
    updates: &[(Vec<u8>, UpdateKind)],
) -> Result<Vec<u8>, &'static str> {
    let domain = game_domain_for(params)?;
    let mut log = Log::default();
    log.append(&domain, state_packets(current)?, false)?;
    for (bytes, _) in updates {
        log.append(&domain, state_packets(bytes)?, true)?;
    }
    project(&log, &domain)
}

pub fn summarize_game_state(params: &Params, state: &[u8]) -> Result<Vec<u8>, &'static str> {
    game_domain_for(params)?;
    let bytes = state_packets(state)?
        .iter()
        .flat_map(fingerprint)
        .collect::<Vec<u8>>();
    Ok(bytes)
}

pub fn game_state_delta(
    params: &Params,
    state: &[u8],
    summary: &[u8],
) -> Result<Vec<u8>, &'static str> {
    game_domain_for(params)?;
    let known: BTreeSet<&[u8]> = summary.chunks_exact(16).collect();
    let missing: Vec<Packet> = state_packets(state)?
        .into_iter()
        .filter(|p| !known.contains(fingerprint(p).as_slice()))
        .collect();
    Ok(if missing.is_empty() {
        vec![]
    } else {
        json(&missing)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use freeworld_world_game::game::Action;
    use serde_json::Value;

    fn params(world_byte: u8, epoch: u32) -> Params {
        Params::Game {
            world_id: [world_byte; 32],
            epoch,
            owner: [9; 32],
        }
    }

    fn domain(p: &Params) -> String {
        match p {
            Params::Game {
                world_id, epoch, ..
            } => game_domain(world_id, *epoch),
            _ => unreachable!(),
        }
    }

    fn signed(domain: &str, seed: u8, x: i32, z: i32) -> Packet {
        let key = SigningKey::from_bytes(&[seed; 32]);
        let pk = hex::encode(key.verifying_key().to_bytes());
        let m = serde_json::to_string(&(domain, pk, "haven", "root", Action::Gather(x, z))).unwrap();
        let s = hex::encode(key.sign(m.as_bytes()).to_bytes());
        Packet { m, s }
    }

    fn delta(p: Packet) -> (Vec<u8>, UpdateKind) {
        (json(&[p]), UpdateKind::Delta)
    }

    fn apply(p: &Params, updates: Vec<(Vec<u8>, UpdateKind)>) -> Vec<u8> {
        update_game_state(p, b"[]", &updates).unwrap()
    }

    #[test]
    fn validate_update_and_merge_algebra() {
        let p = params(1, 1);
        let d = domain(&p);
        let a = signed(&d, 7, 2, 7);
        let b = signed(&d, 8, 0, 6);
        // empty state parses as no packets; initial canonical state is "[]".
        assert_eq!(apply(&p, vec![]), b"[]");
        validate_game_state(&p, b"[]").unwrap();

        let one = apply(&p, vec![delta(a.clone()), delta(b.clone())]);
        validate_game_state(&p, &one).unwrap();
        let two = apply(&p, vec![delta(b.clone()), delta(a.clone()), delta(b)]);
        assert_eq!(one, two);
        // idempotent update with current state bytes accepted as state update
        let same = update_game_state(
            &p,
            &one,
            &[(one.clone(), UpdateKind::State)],
        )
        .unwrap();
        assert_eq!(one, same);

        let partial = apply(&p, vec![delta(a)]);
        let summary = summarize_game_state(&p, &partial).unwrap();
        assert_eq!(summary.len(), 16);
        let missing = game_state_delta(&p, &one, &summary).unwrap();
        let packets: Vec<Packet> = serde_json::from_slice(&missing).unwrap();
        assert_eq!(packets.len(), 1);
        let merged = update_game_state(&p, &partial, &[(missing, UpdateKind::Delta)]).unwrap();
        assert_eq!(one, merged);

        // full summary returns no delta
        let full = summarize_game_state(&p, &one).unwrap();
        assert_eq!(full.len(), 32);
        assert!(game_state_delta(&p, &one, &full).unwrap().is_empty());
        // view is JSON {events, seal}
        let state: Value = serde_json::from_slice(&one).unwrap();
        assert!(state.get("events").is_some());
        assert!(state.get("seal").is_some());
    }

    #[test]
    fn rejects_permission_domain_signature_and_malformed() {
        let p = params(2, 2);
        let d = domain(&p);
        let good = signed(&d, 1, 0, 7);
        let good_state = apply(&p, vec![delta(good.clone())]);
        validate_game_state(&p, &good_state).unwrap();

        // wrong kind params
        let head = Params::Head {
            world_id: [2; 32],
            owner: [9; 32],
        };
        assert!(validate_game_state(&head, &good_state).is_err());
        assert!(update_game_state(&head, b"[]", &[delta(good.clone())]).is_err());
        assert!(summarize_game_state(&head, &good_state).is_err());
        assert!(game_state_delta(&head, &good_state, &[]).is_err());

        // wrong derived domain (other epoch / other world)
        let other = params(2, 3);
        let wrong_domain = signed(&domain(&other), 1, 0, 7);
        assert!(update_game_state(&p, b"[]", &[delta(wrong_domain)]).is_err());
        let other_world = params(3, 2);
        let wrong_world = signed(&domain(&other_world), 1, 0, 7);
        assert!(update_game_state(&p, b"[]", &[delta(wrong_world)]).is_err());

        // bad signature
        let mut bad_sig = good.clone();
        bad_sig.s = "00".repeat(64);
        assert!(update_game_state(&p, b"[]", &[delta(bad_sig)]).is_err());
        // noncanonical signature hex (uppercase)
        let mut upper = good.clone();
        upper.s = upper.s.to_uppercase();
        assert!(update_game_state(&p, b"[]", &[delta(upper)]).is_err());

        // malformed payloads / state
        for bad in [
            b"not json".to_vec(),
            b"{}".to_vec(),
            b"{\"events\":[],\"seal\":\"x\",\"extra\":1}".to_vec(),
        ] {
            assert!(validate_game_state(&p, &bad).is_err());
            assert!(update_game_state(&p, &bad, &[]).is_err());
            assert!(update_game_state(&p, b"[]", &[(bad, UpdateKind::Delta)]).is_err());
        }

        // Valid packets but non-canonical seal: validate rejects; update reparses events
        // like the legacy contract and projects canonical state.
        let bad_seal = json(&serde_json::json!({"events":[good.clone()], "seal":"00"}));
        assert!(validate_game_state(&p, &bad_seal).is_err());
        assert_eq!(
            update_game_state(&p, &bad_seal, &[]).unwrap(),
            good_state
        );
        // Extra whitespace is not canonical state either.
        let mut sealed = good_state.clone();
        sealed.push(b' ');
        assert!(validate_game_state(&p, &sealed).is_err());

        // author key not 64 hex
        let key = SigningKey::from_bytes(&[1; 32]);
        let pk = hex::encode(key.verifying_key().to_bytes());
        let m =
            serde_json::to_string(&(&d, pk.clone(), "haven", "root", Action::Gather(0, 7))).unwrap();
        let mut bad_author = Packet {
            s: hex::encode(key.sign(m.as_bytes()).to_bytes()),
            m: m.replace(&pk, &"0".repeat(64)),
        };
        assert!(update_game_state(&p, b"[]", &[delta(bad_author.clone())]).is_err());
        // realm too long
        let m = serde_json::to_string(&(&d, pk, "x".repeat(33), "root", Action::Gather(0, 7))).unwrap();
        bad_author.m = m.clone();
        bad_author.s = hex::encode(key.sign(m.as_bytes()).to_bytes());
        assert!(update_game_state(&p, b"[]", &[delta(bad_author)]).is_err());
    }
}
