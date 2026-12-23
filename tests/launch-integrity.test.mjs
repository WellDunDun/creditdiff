import test from 'node:test'
import assert from 'node:assert/strict'
import { audit, parseWorkload } from '../src/lib/audit.mjs'
import { compareWorkloads, PRICING } from '../src/lib/compare.mjs'
import replay from './launch-integrity/fixtures.json' with { type: 'json' }
import scope from './launch-integrity/pricing-scope-fixtures.json' with { type: 'json' }

for (const { id, input, options, expected } of replay.cases) {
  test(id, () => {
    const report = audit(parseWorkload(input), options)
    const { rows, comparability } = report
    const comparable = rows.filter(r => !r.partial)
    const partial = rows.filter(r => r.partial)
    assert.equal(rows.length, 8)
    assert.deepEqual(rows, [...comparable, ...partial])
    for (const key of ['requests', 'successes', 'winner', 'savings']) assert.equal(report[key], expected[key], key)
    if (expected.savingsSuppressed) assert.ok(report.savingsSuppressedReason)
    else assert.equal(report.savingsSuppressedReason, expected.savingsSuppressedReason)
    if (expected.allPerThousandNull) assert.ok(rows.every(r => r.perThousand === null))
    assert.deepEqual(comparability, {
      requiredCapabilities: expected.requiredCapabilities, hasSuccesses: expected.successes > 0,
      comparableCount: expected.comparableProvidersCount ?? (expected.requiredCapabilities.length ? 2 : 8),
      partialCount: expected.partialProvidersCount ?? (expected.requiredCapabilities.length ? 6 : 0),
      winner: expected.winner, savingsSuppressedReason: report.savingsSuppressedReason,
    })
    for (const row of partial) {
      assert.deepEqual(row.missingCapabilities, expected.requiredCapabilities)
      assert.match(row.coverageNote, /^Fetch-only/)
    }
    for (const [kind, group] of Object.entries({comparable, partial})) {
      assert.equal(group.length, comparability[kind + 'Count'])
      const names = expected[kind + 'Providers']
      if (names) assert.deepEqual(group.map(r => r.name).sort(), [...names].sort())
    }
    for (const [name, { comparable, partial, ...fields }] of Object.entries(expected.rowChecks ?? {})) {
      const row = rows.find(r => r.name === name)
      assert.equal(Boolean(row.partial), partial)
      assert.equal(!row.partial, comparable)
      for (const [key, value] of Object.entries(fields)) assert.equal(row[key], value, name + ' ' + key)
    }
  })
}

for (const { id, engineChecks } of scope.fixtures) {
  for (const { compareInput, expectedFirecrawl, expectedContextDev } of engineChecks) {
    test(id + ' at concurrency ' + compareInput.concurrency, () => {
      assert.equal(PRICING.scope, scope.policy.primaryEngineScope)
      const { rows } = compareWorkloads(compareInput)
      for (const [name, expected] of [['Firecrawl', expectedFirecrawl], ['Context.dev', expectedContextDev]]) {
        if (!expected) continue
        const row = rows.find(r => r.name === name)
        const { reasonStartsWith, reasonMustNotContain, ...fields } = expected
        if (reasonStartsWith) assert.ok(row.reason.startsWith(reasonStartsWith))
        if (reasonMustNotContain) assert.ok(!row.reason.includes(reasonMustNotContain))
        for (const [key, value] of Object.entries(fields)) assert.equal(row[key], value, name + ' ' + key)
      }
    })
  }
}
