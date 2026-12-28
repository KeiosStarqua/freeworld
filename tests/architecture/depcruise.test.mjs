// Runs dependency-cruiser with .dependency-cruiser.cjs and fails on error-severity violations.
// Warn-severity rules (cross-package public API) are reported but do not fail.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

test('dependency-cruiser: no error-severity architecture violations', () => {
  const run = spawnSync(
    'npx',
    [
      'depcruise',
      'packages',
      'apps',
      '--config',
      '.dependency-cruiser.cjs',
      '--output-type',
      'json',
    ],
    { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  )
  // depcruise exits non-zero when error-severity violations exist; the JSON is still on stdout.
  assert.ok(run.stdout, `depcruise produced no output: ${run.stderr}`)
  const report = JSON.parse(run.stdout)
  const violations = report.summary.violations
  const errors = violations.filter((v) => v.rule.severity === 'error')
  const warnings = violations.filter((v) => v.rule.severity === 'warn')
  if (warnings.length) {
    console.log(`# dependency-cruiser: ${warnings.length} warn-severity violation(s) (not failing)`)
  }
  assert.deepEqual(
    errors.map((v) => `${v.rule.name}: ${v.from} -> ${v.to}`),
    [],
    'architecture rule violations',
  )
})
