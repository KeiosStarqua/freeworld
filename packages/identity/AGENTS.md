# packages/identity/

## Purpose

Traveler identity files: encrypted public/private key backup and restore.

## Ownership

- `src/passport.js` — PBKDF2-SHA-256 + AES-256-GCM encrypted traveler file format, staged restore, validation and backup reminder helpers.
- `src/index.js` — package entry re-export.

## Local Contracts

- Never log, persist or transmit private keys; traveler files are encrypted with a user passphrase and fresh salt/IV.
- Restore is staged and explicitly confirmed; do not weaken validation (magic/format/version/bounds) when changing the format.
- Keep backward compatibility with existing traveler files; new format versions require explicit migration.

## Verification

- `node --test tests/rules.test.mjs tests/governance/passport.test.mjs tests/regression/review-controls.test.mjs` (included in `npm run test:all`).

## Work Guidance

- Use Web Crypto only; do not add Node-only imports to browser code.
