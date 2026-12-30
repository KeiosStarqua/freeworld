# scripts/content/

## Purpose

Deterministic validation tooling for authored content registries.

## Ownership

- `validate.ts` — gameplay-v1 validator CLI and exported helpers (`loadRegistry`, `validateRegistry`, `validateDir`, `computeDigest`, `computeReachability`, `ContentError`).

## Local Contracts

- No external dependencies; run with Node 22 TypeScript strip-types.
- CLI defaults to `content/gameplay-v1`, prints a stable JSON summary with the sha256 content digest, and exits non-zero on invalid content.
- Validation is pure/deterministic: same input bytes/canonical data yields the same digest.

## Work Guidance

- Keep schema checks, reference checks, cycle/net-gain detection and digest canonicalization in this single module; tests import the exported functions.
- When changing validation semantics, update `docs/content/gameplay-v1.md` and `tests/content/registry.test.ts`.

## Verification

- `node scripts/content/validate.ts`
- `node --test tests/content/registry.test.ts`

## Child DOX Index

No child documents.
