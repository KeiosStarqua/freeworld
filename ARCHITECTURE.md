# How FreeWorld works

## One shared rules engine

The signed web container serves HTML, CSS and a JavaScript bundle with embedded WebAssembly. The browser sends GET, SUBSCRIBE and UPDATE through @freenetorg/freenet-stdlib. A GET supplies the full contract key including the code hash needed for UPDATE. The browser uses a separate Rust WASM build of the same projection code. It verifies received packets and replays them locally before rendering them. Local solo play uses that module without a socket.

The baseline atlas ID in bin/key is derived by fdev from the shipped contract and the literal bytes of bin/atlas. One atlas is one Freenet contract so an exchange can update both inventories and close the listing in one projection. Its realms have separate geography, claims and markets. An atlas is the unit of replication. Portals never cross trust domains. The browser creates the underlying 145 × 145 tile field from a seed. Only edits and signed actions travel over the network. The renderer batches repeated scenery and adds details near the player.

## Signed action set

Each packet holds an exact JSON message string and a lowercase Ed25519 signature. The signed tuple contains the atlas domain, public player key, realm, parent ID and typed command. The ID is the first 16 bytes of SHA-256 over the exact message bytes. Profiles are validated and packet messages are limited to 768 bytes. The rules use integer coordinates and sorted collections. A client cannot upload a replacement bag of items.

1. Check the atlas, bounds, encoding and signature. Verify untrusted incoming packets even if a peer supplies a complete snapshot.
2. Merge by ID using set union, with a deterministic signature tie break. Each move links to the last action known when it was made. Traverse from root in breadth-first layers. Within each layer sort by ID. Orphans wait for their parent.
3. Recompute resource ownership, town policy, inventories and orders. A well-signed action can fail a game rule. Keep such an action in the history set for convergence, record its reason and give it no gameplay effects. The Journal shows conflicts. A new peer can deliver an earlier competing move, so prior outcomes remain provisional.
4. Store the signed log with a digest of the resulting view. Validation recomputes the digest. Synchronization summaries use 16-byte packet fingerprints. Deltas contain only unknown packets, with zero bytes for identical states.
5. Signed presence lives in a separate latest-sample register per public key within the same contract. Its timestamp is never used by the game economy. The client smooths remote movement, lists same-realm travelers in Map and Pack, draws named markers on the world map and hides stale avatars after 15 seconds. A delayed sample, clock skew or a disconnected node can make players appear late or disappear. Movement and camera updates remain local.

## What the rules enforce

- A tile yields a specific generated resource once. An axe and pick change yield. Seeds permit repeatable production in player-owned groves and fields. Growth counts explicit care actions without relying on a peer's wall clock.
- Crafting checks the full bill before spending. Construction consumes the correct item or bill and checks occupancy, terrain and territorial policy. Halls cannot overlap their claims or be demolished. Other structures can be dismantled only by their owners, without a refund.
- A market offer reserves the seller's goods immediately. Accepting a valid offer pays both parties and removes the order. A cancellation can only refund the owner of an open listing. In a race only the first eligible buyer in canonical order receives the goods.
- Custom recipes spend 1–24 units of a supported material. The resulting item has a unique event ID and one of six fixed renderers. Recipes, notes, nation names and quest titles are data with server-side validation. Text is also escaped for display.
- The machine storing a profile controls that identity. Traveler files wrap the signing key using Web Crypto with PBKDF2-SHA-256, 600,000 iterations, a random 16-byte salt, AES-256-GCM and a fresh 12-byte IV. The browser uses a local key and encrypted traveler file instead of a Freenet identity delegate. Only load your private traveler in a client you trust. The code controlling a page has access to its active key.

## Pilot limits

This is a cooperative playable alpha. Do not use the inventory for cash, wagering or scarce assets with external value. Signatures establish key control. Display names need not be unique. Players can create many keys and many high-yield worlds. Backdated branches and deliberate ordering can influence disputed claims. No moderation service, global consensus or finality is provided. The game checks reach in the client. A modified client can gather at a distance, move through objects or automate care actions. Characters can also walk through scenery in the standard client. The journal provides accountability, with no anti-bot guarantee.

The journal is append-only. It retains rejected actions and the last presence packet per identity. Each update replays the log. The work and storage grow with world history, including content from strangers. The browser additionally performs periodic full GET reconciliation. Large networks, capacity limits, packet floods, mobile GPU compatibility and hostile traffic have not been qualified. Small groups should use separate atlas IDs, retain map backups and test recovery. In-game import has an 8 MB file limit. The format has no checkpoint compaction. A public-scale release needs measured resource budgets, a verified checkpoint and pruning design, admission controls, moderation and a migration policy for existing worlds.

## Extending the source

Start with the Action enum and Game::apply in rules/game.rs. Ensure a rejected action has no side effects. Avoid dependence on device time, random values, network arrival order or unsorted collections. Add a test with concurrent operations and one with reordered duplicates. For new resources, update the integer generator, visual model and UI labels together. Treat a change to the generator as a new game domain. Run the tests and fdev's merge checker before distributing a new release.

