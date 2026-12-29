# How FreeWorld works

## Repository architecture

The codebase is a protocol-first polyglot monorepo (`docs/architecture/monorepo.md`, ADR 0011). World Storage Protocol v1 (`docs/architecture/world-storage.md`, ADR 0012) is the default browser world path: deterministic `crates/worldgen` generation streams 32×32 chunks from a world seed, canonical shard records/merge live in `crates/world-protocol`, six Freenet contracts live in `contracts/world-storage` (head, epoch, terrain, entities, manifest, and the ported game action log in `game`), and `packages/world-storage` + `renderer-three/src/streamRenderer.ts` provide the client/cache/sync and rendering. The browser runtime uses one fixed shared default open WSv1 world for every traveler (fixed worldId/seed/owner constants via `resolveWorld`/`defaultWorld`; identity only signs actions), runs the ported rules via `world-storage-engine.wasm`, and uses the `world-storage-game` open signed game log domain/key; the world stays multi-universe via worlds/realms and portals, and per-identity private-world derivation (`deriveWorldForIdentity`) is kept behind `IDENTITY_WORLDS_ENABLED = false` for a later publisher decision. The legacy v1 atlas below remains reachable only through the explicit `Legacy v1 atlas (unmaintained)` fallback in the start chooser/Worlds panel and can no longer be assumed to receive new work. `apps/web` is the playable client; `packages/*` are reusable browser packages (protocol-types, freenet-client, world-client, renderer-three, motion, identity, chat-client, safety, encounters, ui, game-runtime, wasm-bindings, world-storage); `contracts/world`, `contracts/world-chat`, `contracts/identity-vault*` and `contracts/world-storage` are independent Cargo workspace contracts; `crates/` holds the World Storage v1 crates (`world-types`, `world-spatial`, `world-protocol`, `worldgen`, `world-game`); `protocols/` holds normative specifications; `content/` is plain data; `verification/` holds historical evidence/reports; `artifacts/` holds generated WASM/web/manifests (release archives go to gitignored `artifacts/release/`); `tests/` holds tests and the immutable v1 rollback fixture at `tests/fixtures/legacy/v1/`. The browser talks to Rust only through WASM artifacts, and neither contract imports the other.

The streamed renderer keeps template geometry shared across chunk loads. Each chunk owns its ground cover, which samples the terrain triangles and ignores pointer hits. Clicking a canopy selects the tree’s origin tile. Sky and ocean shading are cosmetic, and reduced motion freezes the waves.

## One shared rules engine

The signed web container serves HTML, CSS and a JavaScript bundle with embedded WebAssembly. The browser sends GET, SUBSCRIBE and UPDATE through @freenetorg/freenet-stdlib. A GET supplies the full contract key including the code hash needed for UPDATE. The browser uses a separate Rust WASM build of the same projection code. It verifies received packets and replays them locally before rendering them. Local solo play uses that module without a socket.

The baseline atlas ID in artifacts/keys/key is derived by fdev from the shipped contract and the literal bytes of artifacts/genesis/atlas. One atlas is one Freenet contract so an exchange can update both inventories and close the listing in one projection. Its realms have separate geography, claims and markets. An atlas is the unit of replication. Portals never cross trust domains. The browser creates the underlying 145 × 145 tile field from a seed. Only edits and signed actions travel over the network. The renderer batches repeated scenery and adds details near the player.

## Signed action set

Each packet holds an exact JSON message string and a lowercase Ed25519 signature. The signed tuple contains the atlas domain, public player key, realm, parent ID and typed command. The ID is the first 16 bytes of SHA-256 over the exact message bytes. Profiles are validated and packet messages are limited to 768 bytes. The rules use integer coordinates and sorted collections. A client cannot upload a replacement bag of items.

1. Check the atlas, bounds, encoding and signature. Verify untrusted incoming packets even if a peer supplies a complete snapshot.
2. Merge by ID using set union, with a deterministic signature tie break. Each move links to the last action known when it was made. Traverse from root in breadth-first layers. Within each layer sort by ID. Orphans wait for their parent.
3. Recompute resource ownership, town policy, inventories and orders. A well-signed action can fail a game rule. Keep such an action in the history set for convergence, record its reason and give it no gameplay effects. The Journal shows conflicts. A new peer can deliver an earlier competing move, so prior outcomes remain provisional.
4. Store the signed log with a digest of the resulting view. Validation recomputes the digest. Synchronization summaries use 16-byte packet fingerprints. Deltas contain only unknown packets, with zero bytes for identical states.
5. Signed presence is a v1 `Here` packet (13-digit timestamp parent) sent by the heartbeat into the shared game log; the contract keeps the latest sample per public key in a separate register. Its timestamp is never used by the game economy. The client smooths remote movement, lists same-realm travelers in Map and Pack, draws named markers on the world map, shows bounded nameplates over visible travelers' heads, and hides stale avatars after 15 seconds. A delayed sample, clock skew or a disconnected node can make players appear late or disappear. Movement and camera updates remain local.

