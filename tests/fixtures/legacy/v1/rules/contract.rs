use super::{hash, json, Log, Packet};
use freenet_stdlib::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
struct FreeWorld;
type C<T> = Result<T, ContractError>;
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct StateFile {
    events: Vec<Packet>,
    seal: String,
}
fn domain(p: &[u8]) -> C<&str> {
    let d = std::str::from_utf8(p).map_err(|_| ContractError::InvalidState)?;
    if super::profile::parse(d).is_err() || d.len() > 64 {
        return Err(ContractError::InvalidState);
    }
    Ok(d)
}
fn packets(bytes: &[u8]) -> C<Vec<Packet>> {
    if bytes.is_empty() {
        return Ok(vec![]);
    }
    if bytes.first() == Some(&b'{') {
        return serde_json::from_slice::<StateFile>(bytes)
            .map(|s| s.events)
            .map_err(|_| ContractError::InvalidState);
    }
    serde_json::from_slice(bytes).map_err(|_| ContractError::InvalidUpdate)
}
fn project(log: &Log, d: &str) -> C<Vec<u8>> {
    let events = log.events();
    if events.is_empty() {
        return Ok(b"[]".to_vec());
    }
    let v = log.view(d).map_err(|_| ContractError::InvalidState)?;
    Ok(json(&StateFile {
        events,
        seal: hash(&json(&v)),
    }))
}
// Freenet has already validated the installed state. Every incoming packet
// must pass verification before it can affect the authoritative projection.
#[contract(update_validates)]
impl ContractInterface for FreeWorld {
    fn validate_state(
        p: Parameters<'static>,
        s: State<'static>,
        _: RelatedContracts<'static>,
    ) -> C<ValidateResult> {
        let d = domain(p.as_ref())?;
        let mut log = Log::default();
        log.append(d, packets(s.as_ref())?, true)
            .map_err(|_| ContractError::InvalidState)?;
        if project(&log, d)? != s.as_ref() {
            return Err(ContractError::InvalidState);
        }
        Ok(ValidateResult::Valid)
    }
    fn update_state(
        p: Parameters<'static>,
        s: State<'static>,
        data: Vec<UpdateData<'static>>,
    ) -> C<UpdateModification<'static>> {
        let d = domain(p.as_ref())?;
        let mut log = Log::default();
        log.append(d, packets(s.as_ref())?, false)
            .map_err(|_| ContractError::InvalidState)?;
        let mut merge = |bytes: &[u8]| -> C<()> {
            log.append(d, packets(bytes)?, true)
                .map_err(|_| ContractError::InvalidUpdate)
        };
        for update in data {
            match update {
                UpdateData::State(v) => merge(v.as_ref())?,
                UpdateData::Delta(v) => merge(v.as_ref())?,
                UpdateData::StateAndDelta { state, delta } => {
                    merge(state.as_ref())?;
                    merge(delta.as_ref())?;
                }
                _ => return Err(ContractError::InvalidUpdate),
            }
        }
        Ok(UpdateModification::valid(project(&log, d)?.into()))
    }
    fn summarize_state(_: Parameters<'static>, s: State<'static>) -> C<StateSummary<'static>> {
        let bytes = packets(s.as_ref())?
            .iter()
            .flat_map(|e| fingerprint(e))
            .collect::<Vec<u8>>();
        Ok(bytes.into())
    }
    fn get_state_delta(
        _: Parameters<'static>,
        s: State<'static>,
        summary: StateSummary<'static>,
    ) -> C<StateDelta<'static>> {
        let known: BTreeSet<&[u8]> = summary.as_ref().chunks_exact(16).collect();
        let missing: Vec<_> = packets(s.as_ref())?
            .into_iter()
            .filter(|p| !known.contains(fingerprint(p).as_slice()))
            .collect();
        Ok(if missing.is_empty() {
            vec![]
        } else {
            json(&missing)
        }
        .into())
    }
}
fn fingerprint(p: &Packet) -> [u8; 16] {
    use sha2::{Digest, Sha256};
    let h = Sha256::digest(json(p));
    h[..16].try_into().unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{signed, DOMAIN};
    fn params() -> Parameters<'static> {
        DOMAIN.as_bytes().to_vec().into()
    }
    fn delta(p: Packet) -> UpdateData<'static> {
        UpdateData::Delta(json(&[p]).into())
    }
    fn apply(data: Vec<UpdateData<'static>>) -> State<'static> {
        FreeWorld::update_state(params(), b"[]".to_vec().into(), data)
            .unwrap()
            .unwrap_valid()
    }
    #[test]
    fn delta_idempotence_and_permutation() {
        let a = signed(7, 0, 7);
        let b = signed(8, 2, 7);
        let one = apply(vec![delta(a.clone()), delta(b.clone())]);
        let two = apply(vec![delta(b.clone()), delta(a.clone()), delta(b)]);
        assert_eq!(one.as_ref(), two.as_ref());
        let partial = apply(vec![delta(a)]);
        let summary = FreeWorld::summarize_state(params(), partial.clone()).unwrap();
        let missing = FreeWorld::get_state_delta(params(), one.clone(), summary).unwrap();
        assert_eq!(packets(missing.as_ref()).unwrap().len(), 1);
        let merged = FreeWorld::update_state(params(), partial, vec![UpdateData::Delta(missing)])
            .unwrap()
            .unwrap_valid();
        assert_eq!(one.as_ref(), merged.as_ref());
    }
}
