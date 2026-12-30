# tests/content/

## Purpose

Node `node:test` verification for the gameplay-v1 content registry and validator.

## Ownership

- `registry.test.ts` — validates repository content, checks the required starter loop reachability, verifies deterministic digest behavior, and rejects bad fixtures (duplicate IDs, bad refs, negative/zero costs, bounds, quest cycles, recipe cycles/net gain, digest mismatch).

## Local Contracts

- Tests use deterministic in-memory mutations of the loaded registry; no network, random seeds or filesystem writes.
- Negative fixtures re-pin the digest after mutation so the targeted validation error is exercised.
- Do not weaken assertions to make invalid content pass.

## Work Guidance

- Add a case here whenever validator rules or gameplay registry contracts change.
- Run with `node --test tests/content/registry.test.ts`; CLI validation is `node scripts/content/validate.ts`.

## Verification

- `node --test tests/content/registry.test.ts`

## Child DOX Index

No child documents.