## What the rules enforce

- A tile yields a specific generated resource once. An axe and pick change yield. Seeds permit repeatable production in player-owned groves and fields. Growth counts explicit care actions without relying on a peer's wall clock.
- Crafting checks the full bill before spending. Construction consumes the correct item or bill and checks occupancy, terrain and territorial policy. Halls cannot overlap their claims or be demolished. Other structures can be dismantled only by their owners, without a refund.
- A market offer reserves the seller's goods immediately. Accepting a valid offer pays both parties and removes the order. A cancellation can only refund the owner of an open listing. In a race only the first eligible buyer in canonical order receives the goods.
- Custom recipes spend 1–24 units of a supported material. The resulting item has a unique event ID and one of six fixed renderers. Recipes, notes, nation names and quest titles are data with server-side validation. Text is also escaped for display.
- The machine storing a profile controls that identity. Traveler files wrap the signing key using Web Crypto with PBKDF2-SHA-256, 600,000 iterations, a random 16-byte salt, AES-256-GCM and a fresh 12-byte IV. The browser uses a local key and encrypted traveler file instead of a Freenet identity delegate. Only load your private traveler in a client you trust. The code controlling a page has access to its active key.

## Pilot limits

This is a cooperative playable alpha. Do not use the inventory for cash, wagering or scarce assets with external value. Signatures establish key control. Display names need not be unique. Players can create many keys and many high-yield worlds. Backdated branches and deliberate ordering can influence disputed claims. No moderation service, global consensus or finality is provided. The game checks reach in the client. A modified client can gather at a distance, move through objects or automate care actions. Characters can also walk through scenery in the standard client. The journal provides accountability, with no anti-bot guarantee.

The journal is append-only. It retains rejected actions and the last presence packet per identity. Each update replays the log. The work and storage grow with world history, including content from strangers. The browser additionally performs periodic full GET reconciliation. Large networks, capacity limits, packet floods, mobile GPU compatibility and hostile traffic have not been qualified. Small groups should use separate atlas IDs, retain map backups and test recovery. In-game import has an 8 MB file limit. The format has no checkpoint compaction. A public-scale release needs measured resource budgets, a verified checkpoint and pruning design, admission controls, moderation and a migration policy for existing worlds.

## Versioned v2 protocol (P02 interface freeze)

`contracts/world/src/v2/` adds a new protocol without reinterpreting v1 packets. A v2 profile
is identified by `profileId`, derived from canonical immutable rules, a unique
atlas namespace, terrain version, policy, profile type and genesis digest; it
does not depend on the final contract key or compiled WASM digest. The signing
domain derives from `profileId`, format version and separate contexts (`intent`,
`presence`, `moderation`, `receipt`). The deployment manifest maps `profileId`
to actual WASM digests, parameters and the `fdev` key.

A durable v2 intent signs a fixed-order UTF-8 JSON array
`[2, domain, author, seq, prevAuthor, basis, realm, actionTag, args]`, capped
at 2,048 bytes, with canonical lowercase hex IDs, canonical decimal-string
sequences, bounded integer fields, null absences and NFC-normalized allowed
text. `decode_verified` rejects any byte sequence that differs from canonical
re-encoding, malformed shapes, wrong contexts and bad signatures before
admission.

The reference reducer authenticates and unions packets by full SHA-256 body ID
(deterministic bytewise tie-break for alternate valid signatures on equal
bodies), orders resolved records by ascending dependency `(depth, ID)`, enforces
per-author sequence/prevAuthor continuity, defers missing dependencies as
`Pending` without effects, consumes an author slot even on gameplay rejection,
and applies accepted gameplay atomically on a cloned v1 game. Open outcomes are
`Applied(effectIds)`, `Rejected(code)` or `Pending(missingIds)` with literal
codes `SEQ_CONFLICT`, `BAD_PREV`, `UNKNOWN_DEP`, `BAD_REALM`, `RULE_DENIED`.
Late valid branches re-evaluate canonical order and report corrections; corrected
commands are never silently re-signed.

