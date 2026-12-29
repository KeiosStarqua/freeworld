//! Contract parameters: canonical fixed-width binary, one per contract instance.
use freeworld_world_types::MAX_WRITERS;

pub const MAGIC: &[u8; 5] = b"FWWS1";
pub const KIND_HEAD: u8 = 1;
pub const KIND_EPOCH: u8 = 2;
pub const KIND_TERRAIN: u8 = 3;
pub const KIND_ENTITIES: u8 = 4;
pub const KIND_MANIFEST: u8 = 5;
pub const KIND_GAME: u8 = 6;

pub const MAX_TERRAIN_PAGE: u16 = 3;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Params {
    Head {
        world_id: [u8; 32],
        owner: [u8; 32],
    },
    Epoch {
        world_id: [u8; 32],
        epoch: u32,
        owner: [u8; 32],
        config_digest: [u8; 32],
    },
    Terrain {
        world_id: [u8; 32],
        epoch: u32,
        cx: i32,
        cz: i32,
        page: u16,
        layer: u8,
        owner: [u8; 32],
        writers: Vec<[u8; 32]>,
    },
    Entities {
        world_id: [u8; 32],
        epoch: u32,
        cx: i32,
        cz: i32,
        page: u16,
        owner: [u8; 32],
        writers: Vec<[u8; 32]>,
    },
    Manifest {
        world_id: [u8; 32],
        author: [u8; 32],
        slot: u16,
    },
    Game {
        world_id: [u8; 32],
        epoch: u32,
        owner: [u8; 32],
    },
}

fn valid_writers(writers: &[[u8; 32]]) -> bool {
    if writers.is_empty() || writers.len() > MAX_WRITERS {
        return false;
    }
    writers.windows(2).all(|w| w[0] < w[1])
}

impl Params {
    pub fn kind(&self) -> u8 {
        match self {
            Params::Head { .. } => KIND_HEAD,
            Params::Epoch { .. } => KIND_EPOCH,
            Params::Terrain { .. } => KIND_TERRAIN,
            Params::Entities { .. } => KIND_ENTITIES,
            Params::Manifest { .. } => KIND_MANIFEST,
            Params::Game { .. } => KIND_GAME,
        }
    }

