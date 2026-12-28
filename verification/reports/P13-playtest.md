# P13 · 10-minute playtest script (FW-040 / FW-041)

**Status of this run:** no browser/Playwright/human-device session was possible
in P13's environment (Playwright Python missing, no browser launched). The
script below is the human/browser procedure; the automated Node/store/adapter
portions already executed are in `evidence/P13/fw-040-*` and
`evidence/P13/fw-041.json`. Statements below marked **UNTESTED** must not be
read as pass until run in a browser and, for physical-device items, on device.

## Setup (0:00–0:30)

- Rebuild in an isolated output dir (`FW_RELEASE=/tmp/p13-build node scripts/build.mjs`)
  or use `npm start` after a P00 rebuild. Do not claim the shipped
  `FreeWorld.html` contains P13 until rebuilt by P00/P16.
- Browser profile A (fresh), optional profile B (independent browser profile),
  optional local Freenet web URL from `bash play-freenet.sh` for shared play.
- Viewport checks: desktop 1280×800, 360×740 portrait, 740×360 landscape.
- Synthetic test identities only; no real keys/travelers in evidence.

## 1. Journey entry and profile disclosure (0:30–1:30) — browser UNTESTED

1. Open the standalone page. Underlying solo HUD loads and the "Choose how to
   play" screen lists selected profile, operator trust (Open; no ordering
   service/consensus), privacy, save durability and public visibility. A
   Stewarded note says unavailable (P05 disabled).
2. **Continue solo** closes the chooser; no socket required.
3. Click **Open shared atlas** on standalone: notice explains no Freenet web
   container and solo keeps working.
4. Click **Restore traveler** → Traveler panel opens.
5. Click **Try Reed Landing**: isolated fresh profile loads the 41-action Reed
   Landing map; badge/notice says demo; returning to the live solo profile does
   not contain Reed history (never auto-merged).
6. Switch language to Tiếng Việt: journey/goals/errors/new panels update;
   reload keeps locale. Switch back.

## 2. First-shelter goal and movement (1:30–3:00) — browser UNTESTED

1. Goal card shows "First shelter" and 3 steps: gather wood → craft planks →
   build hut. Walk with WASD/arrows; jump with Space; `?` opens Guide; Esc
   closes panel. Movement still works with panel closed.
2. Select pine; `#act` shows Gather pine; press mapped interact key (default
   E) or click. Gather wood; craft planks in Craft; gather stone; select
   cleared ground and build hut. Home marker appears in Map (`Home · x, z`).
3. Open Map, tap a distant tile, then immediately click an old Build/Gather
   target from before the jump: stale target is cancelled with a notice
   (selection epoch), never applied to the old tile.
4. Complete hut: goal card switches to "choose next goal" (farming, trading,
   blueprint, ruin) in Guide; each choice shows its hint/active state.

## 3. Inventory, market, corrections and draft preservation (3:00–4:45) — browser UNTESTED (model PASS in Node)

1. Pack shows inventory, confirmed vs predicted hints when shared actions are
   pending, parked-items notice, tool bonuses, movement/action cost summary.
2. Market: type a titled delivery quest in the form, do not post yet. In a
   second profile (or after a simulated remote update) harvest/gather nearby:
   typed form values remain after the world update (draft preservation).
3. With two shared profiles: A posts a listing; B buys it. In A's Market the
   listing disappears; no enabled Accept button remains (stable listing IDs,
   `LISTING_CLOSED` notice if clicked). A sees a correction banner with
   journal link + optional Retry; Retry only runs after explicit consent
   confirmation; draft is unchanged.
4. Journal link opens Journal highlighting the originating action id.
5. If another player harvests the selected tree first, correction message
   explains the outcome ("Another player harvested this tree first...") and
   the draft stays.

## 4. Restore, storage denial and independence (4:45–6:15) — browser UNTESTED (store PASS in Node)

1. Traveler: save with a 12+ char passphrase → encrypted `.traveler` file
   downloads. Restore with wrong passphrase/truncated file: notice error,
   active identity unchanged.
