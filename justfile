# FreeWorld monorepo commands. Run `just --list` to see all recipes.

# Start the local game server (artifacts/web).
dev:
    pnpm start

# Build the web client bundle into artifacts/web.
build: build-web

# Build the web client bundle into artifacts/web.
build-web:
    pnpm build

# Build the browser WASM rules engine (does not rebuild the contract).
build-engine:
    bash scripts/build/compile.sh

# Build both Freenet contracts (legacy-world and world-chat) and refresh IDs.
build-contracts:
    bash scripts/build/compile.sh
    bash scripts/build/compile-chat.sh

# Build the World Storage v1 generator and five contract WASMs.
build-world-storage:
    bash scripts/build/compile-worldgen.sh
    bash scripts/build/compile-world-storage.sh

# Regenerate World Storage v1 WASM golden fixtures and Rust codec vectors.
world-storage-fixtures:
    node scripts/build/world-storage-fixtures.ts
    cargo run --offline -q -p freeworld-world-protocol --example vectors > tests/fixtures/world-storage/v1/codec-vectors.json

# Run World Storage v1 Node tests.
test-world-storage:
    node --test tests/world-storage/*.test.ts

# Run World Storage v1 Rust tests.
test-world-crates:
    bash -c 'id=$(pueue add --group rust --print-task-id -- cargo test --offline -p freeworld-worldgen -p freeworld-world-protocol); pueue wait --quiet --status success "$id"; rc=$?; pueue log --full "$id"; exit $rc'

# Run the v1 rules tests.
test:
    pnpm test

# Run the full Node test suite (v1 + v2 JS mirrors/client tests).
test-all:
    pnpm test:all

# Type-check the workspace (tsc).
typecheck:
    pnpm typecheck

# Lint with Biome and check formatting.
lint:
    pnpm lint
    pnpm format:check

# Check dependency-cruiser architecture rules.
check-arch:
    pnpm check:arch

# Run the Playwright browser e2e suite against artifacts/web.
test-e2e:
    pnpm test:e2e

# Run the World-chat contract Rust tests (through pueue rust group per repo rules).
# legacy-world v2 Rust tests remain uncompiled/BLOCKED per P16 docs.
test-contracts:
    bash -c 'id=$(pueue add --group rust --print-task-id -- cargo test --offline -p freeworld-worldchat); pueue wait --quiet --status success "$id"; rc=$?; pueue log --full "$id"; exit $rc'

# Run the live local Freenet node integration test.
test-node:
    pnpm test:node

# Run the World-channel local node integration test.
test-chat-node:
    bash scripts/freenet/test-chat-node.sh

# Start an isolated local Freenet node on port 7510.
freenet-node:
    pnpm dev:node

# Publish locally (port 7510).
freenet-publish-local:
    bash scripts/freenet/publish.sh --local

# Publish to the network node (port 7509). Requires explicit approval.
freenet-publish:
    FW_PORT=7509 bash scripts/freenet/publish.sh --network

# Verify the release candidate offline.
verify: verify-release

verify-release:
    bash scripts/release/verify-release.sh

# Check the P00 local gate.
local-gate:
    bash tools/verification/local-gate.sh

# Regenerate SHA256SUMS and the release manifest, then verify.
release:
    bash scripts/release/build-clean.sh
    bash scripts/release/update-checksums.sh
    node scripts/release/manifest.ts
    bash scripts/release/verify-release.sh

# Run the evidence gate for all profiles/tiers (expected NO-GO while blocked).
gate:
    bash scripts/release/gate-all.sh

# Create the historical agent-pack placeholder note (pack moved to artifacts/release).
archive:
    @echo "Frozen agent pack lives under artifacts/release/FreeWorld-Agent-Pack/."