    pub fn world_id(&self) -> [u8; 32] {
        match self {
            Params::Head { world_id, .. }
            | Params::Epoch { world_id, .. }
            | Params::Terrain { world_id, .. }
            | Params::Entities { world_id, .. }
            | Params::Manifest { world_id, .. }
            | Params::Game { world_id, .. } => *world_id,
        }
    }

    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        let mut out = Vec::new();
        out.extend_from_slice(MAGIC);
        out.push(self.kind());
        match self {
            Params::Head { world_id, owner } => {
                out.extend_from_slice(world_id);
                out.extend_from_slice(owner);
            }
            Params::Epoch {
                world_id,
                epoch,
                owner,
                config_digest,
            } => {
                out.extend_from_slice(world_id);
                out.extend_from_slice(&epoch.to_be_bytes());
                out.extend_from_slice(owner);
                out.extend_from_slice(config_digest);
            }
            Params::Terrain {
                world_id,
                epoch,
                cx,
                cz,
                page,
                layer,
                owner,
                writers,
            } => {
                if *page > MAX_TERRAIN_PAGE || *layer > 3 || !valid_writers(writers) {
                    return Err("Invalid terrain params");
                }
                out.extend_from_slice(world_id);
                out.extend_from_slice(&epoch.to_be_bytes());
                out.extend_from_slice(&cx.to_be_bytes());
                out.extend_from_slice(&cz.to_be_bytes());
                out.extend_from_slice(&page.to_be_bytes());
                out.push(*layer);
                out.extend_from_slice(owner);
                out.push(writers.len() as u8);
                for w in writers {
                    out.extend_from_slice(w);
                }
            }
            Params::Entities {
                world_id,
                epoch,
                cx,
                cz,
                page,
                owner,
                writers,
            } => {
                if !valid_writers(writers) {
                    return Err("Invalid entities params");
                }
                out.extend_from_slice(world_id);
                out.extend_from_slice(&epoch.to_be_bytes());
                out.extend_from_slice(&cx.to_be_bytes());
                out.extend_from_slice(&cz.to_be_bytes());
                out.extend_from_slice(&page.to_be_bytes());
                out.extend_from_slice(owner);
                out.push(writers.len() as u8);
                for w in writers {
                    out.extend_from_slice(w);
                }
            }
            Params::Manifest {
                world_id,
                author,
                slot,
            } => {
                out.extend_from_slice(world_id);
                out.extend_from_slice(author);
                out.extend_from_slice(&slot.to_be_bytes());
            }
            Params::Game {
                world_id,
                epoch,
                owner,
            } => {
                out.extend_from_slice(world_id);
                out.extend_from_slice(&epoch.to_be_bytes());
                out.extend_from_slice(owner);
            }
        }
        Ok(out)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, &'static str> {
        if bytes.len() < 6 || &bytes[..5] != MAGIC {
            return Err("Bad params magic");
        }
        let kind = bytes[5];
        let b = &bytes[6..];
        let need = |n: usize| if b.len() == n { Ok(()) } else { Err("Bad params length") };
        let arr32 = |s: &[u8]| -> [u8; 32] {
            let mut a = [0u8; 32];
            a.copy_from_slice(s);
            a
        };
        let u32be = |s: &[u8]| u32::from_be_bytes([s[0], s[1], s[2], s[3]]);
        let i32be = |s: &[u8]| i32::from_be_bytes([s[0], s[1], s[2], s[3]]);
        let u16be = |s: &[u8]| u16::from_be_bytes([s[0], s[1]]);
        match kind {
            KIND_HEAD => {
                need(64)?;
                Ok(Params::Head {
                    world_id: arr32(&b[..32]),
                    owner: arr32(&b[32..64]),
                })
            }
            KIND_EPOCH => {
                need(100)?;
                Ok(Params::Epoch {
                    world_id: arr32(&b[..32]),
                    epoch: u32be(&b[32..36]),
                    owner: arr32(&b[36..68]),
                    config_digest: arr32(&b[68..100]),
                })
            }
            KIND_TERRAIN => {
                if b.len() < 80 {
                    return Err("Bad params length");
                }
                let page = u16be(&b[44..46]);
                let layer = b[46];
                let count = b[79] as usize;
                if !(1..=MAX_WRITERS).contains(&count) || b.len() != 80 + count * 32 {
                    return Err("Bad params length");
                }
                let mut writers = Vec::with_capacity(count);
                for i in 0..count {
                    writers.push(arr32(&b[80 + i * 32..112 + i * 32]));
                }
                let p = Params::Terrain {
                    world_id: arr32(&b[..32]),
                    epoch: u32be(&b[32..36]),
                    cx: i32be(&b[36..40]),
                    cz: i32be(&b[40..44]),
                    page,
                    layer,
                    owner: arr32(&b[47..79]),
                    writers,
                };
                if page > MAX_TERRAIN_PAGE || layer > 3 {
                    return Err("Invalid terrain params");
                }
                if let Params::Terrain { writers, .. } = &p {
                    if !valid_writers(writers) {
                        return Err("Unsorted writers");
                    }
                }
                Ok(p)
            }
            KIND_ENTITIES => {
                if b.len() < 32 + 4 + 4 + 4 + 2 + 32 + 1 {
                    return Err("Bad params length");
                }
                let count = b[78] as usize;
                if !(1..=MAX_WRITERS).contains(&count) || b.len() != 79 + count * 32 {
                    return Err("Bad params length");
                }
                let mut writers = Vec::with_capacity(count);
                for i in 0..count {
                    writers.push(arr32(&b[79 + i * 32..111 + i * 32]));
                }
                let p = Params::Entities {
                    world_id: arr32(&b[..32]),
                    epoch: u32be(&b[32..36]),
                    cx: i32be(&b[36..40]),
                    cz: i32be(&b[40..44]),
                    page: u16be(&b[44..46]),
                    owner: arr32(&b[46..78]),
                    writers,
                };
                if let Params::Entities { writers, .. } = &p {
                    if !valid_writers(writers) {
                        return Err("Unsorted writers");
                    }
                }
                Ok(p)
            }
            KIND_MANIFEST => {
                need(66)?;
                Ok(Params::Manifest {
                    world_id: arr32(&b[..32]),
                    author: arr32(&b[32..64]),
                    slot: u16be(&b[64..66]),
                })
            }
            KIND_GAME => {
                need(68)?;
                Ok(Params::Game {
                    world_id: arr32(&b[..32]),
                    epoch: u32be(&b[32..36]),
                    owner: arr32(&b[36..68]),
                })
            }
            _ => Err("Unknown params kind"),
        }
    }

    pub fn writer_allowed(&self, writer: &[u8; 32]) -> bool {
        match self {
            Params::Head { owner, .. } | Params::Epoch { owner, .. } => owner == writer,
            Params::Terrain { writers, .. } | Params::Entities { writers, .. } => {
                writers.binary_search(writer).is_ok()
            }
            Params::Manifest { author, .. } => author == writer,
            // Open-write game log: packets carry their own Ed25519 author signature.
            Params::Game { .. } => true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn params_round_trip() {
        let writers = vec![[1u8; 32], [2u8; 32]];
        let samples = vec![
            Params::Head {
                world_id: [3; 32],
                owner: [1; 32],
            },
            Params::Epoch {
                world_id: [4; 32],
                epoch: 7,
                owner: [1; 32],
                config_digest: [5; 32],
            },
            Params::Terrain {
                world_id: [6; 32],
                epoch: 2,
                cx: -1,
                cz: 3,
                page: 3,
                layer: 2,
                owner: [1; 32],
                writers: writers.clone(),
            },
            Params::Entities {
                world_id: [6; 32],
                epoch: 2,
                cx: -2,
                cz: -3,
                page: 9,
                owner: [1; 32],
                writers: writers.clone(),
            },
            Params::Manifest {
                world_id: [7; 32],
                author: [2; 32],
                slot: 5,
            },
            Params::Game {
                world_id: [8; 32],
                epoch: 3,
                owner: [2; 32],
            },
        ];
        for p in samples {
            let bytes = p.encode().unwrap();
            assert_eq!(Params::decode(&bytes).unwrap(), p);
        }
        let mut bad = writers.clone();
        bad.reverse();
        assert!(Params::Terrain {
            world_id: [0; 32],
            epoch: 1,
            cx: 0,
            cz: 0,
            page: 0,
            layer: 0,
            owner: [1; 32],
            writers: bad
        }
        .encode()
        .is_err());
    }
}
