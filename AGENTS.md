# DOX framework

- DOX is highly performant AGENTS.md hierarchy installed here
- Agent must follow DOX instructions across any edits

## Core Contract

- AGENTS.md files are binding work contracts for their subtrees
- Work products, source materials, instructions, records, assets, and durable docs must stay understandable from the nearest applicable AGENTS.md plus every parent AGENTS.md above it

## Read Before Editing

1. Read the root AGENTS.md
2. Identify every file or folder you expect to touch
3. Walk from the repository root to each target path
4. Read every AGENTS.md found along each route
5. If a parent AGENTS.md lists a child AGENTS.md whose scope contains the path, read that child and continue from there
6. Use the nearest AGENTS.md as the local contract and parent docs for repo-wide rules
7. If docs conflict, the closer doc controls local work details, but no child doc may weaken DOX

Do not rely on memory. Re-read the applicable DOX chain in the current session before editing.

## Update After Editing

Every meaningful change requires a DOX pass before the task is done.

Update the closest owning AGENTS.md when a change affects:

- purpose, scope, ownership, or responsibilities
- durable structure, contracts, workflows, or operating rules
- required inputs, outputs, permissions, constraints, side effects, or artifacts
- user preferences about behavior, communication, process, organization, or quality
- AGENTS.md creation, deletion, move, rename, or index contents

Update parent docs when parent-level structure, ownership, workflow, or child index changes. Update child docs when parent changes alter local rules. Remove stale or contradictory text immediately. Small edits that do not change behavior or contracts may leave docs unchanged, but the DOX pass still must happen.

## Hierarchy

- Root AGENTS.md is the DOX rail: project-wide instructions, global preferences, durable workflow rules, and the top-level Child DOX Index
- Child AGENTS.md files own domain-specific instructions and their own Child DOX Index
- Each parent explains what its direct children cover and what stays owned by the parent
- The closer a doc is to the work, the more specific and practical it must be

## Child Doc Shape

- Create a child AGENTS.md when a folder becomes a durable boundary with its own purpose, rules, responsibilities, workflow, materials, or quality standards
- Work Guidance must reflect the current standards of the project or user instructions; if there are no specific standards or instructions yet, leave it empty
- Verification must reflect an existing check; if no verification framework exists yet, leave it empty and update it when one exists

Default section order:
- Purpose
- Ownership
- Local Contracts
- Work Guidance
- Verification
- Child DOX Index

## Style

- Keep docs concise, current, and operational
- Document stable contracts, not diary entries
- Put broad rules in parent docs and concrete details in child docs
- Prefer direct bullets with explicit names
- Do not duplicate rules across many files unless each scope needs a local version
- Delete stale notes instead of explaining history
- Trim obvious statements, repeated rules, misplaced detail, and warnings for risks that no longer exist

## Closeout

1. Re-check changed paths against the DOX chain
2. Update nearest owning docs and any affected parents or children
3. Refresh every affected Child DOX Index
4. Remove stale or contradictory text
5. Run existing verification when relevant
6. Report any docs intentionally left unchanged and why

## User Preferences

### Primary focus: develop FreeWorld

- The agent's main job on this repo is to actively develop the FreeWorld game — build new gameplay, fix bugs, polish the browser experience, and keep the Rust rules, WASM builds, and Freenet integration working together.
- Every task should move the playable game forward; do not stop at documentation, analysis, or scaffolding when implementation is asked for.
- Keep the game playable in solo mode (`artifacts/web/FreeWorld.html` / `npm start`) and consistent across the browser and Freenet contract paths after every change.
- Read `README.md`, `docs/architecture/overview.md`, and `verification/README.md` before changing gameplay or trust rules; the determinism and projection rules in `docs/architecture/overview.md` are non-negotiable.
- Keep docs current: update `README.md`, `docs/architecture/overview.md`, `verification/README.md` and the owning AGENTS.md when behavior, commands, or contracts change.

### Auto deploy (Keios, 2026-12-29)

- Agents must auto deploy to Freenet for Keios. Standing approval: when a feature or fix is finished and verified, the agent deploys it to the Freenet network node without asking, and does it promptly. This includes network publication (`FW_PORT=7509 bash scripts/freenet/publish.sh --network`) and publishing/verifying the world-chat contract when `artifacts/wasm/worldchat.wasm` / `artifacts/keys/worldchat.id` exist.
- Deploy only after build and tests pass; rebuild artifacts and regenerate `SHA256SUMS`/`artifacts/manifests/release-manifest.json` (`manifest.ts` then `update-checksums.sh`, `verify-release.sh` must pass) so `publish.sh` integrity checks succeed. The P16 tier gate (`gate-all.sh`) is evidence inventory, not a deploy blocker, now that Keios has authorized deployment. If the node is unreachable or a build/verify/publish step fails, stop and report instead of forcing it.
- Commit and push first (atomic commits), then deploy, then report the printed website/atlas/world-chat identifiers and what was verified live. Update README/`verification/README.md` with the published identifiers.
- This overrides the "explicit approval" wording in `scripts/AGENTS.md` and `README.md` for Keios's sessions; keep throwaway-identity testing before any first-time publication of a new contract.

