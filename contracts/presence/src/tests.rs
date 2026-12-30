use crate::rules::*;
use ed25519_dalek::{Signer, SigningKey};

const REALM: &str = "haven";

fn params() -> Params {
    Params::new([0xab; 8], 7, 0, 0, REALM).unwrap()
}

fn key(n: u8) -> SigningKey {
    SigningKey::from_bytes(&[n; 32])
}

fn author(k: &SigningKey) -> String {
    hex::encode(k.verifying_key().to_bytes())
}

fn seq13(n: u64) -> String {
    format!("{:013}", n)
}

fn body(k: &SigningKey, ps: &Params, seq: u64, x: i64, z: i64, yaw: i64) -> String {
    let author = author(k);
    sign_body(
        &author,
        &ps.domain(),
        &ps.realm,
        &seq13(seq),
        x,
        z,
        yaw,
        k,
    )
}

fn sign_body(
    author_hex: &str,
    domain: &str,
    realm: &str,
    seq: &str,
    x: i64,
    z: i64,
    yaw: i64,
    _k: &SigningKey,
) -> String {
    serde_json::to_string(&(
        domain,
        author_hex,
        realm,
        seq,
        Action::Here([x, z, yaw]),
    ))
    .unwrap()
}

fn packet_from(k: &SigningKey, m: String) -> Packet {
    let s = hex::encode(k.sign(m.as_bytes()).to_bytes());
    Packet { m, s }
}

fn packet(k: &SigningKey, ps: &Params, seq: u64, x: i64, z: i64, yaw: i64) -> Packet {
    packet_from(k, body(k, ps, seq, x, z, yaw))
}

fn state_of(packets: &[Packet], ps: &Params) -> Vec<Checked> {
    let fresh = check_all(packets, ps).unwrap();
    merge(&[&fresh])
}

fn ms(c: &[Checked]) -> Vec<String> {
    c.iter().map(|x| x.packet.m.clone()).collect()
}

#[test]
fn params_encode_decode_roundtrip_and_reject_bad_bytes() {
    let ps = params();
    let encoded = ps.encode().unwrap();
    assert_eq!(&encoded[..5], b"FWPR1");
    assert_eq!(encoded.len(), 5 + 8 + 4 + 4 + 4 + 1 + REALM.len());
    assert_eq!(Params::decode(&encoded).unwrap(), ps);
    assert_eq!(ps.domain(), "freeworld/v1/ws1-abababababababab-e7");
    let neg = Params::new([1; 8], 0, -1_048_576, 1_048_576, "a").unwrap();
    assert_eq!(Params::decode(&neg.encode().unwrap()).unwrap(), neg);
    assert!(Params::new([1; 8], 0, 1_048_577, 0, "a").is_err());
    assert!(Params::new([1; 8], 0, 0, -1_048_577, "a").is_err());
    assert!(Params::new([1; 8], 0, 0, 0, "").is_err());
    assert!(Params::new([1; 8], 0, 0, 0, "-a").is_err());
    assert!(Params::new([1; 8], 0, 0, 0, "a-").is_err());
    assert!(Params::new([1; 8], 0, 0, 0, "A").is_err());
    assert!(Params::new([1; 8], 0, 0, 0, "a_b").is_err());
    assert!(Params::new([1; 8], 0, 0, 0, &"a".repeat(33)).is_err());

    let mut bad = encoded.clone();
    bad[0] = b'X';
    assert_eq!(Params::decode(&bad), Err(Reject::Params));
    assert_eq!(Params::decode(&encoded[..encoded.len() - 1]), Err(Reject::Params));
    let mut extra = encoded.clone();
    extra.push(b'x');
    assert_eq!(Params::decode(&extra), Err(Reject::Params));
    let mut badlen = encoded.clone();
    badlen[25] = 0;
    assert_eq!(Params::decode(&badlen), Err(Reject::Params));
    let mut badrealm = encoded.clone();
    *badrealm.last_mut().unwrap() = b'Z';
    assert_eq!(Params::decode(&badrealm), Err(Reject::Params));
    assert_eq!(Params::decode(b""), Err(Reject::Params));
}

