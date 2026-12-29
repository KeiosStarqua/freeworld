use super::*;
use ed25519_dalek::{Signer, SigningKey};

const BOX: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";

fn key() -> SigningKey {
    SigningKey::from_bytes(&[7u8; 32])
}

fn owner_hex(k: &SigningKey) -> String {
    hex::encode(k.verifying_key().to_bytes())
}

fn params(k: &SigningKey) -> Parameters<'static> {
    format!("{PARAMS_PREFIX}{}", owner_hex(k)).into_bytes().into()
}

fn signed(k: &SigningKey, rev: u64, box_b64: &str) -> VaultState {
    let sig = k.sign(&message(rev, box_b64));
    VaultState {
        v: 1,
        rev,
        box_b64: box_b64.into(),
        sig: hex::encode(sig.to_bytes()),
    }
}

fn state_bytes(st: &VaultState) -> State<'static> {
    serde_json::to_vec(st).unwrap().into()
}

fn update(
    p: Parameters<'static>,
    current: State<'static>,
    next: &VaultState,
) -> Result<State<'static>, ContractError> {
    let bytes = serde_json::to_vec(next).unwrap();
    IdentityVault::update_state(
        p,
        current,
        vec![UpdateData::Delta(bytes.into())],
    )
    .map(|u| u.unwrap_valid())
}

#[test]
fn accepts_signed_state_and_rejects_tamper_or_wrong_owner() {
    let k = key();
    let st = signed(&k, 1, BOX);
    assert_eq!(
        IdentityVault::validate_state(params(&k), state_bytes(&st), RelatedContracts::default())
            .unwrap(),
        ValidateResult::Valid
    );

    let mut bad = st.clone();
    bad.box_b64.push('A');
    assert!(IdentityVault::validate_state(params(&k), state_bytes(&bad), RelatedContracts::default()).is_err());

    let other = SigningKey::from_bytes(&[8u8; 32]);
    assert!(IdentityVault::validate_state(params(&k), state_bytes(&signed(&other, 1, BOX)), RelatedContracts::default()).is_err());

    let mut wrong_v = st.clone();
    wrong_v.v = 2;
    let sig = k.sign(&message(wrong_v.rev, &wrong_v.box_b64));
    wrong_v.sig = hex::encode(sig.to_bytes());
    assert!(parse_state(&serde_json::to_vec(&wrong_v).unwrap(), &k.verifying_key().to_bytes()).is_none());
}

#[test]
fn rejects_bad_params_and_oversized_or_malformed_state() {
    let k = key();
    let st = signed(&k, 1, BOX);
    assert!(params_ok(b"freeworld/vault/v1/short").is_none());
    assert!(params_ok(format!("freecord{}", owner_hex(&k)).as_bytes()).is_none());
    assert!(parse_state(&vec![b' '; MAX_STATE + 1], &k.verifying_key().to_bytes()).is_none());
    assert!(parse_state(b"{}", &k.verifying_key().to_bytes()).is_none());
    let mut long_box = signed(&k, 1, &"A".repeat(12_001));
    let sig = k.sign(&message(long_box.rev, &long_box.box_b64));
    long_box.sig = hex::encode(sig.to_bytes());
    assert!(parse_state(&serde_json::to_vec(&long_box).unwrap(), &k.verifying_key().to_bytes()).is_none());
    let mut unknown = serde_json::to_value(&st).unwrap();
    unknown["extra"] = 1.into();
    let bytes = serde_json::to_vec(&unknown).unwrap();
    assert!(parse_state(&bytes, &k.verifying_key().to_bytes()).is_none());
    assert!(parse_state(b"", &k.verifying_key().to_bytes()).is_none());
}

#[test]
fn updates_are_monotonic_and_idempotent() {
    let k = key();
    let p = params(&k);
    let s1 = signed(&k, 1, BOX);
    let s2 = signed(&k, 2, "BBBB");
    let cur = state_bytes(&s1);

    let same = update(p.clone(), cur.clone(), &s1).unwrap();
    assert_eq!(same.as_ref(), serde_json::to_vec(&s1).unwrap());

    let next = update(p.clone(), cur.clone(), &s2).unwrap();
    assert_eq!(serde_json::from_slice::<VaultState>(next.as_ref()).unwrap().rev, 2);

    // Rollback / conflicting same revision / wrong signer are refused.
    assert!(update(p.clone(), next.clone(), &s1).is_err());
    let conflict = signed(&k, 2, "CCCC");
    assert!(update(p.clone(), next.clone(), &conflict).is_err());
    let other = SigningKey::from_bytes(&[9u8; 32]);
    assert!(update(p, next, &signed(&other, 3, "DDDD")).is_err());
}

#[test]
fn summary_and_delta_roundtrip() {
    let k = key();
    let p = params(&k);
    let st = state_bytes(&signed(&k, 1, BOX));
    let summary = IdentityVault::summarize_state(p.clone(), st.clone()).unwrap();
    let same = IdentityVault::get_state_delta(p.clone(), st.clone(), summary).unwrap();
    assert!(same.as_ref().is_empty());
    let full = IdentityVault::get_state_delta(p, st.clone(), b"other".to_vec().into()).unwrap();
    assert_eq!(full.as_ref(), st.as_ref());
}
