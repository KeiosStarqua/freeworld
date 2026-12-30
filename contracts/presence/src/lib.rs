//! FreeWorld per-region presence Freenet contract: a bounded contract holding
//! the latest signed `Here` sample per author for one world/epoch/realm/region.
//! Separate from the game and chat contracts; presence is never durable game
//! state. All rules live in `rules.rs`; this file is the Freenet ABI only.
pub mod rules;

use freenet_stdlib::prelude::*;
use rules::Params;

pub struct WorldPresence;
type C<T> = Result<T, ContractError>;

fn params(p: &[u8]) -> C<Params> {
    Params::decode(p).map_err(|_| ContractError::InvalidState)
}

fn load(s: &[u8], ps: &Params) -> C<Vec<rules::Checked>> {
    rules::validate_state(s, ps).map_err(|_| ContractError::InvalidState)
}

#[contract(update_validates)]
impl ContractInterface for WorldPresence {
    fn validate_state(
        p: Parameters<'static>,
        s: State<'static>,
        _: RelatedContracts<'static>,
    ) -> C<ValidateResult> {
        let ps = params(p.as_ref())?;
        load(s.as_ref(), &ps)?;
        Ok(ValidateResult::Valid)
    }

    fn update_state(
        p: Parameters<'static>,
        s: State<'static>,
        data: Vec<UpdateData<'static>>,
    ) -> C<UpdateModification<'static>> {
        let ps = params(p.as_ref())?;
        let mut state = load(s.as_ref(), &ps)?;
        for update in data {
            match update {
                UpdateData::State(v) => {
                    let incoming = rules::parse_state_update(v.as_ref(), &ps)
                        .map_err(|_| ContractError::InvalidUpdate)?;
                    state = rules::merge(&[&state, &incoming]);
                }
                UpdateData::Delta(v) => {
                    let incoming = rules::parse_delta(v.as_ref(), &ps)
                        .map_err(|_| ContractError::InvalidUpdate)?;
                    state = rules::merge(&[&state, &incoming]);
                }
                UpdateData::StateAndDelta { state: st, delta: dl } => {
                    let incoming_state = rules::parse_state_update(st.as_ref(), &ps)
                        .map_err(|_| ContractError::InvalidUpdate)?;
                    state = rules::merge(&[&state, &incoming_state]);
                    let incoming_delta = rules::parse_delta(dl.as_ref(), &ps)
                        .map_err(|_| ContractError::InvalidUpdate)?;
                    state = rules::merge(&[&state, &incoming_delta]);
                }
                _ => return Err(ContractError::InvalidUpdate),
            }
        }
        Ok(UpdateModification::valid(rules::encode(&state).into()))
    }

    fn summarize_state(p: Parameters<'static>, s: State<'static>) -> C<StateSummary<'static>> {
        let ps = params(p.as_ref())?;
        Ok(rules::summary(&load(s.as_ref(), &ps)?).into())
    }

    fn get_state_delta(
        p: Parameters<'static>,
        s: State<'static>,
        summary: StateSummary<'static>,
    ) -> C<StateDelta<'static>> {
        let ps = params(p.as_ref())?;
        Ok(rules::delta(&load(s.as_ref(), &ps)?, summary.as_ref()).into())
    }
}

#[cfg(test)]
mod tests;
