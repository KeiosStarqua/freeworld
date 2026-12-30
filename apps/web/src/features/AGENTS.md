# apps/web/src/features/

## Purpose

User-facing capability panels and screens for the React shell. Each feature folder exports a
no-props public surface through `index.ts`; components read runtime state only through
`useRuntime()` / `useRuntimeStore(selector)` from `src/app/runtime.tsx` and pure selectors from
`@freeworld/game-runtime`, and mutate only through `runtime.commands.*`.

## Ownership

- `inventory/` — `PackPanel`, `CraftPanel` (Pack/Craft side panels), `InventoryGrid` (24-slot authoritative grid/slot actions), `ChestSection` (selected chest/drops).
- `trading/` — `MarketPanel` plus `MarketSections` (escrow market orders and signed handoffs).
- `goals/` — `GuidePanel` (full Guide side panel; the compact HUD goal card lives in `widgets/hud`).
- `building/` — `BuildPanel`, `WorkshopPanel` (selected-tile building and create-world forms).
- `governance/` — `VillagePanel` (land/halls/nations), `VillageSections` (authoritative villages/projects/policies and parties).
- `worlds/` — `WorldsPanel` (realm overview, map import/export, sync).
- `world-map/` — `MapPanel` (big map, travelers, home, landmarks; includes `EncounterSection`).
- `combat/` — `EncounterSection` (authoritative Rust encounters plus clearly-labelled local P10 preview embedded in Map).
- `social/` — `TravelerList`, `PeerSafetyRow` (shared traveler rows and local mute/block actions).
- `chat/` — `ChatDock`, `ChatToggle` (ephemeral World/This-device chat plus the external
  Community room link).
- `character/` — `TravelerPanel`, `JournalPanel`.
- `settings/` — `ProfilePanel`, `SettingsScreen`, `CharacterScreen`.

## Local Contracts

- Features never import `@freeworld/world-client`, `@freeworld/wasm-bindings` or
  `@freeworld/renderer-three`; game rules stay in Rust/WASM and runtime commands. No game-rule
  logic in React; React escapes all text (no `dangerouslySetInnerHTML`).
- Feature-to-feature imports go only through `../<feature>/index.ts`.
- Labels come from `runtime.tr(...)` (`packages/ui/src/strings.ts`) or legacy verbatim copy where
  no key exists; keep `tests/e2e/selectors.ts` `TEXT` stable.
- Icons come only from `@phosphor-icons/react`; style with Tailwind utilities/tokens and shared
  component classes (`fw-panel`, `fw-row`, `fw-buttons`, `fw-pair`, `fw-btn-alt`, `fw-badge`,
  `fw-bar`) and keep legacy DOM ids + `data-testid`/ARIA hooks for tests.
- Runtime context hooks are imported from `../../app/runtime.tsx` per the wave-2 contract. The
  dependency-cruiser layer rules must allow this single shared context module (see
  `docs/architecture/frontend.md` "Implemented surfaces").

## Work Guidance

- Keep feature components no-props; compose sibling features via their `index.ts`.
- Follow each feature's own `AGENTS.md` for panel-specific contracts and verification.

## Verification

- `npx tsc -p tsconfig.json` — 0 errors under `apps/web/src/features/`.
- `pnpm run build:vite` — Vite shell builds with the feature mounted in the side panel.
- `FW_WEB_DIR=artifacts/web-vite pnpm exec playwright test` — baseline specs.

## Child DOX Index

- `building/AGENTS.md`, `character/AGENTS.md`, `chat/AGENTS.md`, `combat/AGENTS.md`,
  `goals/AGENTS.md`, `governance/AGENTS.md`, `inventory/AGENTS.md`, `settings/AGENTS.md`,
  `social/AGENTS.md`, `trading/AGENTS.md`, `world-map/AGENTS.md`, `worlds/AGENTS.md`.
- `inventory/`, `trading/`, `goals/`, `building/`, `governance/`, `worlds/`, `world-map/`,
  `combat/`, `social/`, `chat/`, `character/`, `settings/` each own their components
  and per-feature docs.
