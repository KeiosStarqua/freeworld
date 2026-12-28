# FreeWorld protocol v2 (P02 interface freeze)

Status: Accepted for P02; P03 adds additive sync framing · Owner: P02/P03 · Date: 2026-12-27

Protocol version: **2** · Fixture version: **1** (`freeworld.protocol.v2.profile`, `freeworld.protocol.v2.golden-intents`) · Rules version: `freeworld-rules/v2` · Terrain version: `1`

This is the normative wire and replay contract for v2. P03+ depend on this
document and on `tests/fixtures/v2/`. v1 packets, domain, hashing and ordering
remain unchanged and are never reinterpreted by this protocol. Importing v1
packets must always run the preserved v1 engine (`fixtures/v1-baseline/`); v1
IDs are tagged legacy references and are not valid v2 body IDs.

## Constants and bounds

| Name | Value | Rule |
| --- | --- | --- |
| Signed body cap | 2048 bytes | `MAX_BODY_BYTES`; longer `m` is `TOO_LARGE` before parsing |
| Envelope cap | 4096 bytes | `MAX_PACKET_BYTES` for a serialized `{m,s}` object |
| Route step cap | 64 steps | `MAX_ROUTE_STEPS`; proposed cap for P06 route metadata |
| Sequence max | 4294967295 | `seq` 1..=4294967295 encoded as a decimal string |
| Body ID | 64 lowercase hex | Full SHA-256 of the exact canonical body bytes `m` |
| Author key | 64 lowercase hex | Ed25519 public key bytes |
| Signature | 128 lowercase hex | Ed25519 signature over the exact UTF-8 bytes `m` |
| Realm | 1..=64 chars | lowercase ASCII alphanumeric or `-`, starts/ends alphanumeric |
| IDs in action args | 64 lowercase hex | Full v2 body IDs or author keys where named `Id` |
| Text | NFC, bounded | NFC before signing; character limits per action below |

Every bounded structural limit is checked before signature verification or
gameplay. Individual packet syntax limits apply independently of arrival order.
Transport chunking is separate from valid-state merge semantics.

## Envelope and signed body

A packet envelope is a strict JSON object with no unknown fields:

```json
{"m":"<exact canonical UTF-8 body>","s":"<128 lowercase hex signature>"}
```

`m` must be valid UTF-8 and must equal canonical re-encoding byte-for-byte.
`signature` covers `m` bytes directly (no second serialization or domain prefix
inside the signature input). Any malformed or unauthenticated packet is rejected
at admission and never changes protocol or game state.

The signed body is a fixed-order UTF-8 JSON array with exactly nine elements:

```text
[2, domain, author, seq, prevAuthor, basis, realm, actionTag, args]
```

| Index | Field | Encoding |
| --- | --- | --- |
| 0 | format version | JSON integer `2` |
| 1 | `domain` | string; must equal the profile's derived intent domain |
| 2 | `author` | 64 lowercase hex Ed25519 public key |
| 3 | `seq` | JSON **string**; canonical unsigned decimal without leading zeroes, `"1"`..`"4294967295"` |
| 4 | `prevAuthor` | `null` iff `seq` is 1; otherwise the 64-hex body ID of the author's previous consumed sequence |
| 5 | `basis` | `null` only for a root (`seq` 1 and no parent); otherwise 64-hex durable body ID observed at submission; `basis` conveys ordering only |
| 6 | `realm` | realm ID/name (see grammar); must match the player's current realm at evaluation |
| 7 | `actionTag` | one of the 20 durable action tags below |
| 8 | `args` | typed array whose shape is fixed by `actionTag`; no open-ended objects |

`intent.domain` always derives from the profile; a sender never supplies an
arbitrary domain. `presence`, `moderation` and steward `receipt` signatures use
separate contexts and are not durable intents.

### Canonical JSON rules

- UTF-8, no byte-order mark, no insignificant whitespace inside arrays or
  between tokens; fixed array order.
