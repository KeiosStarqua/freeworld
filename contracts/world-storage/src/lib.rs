//! Freenet contract ABIs for World Storage Protocol v1.
//!
//! Each feature selects one reusable contract type compiled to its own WASM:
//! `contract-head`, `contract-epoch`, `contract-terrain`, `contract-entities`,
//! `contract-manifest`, `contract-game`. All validation and merge logic lives in
//! `freeworld-world-protocol`; this crate is a thin Freenet ABI only.
use freeworld_world_protocol::*;

#[cfg(any(
    feature = "contract-head",
    feature = "contract-epoch",
    feature = "contract-terrain",
    feature = "contract-entities",
    feature = "contract-manifest",
    feature = "contract-game"
))]
mod abi {
    use super::*;
    use freenet_stdlib::prelude::*;

    pub type C<T> = Result<T, ContractError>;

    pub fn params(p: &Parameters<'static>) -> C<Params> {
        Params::decode(p.as_ref()).map_err(|_| ContractError::InvalidState)
    }

    pub fn updates(data: Vec<UpdateData<'static>>) -> C<Vec<(Vec<u8>, UpdateKind)>> {
        let mut out = Vec::with_capacity(data.len());
        for update in data {
            match update {
                UpdateData::State(v) => out.push((v.as_ref().to_vec(), UpdateKind::State)),
                UpdateData::Delta(v) => out.push((v.as_ref().to_vec(), UpdateKind::Delta)),
                UpdateData::StateAndDelta { state, delta } => {
                    out.push((state.as_ref().to_vec(), UpdateKind::State));
                    out.push((delta.as_ref().to_vec(), UpdateKind::Delta));
                }
                _ => return Err(ContractError::InvalidUpdate),
            }
        }
        Ok(out)
    }
}

#[cfg(feature = "contract-terrain")]
mod terrain_contract {
    use super::abi::*;
    use super::*;
    use freenet_stdlib::prelude::*;

    pub struct WorldStorageTerrain;

    #[contract(update_validates)]
    impl ContractInterface for WorldStorageTerrain {
        fn validate_state(
            p: Parameters<'static>,
            s: State<'static>,
            _: RelatedContracts<'static>,
        ) -> C<ValidateResult> {
            let params = params(&p)?;
            validate_terrain_state(&params, s.as_ref()).map_err(|_| ContractError::InvalidState)?;
            Ok(ValidateResult::Valid)
        }
        fn update_state(
            p: Parameters<'static>,
            s: State<'static>,
            data: Vec<UpdateData<'static>>,
        ) -> C<UpdateModification<'static>> {
            let params = params(&p)?;
            let list = updates(data).map_err(|_| ContractError::InvalidUpdate)?;
            let next = update_terrain_state(&params, s.as_ref(), &list)
                .map_err(|_| ContractError::InvalidUpdate)?;
            Ok(UpdateModification::valid(next.into()))
        }
        fn summarize_state(
            p: Parameters<'static>,
            s: State<'static>,
        ) -> C<StateSummary<'static>> {
            let params = params(&p)?;
            let out = summarize_terrain_state(&params, s.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
        fn get_state_delta(
            p: Parameters<'static>,
            s: State<'static>,
            summary: StateSummary<'static>,
        ) -> C<StateDelta<'static>> {
            let params = params(&p)?;
            let out = terrain_state_delta(&params, s.as_ref(), summary.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
    }
}

#[cfg(feature = "contract-entities")]
mod entities_contract {
    use super::abi::*;
    use super::*;
    use freenet_stdlib::prelude::*;

    pub struct WorldStorageEntities;

    #[contract(update_validates)]
    impl ContractInterface for WorldStorageEntities {
        fn validate_state(
            p: Parameters<'static>,
            s: State<'static>,
            _: RelatedContracts<'static>,
        ) -> C<ValidateResult> {
            let params = params(&p)?;
            validate_entity_state(&params, s.as_ref()).map_err(|_| ContractError::InvalidState)?;
            Ok(ValidateResult::Valid)
        }
        fn update_state(
            p: Parameters<'static>,
            s: State<'static>,
            data: Vec<UpdateData<'static>>,
        ) -> C<UpdateModification<'static>> {
            let params = params(&p)?;
            let list = updates(data).map_err(|_| ContractError::InvalidUpdate)?;
            let next = update_entity_state(&params, s.as_ref(), &list)
                .map_err(|_| ContractError::InvalidUpdate)?;
            Ok(UpdateModification::valid(next.into()))
        }
        fn summarize_state(
            p: Parameters<'static>,
            s: State<'static>,
        ) -> C<StateSummary<'static>> {
            let params = params(&p)?;
            let out = summarize_entity_state(&params, s.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
        fn get_state_delta(
            p: Parameters<'static>,
            s: State<'static>,
            summary: StateSummary<'static>,
        ) -> C<StateDelta<'static>> {
            let params = params(&p)?;
            let out = entity_state_delta(&params, s.as_ref(), summary.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
    }
}

#[cfg(feature = "contract-head")]
mod head_contract {
    use super::abi::*;
    use super::*;
    use freenet_stdlib::prelude::*;

    pub struct WorldStorageHead;