#[test]
fn accepts_valid_packet_and_round_trips_state() {
    let ps = params();
    let k = key(1);
    let st = state_of(&[packet(&k, &ps, 1_800_000_000_000, 100, -200, 359)], &ps);
    assert_eq!(st.len(), 1);
    let bytes = encode(&st);
    assert_eq!(ms(&validate_state(&bytes, &ps).unwrap()), ms(&st));
    assert!(validate_state(b"{\"events\":[]}", &ps).unwrap().is_empty());
    assert!(validate_state(b"", &ps).unwrap().is_empty());
    // Bare array is not valid installed state.
    let bare = serde_json::to_vec(&[&st[0].packet]).unwrap();
    assert_eq!(validate_state(&bare, &ps), Err(Reject::NonCanonical));
}

#[test]
fn rejects_bad_signature_tamper_and_wrong_key() {
    let ps = params();
    let (a, b) = (key(1), key(2));
    let good = packet(&a, &ps, 1_800_000_000_000, 0, 0, 0);
    let wrong_signature = packet(&b, &ps, 1_800_000_000_000, 0, 0, 0);
    let forged = Packet { m: good.m.clone(), s: wrong_signature.s };
    assert_eq!(check_packet(&forged, &ps).unwrap_err(), Reject::Signature);
    let tampered = Packet { m: good.m.replace("[0,0,0]}", "[0,0,1]}"), s: good.s.clone() };
    assert_eq!(check_packet(&tampered, &ps).unwrap_err(), Reject::Signature);
    let zero = Packet { m: good.m.clone(), s: "0".repeat(128) };
    assert_eq!(check_packet(&zero, &ps).unwrap_err(), Reject::Signature);
    let upper = Packet { m: good.m, s: "A".repeat(128) };
    assert_eq!(check_packet(&upper, &ps).unwrap_err(), Reject::Body);
}

#[test]
fn rejects_bad_domain_realm_author_seq_coords_yaw() {
    let ps = params();
    let k = key(1);
    let a = author(&k);
    let sign = |m: String| packet_from(&k, m);
    let d = ps.domain();
    let seq = seq13(1_800_000_000_000);

    assert_eq!(
        check_packet(&sign(sign_body(&a, "freeworld/v1/ws1-0000000000000000-e7", REALM, &seq, 0, 0, 0, &k)), &ps).unwrap_err(),
        Reject::Domain
    );
    assert_eq!(
        check_packet(&sign(sign_body(&a, &d.replace("-e7", "-e8"), REALM, &seq, 0, 0, 0, &k)), &ps).unwrap_err(),
        Reject::Domain
    );
    assert_eq!(
        check_packet(&sign(sign_body(&a, &d, "other", &seq, 0, 0, 0, &k)), &ps).unwrap_err(),
        Reject::Realm
    );
    let upper_author = a.to_uppercase();
    assert_eq!(
        check_packet(&sign(sign_body(&upper_author, &d, REALM, &seq, 0, 0, 0, &k)), &ps).unwrap_err(),
        Reject::Author
    );
    assert_eq!(
        check_packet(&sign(sign_body("00", &d, REALM, &seq, 0, 0, 0, &k)), &ps).unwrap_err(),
        Reject::Author
    );
    assert_eq!(
        check_packet(&sign(sign_body(&a, &d, REALM, "12345", 0, 0, 0, &k)), &ps).unwrap_err(),
        Reject::Seq
    );
    assert_eq!(
        check_packet(&sign(sign_body(&a, &d, REALM, &format!("-{}", &seq[1..]), 0, 0, 0, &k)), &ps).unwrap_err(),
        Reject::Seq
    );
    assert_eq!(
        check_packet(&sign(sign_body(&a, &d, REALM, &seq, MAX_POSITION_HUNDREDTHS + 1, 0, 0, &k)), &ps).unwrap_err(),
        Reject::Position
    );
    assert!(check_packet(&sign(sign_body(&a, &d, REALM, &seq, MAX_POSITION_HUNDREDTHS, -MAX_POSITION_HUNDREDTHS, 0, &k)), &ps).is_ok());
    assert_eq!(
        check_packet(&sign(sign_body(&a, &d, REALM, &seq, 0, 0, 360, &k)), &ps).unwrap_err(),
        Reject::Yaw
    );
    assert_eq!(
        check_packet(&sign(sign_body(&a, &d, REALM, &seq, 0, 0, -1, &k)), &ps).unwrap_err(),
        Reject::Yaw
    );
    // Extra tuple elements and unknown action are rejected at parse.
    assert_eq!(
        check_packet(&sign(format!("[\"{}\",\"{}\",\"{}\",\"{}\",{{\"Here\":[0,0,0]}},1]", d, a, REALM, seq)), &ps).unwrap_err(),
        Reject::Parse
    );
    assert_eq!(
        check_packet(&sign(format!("[\"{}\",\"{}\",\"{}\",\"{}\",{{\"There\":[0,0,0]}}]", d, a, REALM, seq)), &ps).unwrap_err(),
        Reject::Parse
    );
    // Oversized m.
    let huge = "x".repeat(MAX_BODY_BYTES + 1);
    assert_eq!(check_packet(&Packet { m: huge, s: "a".repeat(128) }, &ps).unwrap_err(), Reject::Body);
}

