import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { audit, parseWorkload } from '../src/lib/audit.mjs'
import { compareWorkloads, PRICING } from '../src/lib/compare.mjs'
import fixtures from './launch-integrity/provenance-fixtures.json' with { type: 'json' }

function assertScopeAndBrightData(obj, expectedSuccessUsd, expectedAllUsd) {
  assert.equal(obj.pricingScope.scope, PRICING.scope)
  assert.equal(obj.pricingScope.rateSnapshotDate, PRICING.verified)
  assert.match(obj.pricingScope.rateSnapshotNote, /rate snapshot.*not outcome or invoice proof/i)
  assert.match(obj.pricingScope.paidOnlyExclusions, /Firecrawl Free 1,000 credits\/mo at \$0/i)
  assert.match(obj.pricingScope.paidOnlyExclusions, /concurrency 2/i)
  assert.equal(obj.brightDataBilling.defaultMode, 'success-count-estimate')
  assert.equal(obj.brightDataBilling.successCountMonthlyUsd, expectedSuccessUsd)
  assert.equal(obj.brightDataBilling.allAttemptsMonthlyUsd, expectedAllUsd)
  assert.match(obj.brightDataBilling.caveat, /custom zone features.*100%/i)
  assert.match(obj.brightDataBilling.caveat, /x-brd-status-code/i)
  assert.match(obj.brightDataBilling.caveat, /not invoices/i)
  assert.deepEqual(obj.brightDataBilling.sources, [
    'https://docs.brightdata.com/products/web-unlocker/introduction#faq',
    'https://docs.brightdata.com/products/web-unlocker/send-your-first-request',
  ])
}

for (const { id, input, options, expected } of fixtures.cases) {
  test('provenance core + CLI --json + MCP: ' + id, () => {
    const report = audit(parseWorkload(input), options)
    assert.equal(report.requests, expected.requests)
    assert.equal(report.successes, expected.successes)
    assert.equal(report.winner, expected.winner)
    assert.equal(report.savings, expected.savings)
    assert.equal(Boolean(report.savingsSuppressedReason), expected.savingsSuppressed)
    assert.equal(report.statusProvenance.networkFetched, false)
    assert.deepEqual(report.statusProvenance.inputRows, expected.inputRows)
    assert.deepEqual(report.statusProvenance.monthlyRequests, expected.monthlyRequests)
    assert.deepEqual(report.statusProvenance.monthlySuccesses, expected.monthlySuccesses)
    assert.match(report.statusProvenance.suppliedSource, /user-reported.*not provider-verified/i)
    assert.match(report.statusProvenance.assumedRule, /defaults to 200 without fetching/i)
    assertScopeAndBrightData(report, expected.brightDataSuccessUsd, expected.brightDataAllAttemptsUsd)
    assert.equal(report.rows.find(r => r.name === 'Bright Data Web Unlocker').monthly, expected.brightDataSuccessUsd)

    // CLI --json parity
    const dir = mkdtempSync(join(tmpdir(), 'creditdiff-prov-'))
    try {
      const file = join(dir, input.startsWith('<') ? 'sitemap.xml' : 'workload.jsonl')
      writeFileSync(file, input)
      const cliJson = spawnSync(process.execPath, [
        'bin/creditdiff.mjs', 'audit', file,
        '--monthly-scale', String(options.monthlyScale),
        '--concurrency', String(options.concurrency),
        '--json',
      ], { encoding: 'utf8', timeout: 10000 })
      assert.equal(cliJson.status, 0, cliJson.stderr)
      const parsedCli = JSON.parse(cliJson.stdout)
      assert.deepEqual(parsedCli.statusProvenance, report.statusProvenance)
      assert.deepEqual(parsedCli.pricingScope, report.pricingScope)
      assert.deepEqual(parsedCli.brightDataBilling, report.brightDataBilling)
      assert.equal(parsedCli.winner, expected.winner)
      assert.equal(parsedCli.savings, expected.savings)

      // CLI text checks
      const cliText = spawnSync(process.execPath, [
        'bin/creditdiff.mjs', 'audit', file,
        '--monthly-scale', String(options.monthlyScale),
        '--concurrency', String(options.concurrency),
      ], { encoding: 'utf8', timeout: 10000 })
      assert.equal(cliText.status, 0, cliText.stderr)
      assert.match(cliText.stdout, /Status provenance \(no network fetch\)/)
      assert.match(cliText.stdout, /user-reported \(not provider-verified\)/)
      assert.match(cliText.stdout, /Bright Data Web Unlocker · .* success-count estimate vs .* if all .* attempts billable/)
      assert.match(cliText.stdout, /rate snapshot .* \(not outcome or invoice proof\)/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }

    // MCP stdio parity & zero leakage
    const secretInput = input.replaceAll('https://example.org', 'https://private.example/SECRET?token=SECRET&p=')
    const req = JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'creditdiff_audit_workload', arguments: { workload: secretInput, runsPerMonth: options.monthlyScale, concurrency: options.concurrency } },
    }) + '\n'
    const mcp = spawnSync(process.execPath, ['bin/creditdiff.mjs', 'mcp'], { encoding: 'utf8', input: req, timeout: 10000 })
    assert.equal(mcp.status, 0, mcp.stderr)
    assert.doesNotMatch(mcp.stdout, /SECRET|private\.example|details/i)
    const { structuredContent } = JSON.parse(mcp.stdout.trim()).result
    assert.deepEqual(structuredContent.statusProvenance, report.statusProvenance)
    assert.deepEqual(structuredContent.pricingScope, report.pricingScope)
    assert.deepEqual(structuredContent.brightDataBilling, report.brightDataBilling)
    assert.equal(structuredContent.winner, expected.winner)
    assert.equal(structuredContent.savings, expected.savings)
  })
}

test('compare_costs exposes paid-only scope (Firecrawl Free $0 at conc 2 excluded) and Bright Data bounds', () => {
  const res = compareWorkloads({ pages: 1000, mode: 'static', concurrency: 2, retryFactor: 1.5 })
  assert.equal(res.requests, 1500)
  assert.equal(res.rows.find(r => r.name === 'Firecrawl').monthly, 19)
  assertScopeAndBrightData(res, 1.5, 2.25)

  const cli = spawnSync(process.execPath, ['bin/creditdiff.mjs', 'compare', '--pages', '1000', '--mode', 'static', '--concurrency', '2', '--retry', '1.5', '--json'], { encoding: 'utf8' })
  assert.equal(cli.status, 0, cli.stderr)
  const parsed = JSON.parse(cli.stdout)
  assertScopeAndBrightData(parsed, 1.5, 2.25)

  const req = JSON.stringify({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'creditdiff_compare_costs', arguments: { pages: 1000, mode: 'static', concurrency: 2, retryFactor: 1.5 } },
  }) + '\n'
  const mcp = spawnSync(process.execPath, ['bin/creditdiff.mjs', 'mcp'], { encoding: 'utf8', input: req, timeout: 10000 })
  assert.equal(mcp.status, 0, mcp.stderr)
  const { structuredContent } = JSON.parse(mcp.stdout.trim()).result
  assertScopeAndBrightData(structuredContent, 1.5, 2.25)
})