`stateRoots` separates the accepted game root from the protocol root (ordered
IDs, outcomes, consumed heads and unresolved dependencies). Presence signing and
storage are outside both roots. v1 parser, domain, 32-hex IDs, ordering and game
rules remain unchanged; `contracts/world/src/game.rs` only gained `Clone` derives for atomic
v2 plans. Full wire/schema/API/root specification: `protocols/world/v2/specification.md`; golden
vectors: `tests/fixtures/v2/`. P02 verified the JS signing bridge and reference
mirror under Node; Rust/WASM compilation remains BLOCKED until tooling is
available, and no v2 WASM artifact or release manifest has been produced.

## Incremental replay, summaries and deltas (P03)

`contracts/world/src/v2/index.rs` wraps the reference state with a materialized dependency
index (verified records, children, transitive missing dependencies, canonical
`(depth, id)` order, author heads, outcomes, per-author/per-tile indexes and
prefix commitments). `ReplayIndex::ingest` authenticates new packets through a
signature cache keyed by exact immutable `(domain, m, s)` bytes, compares the
new canonical order with the previous order, and reuses the latest validated
checkpoint at or before the common prefix (default every 128 ordered records,
max 8 projections). Checkpoints bind profile/domain/reducer version, exact
prefix digest, game/head/outcome prefix and checksum; stale, corrupt or
reordered prefixes drop affected checkpoints, count the invalidation and fall
back to verified replay. Pending/cycle metadata and the protocol root are
rebuilt; unresolved records still change the durable root. Checkpoint eviction
only drops projections, never open-log packets or tombstones, and caches hold no
signing secret. A tail extension replays only the new suffix and does not invoke
a full reducer; the slow reference reducer remains the correctness oracle.

`contracts/world/src/v2/sync.rs` defines fixed binary sync format version 1. Durable IDs are
partitioned into 64 disjoint buckets by the first six digest bits; each
nonempty bucket commits to sorted `(id, packet_digest)` pairs, count and bucket
number. Summaries are <=3072 bytes: tiny states use a sorted 16-byte packet
fingerprint list when smaller, larger states use bucket commitments; header
includes format version, raw profile ID, mode and durable root. Equal durable
roots emit a zero-byte delta; empty/unknown summaries request full catch-up;
fingerprint summaries send only absent local packets; bucket summaries send all
local members of differing or missing buckets. Pending and rejected packets are
durable and included. Deltas never carry validity authority: the receiver
authenticates each packet before admission. Packet-set merge is normalized
union (lexicographically smallest signature per ID) and satisfies identity,
commutativity, associativity and idempotence; `Full`, `Delta` and
`StateAndDelta` updates group equivalently. The deterministic contract state
encoding plus stateless `contract_summarize_state`/`contract_get_state_delta`/
`contract_apply_update` functions let a contract call decode state per
invocation without process memory caches. P03 does not change v1
`contracts/world/src/contract.rs`; wiring v2 into the contract requires a permitted build.
JS mirrors and framing vectors (`tests/convergence/`, `tests/fixtures/v2/
p03-sync-vectors.json`) are verification scaffolding; Rust/WASM builds remain
required before release.

## Client modules and v2 extensions (P04–P16)

P04 owns browser synchronization in `packages/world-client/src/sync/` and the store/network integration:
durable saves in the new `freeworld-v2-*` namespace, explicit legacy v1 opt-in,
verified admissions before durable/local mutation (v1/v2 envelope/domain/bounds/
canonical/Ed25519 checks), outbox state machine with observer/quarantine, reconnect
backoff and reconciliation, separate presence channel with local-only fallback,
map-export whitelist and preview/confirm import. `contracts/world/src/presence.rs` is a standalone
presence rule module wired into `contracts/world/src/lib.rs`; production network presence and the
separate presence contract remain unimplemented/seam-only.

P06–P11 add `contracts/world/src/v2/{motion,governance,economy,encounter,progression,snapshot}.rs`
and JS/client mirrors. P16 wired these modules and re-exports into `contracts/world/src/v2/mod.rs`
(with the additive P11 `EconomyState::refund_community` helper), but **none of the
Rust v2 modules have been compiled or run in this environment**: local cargo/rustc/
justrust is prohibited/unavailable, `artifacts/wasm/*.wasm` remain the preserved v1 baseline
binaries, and `protocols/world/v2/specification.md` fixture version 1 is unchanged. Proposed action
extensions (spatial routes, v2 economy/moderation/encounter/progression records) need
a reviewed protocol/fixture revision, new namespace/profile ID and contract identity
before wire use. JS mirrors are verification scaffolding, not Rust authority.