#[test]
fn rejects_noncanonical_json_and_bad_seq_shape() {
    let ps = params();
    let k = key(1);
    let a = author(&k);
    let d = ps.domain();
    let seq = seq13(1_800_000_000_000);
    let canonical = sign_body(&a, &d, REALM, &seq, 1, 2, 3, &k);
    assert!(check_packet(&packet_from(&k, canonical.clone()), &ps).is_ok());
    let spaced = canonical.replace(",", ", ");
    assert_eq!(check_packet(&packet_from(&k, spaced), &ps).unwrap_err(), Reject::NonCanonical);
    let escaped = canonical.replace(&d, &format!("{}", d.replace('/', "\\/")));
    assert_eq!(check_packet(&packet_from(&k, escaped), &ps).unwrap_err(), Reject::NonCanonical);
    let padded = sign_body(&a, &d, REALM, "00000000000001", 1, 2, 3, &k);
    assert_eq!(check_packet(&packet_from(&k, padded), &ps).unwrap_err(), Reject::Seq);
    // 14 digits rejected.
    let fourteen = sign_body(&a, &d, REALM, "00000000000001", 1, 2, 3, &k);
    assert_eq!(check_packet(&packet_from(&k, fourteen), &ps).unwrap_err(), Reject::Seq);
}

#[test]
fn merge_is_commutative_idempotent_and_associative() {
    let ps = params();
    let (a, b, c) = (key(1), key(2), key(3));
    let s1 = state_of(&[packet(&a, &ps, 100, 0, 0, 0), packet(&b, &ps, 101, 0, 0, 0)], &ps);
    let s2 = state_of(&[packet(&b, &ps, 101, 5, 5, 5), packet(&c, &ps, 102, 0, 0, 0)], &ps);
    let s3 = state_of(&[packet(&a, &ps, 103, 1, 1, 1)], &ps);
    assert_eq!(ms(&merge(&[&s1, &s2])), ms(&merge(&[&s2, &s1])));
    assert_eq!(ms(&merge(&[&s1, &s1])), ms(&s1));
    let left = merge(&[&merge(&[&s1, &s2]), &s3]);
    let right = merge(&[&s1, &merge(&[&s2, &s3])]);
    assert_eq!(ms(&left), ms(&right));
    assert_eq!(left.len(), 3);
    let authors: Vec<&str> = left.iter().map(|c| c.author.as_str()).collect();
    assert!(authors.windows(2).all(|w| w[0] < w[1]));
    // Latest sample per author wins; older seq is ignored.
    let old = state_of(&[packet(&a, &ps, 50, 9, 9, 9)], &ps);
    let merged = merge(&[&left, &old]);
    assert_eq!(ms(&merged), ms(&left));
}

#[test]
fn same_author_same_seq_tie_breaks_by_larger_m_s() {
    let ps = params();
    let k = key(1);
    let p1 = packet(&k, &ps, 100, 0, 0, 0);
    let p2 = packet(&k, &ps, 100, 1, 1, 1);
    let a = state_of(&[p1.clone()], &ps);
    let b = state_of(&[p2.clone()], &ps);
    assert_eq!(ms(&merge(&[&a, &b])), ms(&merge(&[&b, &a])));
    let winner = merge(&[&a, &b]);
    assert_eq!(winner.len(), 1);
    let expected = if p1.m >= p2.m { p1.m } else { p2.m };
    assert_eq!(winner[0].packet.m, expected);
}

