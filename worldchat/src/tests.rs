use crate::room::*;
use ed25519_dalek::{Signer, SigningKey};

const CTX: &str = "freeworld/chat/world";
const T0: u64 = 1_800_000_000_000;

fn key(n: u8) -> SigningKey {
    SigningKey::from_bytes(&[n; 32])
}
fn author(k: &SigningKey) -> String {
    hex::encode(k.verifying_key().to_bytes())
}
fn body(k: &SigningKey, seq: u64, name: &str, text: &str) -> String {
    serde_json::to_string(&(1u64, CTX, author(k), seq.to_string(), name, text)).unwrap()
}
fn msg(k: &SigningKey, seq: u64, text: &str) -> Packet {
    let m = body(k, seq, "Tester", text);
    let s = hex::encode(k.sign(m.as_bytes()).to_bytes());
    Packet { m, s }
}
fn state_of(packets: &[Packet]) -> Vec<Checked> {
    apply(&[], packets, CTX, false).unwrap()
}
fn ms(c: &[Checked]) -> Vec<String> {
    c.iter().map(|x| x.packet.m.clone()).collect()
}

#[test]
fn accepts_valid_message_and_round_trips_state() {
    let k = key(1);
    let st = state_of(&[msg(&k, T0, "hello")]);
    let bytes = encode(&st);
    assert_eq!(ms(&validate_state(&bytes, CTX).unwrap()), ms(&st));
    assert!(validate_state(b"{\"events\":[]}", CTX).unwrap().is_empty());
    assert!(validate_state(b"", CTX).unwrap().is_empty());
}

#[test]
fn rejects_bad_signature_tamper_and_wrong_key() {
    let (a, b) = (key(1), key(2));
    let good = msg(&a, T0, "hi");
    let forged = Packet { m: good.m.clone(), s: msg(&b, T0, "hi").s };
    assert_eq!(check_packet(&forged, CTX).unwrap_err(), Reject::Signature);
    let tampered = Packet { m: good.m.replace("hi", "yo"), s: good.s.clone() };
    assert_eq!(check_packet(&tampered, CTX).unwrap_err(), Reject::Signature);
    let zero = Packet { m: good.m, s: "0".repeat(128) };
    assert_eq!(check_packet(&zero, CTX).unwrap_err(), Reject::Signature);
}

#[test]
fn rejects_bounds_context_and_non_canonical() {
    let k = key(1);
    let sign = |m: String| Packet { s: hex::encode(k.sign(m.as_bytes()).to_bytes()), m };
    assert_eq!(check_packet(&msg(&k, T0, &"x".repeat(201)), CTX).unwrap_err(), Reject::Text);
    assert!(check_packet(&msg(&k, T0, &"x".repeat(200)), CTX).is_ok());
    assert_eq!(check_packet(&msg(&k, T0, "a\nb"), CTX).unwrap_err(), Reject::Text);
    assert_eq!(check_packet(&msg(&k, T0, " pad"), CTX).unwrap_err(), Reject::Text);
    assert_eq!(check_packet(&msg(&k, T0, ""), CTX).unwrap_err(), Reject::Text);
    assert_eq!(check_packet(&msg(&k, 5, "old"), CTX).unwrap_err(), Reject::Seq);
    assert_eq!(check_packet(&msg(&k, MAX_SEQ + 1, "far"), CTX).unwrap_err(), Reject::Seq);
    assert_eq!(
        check_packet(&sign(body(&k, T0, &"N".repeat(21), "x")), CTX).unwrap_err(),
        Reject::Name
    );
    assert_eq!(check_packet(&msg(&k, T0, "x"), "freeworld/chat/other").unwrap_err(), Reject::Context);
    let spaced = format!("[1, \"{}\", \"{}\", \"{}\", \"A\", \"x\"]", CTX, author(&k), T0);
    assert_eq!(check_packet(&sign(spaced), CTX).unwrap_err(), Reject::NonCanonical);
    let padded = serde_json::to_string(&(1u64, CTX, author(&k), format!("0{T0}"), "A", "x")).unwrap();
    assert_eq!(check_packet(&sign(padded), CTX).unwrap_err(), Reject::Seq);
    assert_eq!(check_packet(&sign("[1]".into()), CTX).unwrap_err(), Reject::Parse);
    assert!(context_ok("freeworld/chat/world") && !context_ok("freeworld/chat/") && !context_ok("x/world"));
}

#[test]
fn merge_is_commutative_idempotent_and_associative() {
    let (a, b, c) = (key(1), key(2), key(3));
    let s1 = state_of(&[msg(&a, T0, "a1"), msg(&b, T0 + 1, "b1")]);
    let s2 = state_of(&[msg(&b, T0 + 1, "b1"), msg(&c, T0 + 2, "c1")]);
    let s3 = state_of(&[msg(&a, T0 + 3, "a2")]);
    assert_eq!(ms(&merge(&[&s1, &s2])), ms(&merge(&[&s2, &s1])));
    assert_eq!(ms(&merge(&[&s1, &s1])), ms(&s1));
    let left = merge(&[&merge(&[&s1, &s2]), &s3]);
    let right = merge(&[&s1, &merge(&[&s2, &s3])]);
    assert_eq!(ms(&left), ms(&right));
    assert_eq!(left.len(), 4);
    let seqs: Vec<u64> = left.iter().map(|c| c.seq).collect();
    assert!(seqs.windows(2).all(|w| w[0] <= w[1]));
}

