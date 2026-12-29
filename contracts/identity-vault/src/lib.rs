//! FreeWorld identity vault Freenet contract: one encrypted traveler identity
//! blob (sealed by the browser) stored under a capability-derived vault key.
//! Every state carries a monotonic revision and an Ed25519 signature by the
//! vault owner key, so only the vault key holder can write and peers cannot
//! roll back to an older blob. All input is untrusted.
use ed25519_dalek::{Signature, VerifyingKey};
use freenet_stdlib::prelude::*;
use serde::{Deserialize, Serialize};

pub const PARAMS_PREFIX: &str = "freeworld/vault/v1/";
pub const MAX_STATE: usize = 16_384;
pub const MAX_SAFE_INT: u64 = 9_007_199_254_740_991;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct VaultState {
    pub v: u64,
    pub rev: u64,
    #[serde(rename = "box")]
    pub box_b64: String,
    pub sig: String,
}

pub fn params_ok(params: &[u8]) -> Option<[u8; 32]> {
    let s = std::str::from_utf8(params).ok()?;
    let owner = s.strip_prefix(PARAMS_PREFIX)?;
    if owner.len() != 64
        || !owner
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return None;
    }
    let mut pk = [0u8; 32];
    hex::decode_to_slice(owner, &mut pk).ok()?;
    Some(pk)
}

pub fn message(rev: u64, box_b64: &str) -> Vec<u8> {
    format!("freeworld/vault/v1\n{rev}\n{box_b64}").into_bytes()
}

pub fn parse_state(bytes: &[u8], owner: &[u8; 32]) -> Option<VaultState> {
    if bytes.is_empty() || bytes.len() > MAX_STATE {
        return None;
    }
    let st: VaultState = serde_json::from_slice(bytes).ok()?;
    if st.v != 1 || st.rev == 0 || st.rev > MAX_SAFE_INT {
        return None;
    }
    if st.box_b64.is_empty()
        || st.box_b64.len() > 12_000
        || !st
            .box_b64
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    if st.sig.len() != 128
        || !st
            .sig
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return None;
    }
    let mut sig = [0u8; 64];
    hex::decode_to_slice(&st.sig, &mut sig).ok()?;
    let key = VerifyingKey::from_bytes(owner).ok()?;
    key.verify_strict(&message(st.rev, &st.box_b64), &Signature::from_bytes(&sig))
        .ok()?;
    Some(st)
}

pub struct IdentityVault;
type C<T> = Result<T, ContractError>;

#[contract(update_validates)]
impl ContractInterface for IdentityVault {
    fn validate_state(
        p: Parameters<'static>,
        s: State<'static>,
        _: RelatedContracts<'static>,
    ) -> C<ValidateResult> {
        let owner = params_ok(p.as_ref()).ok_or(ContractError::InvalidState)?;
        parse_state(s.as_ref(), &owner).ok_or(ContractError::InvalidState)?;
        Ok(ValidateResult::Valid)
    }

    fn update_state(
        p: Parameters<'static>,
        s: State<'static>,
        data: Vec<UpdateData<'static>>,
    ) -> C<UpdateModification<'static>> {
        let owner = params_ok(p.as_ref()).ok_or(ContractError::InvalidState)?;
        let mut best = parse_state(s.as_ref(), &owner).ok_or(ContractError::InvalidState)?;

        let mut admit = |bytes: &[u8]| -> C<()> {
            let next = parse_state(bytes, &owner).ok_or(ContractError::InvalidUpdate)?;
            if next == best {
                return Ok(());
            }
            if next.rev <= best.rev {
                return Err(ContractError::InvalidUpdate);
            }
            best = next;
            Ok(())
        };

        for update in data {
            match update {
                UpdateData::State(v) => admit(v.as_ref())?,
                UpdateData::Delta(v) => admit(v.as_ref())?,
                UpdateData::StateAndDelta { state, delta } => {
                    admit(state.as_ref())?;
                    admit(delta.as_ref())?;
                }
                _ => return Err(ContractError::InvalidUpdate),
            }
        }
        Ok(UpdateModification::valid(
            serde_json::to_vec(&best)
                .map_err(|_| ContractError::InvalidState)?
                .into(),
        ))
    }

    fn summarize_state(_: Parameters<'static>, s: State<'static>) -> C<StateSummary<'static>> {
        Ok(s.as_ref().to_vec().into())
    }

    fn get_state_delta(
        _: Parameters<'static>,
        s: State<'static>,
        summary: StateSummary<'static>,
    ) -> C<StateDelta<'static>> {
        if summary.as_ref() == s.as_ref() {
            Ok(vec![].into())
        } else {
            Ok(s.as_ref().to_vec().into())
        }
    }
}

#[cfg(test)]
mod tests;
