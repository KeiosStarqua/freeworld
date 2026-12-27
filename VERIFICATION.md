# FreeWorld 0.1.0 verification

Tested on Linux x86-64 on 27 December 2026 with the Freenet 1.0.0 release, fdev 0.3.344, Rust 1.101.0, Node 24.24.0 and Chromium 158 in a headless software WebGL environment.

| Check | Observed result |
| --- | --- |
| Rust native tests with contract feature | 4 passed. Includes out-of-range coordinates, invalid profiles, simultaneous harvesting and delta order, duplicate and partial-summary behavior. |
| Browser WASM game rules under Node | 11 passed. Covers gathering, construction, farming, claims, barter races, escrow, travel, item creation, forgery, orphan recovery, presence, traveler files and atlas configuration. |
| Freenet local node | Two real SDK connections subscribed, exchanged actions and observed each other's state. Modified signature rejected. Repeated harvesting gave no additional yield. Conflicting buyers produced a single exchange. |
| Freenet merge verifier | 58 cases generated from four states and two transitions, 58 held, zero violations and zero inconclusive results. This state corpus supplied no standalone delta fixtures for two dedicated fdev properties. The native Rust test exercised duplicate and reordered deltas directly. |
| Solo hosting notice | Opened the built standalone game in headless Chromium; the HUD showed Solo and the persistent toast told the player to host a local node with `bash play-freenet.sh` for multiplayer. |
| Standalone UI | Launched the single-file game, harvested a tree, crafted planks, navigated menus, designed a recipe, mined stone via the atlas, erected a hut, downloaded a five-event map and confirmed inventory and home after reload. Checked the menu width at a simulated 390-pixel viewport. |
| Freenet web UI | Published a signed web container to the local node. Two independent browser profiles saw the same harvest and journal entry and each other as travelers on the world map. Crafted planks, published a recipe, saved an encrypted traveler, opened a fresh profile and recovered that inventory. |
| Independent instance | Created and locally published a distinct atlas with seed 81233, triple yield, two waterings and common land. |
| Clean directory and recovery | Installed pinned npm dependencies, rebuilt the browser bundle, ran rules and node tests. Published the 41-action starter map, stopped the local node, restarted it, updated the website and retrieved all 41 actions with the read-only map subscriber. |
| Linux installer | Downloaded and verified both pinned release archives and checked tool versions. |

The test deployment was isolated. No test on the live public network, multi-node internet replication, network partition exercise, mobile hardware qualification, performance benchmark, security audit or large-community load test was performed. The client has an original visual design based on the written roadmap. Read ARCHITECTURE.md for gameplay and trust limitations.

To reproduce, follow README.md. The shipped SHA256SUMS file covers the project files other than itself. From the project root, use `sha256sum -c SHA256SUMS` before editing or rebuilding.