2. Select the saved file with correct passphrase: confirmation dialog shows
   old/new public IDs and outstanding signed claims; accept → Pack opens;
   spend controls remain blocked by the identity/profile confirmation block
   until **Confirm identity and profile** is pressed. A notice announces the
   restored traveler.
3. Reload `?denyStorage=1` (or deny IndexedDB in devtools): persistent
   temporary-session label/button (`#passport`) shows; backup action opens
   Traveler; start/sync panel says temporary; shared actions fail closed.
4. Worlds: import a map file → preview shows event counts and estimated
   applied/rejected; merging requires explicit Confirm merge (and shared
   confirmation). Restoring a traveler did not merge a map; importing a map did
   not change the traveler.
5. Profile: local mute/block a traveler; hidden titles become placeholder
   without deleting history; create local report and export redacted JSON (no
   auto upload). Sync panel lists outbox/failures/presence disclosure; toggle
   presence off; no unsent action is silently dropped; live region announces
   unsent count.

## 5. Shared two-profile acceptance journey (6:15–8:15) — Node-level PASS, browser/live node UNTESTED

If a local node URL is available, repeat with two independent profiles:
harvest observed by both, home build, barter completes once, quest posted and
completed, concurrent purchase closes once and leaves one rejected intent,
portal travels to a new realm and back, custom item crafted/placed, old
traveler restored in a fresh profile, conflicting packet persists across
reload. (Node scripted equivalent: `tests/browser-v2/fw040.test.mjs`; browser
and live Freenet node runs remain UNTESTED.)

## 6. FW-041: depleted spawn alternative (8:15–9:15) — scripted trace PASS, browser/human UNTESTED

1. In a fresh solo profile (or the script `tests/browser-v2/fw041.test.mjs`),
   imagine/perform other players harvesting all wood within 14 tiles of spawn.
2. Goal card shows nearest reachable wood alternative with tile and distance
   (seed 7351: `(15,6)`, 15.13 tiles, P06 15-step route), or the renewable
   starter path if wood is gone. No reset.
3. Renewable path: gather wild flax → seed → build grove → water twice → reap
   wood and seed. Confirm no durable reset occurred.

## 7. Mobile, keyboard and accessibility checks (9:15–10:00) — UNTESTED

1. 360×740 and 740×360: menus fit (two-row 4-column bar at ≤420 px), controls
   ≥44 CSS px, no clipped action/stick/panel/correction controls, toasts wrap.
2. Keyboard only: Tab order reaches start buttons/panel inputs; `#game` focused
   movement; 1–8/Esc/`?`; keymap rebinding captures next key and persists;
   Reset keys; reduced-motion toggle and system preference suppress CSS
   animations and scene motion; quality override cycles.
3. P10 Map encounter preview: keyboard 1–5 actions, telegraph shows text
   alternative (not color-only), peaceful route resolves and grants story
   without combat; rewards show disabled preview note.
4. P11 Journal: level/XP thresholds, three paths, first-session steps, 12
   quests with localized titles, season objectives 8 required, community
   project required/remaining and disabled contribution preview, unlock tiers.
5. P12 `?fwtest` exposes `__fwScene.stats()` and `__fwUi`; record quality fallback,
   frame p95 (active frames), no clipped menus on physical Android/iPhone when
   devices are available.

## Known limitations to record with results

- Rust v2 modules (economy/encounter/progression/snapshot/governance/motion)
  are uncompiled/unverified; browser UI panels for P08 economy details, P10
  encounters, P11 progression/seasons/community are previews with durable
  mutation/reward/contribution controls disabled.
- P09 archive verification/migration/restore remains Node CLI tooling
  (`tools/migrate/migrate.mjs`, `scripts/restore/restore-v2.mjs`); browser
  controls cover sanitized map export, preview/confirm import and traveler
  backup/restore.
- The pre-existing v1 panel copy (Craft/Build/Worlds helper sentences etc.) is
  still English; new P13 surfaces and all mapped error notices have English +
  Vietnamese strings.
- No browser/Playwright, physical mobile, live Freenet node, or human timing
  metrics were measured by P13.
- Generated `dist/` and `FreeWorld.html` were not rebuilt; isolated build only.