### Deployed runtime facts — verify, don't guess (2026-12-31)

- As of 2027-01-01 (after the epoch-4 survival/combat deploy, website version `1798741987`) the published website (`8bfSiLB3am2ubgsW6Xj4EYnuFo2QUmpUsimaNqda4ovR`) serves the shared WSv1 epoch-4 world (`worldId` `9bce1b77…`, domain `freeworld/v1/ws1-9bce1b77a739275f-e4`, game key `BFc75d61o7CGPLqsdvPbxRtg6wRyiGrkccFzs3Gbkxaw`) plus the legacy v1 atlas fallback `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`; served `world.js` matched `artifacts/web/world.js` (sha256 `4b92347376ca45b2198fc156a14672a15ce9c6d63b165a510f7da03942a8ca88`, 9,607,869 bytes) with `world-presence.wasm`, the complete Strata Surface model set, `Respawn`, the epoch-4 survival/combat rules (`bandage`/`hide`/`water`, signed reach, gear combat, per-site reward limit) and the experimental solo `strata-terrace-1` artifacts (`worldgen-terrace.wasm`/`world-storage-engine-terrace.wasm`) baked. Epoch-1/2/3 shared state remains read-only fallback. Shared WSv1 presence is fed every 250 ms via `presenceUpdate` (2 Hz moving / 6 s idle; heartbeat stays 1800 ms) and subscriptions baseline GET before subscribing. The default shared world skips shard probes (synthetic owner has no signing key) so the storage-unavailable toast no longer fires on normal play. Original remains the default style; Strata Surface is opt-in; the terraced test world is solo-only and never joins shared storage/presence. See `docs/architecture/overview.md` "Deployed runtime truth", ADR 0014/0015/0016/0017 and `verification/README.md`.
- No browser IndexedDB anywhere: session/outbox state and the chunk cache are per-session memory; durable state lives in Freenet contracts over the node WebSocket API (`identity-vault` for identity, `world-storage-game` epoch 3 / v1 atlas for the game log, `worldchat` for World chat, `world-storage-{terrain,entities}` for verified world patches when present). Local/solo pages without a node are in-memory only (traveler/map export is the backup).
- v2 Rust/WASM is wired but uncompiled (build fails); no v2 contract/atlas is deployed. Client v2 code is a JS mirror/preview.
- Before claiming what is live, fetch the sandbox page and `world.js`, compare its sha256 with `artifacts/web/world.js`, and inspect the baked domain/key/WASM hash. Do not infer the live protocol from storage namespace or UI.

### Freenet website identity vault

- In a Freenet website container (`/v1/contract/web/<site>/`) the sandboxed iframe has no Web Storage. The traveler identity is encrypted client-side (token-derived AES-256-GCM + Ed25519-signed state) and stored in a capability-addressed `identity-vault` contract; the 43-char vault token lives in the `#vault=k.<token>` fragment and the node's `identity-vault-delegate` secret store (per website contract). On boot the browser opens/creates the vault before starting the runtime, and passes the identity + `persistIdentity` + `volatileShared` session options so shared actions queue in memory and still reach the atlas contract (vault restore updates the vault too).
- Never put the vault token, recovery phrase or private key in contract state, logs or git; the token is only a capability in the URL fragment/delegate. The hash router ignores `#vault=...` when parsing app routes (`apps/web/src/app/router.ts`). Both vault wasm artifacts are frozen once published: changing bytes changes the contract/delegate key and orphans existing vaults.

### TypeScript codebase

Use TypeScript for all JS/TS code in the codebase — no new plain `.js`/`.mjs` source files.

### Architecture Principles

Code follows **Clean Architecture**: dependencies point inward (entities → use cases → adapters → frameworks). Business rules never depend on UI, DB, or framework details.

#### SOLID

- **S**: One reason to change per module
- **O**: Extend behavior with new types, not edits to stable code
- **L**: Subtypes must honor base contracts
- **I**: Small, role-specific interfaces
- **D**: Inner layers depend on abstractions, not concrete frameworks

#### Frontend: feature layer

Organize by feature under `features/<name>/` (components, hooks, api, types). Features may import `shared/`; `shared/` never imports features. Export only the public surface via `index.ts`.

Adjust feature paths if the repo already uses a different layout. If `docs/architecture/overview.md` or `docs/golden-principles.md` exists, align wording and avoid contradictions.

#### Deep modules

Prefer modules with **simple interfaces and substantial hidden complexity**. Avoid shallow pass-through wrappers. Split only when a module hides real complexity — not to hit arbitrary file-size limits.

#### Design patterns

Use GoF patterns when they match a recurring problem — not for decoration. Catalog: https://refactoring.guru/design-patterns/catalog

#### UI design: Apple HIG

