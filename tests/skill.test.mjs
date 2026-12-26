import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pkg from '../package.json' with { type: 'json' }

const name = 'scraping-api-cost-audit'
const skill = join('skills', name)
const fixture = 'fixtures/sample-workload.jsonl'
const read = path => readFileSync(path, 'utf8')
const instructions = read(join(skill, 'SKILL.md'))
const example = read(join(skill, 'examples/worked-audit.md'))
const documents = [instructions, example]
const tracking = /fp[_]ref|firecrawl\.link|link\.context\.dev|get\.brightdata\.com|postiz\.pro|utm[_]|DANIEL25OFF[C]F|[?&](ref|via|aff|affiliate|tracking_id|callback)=/i

test('buyer skill is discoverable and links its offline example and decision workflow', () => {
  const frontmatter = instructions.match(/^---\n([\s\S]*?)\n---\n/)[1]
  assert.ok(frontmatter.split('\n').includes('name: ' + name))
  const description = frontmatter.match(/^description: (.+)$/m)[1]
  for (const trigger of [/scraping API/i, /bill/i, /PDF/i, /retr(y|ies)/i, /concurrency/i, /migrat/i]) {
    assert.match(description, trigger)
  }
  for (const section of ['Define a comparable result', 'Run offline', 'Check the evidence',
    'Pick, stay put or abstain', 'Optional decision receipt']) {
    assert.ok(instructions.includes('\n## ' + section + '\n'), section)
  }
  for (const doc of documents) {
    assert.ok(doc.includes('https://creditdiff.com/mcp'))
    assert.ok(doc.includes('npx -y creditdiff mcp'))
    assert.match(doc, /private logs/i)
  }
  for (const term of [fixture, 'examples/worked-audit.md', 'npx -y creditdiff@0.1.4 mcp', 'comparability',
    'partial: true', 'savingsSuppressedReason', 'statusProvenance', 'pricingScope', 'brightDataBilling',
    'decision.receipt.v1', 'decisionStage', 'adoptionExplicitlyReported', 'explicit consent']) {
    assert.ok(instructions.includes(term), term)
  }
})