- Strings use `"` and `\` escaping plus short escapes `\b \f \n \r \t` and
  lowercase `\u00xx` for other controls U+0000..U+001F. Non-ASCII scalar values
  are emitted raw UTF-8 (not `\u` escaped); `/` is not escaped. Unpaired
  surrogates are invalid.
- Allowed text fields are normalized to Unicode NFC before signing. Composed
  and decomposed spellings therefore have the same canonical body; an incoming
  body containing decomposed text differs from canonical re-encoding and is
  rejected as `NON_CANONICAL`.
- Numbers are integer JSON decimals with no leading zeroes, `+`, `-0`,
  fraction or exponent. `seq` is a canonical decimal **string**; action numeric
  fields are JSON integers within their stated signed/unsigned ranges.
- Booleans are `true`/`false`; absent optionals are `null`; no objects appear in
  the signed body.
- `decodeVerified` parses strictly, validates exact field count/arity/types,
  then re-encodes and rejects any byte sequence different from canonical bytes.

## Profile identity and signing contexts

A profile descriptor consists of canonical immutable rules identity, unique
atlas namespace, terrain version, policy, profile type and genesis digest. It
never contains or depends on the final contract key or compiled WASM digest.

| Field | Rule |
| --- | --- |
| `rules_version` | fixed `"freeworld-rules/v2"` |
| `atlas_namespace` | 1..=24 chars `[a-z0-9-]`, starts/ends alphanumeric, unique per release/profile |
| `terrain_version` | `1` (a generator change requires a new namespace/profile ID) |
| `profile_type` | `"open"` (default) or `"stewarded"` (conditional, separate economy) |
| `seed`, `yield_rate`, `grow`, `commons` | policy: u32 seed, yield 1..=4, grow 1..=6, bool commons |

Canonical genesis bytes (SHA-256 => `genesis_digest`, lowercase hex):

```json
["freeworld-genesis",2,"freeworld-rules/v2","<atlas_namespace>",1,"open",7351,1,2,false]
```

Canonical profile bytes (SHA-256 => `profile_id`, lowercase hex):

```json
["freeworld-profile",2,"freeworld-rules/v2","<atlas_namespace>",1,"open",7351,1,2,false,"<genesis_digest>"]
```

Domains derive from the profile ID and format version with separate signed
contexts. Only `intent` is admitted to durable v2 state:

```text
freeworld/v2/intent/<profile_id>
freeworld/v2/presence/<profile_id>
freeworld/v2/moderation/<profile_id>
freeworld/v2/receipt/<profile_id>
```

The deployment/release manifest maps `profileId` to the actual artifacts; it
must not be derived back into the profile ID. P02 records the schema only; P16
generates the actual file after clean builds. Placeholder schema:

```json
{
  "profileId": "<64 lowercase hex>",
  "rulesVersion": "freeworld-rules/v2",
  "profileType": "open",
  "atlasNamespace": "<namespace>",
  "terrainVersion": 1,
  "policy": {"seed": 7351, "yieldRate": 1, "grow": 2, "commons": false},
  "genesisDigest": "<64 hex>",
  "domains": {
    "intent": "freeworld/v2/intent/<profileId>",
    "presence": "freeworld/v2/presence/<profileId>",
    "moderation": "freeworld/v2/moderation/<profileId>",
    "receipt": "freeworld/v2/receipt/<profileId>"
  },
  "artifacts": {
    "contractWasmSha256": "<64 hex from clean build>",
    "browserWasmSha256": "<64 hex from clean build>"
  },
  "fdev": {"version": "<fdev version>", "contractKey": "<fdev-derived atlas key>", "parameters": "<deployment parameter digest>"}
}
```

A rule/action/terrain meaning change requires a new namespace, profile ID,
domain, release manifest and contract ID. Never mutate a deployed rule version
in place.

## Action schemas (v1-equivalent durable set)

`Here` presence is excluded from durable actions; presence lives in a separate
signing context/register and is excluded from both roots. Text fields are NFC
normalized and validated with characters alphanumeric Unicode or the ASCII set
`" ,.'!?-+&()"`; nonempty unless marked optional. `Id` means 64 lowercase hex.
`ItemRef` means 1..64 lowercase `[a-z0-9-]`, starting/ending alphanumeric
(built-in recipe/building name or a v2 design body ID). Numeric args are JSON
integers; ranges below are structural bounds checked by the codec, while game
rules may reject a structurally valid intent with `RULE_DENIED`.

| `actionTag` | `args` exact shape | Bounds / notes | v1 equivalent |
| --- | --- | --- | --- |
| `name` | `[text]` | text <=20 chars, nonempty | `Name(String)` |
| `gather` | `[x,z]` | signed i32 tile coords; game map bounds −72..72 | `Gather(i32,i32)` |
| `craft` | `[item]` | `ItemRef` | `Craft(String)` |
| `build` | `[x,z,kind,label]` | i32 coords; `kind` `ItemRef`; `label` optional text <=64 chars (game validates hall/portal/empty rules) | `Build(i32,i32,String,String)` |
| `remove` | `[x,z]` | i32 coords | `Remove(i32,i32)` |
| `tend` | `[x,z]` | i32 coords | `Tend(i32,i32)` |
| `reap` | `[x,z]` | i32 coords | `Reap(i32,i32)` |
| `home` | `[x,z]` | i32 coords | `Home(i32,i32)` |
| `nation` | `[name]` | text <=24 chars | `Nation(String)` |
| `join` | `[owner]` | `Id` (founder public key) | `Join(String)` |
| `law` | `[closed]` | bool | `Law(bool)` |
| `leave` | `[]` | exact empty array | `Leave` |
| `offer` | `[give,n,want,count,title]` | `give`/`want` `ItemRef`; `n`,`count` u32; `title` optional text <=48 chars | `Offer(String,u32,String,u32,String)` |
| `buy` | `[order]` | `Id` | `Buy(String)` |
| `cancel` | `[order]` | `Id` | `Cancel(String)` |
| `realm` | `[name,seed,yield_rate,grow,commons]` | text <=28; u32 seed; u8 yield,grow (game 1..4,1..6); bool | `Realm(String,u32,u8,u8,bool)` |
| `travel` | `[x,z]` | i32 coords | `Travel(i32,i32)` |
| `return` | `[]` | exact empty array | `Return` |
| `design` | `[name,style,material,amount]` | text <=22; u8 style/amount (game <6,1..24); material 1..32 lowercase `[a-z0-9-]` | `Design(String,u8,String,u8)` |
| `note` | `[x,z,text]` | i32 coords; text <=80 chars | `Note(i32,i32,String)` |

### Routing metadata

The signed routing/ordering metadata is only: `domain` (profile/context),
`author`, `seq`, `prevAuthor`, `basis`, `realm`, `actionTag`. It must never
contain client balances, rewards, elapsed times, client clocks, agent decisions
or ambient randomness. `basis` is ordering only and never proves ownership or
prerequisite satisfaction; the reducer checks prerequisites such as trade
ownership on the current game state.

Proposed P06 routing extension (not accepted in P02 fixture version 1;
future action tags require a new fixture/protocol revision): a spatial intent
carries at most `MAX_ROUTE_STEPS = 64` unit directions in the fixed order
`N,E,S,W,NE,SE,SW,NW`, integer hundredths for reach and eighths for heights,
with validation before any mutation. Anything beyond 64 steps is rejected
before allocation.

## Results, effects and machine codes

Every admitted verified intent receives exactly one deterministic outcome:

```text
Applied(effectIds) | Rejected(code) | Pending(missingIds)
```

- `Applied(effectIds)`: gameplay succeeded and game state changed atomically.
  Each applied action emits one effect ID in protocol v2 (ordinal `0`):
  `effect_id = sha256_hex(["freeworld-effect",2,intent_id,actionTag,0])`
  encoded with canonical JSON. Effects are pointers/diagnostics; the accepted
  game state is the authoritative durable state.
- `Rejected(code)`: chain-valid or structurally invalid link; consumes author
  sequence when chain-valid; game state unchanged; effects empty.
- `Pending(missingIds)`: at least one transitive dependency ID is absent from
  verified admitted records; sorted unique missing IDs; reserves no goods and
  consumes no author sequence slot.

Required replay codes (literal machine codes, separate from localized UI text):

| Code | Meaning |
| --- | --- |
| `SEQ_CONFLICT` | same-author contender loses canonical order (same or older seq); no effect |
| `BAD_PREV` | chain continuity failure: wrong/skipped seq or `prevAuthor` not the consumed author head (including referencing a losing fork) |
| `UNKNOWN_DEP` | structurally invalid dependency cycle/link, or action references an unknown durable object (closed listing, unknown nation/recipe/building/planting/gateway) |
| `BAD_REALM` | intent realm mismatch or unknown realm; no game mutation, slot consumed |
| `RULE_DENIED` | gameplay validation/cost/occupancy/ownership/policy rejection; no game mutation, slot consumed |

Admission errors (never admit packet; no state/root mutation): `TOO_LARGE`,
`BAD_BODY`, `BAD_PROFILE`, `BAD_DOMAIN`, `BAD_AUTHOR`, `BAD_SEQ`,
`BAD_PREV_AUTHOR`, `BAD_BASIS`, `BAD_REALM`, `BAD_ACTION`, `BAD_ARGS`,
`BAD_SIGNATURE`, `NON_CANONICAL`, plus `INTEGRITY_CONFLICT` for one body ID with
unequal canonical bodies, `STALE_PLAN` and `STATE_MISMATCH` for commits.

## Reference replay algorithm (Open)

1. **Authenticate before admitting.** Decode strict envelope/body, check bounds,
   exact fields/arity/ranges, canonical re-encoding and Ed25519 signature
   (`verify_strict`) with the established Ed25519 API. Union verified intents by
   full body ID. Equal canonical messages with alternate valid signatures select
   the lexicographically smallest lowercase signature bytes for forwarding
   deterministically; roots depend on body IDs, not signature choice. One ID
   with different canonical bodies is a fatal `INTEGRITY_CONFLICT`.
2. **Build the dependency DAG** from distinct non-null `basis` and `prevAuthor`
   references. Compute missing dependency closure transitively; missing
   dependents are `Pending(missingIds)` and are excluded from order/game.
   Resolved nodes get depth = 1 + max parent depth, roots depth 1; iterate a
   sorted ready set without recursion ordered by ascending `(depth, ID)`. Cycle
   members and their dependents cannot become ready and are rejected
   `UNKNOWN_DEP` instead of hanging a worker.
3. **Consume author chains in canonical order.** Per author keep last consumed
   `(seq, ID)`. For the next author sequence require exact continuity: expected
   seq and `prevAuthor`; first chain-valid contender in canonical order consumes
   the sequence, including gameplay rejection. Same/older seq gets
   `SEQ_CONFLICT`; wrong seq/prevAuthor including a losing fork link gets
   `BAD_PREV`. `basis` conveys ordering only. Check realm (`BAD_REALM`) and
   prerequisites/action rules (`UNKNOWN_DEP`/`RULE_DENIED`) in the reducer.
4. **Evaluate a pure plan atomically.** Apply validated gameplay to a cloned
   world; on success swap game and emit effect ID(s); on rejection discard the
   clone and record the code. Rejected gameplay consumes only its protocol slot
   and diagnostics. Keep the accepted game root separate from the protocol root,
   which also covers rejected packets, unresolved dependencies and consumed
   sequence heads. Presence is outside both roots.
5. **Late branches re-evaluate.** A late valid contender can change the winning
   branch; replay the canonical order and report outcome/order/game-root
   changes through `Plan`/`CommitReport`. Show the correction; never silently
   re-sign a rejected command. A user-reviewed retry starts from the current
   consumed head with a new sequence and new signed body.

## State roots

Both roots are lowercase SHA-256 hex over canonical JSON (sorted object keys,
minimal string escaping, UTF-8, integer numbers):

- `game_root`: canonical JSON of the v1 game projection state (players, realms,
  designs, history with sorted map keys and set arrays). Equivalent game state
  produces equal root regardless of arrival order.
- `protocol_root`: SHA-256 of

```json
["protocol-root",2,"<profileId>","<game_root>",["<ordered IDs>"],[[ "<id>", <=outcome> ], ...],[[ "<author>", "<seq>", "<headId>" ], ...]]
```

  where records are sorted by ID, heads sorted by author, and outcome is one of
  `["applied",[effectIds]]`, `["rejected","CODE"]`, `["pending",[missingIds]]`
  (missing/effects sorted). Presence is excluded. Equal profile/coverage states
  compare equal roots; differing profile or wrong context cannot compare equal.

## Common APIs (frozen seam for P03+)

Rust modules: `contracts/legacy-world/src/v2/{codec,profile,reference,nfc}.rs`, re-exported through
`contracts/legacy-world/src/v2/mod.rs` (`pub mod v2` in `contracts/legacy-world/src/lib.rs`).

| Common name | Rust API (`contracts/legacy-world/src/v2`) | Behaviour |
| --- | --- | --- |
| `encodeIntent` | `codec::encode_intent(profile, &Intent) -> Result<EncodedIntent, CodecError>` | Normalize/validate typed action, derive/check domain, return canonical body bytes/string and ID; `sign_intent` is the native test helper |
| `decodeVerified` | `codec::decode_verified(profile, &Packet) -> Result<VerifiedIntent, CodecError>` | Bounds, strict parse, canonical re-encode equality, Ed25519 verify |
| `referenceReplay` | `reference::reference_replay(profile, &[Packet]) -> Result<ReplayReport, ReplayError>` | Full slow normative replay from verified union; returns state + admission failures |
| `plan` | `reference::plan(profile, &ProtocolState, &[Packet]) -> Result<Plan, ReplayError>` | Pure candidate next state rooted at current base; admission failures and outcome/order/game changes; late branch re-evaluation |
| `commit` | `reference::commit(&mut ProtocolState, Plan) -> Result<CommitReport, ReplayError>` | Root-checked atomic swap; rejects changed base with `STALE_PLAN` |
| `stateRoots` | `reference::state_roots(profile, &ProtocolState) -> Result<Roots, ReplayError>` | Returns `{game_root, protocol_root}` excluding presence |
| profile helpers | `profile::{Profile, ProfileType, SigningContext}` | `genesis_digest`, `profile_id`, `domain`, `intent_domain` |
| types/errors | `codec::{Packet, Intent, V2Action, CodecError}`, `reference::{Outcome, RejectCode, ProtocolState, ReplayError, AdmissionFailure, Change}` | Simple public types shared by dependents; P03 may add incremental indexes/caches without changing these semantics |

JS test/signing bridge names mirror these as `encodeIntent`, `decodeVerified`,
`referenceReplay`, `plan`, `commit`, `stateRoots` in `tests/v2/codec.mjs` and
`tests/v2/reference.mjs`; production authority remains Rust.

## P03 incremental replay, summaries and deltas (additive, sync format version 1)

This additive seam keeps the P02 packet schema, body codec, replay algorithm and
roots unchanged. Rust modules are `contracts/legacy-world/src/v2/cache.rs`, `contracts/legacy-world/src/v2/index.rs` and
`contracts/legacy-world/src/v2/sync.rs`, re-exported through `contracts/legacy-world/src/v2/mod.rs`.

### Incremental replay and local cache

`ReplayIndex::new(profile, IndexConfig { checkpoint_interval: 128,
max_checkpoints: 8, signature_cache_entries: 4096 })` maintains
`verified[id]`, `children[parent]`, pending transitive `missing[id]`,
`ordered[(depth, id)]`, `order_index`, `actor_heads`, `outcomes`, sorted
per-author/per-tile indexes and a prefix commitment per cached block. The
defaults are configurable by measured memory cost. `ingest(&[Packet]) ->
Result<UpdateReport, ReplayError>` authenticates packets (signature cache keyed
by exact immutable `(domain, m, s)` bytes; never stores a secret), rebuilds the
canonical ordered ID sequence, finds the longest equal prefix with the previous
order, and either reuses a validated checkpoint at/before that prefix or
replays the changed suffix from genesis/earliest valid checkpoint. Pending and
cycle metadata are always rebuilt from the current verified set and the
protocol root is recomputed; changes are emitted by stable ID including order
changes, corrected/removed outcomes and game-root changes. `UpdateReport`
carries `counters` (`cache_hits`, `cache_misses`, `cache_invalidations`,
`cache_evictions`, `signature_cache_hits/misses/corrupt`, `full_reducer_calls`,
`incremental_updates`, `suffix_records_replayed`, `common_prefix`,
`last_replayed_from`), plus `common_prefix`, `used_checkpoint_length`,
`replayed_records` and `cache_hit`.

Checkpoints are created every `checkpoint_interval` consumed ordered records
(default 128) and capped at `max_checkpoints` (default 8, evicting the oldest
projection only, never log packets). A checkpoint stores format version 1,
`profile_id`, intent `domain`, `reducer_version` (`freeworld-rules/v2`),
`length`, `prefix_digest` over `["freeworld-prefix",1,profile_id,ordered_ids]`,
ordered IDs/depths, game clone, heads, ordered-prefix outcomes and a canonical
JSON checksum. Validation requires exact profile/domain/reducer/length/prefix
digest and checksum match; stale, tampered or corrupt checkpoints are discarded
with an invalidation counter and replay falls back to verified packets from an
earlier valid checkpoint or full replay. A checkpoint never removes or prunes
the underlying open packet log, and a change to unresolved records alone still
changes the durable root. The slow `reference_replay`/`state_roots` remain the
oracle.

### Durable root, summaries and deltas

Sync framing is fixed big-endian binary, sync format version `1`, for both
profiles. All digest inputs and sizes are exact:

- `packet_digest(packet) = SHA-256("freeworld-packet-digest/v2\\0" ||
  u32_be(len(m)) || m || u32_be(len(s)) || s)`. Normalization keeps one packet
  per body ID (`content_id(m)`), selecting the lexicographically smallest `s`,
  sorted by ID; duplicates never grow the set.
- `durable_root = hex(SHA-256("freeworld-durable-root/v2\\0" ||
  raw_profile_id_32 || u32_be(count) || for each sorted (id, packet_digest):
  ascii_id_64 || packet_digest_32))`. It covers every durable packet including
  pending, rejected and unresolved records.
- Buckets: `bucket = first_byte(id) >> 2` (first six digest bits, 0..63).
  `bucket_digest = SHA-256("freeworld-bucket/v2\\0" || raw_profile_id_32 ||
  u8(bucket) || u32_be(count) || sorted pairs ascii_id_64 ||
  packet_digest_32)`.

Summary frame (`<= MAX_SUMMARY_BYTES = 3072` bytes): header = `u8(version=1) ||
raw_profile_id_32 || u8(mode) || root_32`. Mode 1 (fingerprint list) payload =
`u32_be(count) || count * 16-byte packet fingerprint` (first 16 bytes of
`packet_digest`, sorted). Mode 2 (bucket commitments) payload =
`u8(nonempty_bucket_count <= 64) || for each ascending bucket: u8(bucket) ||
u32_be(count > 0) || 32-byte bucket_digest`. Encoders compute both and select
fingerprint mode only when strictly smaller; for 2,000 records bucket mode is
2,435 bytes (gate 3,072). Decoding rejects truncation, trailing bytes, unknown
version/mode, nonascending buckets/fingerprints, count 0 buckets and oversize.

`compute_delta(profile, local_packets, peer_summary)` returns an empty byte
slice when `durable_root` matches (identical summary never returns a
state-sized payload), a full catch-up delta when the summary is empty, has an
empty body or is unknown/malformed/wrong-profile, otherwise only local packets
absent from a fingerprint summary or all local members of differing/missing
buckets in bucket mode. Delta frame with zero selected packets is zero bytes;
otherwise header = `u8(version=1) || raw_profile_id_32 || u8(mode) ||
u32_be(count)` with mode `1=full`, `2=fingerprint-diff`, `3=bucket-diff`,
followed by `u32_be(len(m)) || m || u32_be(len(s)) || s` per sorted normalized
packet. Bounds: `MAX_DELTA_BYTES = 64 MiB`, `MAX_DELTA_PACKETS = 1,000,000`,
body `<= 2048` bytes, signature `<= 128` bytes. `delta_packets(profile, bytes)`
validates frame version/mode/lengths/profile and returns `[]` for zero bytes.
Summaries/deltas are never validity proofs; the receiver authenticates every
packet before admission.

Merge/update semantics are set union normalized as above: identity with empty
both sides, commutative, associative and idempotent. `SyncUpdate::{Full, Delta,
StateAndDelta}` and `apply_sync_update` group equivalently; an empty peer
converges completely and an equal peer is a no-op with a zero-byte delta.
Pending/rejected packets are never evicted and no arrival-order or prefix-based
pruning occurs.

### Stateless deterministic contract representation

`encode_contract_state(profile, packets)` = `u8(version=1) ||
raw_profile_id_32 || u32_be(count) || length-prefixed normalized packets` (same
packet framing as delta, deterministic sorted order, includes pending/rejected
and chosen signatures, no secrets). `decode_contract_state` checks bounds,
version, profile and trailing bytes. The stateless contract seam is:
`contract_summarize_state(profile, state_bytes)`,
`contract_get_state_delta(profile, state_bytes, summary_bytes)` and
`contract_apply_update(profile, state_bytes, &[SyncUpdate])`. A Freenet contract
call decodes its state argument per call and never depends on a previous
process's memory cache. `contracts/legacy-world/src/contract.rs` v1 behavior/ABI remains unchanged
by P03; wiring v2 into the contract requires P00 integration and a permitted
build (BLOCKED in this environment).

JS mirror and vectors: `tests/convergence/{index,sync}.mjs`,
`tests/convergence/convergence.test.mjs` and
`tests/fixtures/v2/p03-sync-vectors.json` (pinned framing bytes for
`make-sync-vectors.mjs`). Node/JS verification is test scaffolding only; Rust
native/WASM tests and builds remain required before release.

## Preserved v1 and migration boundary

- `contracts/legacy-world/src/lib.rs` adds only `pub mod v2;`; v1 `Packet::decode`, `Log::append`,
  `Log::view`, `profile::parse`, domain, 32-hex IDs, ordering and game rules are
  unchanged. `contracts/legacy-world/src/game.rs` only adds `Clone` derives so the v2 reference
  reducer can apply atomically on a cloned v1 game; no v1 semantics changed.
- v1 packets and v1 saves never enter v2 replay. Any v1 packet import runs the
  preserved v1 engine (P09) and may write only the new v2 namespace with user
  consent (decisions 0007/0008).
- Presence never influences either v2 root; v1 presence stays in the v1 fixture.

## Golden vectors and fixture version 1

Fixtures live under `tests/fixtures/v2/`:

- `profile.json`: profile descriptor -> `profile_id`
  `4059e75516776d6ca90516ae3ec371a9816cc1cfcc0cd2b6d1b892b687a650b3`,
  `genesis_digest`
  `e1c9efb2988ebe7395cd4043f4fd28b8d1302049e6c33aa05d4dd2c0f64da9db`,
  intent domain
  `freeworld/v2/intent/4059e75516776d6ca90516ae3ec371a9816cc1cfcc0cd2b6d1b892b687a650b3`,
  all four context domains and constants.
- `golden-intents.json`: 21 byte-exact signed vectors (all 20 durable action
  schemas + a seq2 non-root vector), synthetic label-derived test-only Ed25519
  identity (no private key stored), plus the decomposed `Cafe\u0301` -> `Café`
  normalization vector ID `f2a32b589e0040b9bcd1d6ee64a2d249438f6b04b2209ae6ee9812fbcd15b8db`.
- Reproduce with `node tests/v2/make-fixtures.mjs`.

P02 verification scope: vectors and replay fixtures were verified on the Node
JS signing bridge (`node --test tests/v2/protocol.test.mjs`). Rust native tests
are checked in (`contracts/legacy-world/src/v2/tests.rs`) for the same fixture values, but local
Cargo/rustc compilation and WASM rebuilds were prohibited/unavailable in this
environment and remain **BLOCKED** for P02; no shipped WASM/artifact was edited
to fake a pass. P16 must rebuild and run both Rust feature builds and WASM
vectors before any release gate.
