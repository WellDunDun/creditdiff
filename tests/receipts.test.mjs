import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pkg from '../package.json' with { type: 'json' }
import { audit, parseWorkload } from '../src/lib/audit.mjs'
import { buildTelemetryReceipt, formatDecisionReceipt } from '../src/lib/receipts.mjs'

const secret = 'https://private.example/SECRET?token=SECRET'
const issue = 'https://github.com/WellDunDun/creditdiff/issues/new?template=community-benchmark-receipt.yml'
const workload = [200, 403, 429, 500, 599, 404, undefined].map((status, i) => JSON.stringify({
  url: secret, status, mode: i === 0 ? 'stealth' : 'antibot', pdfPages: i === 0 ? 4 : undefined,
  actualCredits: i === 0 ? 7 : undefined, headers: { Authorization: 'SECRET' }, filename: 'SECRET.jsonl',
})).join('\n')
const expected = {
  schema: 'creditdiff.telemetry.v2', pricingSnapshot: '2026-12-22', provider: 'firecrawl', mode: 'antibot',
  counts: { totalRequests: 7, pdfRequests: 1, statusKnownRows: 6, statusUnknownRows: 1,
    http2xx: 1, http403: 1, http429: 1, http5xx: 2, httpOtherKnown: 1 },
  creditCoverage: { observedRows: 1, missingRows: 6, state: 'partial' },
  measurementProvenance: { reportedMonthlyUsd: 'unknown', p50LatencyMs: 'unknown' },
  reportedActualCredits: 7, reportedMonthlyUsd: null, p50LatencyMs: null,
}

function cli(args, input) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['bin/creditdiff.mjs', ...args],
    { encoding: 'utf8', timeout: 10000, input })
  assert.equal(status, 0, stderr)
  assert.equal(stderr, '')
  assert.doesNotMatch(stdout, /SECRET|private\.example|token=|Authorization|\.jsonl/i)
  return stdout
}

