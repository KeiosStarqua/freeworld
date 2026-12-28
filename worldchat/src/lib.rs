//! FreeWorld world-chat Freenet contract: a public room holding the latest
//! signed chat messages. Separate from the game contract; chat is never game
//! state. All rules live in `room.rs`; this file is the Freenet ABI only.
pub mod room;

use freenet_stdlib::prelude::*;
use room::{apply, encode, parse_packets, Checked};

pub struct WorldChat;
type C<T> = Result<T, ContractError>;

fn context(p: &[u8]) -> C<&str> {
    let c = std::str::from_utf8(p).map_err(|_| ContractError::InvalidState)?;
    if room::context_ok(c) {
        Ok(c)
    } else {
        Err(ContractError::InvalidState)
    }
}

fn load(s: &[u8], ctx: &str) -> C<Vec<Checked>> {
    room::validate_state(s, ctx).map_err(|_| ContractError::InvalidState)
}

#[contract(update_validates)]
impl ContractInterface for WorldChat {
    fn validate_state(
        p: Parameters<'static>,
        s: State<'static>,
        _: RelatedContracts<'static>,
    ) -> C<ValidateResult> {
        let ctx = context(p.as_ref())?;
        load(s.as_ref(), ctx)?;
        Ok(ValidateResult::Valid)
    }

    fn update_state(
        p: Parameters<'static>,
        s: State<'static>,
        data: Vec<UpdateData<'static>>,
    ) -> C<UpdateModification<'static>> {
        let ctx = context(p.as_ref())?;
        let mut state = load(s.as_ref(), ctx)?;
        let bad = |_| ContractError::InvalidUpdate;
        for update in data {
            let mut run = |bytes: &[u8], admit: bool| -> C<()> {
                let packets = parse_packets(bytes).map_err(bad)?;
                state = apply(&state, &packets, ctx, admit).map_err(bad)?;
                Ok(())
            };
            match update {
                UpdateData::State(v) => run(v.as_ref(), false)?,
                UpdateData::Delta(v) => run(v.as_ref(), true)?,
                UpdateData::StateAndDelta { state: st, delta: dl } => {
                    run(st.as_ref(), false)?;
                    run(dl.as_ref(), true)?;
                }
                _ => return Err(ContractError::InvalidUpdate),
            }
        }
        Ok(UpdateModification::valid(encode(&state).into()))
    }

    fn summarize_state(p: Parameters<'static>, s: State<'static>) -> C<StateSummary<'static>> {
        let ctx = context(p.as_ref())?;
        Ok(room::summary(&load(s.as_ref(), ctx)?).into())
    }

    fn get_state_delta(
        p: Parameters<'static>,
        s: State<'static>,
        summary: StateSummary<'static>,
    ) -> C<StateDelta<'static>> {
        let ctx = context(p.as_ref())?;
        Ok(room::delta(&load(s.as_ref(), ctx)?, summary.as_ref()).into())
    }
}

#[cfg(test)]
mod tests;
