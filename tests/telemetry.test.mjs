import test from 'node:test'
import assert from 'node:assert/strict'
import { audit, parseWorkload } from '../src/lib/audit.mjs'
import { buildTelemetryReceipt, parseTelemetryReceipt, aggregateTelemetryReceipts,
  parseDecisionReceipt, aggregateDecisionReceipts } from '../src/lib/receipts.mjs'

const receipt = (text, options) => buildTelemetryReceipt(audit(parseWorkload(text)), options)
const missing = '{"url":"https://example.org/test","mode":"static"}'
const zero = '{"url":"https://example.org/test","mode":"static","actualCredits":0}'
const positive = '{"url":"https://example.org/test","mode":"static","actualCredits":9,"status":201}'
const partial = receipt([positive, missing, missing].join('\n'))
const legacy = {
  schema: 'creditdiff.telemetry.v1', pricingSnapshot: '2026-12-22', provider: 'firecrawl', mode: 'static',
  counts: { totalRequests: 1, pdfRequests: 0, http200: 1, http403: 0, http429: 0, http5xx: 0 },
  reportedActualCredits: 0, reportedMonthlyUsd: 0, p50LatencyMs: 0,
}

test('missing charges and observed zero produce different v2 exports', () => {
  const a = receipt(missing), b = receipt(zero)
  assert.notEqual(JSON.stringify(a), JSON.stringify(b))
  assert.equal(a.schema, 'creditdiff.telemetry.v2')
  assert.equal(a.reportedActualCredits, null)
  assert.equal(b.reportedActualCredits, 0)
  assert.deepEqual(a.creditCoverage, { observedRows: 0, missingRows: 1, state: 'none' })
  assert.deepEqual(b.creditCoverage, { observedRows: 1, missingRows: 0, state: 'complete' })
  assert.deepEqual(partial.creditCoverage, { observedRows: 1, missingRows: 2, state: 'partial' })
  assert.equal(partial.reportedActualCredits, 9)
  assert.deepEqual(receipt([zero, missing].join('\n')).reportedActualCredits, 0)
})

test('known HTTP statuses are exhaustive and assumed 200s stay unknown', () => {
  const text = [200, 201, 299, 403, 429, 500, 599, 404, 301, 401, undefined].map(status =>
    JSON.stringify({ url: 'https://private.example/SECRET?token=SECRET', status })).join('\n')
  const result = receipt(text)
  assert.deepEqual(result.counts, {
    totalRequests: 11, pdfRequests: 0, statusKnownRows: 10, statusUnknownRows: 1,
    http2xx: 3, http403: 1, http429: 1, http5xx: 2, httpOtherKnown: 3,
  })
  assert.doesNotMatch(JSON.stringify(result), /https?:|private|SECRET|token=/)
  assert.deepEqual(parseTelemetryReceipt(JSON.parse(JSON.stringify(result))), result)
})

test('measurement provenance preserves supplied zero, positive, absent and null independently', () => {
  for (const value of [undefined, null, 0, 42]) {
    for (const key of ['reportedMonthlyUsd', 'p50LatencyMs']) {
      const result = receipt(missing, { [key]: value })
      assert.equal(result[key], value ?? null)
      assert.equal(result.measurementProvenance[key], value == null ? 'unknown' : 'observed')
      assert.deepEqual(parseTelemetryReceipt(result), result)
    }
  }
})