test('audit --export-receipt prints only the per-run aggregate, even alongside --json', t => {
  const dir = mkdtempSync(join(tmpdir(), 'creditdiff-receipt-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'SECRET.jsonl')
  writeFileSync(file, workload)
  for (const args of [[], ['--json', '--monthly-scale', '100']]) {
    const output = cli(['audit', file, '--export-receipt', ...args])
    assert.doesNotMatch(output, /https?:|[?&#/]|guides|details|sources|headers/i)
    assert.deepEqual(JSON.parse(output), expected)
  }
  const sample = JSON.parse(cli(['audit', '--sample', '--export-receipt']))
  assert.equal(sample.counts.totalRequests, 25)
  assert.equal(sample.reportedActualCredits, 45)
})

test('CLI exports distinguish a missing credit field from an explicit zero', t => {
  const dir = mkdtempSync(join(tmpdir(), 'creditdiff-zero-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'workload.jsonl')
  const outputs = [
    '{"url":"https://example.org/test","mode":"static"}',
    '{"url":"https://example.org/test","mode":"static","actualCredits":0}',
  ].map(input => {
    writeFileSync(file, input)
    const output = cli(['audit', '--export-receipt', file])
    const report = JSON.parse(cli(['audit', '--json', file]))
    assert.equal(JSON.parse(output).creditCoverage.observedRows, report.summary.observedCount)
    return output
  })
  assert.notEqual(outputs[0], outputs[1])
  assert.deepEqual(outputs.map(text => JSON.parse(text).reportedActualCredits), [null, 0])
})

test('telemetry never copies untrusted metadata or accepts unbounded measurements', () => {
  const report = audit(parseWorkload(workload))
  report.verified = secret
  const options = { provider: secret, mode: secret, reportedMonthlyUsd: 19, p50LatencyMs: 1420 }
  assert.deepEqual(buildTelemetryReceipt(report, options), { ...expected, reportedMonthlyUsd: 19, p50LatencyMs: 1420,
    measurementProvenance: { reportedMonthlyUsd: 'observed', p50LatencyMs: 'observed' } })
  for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, null, secret, true]) {
    for (const key of ['reportedMonthlyUsd', 'p50LatencyMs']) {
      if (value === null) assert.deepEqual(buildTelemetryReceipt(report, { [key]: value }), expected)
      else assert.throws(() => buildTelemetryReceipt(report, { [key]: value }), RangeError)
    }
    assert.throws(() => buildTelemetryReceipt({ details: [{ mode: 'js', actualCredits: value }] }), RangeError)
  }
  assert.throws(() => buildTelemetryReceipt({ details: [{ mode: secret }] }), RangeError)
  assert.throws(() => buildTelemetryReceipt({ details: [
    { mode: 'js', actualCredits: Number.MAX_SAFE_INTEGER }, { mode: 'js', actualCredits: 1 },
  ] }), RangeError)
})

const name = 'creditdiff_format_decision_receipt'
const valid = {
  schema: 'decision.receipt.v1', site: 'creditdiff', actorSource: 'agent', decisionStage: 'agent_recommendation',
  selectedOption: 'context-dev', rejectedTopAlternative: 'firecrawl',
  primaryReasons: ['pdf_credit_multiplier', 'reddit_domain_403', 'lower_latency', 'lower_total_cost'],
  workloadBucket: '10k_to_50k', hadNonZeroSavings: true, agentHost: 'codex',
}

function exchange(inputs) {
  const frames = [{ method: 'tools/list' }, ...inputs.map(args => ({ method: 'tools/call', params: { name, arguments: args } }))]
  const input = frames.map((frame, id) => JSON.stringify({ jsonrpc: '2.0', id, ...frame })).join('\n') + '\n'
  const lines = cli(['mcp'], input).trim().split('\n')
  assert.equal(lines.length, frames.length)
  return lines.map((line, i) => {
    const { id, result } = JSON.parse(line)
    assert.equal(id, i)
    if (i) assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    return result
  })
}

test('stdio advertises a closed offline tool and formats valid human and agent decisions', () => {
  const { agentHost, ...base } = valid
  const human = { ...base, actorSource: 'human', decisionStage: 'reported_adoption', adoptionExplicitlyReported: true }
  const [list, agent, adopted] = exchange([valid, human])
  const tool = list.tools.find(t => t.name === name)
  assert.deepEqual(tool.annotations, { readOnlyHint: true, idempotentHint: true, openWorldHint: false })
  const { properties, required, additionalProperties } = tool.inputSchema
  assert.equal(additionalProperties, false)
  assert.deepEqual(required.sort(), Object.keys(base).sort())
  assert.equal(properties.adoptionExplicitlyReported.default, false)
  assert.deepEqual(properties.hadNonZeroSavings.type, ['boolean', 'null'])
  assert.deepEqual(properties.primaryReasons, {
    type: 'array', minItems: 1, maxItems: 4, uniqueItems: true,
    items: { type: 'string', enum: ['lower_total_cost', 'pdf_credit_multiplier', 'reddit_domain_403',
      'json_extraction_accuracy', 'lower_latency', 'free_tier_sufficient', 'stay_put_avoid_migration',
      'needs_enterprise_sla', 'abstained', 'unknown'] },
  })
  for (const [response, expected] of [[agent, { ...valid, adoptionExplicitlyReported: false }], [adopted, human]]) {
    assert.ok(!response.isError)
    assert.deepEqual(response.structuredContent.receipt, expected)
    assert.equal(response.structuredContent.githubIssueUrl, issue)
    assert.match(response.structuredContent.instructions, /human approval/i)
  }
})

test('stdio and direct formatter reject free text, missing or extra fields, bad reasons and unsupported adoption', () => {
  const invalid = [
    ...Object.keys(valid).map(key => ({ ...valid, [key]: secret })),
    ...Object.keys(valid).filter(key => key !== 'agentHost').map(key => {
      const copy = { ...valid }
      delete copy[key]
      return copy
    }),
    ...[[], [secret], ['lower_latency', 'lower_latency'], [...valid.primaryReasons, 'unknown'],
      ['paused_slot_cleanup_stayed'], [null]].map(primaryReasons => ({ ...valid, primaryReasons })),
    { ...valid, actorSource: 'human' }, { ...valid, selectedOption: 'abstained' },
    ...['unknown', 'abstained', 'stay_current'].map(selectedOption =>
      ({ ...valid, actorSource: 'human', decisionStage: 'human_confirmed_selection', selectedOption })),
    { ...valid, site: 'senddiff' }, { ...valid, selectedOption: 'none' }, { ...valid, selectedOption: 'buffer' },
    { ...valid, extra: secret }, { ...valid, ['__proto__']: secret }, { ...valid, hadNonZeroSavings: 1 },
    { ...valid, workloadBucket: '10k_to_50k_monthly' }, { ...valid, adoptionExplicitlyReported: 'false' },
    { ...valid, adoptionExplicitlyReported: true }, { ...valid, decisionStage: 'reported_adoption', adoptionExplicitlyReported: true },
    { ...valid, actorSource: 'human', decisionStage: 'reported_adoption', adoptionExplicitlyReported: false },
    null, [], secret,
  ]
  const [, ...responses] = exchange(invalid)
  for (const [i, response] of responses.entries()) {
    assert.throws(() => formatDecisionReceipt(invalid[i]), RangeError)
    assert.equal(response.isError, true)
    assert.equal(typeof response.structuredContent.error, 'string')
    assert.equal(response.structuredContent.receipt, undefined)
  }
})

test('dry-run package includes receipt helpers and excludes private launch drafts with no runtime dependencies', () => {
  const { status, stdout, stderr } = spawnSync('npm', ['pack', '--dry-run', '--json', '--offline'], { encoding: 'utf8' })
  assert.equal(status, 0, stderr)
  const [pack] = JSON.parse(stdout)
  const paths = pack.files.map(file => file.path)
  assert.ok(paths.includes('src/lib/receipts.mjs'))
  assert.ok(!paths.some(path => /SHOW_HN_DRAFT\.md|LAUNCH_POSTS\.md/.test(path)))
  for (const key of ['dependencies', 'optionalDependencies', 'peerDependencies']) assert.deepEqual(pkg[key] ?? {}, {})
  assert.deepEqual(pack.bundled, [])
})