P12 adds rendering quality/accessibility helpers (`packages/renderer-three/src/render/`), P13 integrates
start chooser/profile disclosure, isolated Reed demo, staged restore, local safety/
moderation visibility and preview-only UI panels for P08/P10/P11 (`packages/ui/src/`).
Browser Playwright/WebGL/WebCrypto runtime and physical-device checks
remain UNTESTED; the client remains desktop WebGL 2 targeted.

P14 adds a private multi-node lab (`scripts/lab/`, `tests/lab/`, `verification/reports/perf/`);
measured FW-042..FW-044 used the preserved v1 contract on one host (3 peers, 8
synthetic actors) and do not establish WAN/public capacity. P15 security review
(agent-only; external FW-048 UNTESTED) found 16 issues; remediation fixed
P15-01..07/12. P16 rebuilt the JS bundle, generated `artifacts/manifests/release-manifest.json`/
`SHA256SUMS`, applied integration wiring and produced runbooks/gates (`scripts/release/`,
`docs/runbooks/`, `verification/reports/release/`). Release remains **NO-GO** for all tiers/profiles:
P15-08 (Rust v2/WASM unbuilt), P15-10 (no admission/capacity envelope), missing browser/
live-node/WAN/external-review evidence, and Stewarded/P05 unsupported. See
`verification/reports/release/DECISION.md` and `KNOWN-LIMITATIONS.md`.

## Deployed runtime truth (verified 2026-12-29)

This records what the published site actually serves; do not answer from client storage names or source layout alone.

- Published website `8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR`, atlas `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3` (legacy v1 contract still published as the unmaintained fallback), World chat `GRuuYTS3vZ3azge2v6EA6MZsXnu7ghykMpWHXYwG1Mjt`. The outer URL returns a gateway page embedding `?__sandbox=1`; the sandbox page loads `./world.js`.
- Verified from the live node (port 7509, 2026-12-29 after the shared-presence Here-packet deploy): served sandbox page `200` (23,374 bytes) with `src="./world.js"`; served `world.js` sha256 `d07e213fa77e445d645e9b3f9b9e35b451e1f2e7eef2895e1c87cfdd01e8afb5`, byte-identical to `artifacts/web/world.js` (`3,952,773` bytes). The bundle defaults every traveler to one shared open World Storage v1 world (`worldId` `9bce1b77a739275f0635d5f7da7221dc911adb1ac56f7e8aa45d9d87cf0a60af`, seed `d56b7daf01ec5e1b588878362a2cc47c`, game contract domain `freeworld/v1/ws1-9bce1b77a739275f-e1`, key `9b9Sq3qCbwr5DWDkpaKDgrM8wojCVbHJSTPYa4CcKhka`), with `world-storage-engine.wasm` sha256 `280f5ab5e16dadc3783090a66e8a0bb610b2c51c09b3df1b47eb9f43d497bf21`, `world-storage-game.wasm` sha256 `67df69a744b59e0f6a7ca7afe5241846631c97c6be4f5fcfa1c9b04e767596eb`, `worldgen.wasm` baked, and legacy v1 only behind the explicit unmaintained fallback button. The shared seed keeps the origin spawn tile `(0,0)` on dry grassy forest with trees and nearby coastline; the session heartbeat now publishes signed v1 `Here` presence packets into the shared game log so other browsers see travelers, while out-of-range positions are skipped.
- The browser never uses IndexedDB: session/outbox state and the chunk cache are per-session memory. Durable state is owned by Freenet contracts over the node WebSocket API: traveler identity in `identity-vault`, World chat in `worldchat`, and a WSv1 session uses its fixed shared default `world-storage-game` contract (created on demand for the default world/epoch) through the local node (best-effort; fallback is the legacy v1 atlas contract `4JHz...`). Local/solo pages without a node are in-memory only; traveler and map export files are the backup.
- Live multi-node WSv1 game/terrain contract verification and shared chunk patch sync are still pending; the v2 Rust modules (`contracts/world/src/v2/*`, `contracts/world/src/presence.rs`) remain uncompiled and are not deployed.
- To check the deployed version: fetch the sandbox page and `world.js`, compare its sha256 with `artifacts/web/world.js`, and inspect the baked constants. Never infer the live protocol from the `freeworld-v2-*` namespace, the new UI, or separate `identity-vault`/`worldchat` contracts.

