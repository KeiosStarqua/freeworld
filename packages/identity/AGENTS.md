# packages/identity/

## Purpose

Traveler identity files and the Freenet website encrypted identity vault: key backup, restore and vault sealing/keys.

## Ownership

- `src/passport.ts` — PBKDF2-SHA-256 + AES-256-GCM encrypted traveler file format, staged restore, validation and backup reminder helpers.
- `src/vault.ts` — 43-char vault token capabilities (`newVaultToken`, `tokenFromHash`, `hashForToken`), PBKDF2 600k token → Ed25519 vault owner + AES-256-GCM keys (`deriveVaultKeys`), identity seal/open (`sealIdentity`/`openSealedIdentity`), signed vault state helpers (`signVaultState`, `parseVaultState`, `verifyVaultState`) and `vaultParams`.
- `src/index.ts` — package entry re-export.

## Local Contracts

- Never log, persist or transmit private keys; traveler files are encrypted with a user passphrase and fresh salt/IV.
- Vault tokens are capabilities: valid format is exactly 43 base64url chars (`#vault=k.<token>`); derived owner keys/box encryption are deterministic from the token with a fixed salt. The sealed identity box never contains the token; sealed format `{v:1, pk, jwk}` AES-GCM with AAD `freeworld/vault/v1/<ownerPk>`. All inputs are validated before crypto.
- Restore is staged and explicitly confirmed; do not weaken validation (magic/format/version/bounds) when changing the format.
- Keep backward compatibility with existing traveler files; new format versions require explicit migration.
- Returned identities use the shared `SigningIdentity` shape from `packages/protocol-types` (`{ pk, key }`).

## Verification

- `node --test tests/rules.test.ts tests/governance/passport.test.ts tests/identity/vault.test.ts tests/regression/review-controls.test.ts` (included in `pnpm test:all`).
- `npx tsc -p tsconfig.json 2>&1 | grep '^packages/identity'` must be empty.

## Typing

- Strict TypeScript, zero `tsc` errors; untrusted file/password inputs are `unknown` and narrowed before crypto; staged/confirm result types are exported (`StagedRestore`, `ConfirmRestoreResult`, `StageRestoreOptions`, `ConfirmRestoreOptions`).

## Work Guidance

- Use Web Crypto only; do not add Node-only imports to browser code.