test('quarantine all legacy receipts and aggregate only observed v2 measurements by coverage', () => {
  const oldPositive = { ...legacy, reportedActualCredits: 88, reportedMonthlyUsd: 90, p50LatencyMs: 450 }
  assert.deepEqual(parseTelemetryReceipt(legacy), legacy)
  const inputs = [receipt(missing), partial, receipt(zero, { reportedMonthlyUsd: 0, p50LatencyMs: 0 }),
    receipt(positive, { reportedMonthlyUsd: 19, p50LatencyMs: 80 })]
  const result = aggregateTelemetryReceipts([...inputs, legacy, oldPositive])
  assert.deepEqual(result, { ...aggregateTelemetryReceipts(inputs), legacyV1ExcludedCount: 2 })
  assert.equal(result.v2Count, 4)
  assert.deepEqual(result.counts, { totalRequests: 6, pdfRequests: 0, statusKnownRows: 2, statusUnknownRows: 4,
    http2xx: 2, http403: 0, http429: 0, http5xx: 0, httpOtherKnown: 0 })
  assert.deepEqual(result.reportedMonthlyUsd, { observedCount: 2, unknownCount: 2, zeroCount: 1, total: 19 })
  assert.deepEqual(result.p50LatencyMs, { observedCount: 2, unknownCount: 2, zeroCount: 1, total: 80 })
  assert.equal(result.credits.none.total, null)
  assert.equal(result.credits.none.creditsPerObservedRow, null)
  assert.equal(result.credits.complete.zeroCount, 1)
  assert.equal(result.credits.complete.creditsPerObservedRow, 4.5)
  assert.equal(result.credits.partial.observedRows, 1)
  assert.equal(result.credits.partial.missingRows, 2)
  assert.equal(result.credits.partial.creditsPerObservedRow, 9)
  const onlyLegacy = aggregateTelemetryReceipts([legacy])
  assert.equal(onlyLegacy.reportedMonthlyUsd.total, null)
  assert.equal(onlyLegacy.counts.totalRequests, 0)
})

test('both telemetry versions reject extra, missing, unsafe and inconsistent fields', () => {
  const invalid = [
    { ...legacy, reportedActualCredits: null }, { ...legacy, counts: { ...legacy.counts, http403: 1 } },
    { ...partial, reportedActualCredits: null }, { ...receipt(missing), reportedActualCredits: 0 },
    { ...partial, reportedMonthlyUsd: 0 }, { ...partial, p50LatencyMs: 1 },
    { ...partial, measurementProvenance: { ...partial.measurementProvenance, p50LatencyMs: 'observed' } },
    ...[{ state: 'none' }, { observedRows: 3 }, { missingRows: -1 }, { state: 'complete' }].map(change =>
      ({ ...partial, creditCoverage: { ...partial.creditCoverage, ...change } })),
    ...[{ http2xx: 0 }, { statusUnknownRows: 0 }, { statusKnownRows: 2 }, { httpOtherKnown: 1 }].map(change =>
      ({ ...partial, counts: { ...partial.counts, ...change } })),
  ]
  for (const valid of [legacy, partial]) {
    for (const key of [null, 'counts', ...(valid === partial ? ['creditCoverage', 'measurementProvenance'] : [])]) {
      const fields = key ? valid[key] : valid
      const replace = value => key ? { ...valid, [key]: value } : value
      invalid.push(replace({ ...fields, token: 'SECRET' }), replace(null), replace([]))
      for (const field of Object.keys(fields)) {
        const copy = { ...fields }
        delete copy[field]
        invalid.push(replace(copy), replace({ ...fields, [field]: 'SECRET' }))
      }
    }
    for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, true]) {
      invalid.push({ ...valid, reportedActualCredits: value }, { ...valid, counts: { ...valid.counts, pdfRequests: value } })
    }
    invalid.push({ ...valid, counts: { ...valid.counts, pdfRequests: 100 } })
  }
  for (const input of [null, [], {}, ...invalid]) {
    assert.throws(() => parseTelemetryReceipt(input), RangeError)
    assert.throws(() => aggregateTelemetryReceipts([legacy, input]), RangeError)
  }
  const max = receipt(zero, { reportedMonthlyUsd: Number.MAX_SAFE_INTEGER })
  assert.throws(() => aggregateTelemetryReceipts([max, max]), RangeError)
})

test('telemetry and decision collections reject cross-schema receipts', () => {
  const decision = { schema: 'decision.receipt.v1', site: 'creditdiff', actorSource: 'human',
    decisionStage: 'reported_adoption', selectedOption: 'firecrawl', rejectedTopAlternative: 'none',
    primaryReasons: ['lower_latency'], workloadBucket: 'under_1k', hadNonZeroSavings: null, adoptionExplicitlyReported: true }
  assert.deepEqual(parseDecisionReceipt(decision), decision)
  assert.throws(() => parseTelemetryReceipt(decision), RangeError)
  assert.throws(() => aggregateTelemetryReceipts([partial, decision]), RangeError)
  for (const input of [legacy, partial, { ...decision, counts: partial.counts }]) {
    assert.throws(() => parseDecisionReceipt(input), RangeError)
    assert.throws(() => aggregateDecisionReceipts([decision, input]), RangeError)
  }
})
