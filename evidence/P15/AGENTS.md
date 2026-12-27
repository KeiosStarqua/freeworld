# evidence/P15/

## Purpose

Sanitized P15 independent release-review evidence: baseline Node regression run,
new regression reproductions, isolated build/hash comparison, dependency
inventory, secret scan, artifact/protocol state, local gate and environment.

## Ownership

- P15 owns this directory; no shared evidence directories were modified.

## Local Contracts

- Append-only raw sanitized logs; no private keys, passphrases, traveler files,
  node data or real traces. `secret-scan.txt` lists file names/patterns only.
- `baseline-all-node-tests.txt` and `isolated-build-check.txt` are pueue task
  logs (tasks 1438/1439) and include machine paths; see finding P15-16.

## Verification

- `node --test tests/regression/*.test.mjs` reproduces `regression-tests.txt`
  (4 controls pass, 7 open-finding `todo` failures, exit 0).
- `bash tools/local-gate.sh` reproduces `local-gate.txt` (v1 fixture PASS;
  release remains NO-GO).
