import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import pkg from '../package.json' with { type: 'json' }
import replay from './launch-integrity/fixtures.json' with { type: 'json' }
import { audit, parseWorkload } from '../src/lib/audit.mjs'
import { compareWorkloads } from '../src/lib/compare.mjs'

const request = (id, method, params) => ({ jsonrpc: '2.0', id, method, params })
const call = (id, tool, args) => request(id, 'tools/call', { name: 'creditdiff_' + tool, arguments: args })
const site = 'https://creditdiff.com'
const secret = 'https://private.example/SECRET?token=SECRET'
function exchange(...frames) {
  const input = frames.map(frame => typeof frame === 'string' ? frame : JSON.stringify(frame)).join('\n') + '\n'
  const { status, stdout, stderr } = spawnSync(process.execPath, ['bin/creditdiff.mjs', 'mcp'], { encoding: 'utf8', input, timeout: 10000 })
  assert.equal(status, 0, stderr)
  assert.equal(stderr, '')
  assert.doesNotMatch(stdout, /SECRET|private\.example|details|affili[a]te|cou[p]on|dis[c]ount|[?&](?:(?:fp_)?ref|via|utm[_]\w+)=/i)
  return stdout.trimEnd().split('\n').map(line => {
    const frame = JSON.parse(line)
    assert.equal(frame.jsonrpc, '2.0')
    if (frame.result?.content) {
      assert.equal(frame.result.content[0].type, 'text')
      assert.deepEqual(JSON.parse(frame.result.content[0].text), frame.result.structuredContent)
    }
    return frame
  })
}

test('stdio handshake, notification, ping, schemas and four local calls', () => {
  const input = { pages: 100000, mode: 'antibot' }
  const frames = exchange(
    request(0, 'initialize', { protocolVersion: '2025-06-18' }),
    request(undefined, 'notifications/initialized'), request('ping', 'ping'), request(1, 'tools/list'),
    call(2, 'compare_costs', input),
    call(3, 'audit_workload', { workload: JSON.stringify({ url: secret, jsonExtract: true }), runsPerMonth: 1000 }),
    call(4, 'pdf_cost', { pdfCount: 2, avgPagesPerPdf: 6, ocrPages: 2, jsonExtract: true }),
    call(5, 'list_pricing_changes'),
  )
  assert.deepEqual(frames.map(f => f.id), [0, 'ping', 1, 2, 3, 4, 5])
  const [init, ping, list, ...results] = frames.map(f => f.result)
  assert.deepEqual(init, { protocolVersion: '2025-06-18', serverInfo: { name: 'creditdiff', version: pkg.version }, capabilities: { tools: {} } })
  assert.deepEqual(ping, {})
  assert.equal(list.tools.length, 5)
  for (const tool of list.tools) {
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.equal(tool.inputSchema.additionalProperties, false)
  }
  const [costs, replay, pdf, history] = results.map(r => r.structuredContent)
  assert.deepEqual(results.map(r => r.structuredContent.guideUrl), ['/calculator','/audit','/firecrawl-pdf-cost','/changes'].map(p => site + p))
  assert.deepEqual(costs.rows.map(({ guideUrl, ...row }) => row), compareWorkloads(input).rows)
  for (const report of [costs, replay]) {
    assert.equal(report.rows.length, 8)
    for (const { name, guideUrl } of report.rows) {
      assert.equal(new URL(guideUrl).origin, site)
      assert.equal(new URL(guideUrl).search, '')
      if (name === 'Self-managed Playwright') assert.equal(guideUrl, site + '/calculator')
      else assert.match(guideUrl, /\/providers\/[a-z-]+$/)
    }
  }
  assert.equal(replay.winner, 'Context.dev')
  assert.equal(replay.savings, 9)
  assert.deepEqual(pdf.monthlyCredits, { firecrawl: 60, contextDev: 14 })
  assert.deepEqual(pdf.breakdownPerPdf.contextDev, { base: 1, ocr: 2, json: 4 })
  assert.ok(history.changes.length >= 4 && history.changes.every(change => change.date && change.source))
})

test('all six workload fixtures match aggregate core results, including suppression', () => {
  const frames = exchange(...replay.cases.map(({ input, options }, i) =>
    call(i, 'audit_workload', { workload: input, runsPerMonth: options.monthlyScale, concurrency: options.concurrency })))
  for (const [i, { input, options }] of replay.cases.entries()) {
    const { details, sources, ...expected } = audit(parseWorkload(input), options)
    const { guideUrl, comparisonUrl, rows, ...actual } = frames[i].result.structuredContent
    assert.deepEqual({ ...actual, rows: rows.map(({ guideUrl, ...row }) => row) }, expected)
  }
})

test('malformed frames, invalid arguments and unknown methods never echo workloads', () => {
  const [bad, unknown, tool, init, ...invalid] = exchange(
    '{', request(1, 'unknown'), call(2, 'unknown'), request(3, 'initialize'),
    call(4, 'compare_costs', { pages: '2' }), call(5, 'audit_workload', { workload: 'SECRET' }),
    call(6, 'audit_workload', { workload: secret.repeat(15000) }), call(7, 'list_pricing_changes', { token: secret }),
    call(8, 'pdf_cost', { pdfCount: 1, avgPagesPerPdf: 2, ocrPages: 3 }),
    call(9, 'audit_workload', { workload: secret, compareSnapshot: { toString: secret } }),
  )
  assert.deepEqual([bad, unknown, tool].map(f => f.error.code), [-32700, -32601, -32602])
  assert.equal(init.result.protocolVersion, '2025-03-26')
  assert.equal(invalid.length, 6)
  for (const frame of invalid) assert.equal(frame.result.isError, true)
})