    #[contract(update_validates)]
    impl ContractInterface for WorldStorageHead {
        fn validate_state(
            p: Parameters<'static>,
            s: State<'static>,
            _: RelatedContracts<'static>,
        ) -> C<ValidateResult> {
            let params = params(&p)?;
            validate_head_state(&params, s.as_ref()).map_err(|_| ContractError::InvalidState)?;
            Ok(ValidateResult::Valid)
        }
        fn update_state(
            p: Parameters<'static>,
            s: State<'static>,
            data: Vec<UpdateData<'static>>,
        ) -> C<UpdateModification<'static>> {
            let params = params(&p)?;
            let list = updates(data).map_err(|_| ContractError::InvalidUpdate)?;
            let next = update_head_state(&params, s.as_ref(), &list)
                .map_err(|_| ContractError::InvalidUpdate)?;
            Ok(UpdateModification::valid(next.into()))
        }
        fn summarize_state(
            p: Parameters<'static>,
            s: State<'static>,
        ) -> C<StateSummary<'static>> {
            let params = params(&p)?;
            let out = summarize_head_state(&params, s.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
        fn get_state_delta(
            p: Parameters<'static>,
            s: State<'static>,
            summary: StateSummary<'static>,
        ) -> C<StateDelta<'static>> {
            let params = params(&p)?;
            let out = head_state_delta(&params, s.as_ref(), summary.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
    }
}

#[cfg(feature = "contract-manifest")]
mod manifest_contract {
    use super::abi::*;
    use super::*;
    use freenet_stdlib::prelude::*;

    pub struct WorldStorageManifest;

    #[contract(update_validates)]
    impl ContractInterface for WorldStorageManifest {
        fn validate_state(
            p: Parameters<'static>,
            s: State<'static>,
            _: RelatedContracts<'static>,
        ) -> C<ValidateResult> {
            let params = params(&p)?;
            validate_manifest_state(&params, s.as_ref()).map_err(|_| ContractError::InvalidState)?;
            Ok(ValidateResult::Valid)
        }
        fn update_state(
            p: Parameters<'static>,
            s: State<'static>,
            data: Vec<UpdateData<'static>>,
        ) -> C<UpdateModification<'static>> {
            let params = params(&p)?;
            let list = updates(data).map_err(|_| ContractError::InvalidUpdate)?;
            let next = update_manifest_state(&params, s.as_ref(), &list)
                .map_err(|_| ContractError::InvalidUpdate)?;
            Ok(UpdateModification::valid(next.into()))
        }
        fn summarize_state(
            p: Parameters<'static>,
            s: State<'static>,
        ) -> C<StateSummary<'static>> {
            let params = params(&p)?;
            let out = summarize_manifest_state(&params, s.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
        fn get_state_delta(
            p: Parameters<'static>,
            s: State<'static>,
            summary: StateSummary<'static>,
        ) -> C<StateDelta<'static>> {
            let params = params(&p)?;
            let out = manifest_state_delta(&params, s.as_ref(), summary.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
    }
}

#[cfg(feature = "contract-game")]
mod game_contract {
    use super::abi::*;
    use super::*;
    use freenet_stdlib::prelude::*;

    pub struct WorldStorageGame;

    #[contract(update_validates)]
    impl ContractInterface for WorldStorageGame {
        fn validate_state(
            p: Parameters<'static>,
            s: State<'static>,
            _: RelatedContracts<'static>,
        ) -> C<ValidateResult> {
            let params = params(&p)?;
            validate_game_state(&params, s.as_ref()).map_err(|_| ContractError::InvalidState)?;
            Ok(ValidateResult::Valid)
        }
        fn update_state(
            p: Parameters<'static>,
            s: State<'static>,
            data: Vec<UpdateData<'static>>,
        ) -> C<UpdateModification<'static>> {
            let params = params(&p)?;
            let list = updates(data).map_err(|_| ContractError::InvalidUpdate)?;
            let next = update_game_state(&params, s.as_ref(), &list)
                .map_err(|_| ContractError::InvalidUpdate)?;
            Ok(UpdateModification::valid(next.into()))
        }
        fn summarize_state(
            p: Parameters<'static>,
            s: State<'static>,
        ) -> C<StateSummary<'static>> {
            let params = params(&p)?;
            let out = summarize_game_state(&params, s.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
        fn get_state_delta(
            p: Parameters<'static>,
            s: State<'static>,
            summary: StateSummary<'static>,
        ) -> C<StateDelta<'static>> {
            let params = params(&p)?;
            let out = game_state_delta(&params, s.as_ref(), summary.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
    }
}

#[cfg(feature = "contract-epoch")]
mod epoch_contract {
    use super::abi::*;
    use super::*;
    use freenet_stdlib::prelude::*;

    pub struct WorldStorageEpoch;

    #[contract(update_validates)]
    impl ContractInterface for WorldStorageEpoch {
        fn validate_state(
            p: Parameters<'static>,
            s: State<'static>,
            _: RelatedContracts<'static>,
        ) -> C<ValidateResult> {
            let params = params(&p)?;
            validate_epoch(&params, s.as_ref()).map_err(|_| ContractError::InvalidState)?;
            Ok(ValidateResult::Valid)
        }
        fn update_state(
            p: Parameters<'static>,
            s: State<'static>,
            data: Vec<UpdateData<'static>>,
        ) -> C<UpdateModification<'static>> {
            let params = params(&p)?;
            let list = updates(data).map_err(|_| ContractError::InvalidUpdate)?;
            let next = update_epoch_state_shard(&params, s.as_ref(), &list)
                .map_err(|_| ContractError::InvalidUpdate)?;
            Ok(UpdateModification::valid(next.into()))
        }
        fn summarize_state(
            p: Parameters<'static>,
            s: State<'static>,
        ) -> C<StateSummary<'static>> {
            let params = params(&p)?;
            let out = summarize_epoch_state(&params, s.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
        fn get_state_delta(
            p: Parameters<'static>,
            s: State<'static>,
            summary: StateSummary<'static>,
        ) -> C<StateDelta<'static>> {
            let params = params(&p)?;
            let out = epoch_state_delta(&params, s.as_ref(), summary.as_ref())
                .map_err(|_| ContractError::InvalidState)?;
            Ok(out.into())
        }
    }
}