#[test]
fn deterministic_cap_keeps_top_64_authors() {
    let ps = params();
    let keys: Vec<SigningKey> = (1u8..=70).map(key).collect();
    // Higher key index gets higher seq so the kept set is deterministic.
    let packets: Vec<Packet> = keys
        .iter()
        .enumerate()
        .map(|(i, k)| packet(k, &ps, 1_800_000_000_000 + i as u64, 0, 0, 0))
        .collect();
    let fresh = check_all(&packets, &ps).unwrap();
    let big = merge(&[&fresh]);
    assert_eq!(big.len(), MAX_SAMPLES);
    let min_kept = big.iter().map(|c| c.seq).min().unwrap();
    assert_eq!(min_kept, 1_800_000_000_000 + 6);
    let bytes = encode(&big);
    assert!(validate_state(&bytes, &ps).is_ok());
    // Split merge converges to the same capped state.
    let split_a = merge(&[&fresh[..35]]);
    let split_b = merge(&[&fresh[35..]]);
    assert_eq!(ms(&merge(&[&split_a, &split_b])), ms(&big));
    assert_eq!(ms(&merge(&[&split_b, &split_a])), ms(&big));
    // Authors are ascending in canonical state.
    let authors: Vec<&str> = big.iter().map(|c| c.author.as_str()).collect();
    assert!(authors.windows(2).all(|w| w[0] < w[1]));
    // 65 unique authors in an installed state is rejected.
    let over: Vec<Packet> = packets[..65].to_vec();
    let over_state = serde_json::to_vec(&State { events: over }).unwrap();
    assert!(validate_state(&over_state, &ps).is_err());
}

#[test]
fn delta_bounds_and_bad_packet_reject_whole_update() {
    let ps = params();
    let k = key(1);
    let base = state_of(&[packet(&k, &ps, 1_800_000_000_000, 0, 0, 0)], &ps);
    let good: Vec<Packet> = (1..=MAX_DELTA_PACKETS as u64)
        .map(|i| packet(&key((i + 1) as u8), &ps, 1_800_000_000_000 + i, 0, 0, 0))
        .collect();
    let delta = serde_json::to_vec(&good).unwrap();
    assert_eq!(parse_delta(&delta, &ps).unwrap().len(), MAX_DELTA_PACKETS);
    let too_many: Vec<Packet> = (1..=MAX_DELTA_PACKETS as u64 + 1)
        .map(|i| packet(&key((i + 1) as u8), &ps, 1_800_000_000_000 + i, 0, 0, 0))
        .collect();
    assert_eq!(
        parse_delta(&serde_json::to_vec(&too_many).unwrap(), &ps).unwrap_err(),
        Reject::TooMany
    );
    let mut bad = packet(&key(2), &ps, 1_800_000_000_001, 0, 0, 0);
    bad.s = "1".repeat(128);
    let batch = serde_json::to_vec(&[good[0].clone(), bad]).unwrap();
    assert!(parse_delta(&batch, &ps).is_err());
    // Delta accepts {"events":[..]} too.
    let obj = serde_json::to_vec(&State { events: vec![good[0].clone()] }).unwrap();
    assert_eq!(parse_delta(&obj, &ps).unwrap().len(), 1);
    // Applying valid delta merges with base.
    let applied = merge(&[&base, &check_all(&good, &ps).unwrap()]);
    assert_eq!(applied.len(), 1 + MAX_DELTA_PACKETS);
    assert!(validate_state(&encode(&applied), &ps).is_ok());
}

#[test]
fn installed_state_requires_canonical_sorted_unique_bytes() {
    let ps = params();
    let (a, b) = (key(1), key(2));
    let st = state_of(&[packet(&a, &ps, 100, 0, 0, 0), packet(&b, &ps, 101, 0, 0, 0)], &ps);
    let reversed = State { events: st.iter().rev().map(|c| c.packet.clone()).collect() };
    assert!(validate_state(&serde_json::to_vec(&reversed).unwrap(), &ps).is_err());
    let dup = State { events: vec![st[0].packet.clone(), st[0].packet.clone()] };
    assert!(validate_state(&serde_json::to_vec(&dup).unwrap(), &ps).is_err());
    assert!(validate_state(b"{\"events\":[],\"x\":1}", &ps).is_err());
    let canonical = encode(&st);
    let mut spaced: Vec<u8> = Vec::new();
    for &b in &canonical {
        if b == b',' {
            spaced.extend_from_slice(b", ");
        } else {
            spaced.push(b);
        }
    }
    assert!(validate_state(&spaced, &ps).is_err());
    let mut wrong_domain = ps.clone();
    wrong_domain.epoch = 8;
    assert!(validate_state(&encode(&st), &wrong_domain).is_err());
}