#[test]
fn truncates_to_newest_ring_deterministically() {
    let k = key(1);
    let many: Vec<Packet> = (0..(MAX_MESSAGES as u64 + 30)).map(|i| msg(&k, T0 + i, "m")).collect();
    let big = state_of(&many);
    assert_eq!(big.len(), MAX_MESSAGES);
    assert_eq!(big.first().unwrap().seq, T0 + 30);
    assert_eq!(big.last().unwrap().seq, T0 + MAX_MESSAGES as u64 + 29);
    let (head, tail) = many.split_at(100);
    let x = merge(&[&state_of(head), &state_of(tail)]);
    assert_eq!(ms(&x), ms(&big));
    // Truncated state stays valid and canonical.
    assert!(validate_state(&encode(&big), CTX).is_ok());
    let mut over = Room { events: many.clone() };
    over.events.sort_by(|a, b| a.m.cmp(&b.m));
    assert!(validate_state(&serde_json::to_vec(&over).unwrap(), CTX).is_err());
}

#[test]
fn same_slot_conflict_resolves_deterministically() {
    let k = key(1);
    let (a, b) = (state_of(&[msg(&k, T0, "one")]), state_of(&[msg(&k, T0, "two")]));
    assert_eq!(ms(&merge(&[&a, &b])), ms(&merge(&[&b, &a])));
    assert_eq!(merge(&[&a, &b]).len(), 1);
}

#[test]
fn state_validation_rejects_unsorted_and_noncanonical() {
    let (a, b) = (key(1), key(2));
    let st = state_of(&[msg(&a, T0, "a"), msg(&b, T0 + 5, "b")]);
    let reversed = Room { events: st.iter().rev().map(|c| c.packet.clone()).collect() };
    assert!(validate_state(&serde_json::to_vec(&reversed).unwrap(), CTX).is_err());
    let dup = Room { events: vec![st[0].packet.clone(), st[0].packet.clone()] };
    assert!(validate_state(&serde_json::to_vec(&dup).unwrap(), CTX).is_err());
    assert!(validate_state(b"{\"events\":[],\"x\":1}", CTX).is_err());
}

#[test]
fn delta_admission_future_clamp_and_burst_limit() {
    let k = key(1);
    let st = state_of(&[msg(&k, T0, "base")]);
    let far = msg(&key(2), T0 + FUTURE_WINDOW_MS + 1, "far");
    assert_eq!(apply(&st, &[far.clone()], CTX, true).unwrap_err(), Reject::Future);
    assert!(apply(&st, &[far], CTX, false).is_ok()); // peer state merge stays convergent
    assert!(apply(&st, &[msg(&key(2), T0 + FUTURE_WINDOW_MS, "edge")], CTX, true).is_ok());
    let burst: Vec<Packet> = (1..=BURST_MAX as u64).map(|i| msg(&k, T0 + i, "b")).collect();
    assert_eq!(apply(&st, &burst, CTX, true).unwrap_err(), Reject::Rate);
    let ok: Vec<Packet> = (1..BURST_MAX as u64).map(|i| msg(&k, T0 + i, "b")).collect();
    let next = apply(&st, &ok, CTX, true).unwrap();
    assert_eq!(next.len(), 1 + ok.len());
    // Re-sending a message already in state is idempotent, never a rate hit.
    assert_eq!(ms(&apply(&next, &ok, CTX, true).unwrap()), ms(&next));
    let too_many: Vec<Packet> = (0..=MAX_DELTA_PACKETS as u64).map(|i| msg(&key(9), T0 + i * 20_000, "x")).collect();
    assert_eq!(apply(&st, &too_many, CTX, true).unwrap_err(), Reject::TooMany);
}

#[test]
fn bad_packet_in_batch_rejects_whole_update() {
    let k = key(1);
    let st = state_of(&[msg(&k, T0, "base")]);
    let mut bad = msg(&key(2), T0 + 1, "x");
    bad.s = "1".repeat(128);
    assert!(apply(&st, &[msg(&key(3), T0 + 2, "ok"), bad], CTX, true).is_err());
}

#[test]
fn summary_and_delta_cover_missing_messages() {
    let (a, b) = (key(1), key(2));
    let old = state_of(&[msg(&a, T0, "a")]);
    let new = state_of(&[msg(&a, T0, "a"), msg(&b, T0 + 1, "b")]);
    let d = delta(&new, &summary(&old));
    let packets = parse_packets(&d).unwrap();
    assert_eq!(packets.len(), 1);
    assert_eq!(packets[0].m, new[1].packet.m);
    assert!(delta(&new, &summary(&new)).is_empty());
    // Applying the delta to the old state reproduces the new one.
    let applied = apply(&old, &packets, CTX, true).unwrap();
    assert_eq!(ms(&applied), ms(&new));
    // Garbage summary yields the full state, never a panic.
    assert_eq!(parse_packets(&delta(&new, b"not json")).unwrap().len(), 2);
}

#[test]
fn contract_abi_round_trip() {
    use crate::WorldChat;
    use freenet_stdlib::prelude::*;
    let k = key(1);
    let params = Parameters::from(CTX.as_bytes().to_vec());
    let genesis = State::from(b"{\"events\":[]}".to_vec());
    assert!(matches!(
        WorldChat::validate_state(params.clone(), genesis.clone(), RelatedContracts::default()),
        Ok(ValidateResult::Valid)
    ));
    let delta = serde_json::to_vec(&[msg(&k, T0, "abi")]).unwrap();
    let out = WorldChat::update_state(params.clone(), genesis, vec![UpdateData::Delta(StateDelta::from(delta))]).unwrap();
    let state = out.new_state.unwrap();
    assert!(validate_state(state.as_ref(), CTX).is_ok());
    assert!(WorldChat::update_state(
        params,
        state,
        vec![UpdateData::Delta(StateDelta::from(b"[{\"m\":\"x\",\"s\":\"y\"}]".to_vec()))]
    )
    .is_err());
}