test('skill tree excludes referral destinations, callbacks and tracking parameters', () => {
  for (const entry of readdirSync('skills', { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    const path = join(entry.parentPath, entry.name)
    assert.ok(entry.isFile(), path)
    assert.doesNotMatch(path + '\n' + read(path), tracking, path)
  }
})

function run(command, args, cwd, env, input) {
  const { error, status, stdout, stderr } = spawnSync(command, args, { cwd, env, input, encoding: 'utf8', timeout: 30000 })
  assert.ifError(error)
  assert.equal(status, 0, stderr)
  return stdout
}

function cleanInstall(t) {
  const dir = mkdtempSync(join(tmpdir(), 'creditdiff-skill-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const env = { ...process.env, npm_config_cache: join(dir, 'cache'), npm_config_offline: 'true',
    HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', NO_PROXY: '' }
  const flags = ['--offline', '--ignore-scripts', '--no-fund', '--no-audit']
  const [pack] = JSON.parse(run('npm', ['pack', ...flags, '--json', '--pack-destination', dir], '.', env))
  assert.equal(pack.files.length, 11)
  for (const { path } of pack.files) assert.doesNotMatch(path, /^(skills\/|SHOW_HN_DRAFT\.md|LAUNCH_POSTS\.md)/)
  writeFileSync(join(dir, 'package.json'), '{"private":true}')
  run('npm', ['install', ...flags, '--no-save', '--no-package-lock', join(dir, pack.filename)], dir, env)
  const installed = join(dir, 'node_modules', 'creditdiff')
  const metadata = JSON.parse(read(join(installed, 'package.json')))
  assert.equal(metadata.mcpName, 'io.github.WellDunDun/creditdiff')
  assert.equal(metadata.version, pkg.version)
  assert.deepEqual(metadata.dependencies ?? {}, {})
  for (const { path } of pack.files) assert.doesNotMatch(read(join(installed, path)), tracking, path)
  const cwd = join(dir, name)
  cpSync(skill, cwd, { recursive: true })

  // Node versions before network permissions still need to catch attempted requests.
  const guard = join(dir, 'offline.cjs')
  writeFileSync(guard, `
    const deny = () => { console.error('Unexpected network access'); process.exit(91) }
    require('node:net').Socket.prototype.connect = deny
    require('node:dgram').Socket.prototype.send = deny
    globalThis.fetch = deny
  `)
  const args = ['--require', guard]
  if (process.allowedNodeEnvironmentFlags.has('--allow-net')) args.push('--permission', '--allow-fs-read=*')
  args.push(join(installed, metadata.bin.creditdiff))
  return {
    workload: read(join(cwd, fixture)),
    invoke: (argv, input) => run(process.execPath, [...args, ...argv], cwd, env, input),
  }
}

test('clean offline package replays the skill through CLI and stdio with identical results', t => {
  const { workload, invoke } = cleanInstall(t)
  const rows = workload.trim().split('\n').map(line => JSON.parse(line))
  for (const row of rows) {
    assert.match(row.url, /^https:\/\/catalog\.example\/[a-z./]+$/)
    assert.ok(Number.isInteger(row.status))
  }
  assert.ok(rows.some(row => row.pdfPages > 1) && rows.some(row => row.jsonExtract))
  assert.deepEqual(new Set(rows.map(row => row.mode)), new Set(['static', 'js', 'antibot']))
  assert.deepEqual(new Set(rows.map(row => row.status)), new Set([200, 404, 429]))

  const commands = ['audit ' + fixture + ' --monthly-scale 1000 --concurrency 5 --json', 'audit --export-receipt ' + fixture]
  for (const doc of documents) {
    for (const command of commands) assert.ok(doc.includes('creditdiff ' + command))
  }
  const [audit, telemetry] = commands.map(command => JSON.parse(invoke(command.split(' '))))
  const [excerpt, aggregate, decision] = [...example.matchAll(/^```json\n([\s\S]*?)\n```/gm)].map(match => JSON.parse(match[1]))
  assert.deepEqual(telemetry, aggregate)
  assert.doesNotMatch(JSON.stringify(telemetry), /catalog|https?:|jsonl|[?&#]/)
  assert.equal(telemetry.counts.totalRequests, rows.length)
  assert.equal(telemetry.reportedActualCredits, audit.summary.observed)
  assert.equal(telemetry.counts.http2xx * audit.monthlyScale, audit.successes)
  assert.equal(audit.statusProvenance.networkFetched, false)
  assert.deepEqual(audit.statusProvenance.inputRows, { total: 7, supplied: 7, assumed: 0 })
  assert.equal(audit.pricingScope.rateSnapshotDate, telemetry.pricingSnapshot)
  assert.equal(audit.comparability.partialCount, 6)
  assert.deepEqual(audit.rows.filter(row => !row.partial).map(row => [row.name, row.credits, row.monthly]),
    [['Context.dev', 10000, 20], ['Firecrawl', 17000, 24]])
  assert.equal(audit.brightDataBilling.successCountMonthlyUsd, 7.5)
  assert.equal(audit.brightDataBilling.allAttemptsMonthlyUsd, 10.5)
  for (const [key, value] of Object.entries(excerpt)) assert.deepEqual(audit[key], value, key)

  const abstain = { ...decision, actorSource: 'unknown', decisionStage: 'abstained', selectedOption: 'abstained',
    rejectedTopAlternative: 'none', primaryReasons: ['abstained'], workloadBucket: 'unknown', hadNonZeroSavings: null }
  const adoption = { ...decision, decisionStage: 'reported_adoption', selectedOption: 'context-dev' }
  const call = (name, args) => ({ method: 'tools/call', params: { name, arguments: args } })
  const requests = [
    { method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { method: 'tools/list' },
    call('creditdiff_compare_costs', { pages: 5000, mode: 'static', retryFactor: 1.4, concurrency: 5 }),
    call('creditdiff_pdf_cost', { pdfCount: 1000, avgPagesPerPdf: 8 }),
    call('creditdiff_list_pricing_changes', {}),
    call('creditdiff_audit_workload', { workload, runsPerMonth: 1000, concurrency: 5 }),
    call('creditdiff_audit_workload', { workload: rows.filter(row => row.status >= 400).map(row => JSON.stringify(row)).join('\n') }),
    ...[decision, abstain, adoption, { ...adoption, actorSource: 'agent', adoptionExplicitlyReported: true }]
      .map(input => call('creditdiff_format_decision_receipt', input)),
  ]
  const input = requests.map((frame, id) => JSON.stringify({ jsonrpc: '2.0', id, ...frame })).join('\n') + '\n'
  const output = invoke(['mcp'], input)
  assert.doesNotMatch(output, /catalog\.example|sample-workload/)
  assert.doesNotMatch(output, tracking)
  const results = output.trim().split('\n').map((line, index) => {
    const { id, result } = JSON.parse(line)
    assert.equal(id, index)
    return result
  })
  assert.equal(results.length, requests.length)
  const [init, list, compare, pdf, history, replay, failed, confirmed, abstained, ...rejected] = results
  assert.equal(init.serverInfo.version, '0.1.4')
  const names = list.tools.map(tool => tool.name)
  assert.equal(names.length, 5)
  const mentioned = new Set(documents.flatMap(doc => doc.match(/\bcreditdiff_[\w-]+/g) ?? []))
  assert.deepEqual(mentioned, new Set(names))
  assert.equal(compare.structuredContent.requests, 7000)
  assert.equal(compare.structuredContent.guideUrl, 'https://creditdiff.com/calculator')
  assert.deepEqual(pdf.structuredContent.monthlyCredits, { firecrawl: 8000, contextDev: 1000 })
  assert.ok(history.structuredContent.changes.length > 0)
  const { details, sources, guides, ...totals } = audit
  const { guideUrl, comparisonUrl, rows: guided, ...shared } = replay.structuredContent
  assert.deepEqual({ ...shared, rows: guided.map(({ guideUrl, ...row }) => row) }, totals)
  assert.equal(failed.structuredContent.successes, 0)
  assert.equal(failed.structuredContent.winner, null)
  assert.equal(failed.structuredContent.savings, null)
  assert.ok(failed.structuredContent.savingsSuppressedReason)
  assert.deepEqual(confirmed.structuredContent.receipt, decision)
  assert.deepEqual(abstained.structuredContent.receipt, abstain)
  for (const response of rejected) {
    assert.equal(response.isError, true)
    assert.equal(response.structuredContent.receipt, undefined)
  }
})