#[test]
fn summary_and_delta_cover_missing_packets() {
    let ps = params();
    let (a, b) = (key(1), key(2));
    let old = state_of(&[packet(&a, &ps, 100, 0, 0, 0)], &ps);
    let new = state_of(&[packet(&a, &ps, 100, 0, 0, 0), packet(&b, &ps, 101, 1, 1, 1)], &ps);
    let d = delta(&new, &summary(&old));
    let packets = parse_packets_unchecked(&d).unwrap();
    assert_eq!(packets.len(), 1);
    assert!(ms(&new).contains(&packets[0].m));
    assert!(!ms(&old).contains(&packets[0].m));
    assert!(delta(&new, &summary(&new)).is_empty());
    let applied = merge(&[&old, &check_all(&packets, &ps).unwrap()]);
    assert_eq!(ms(&applied), ms(&new));
    // Garbage summary yields the full state, never a panic.
    assert_eq!(parse_packets_unchecked(&delta(&new, b"not json")).unwrap().len(), 2);
    let summary_json = summary(&new);
    let ids: Vec<String> = serde_json::from_slice(&summary_json).unwrap();
    assert_eq!(ids.len(), 2);
    assert!(ids.iter().all(|id| id.len() == 16));
}

#[test]
fn contract_abi_round_trip() {
    use crate::WorldPresence;
    use freenet_stdlib::prelude::*;
    let ps = params();
    let params = Parameters::from(ps.encode().unwrap());
    let genesis = State::from(b"{\"events\":[]}".to_vec());
    assert!(matches!(
        WorldPresence::validate_state(params.clone(), genesis.clone(), RelatedContracts::default()),
        Ok(ValidateResult::Valid)
    ));
    let k = key(1);
    let pkt = packet(&k, &ps, 1_800_000_000_000, 10, 20, 30);
    let delta = serde_json::to_vec(&[pkt.clone()]).unwrap();
    let out = WorldPresence::update_state(
        params.clone(),
        genesis.clone(),
        vec![UpdateData::Delta(StateDelta::from(delta))],
    )
    .unwrap();
    let state = out.new_state.unwrap();
    assert!(validate_state(state.as_ref(), &ps).is_ok());
    // State update with canonical installed state.
    let k2 = key(2);
    let pkt2 = packet(&k2, &ps, 1_800_000_000_001, 1, 2, 3);
    let next_state = encode(&state_of(&[pkt.clone(), pkt2.clone()], &ps));
    let out2 = WorldPresence::update_state(
        params.clone(),
        state.clone(),
        vec![UpdateData::State(State::from(next_state.clone()))],
    )
    .unwrap();
    assert_eq!(out2.new_state.unwrap().as_ref(), &next_state[..]);
    // StateAndDelta with a bare delta.
    let pkt3 = packet(&key(3), &ps, 1_800_000_000_002, 0, 0, 0);
    let out3 = WorldPresence::update_state(
        params.clone(),
        State::from(next_state.clone()),
        vec![UpdateData::StateAndDelta {
            state: State::from(next_state.clone()),
            delta: StateDelta::from(serde_json::to_vec(&[pkt3]).unwrap()),
        }],
    )
    .unwrap();
    assert_eq!(validate_state(out3.new_state.unwrap().as_ref(), &ps).unwrap().len(), 3);
    // Installed state update with bare array is rejected.
    assert!(WorldPresence::update_state(
        params.clone(),
        state.clone(),
        vec![UpdateData::State(State::from(serde_json::to_vec(&[pkt]).unwrap()))],
    )
    .is_err());
    // Invalid delta is rejected whole.
    assert!(WorldPresence::update_state(
        params,
        state,
        vec![UpdateData::Delta(StateDelta::from(b"[{\"m\":\"x\",\"s\":\"y\"}]".to_vec()))],
    )
    .is_err());
}