## Chat (ephemeral) and the World channel

Chat is a channel beside durable events and presence, in `packages/chat-client/src/`. It is not game state: never given to the rules engine/WASM, the outbox, replay, roots, saves or map exports. Each line is a signed fixed-order JSON body `[1, context, author, seq, name, text]` (Ed25519, own signing context `freeworld/chat/<room>`), at most 200 characters, NFC, no control characters. Receivers verify context, bounds, canonical form and signature before display, drop replays (`seq` not above the author's last), flood (8 per 10 s per author, room history exempt) and blocked authors, and hide muted ones at read time. Senders throttle (1 s gap, 5 per 10 s). History is the last 100 lines in memory and cleared when the session closes; all text is written with `textContent`. The transport is injected (`publish/subscribe/close`, optional `canPublish/status/onStatus`).

**Design note: World channel.** The public room is a separate Freenet contract in `contracts/world-chat/` (standalone crate; own key, params, genesis and artifacts under `artifacts/{wasm,genesis,keys}/worldchat.*`; the game contract, `artifacts/keys/key`, `artifacts/genesis/genesis.json` and `artifacts/wasm/contract.wasm` are untouched). Studied pattern (Freecord, River): the room state is a bounded, signed, sorted list of recent messages; every message carries its own author signature so any node can validate it; merge is a set union followed by newest-N truncation; sender-claimed times only order messages; moderation lives in clients.
- *State*: `{"events":[{m,s},...]}` with at most 200 packets, strictly sorted by `(seq, author)`, one message per `(author, seq)`. `m`/`s` are exactly the browser chat envelope, so the contract and `packages/chat-client/src/message.js` verify the same bytes. Parameters are the context string `freeworld/chat/world`; `artifacts/keys/worldchat.id` is the instance id baked into the bundle as `FW_CHAT_KEY`.
- *validate_state*: every packet passes shape/bounds (text <= 200 chars, name <= 20, no control chars, body <= 1280 bytes), canonical re-serialisation, absolute `seq` range (2023-11 to 2100) and Ed25519 signature; installed state must be sorted, unique and byte-canonical.
- *update_state*: merge is commutative, idempotent and associative (union, sort, keep newest 200); checked with `fdev verify-merge` on the real WASM. Peer state merges only need intrinsic validity so peers converge. **Deltas** (client posts, max 8 packets) also pass admission control: `seq` may not exceed the newest seq in state by more than 5 minutes (the only guard against a runaway sender clock, since there is no authoritative clock) and an author may not exceed 5 messages per 10 s. A bad packet rejects the whole delta.
- *summarize/get_delta*: summary is the list of 8-byte SHA-256 prefixes of `m`; delta is the bare array of packets not in the summary.
- *Client*: `WorldChatTransport` (`packages/chat-client/src/world.js`) reuses `openTransport` from `packages/freenet-client/src/network.js` and the generation-fenced `DurableTransportClient` (GET -> subscribe -> gap GET, duplicate suppression via an injected id function) with jittered reconnect backoff. Publishing is `UPDATE` with a delta; room history arrives flagged `history` (no flood guard, no unread). There is no offline queue: while not connected `send` fails fast with `OFFLINE` and the text stays in the input. The chat panel has a **World** and a **This device** tab; shared sessions default to World, solo sessions show a connect-to-a-node state. Own lines are recognised from room history, so reloads keep the conversation.
- *Limits*: chat content in a public room is world-readable and cannot be deleted (only evicted by newer messages). Because the room has no clock authority and anyone with a key can post, throwaway keys can crowd the 200-line ring (clients can mute/block per key); admission control bounds clock drift and burst rate per key, not Sybil volume. Names are sender-claimed and shown with a key-prefix suffix. Cross-machine replication relies on the node's normal contract sync and was only exercised on one local node.

## Extending the source

Start with the Action enum and Game::apply in contracts/world/src/game.rs. Ensure a rejected action has no side effects. Avoid dependence on device time, random values, network arrival order or unsorted collections. Add a test with concurrent operations and one with reordered duplicates. For new resources, update the integer generator, visual model and UI labels together. Treat a change to the generator as a new game domain. Run the tests and fdev's merge checker before distributing a new release.