Design every UI against the [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/) and its eight [design principles](https://developer.apple.com/design/human-interface-guidelines/design-principles): Purpose, Agency, Responsibility, Familiarity, Flexibility, Simplicity, Craft, Delight. Get people straight to the task, make actions reversible, give clear feedback, explain every permission and data use, keep visuals and interactions consistent, and treat accessibility as a requirement from the start. Before building or reviewing a screen, read the matching [Foundations](https://developer.apple.com/design/human-interface-guidelines/foundations), [Patterns](https://developer.apple.com/design/human-interface-guidelines/patterns), and [Components](https://developer.apple.com/design/human-interface-guidelines/components) pages and follow their best practices. On Apple platforms, also follow each page's platform considerations and prefer system components. On other platforms, do not copy Apple-only conventions that conflict with the host platform. Icons stay on Phosphor (below).

#### UI icons

Use [Phosphor Icons](https://github.com/phosphor-icons/homepage#phosphor-icons) for every icon in the UI. Pick the official package for the stack (React: `@phosphor-icons/react`, Vue: `@phosphor-icons/vue`, web: `@phosphor-icons/web`, or the matching port). Do not mix in another icon set.

## Project skills

- Project-scoped Agent Skills are installed in `.agents/skills/` (175 skills) and tracked in `skills-lock.json`; OpenCode and other `.agents`-aware agents discover them automatically.
- Sources: `ronkenx9/game-design-director`, `gamedev-skills/awesome-gamedev-agent-skills` (incl. `router`), `sbenson2/game-development`, `abagames/agentic-gamedev-skills`, `edhahn/agent-skills` (`game-designer`), `MengTo/Skills` (`agent-skills/game-development` only).
- Install/update through the skills CLI from the repo root (`npx -y skills add <owner/repo> -p -a opencode -y`); do not hand-edit installed skill folders.
- Mandatory: use these skills to improve FreeWorld gameplay, game feel, UI/UX, visuals, audio, content, testing, and release quality. Load the relevant skill(s) before designing or coding a FreeWorld change and follow their workflow; do not rely on ad-hoc practice.
- For any game-development task, load the `router` skill first and follow the skill it points to.

## Child DOX Index

- `contracts/world-chat/AGENTS.md` — separate World-channel Rust/WASM contract (bounded signed public room); outputs `artifacts/wasm/worldchat.wasm` + `artifacts/keys/worldchat.id`.
- `contracts/identity-vault/AGENTS.md` — per-vault-key encrypted traveler identity contract (`artifacts/wasm/identity-vault.wasm`); `contracts/identity-vault-delegate/AGENTS.md` — node secret-store vault-token delegate (`artifacts/wasm/identity-vault-delegate.wasm`).
- `contracts/presence/` — separate bounded per-region presence Rust/WASM contract (latest signed `Here` sample per author for one world/epoch/realm/region; outputs `artifacts/wasm/world-presence.wasm` via `scripts/build/compile-presence.sh`).
- `contracts/world/AGENTS.md` — Rust rules engine: deterministic game projection, signed packet log, browser WASM and Freenet contract adapters.
- `contracts/world-storage/AGENTS.md` — five Freenet contract ABIs for World Storage Protocol v1: Head, Epoch, ChunkTerrain, ChunkEntities, SaveManifest.
- `packages/world-storage/AGENTS.md` — World Storage v1 TS client: canonical codec, generator WASM adapter, in-memory chunk cache, streamer and shard sync.
- `packages/` — reusable JS packages (protocol-types, freenet-client, world-client, renderer-three, motion, identity, chat-client, safety, encounters, ui, game-runtime, wasm-bindings, world-storage); each has its own AGENTS.md.
- `protocols/README.md` — normative protocol specifications (world/v2, world-storage/v1 + binary codec freeze).
- `docs/architecture/monorepo.md` — monorepo layout, dependency rules and contract compatibility report.
- `docs/architecture/world-storage.md` — World Storage Protocol v1 implementation architecture, status and commands.
- `apps/web/AGENTS.md` — Browser client: UI, Three.js scene, local store, passport identity, and network layer; bundles into `artifacts/web/` and `artifacts/web/FreeWorld.html`.
- `scripts/AGENTS.md` — Build, compile, host, publish, and local-node tooling.
- `tests/AGENTS.md` — Rule tests, node integration script, and browser checks.
- `artifacts/AGENTS.md` — Compiled WASM artifacts, atlas domain, public contract IDs, genesis states, built web bundle and release manifest (generated outputs).
- `verification/README.md` — acceptance, results, evidence and reports archive.
- `crates/AGENTS.md` — implemented reusable Rust crates (`world-types`, `world-spatial`, `world-protocol`, `worldgen`) for World Storage Protocol v1.
- `assets/README.md` — future runtime assets (currently procedural only).
- `examples/AGENTS.md` — Shipped starter map data.
- `docs/AGENTS.md` — Release boundaries: decision records, module ownership, dependency ledger and build manifest plan.
- `verification/reports/AGENTS.md` — Task handoff reports (`Pxx.md`/`Pxx.json`) with claim statuses, evidence and rollback.
- `verification/evidence/AGENTS.md` — Raw sanitized verification logs and version records.
- `tests/fixtures/AGENTS.md` — deterministic fixtures plus the immutable read-only v1 rollback tree at `tests/fixtures/legacy/v1/`.
- `tools/AGENTS.md` — Local gate and verification commands.
