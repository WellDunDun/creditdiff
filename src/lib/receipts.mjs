import { PRICING } from './compare.mjs'

export const githubIssueUrl = 'https://github.com/WellDunDun/creditdiff/issues/new?template=community-benchmark-receipt.yml'

function bounded(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw RangeError('Invalid receipt measurement')
  return value
}

const v1 = 'creditdiff.telemetry.v1'
const v2 = 'creditdiff.telemetry.v2'
const modes = ['static', 'js', 'antibot', 'stealth']
const statusBuckets = ['http2xx', 'http403', 'http429', 'http5xx', 'httpOtherKnown']
const countKeys = ['totalRequests', 'pdfRequests', 'statusKnownRows', 'statusUnknownRows', ...statusBuckets]
const measurements = ['reportedMonthlyUsd', 'p50LatencyMs']
const baseKeys = ['schema', 'pricingSnapshot', 'provider', 'mode', 'counts', 'reportedActualCredits', ...measurements]
const zeros = keys => Object.fromEntries(keys.map(key => [key, 0]))
const coverageState = (observed, missing) => observed === 0 ? 'none' : missing === 0 ? 'complete' : 'partial'
const provenance = value => value === null ? 'unknown' : 'observed'

function statusBucket(status) {
  if (!Number.isInteger(status) || status < 100 || status > 599) throw RangeError('Invalid HTTP status')
  if (status >= 200 && status < 300) return 'http2xx'
  if (status === 403) return 'http403'
  if (status === 429) return 'http429'
  return status >= 500 ? 'http5xx' : 'httpOtherKnown'
}

// One input run. Neither modeled charges nor assumed HTTP 200s are observations.
export function buildTelemetryReceipt(report, { reportedMonthlyUsd = null, p50LatencyMs = null } = {}) {
  if (!Array.isArray(report.details) || !report.details.length) throw RangeError('Invalid receipt rows')
  const frequencies = zeros(modes)
  const counts = zeros(countKeys)
  counts.totalRequests = report.details.length
  let observedRows = 0
  let credits = 0
  for (const row of report.details) {
    if (!modes.includes(row.mode)) throw RangeError('Invalid receipt mode')
    frequencies[row.mode]++
    if (row.pdfPages > 0) counts.pdfRequests++
    if (row.actualCredits !== undefined) {
      observedRows++
      credits += bounded(row.actualCredits)
    }
    if (row.statusSupplied === true) {
      counts.statusKnownRows++
      counts[statusBucket(row.status)]++
    } else {
      counts.statusUnknownRows++
    }
  }
  const missingRows = counts.totalRequests - observedRows
  // Break ties in fixed mode order, independently of private input ordering.
  const mode = modes.reduce((best, key) => frequencies[key] > frequencies[best] ? key : best)
  return parseTelemetryReceipt({
    schema: v2, pricingSnapshot: PRICING.verified, provider: 'firecrawl', mode, counts,
    creditCoverage: { observedRows, missingRows, state: coverageState(observedRows, missingRows) },
    reportedActualCredits: observedRows ? credits : null,
    reportedMonthlyUsd, p50LatencyMs,
    measurementProvenance: {
      reportedMonthlyUsd: provenance(reportedMonthlyUsd),
      p50LatencyMs: provenance(p50LatencyMs),
    },
  })
}

function invalidTelemetry() {
  throw RangeError('Invalid telemetry receipt')
}

// Only copy named JSON fields, including at nested object boundaries.
function closed(input, keys) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input, key))) invalidTelemetry()
  return Object.fromEntries(keys.map(key => [key, input[key]]))
}

export function parseTelemetryReceipt(input) {
  const legacy = input?.schema === v1
  const receipt = closed(input, legacy ? baseKeys : [...baseKeys, 'creditCoverage', 'measurementProvenance'])
  if (![v1, v2].includes(receipt.schema) || receipt.provider !== 'firecrawl' ||
      receipt.pricingSnapshot !== PRICING.verified || !modes.includes(receipt.mode)) invalidTelemetry()

  const buckets = legacy ? ['http200', 'http403', 'http429', 'http5xx'] : statusBuckets
  const counts = closed(receipt.counts, legacy ? ['totalRequests', 'pdfRequests', ...buckets] : countKeys)
  receipt.counts = counts
  for (const value of Object.values(counts)) bounded(value)
  const { totalRequests, pdfRequests, statusKnownRows, statusUnknownRows } = counts
  if (!totalRequests || pdfRequests > totalRequests) invalidTelemetry()
  const bucketSum = buckets.reduce((sum, key) => sum + counts[key], 0)
  if (legacy) {
    // v1 has no coverage data. Even positive legacy measurements stay quarantined.
    if (bucketSum > totalRequests) invalidTelemetry()
    for (const key of ['reportedActualCredits', ...measurements]) bounded(receipt[key])
    return receipt
  }

  if (bucketSum !== statusKnownRows || statusKnownRows + statusUnknownRows !== totalRequests) invalidTelemetry()
  receipt.creditCoverage = closed(receipt.creditCoverage, ['observedRows', 'missingRows', 'state'])
  const { observedRows, missingRows, state } = receipt.creditCoverage
  if (bounded(observedRows) + bounded(missingRows) !== totalRequests ||
      state !== coverageState(observedRows, missingRows) ||
      (receipt.reportedActualCredits === null) !== (observedRows === 0)) invalidTelemetry()
  if (observedRows) bounded(receipt.reportedActualCredits)

  receipt.measurementProvenance = closed(receipt.measurementProvenance, measurements)
  for (const key of measurements) {
    if (receipt[key] !== null) bounded(receipt[key])
    if (receipt.measurementProvenance[key] !== provenance(receipt[key])) invalidTelemetry()
  }
  return receipt
}

function emptyMeasurement() {
  return { observedCount: 0, unknownCount: 0, zeroCount: 0, total: null }
}

function accumulate(summary, value) {
  if (value === null) {
    summary.unknownCount++
    return
  }
  summary.observedCount++
  if (value === 0) summary.zeroCount++
  summary.total = bounded((summary.total ?? 0) + value)
}

export function aggregateTelemetryReceipts(receipts) {
  if (!Array.isArray(receipts)) invalidTelemetry()
  const credits = Object.fromEntries(['none', 'partial', 'complete'].map(state => [
    state, { ...emptyMeasurement(), observedRows: 0, missingRows: 0, creditsPerObservedRow: null },
  ]))
  const result = {
    v2Count: 0, legacyV1ExcludedCount: 0, counts: zeros(countKeys), credits,
    reportedMonthlyUsd: emptyMeasurement(), p50LatencyMs: emptyMeasurement(),
  }
  for (const input of receipts) {
    const receipt = parseTelemetryReceipt(input)
    if (receipt.schema === v1) {
      result.legacyV1ExcludedCount++
      continue
    }
    result.v2Count++
    for (const key of countKeys) result.counts[key] = bounded(result.counts[key] + receipt.counts[key])
    for (const key of measurements) accumulate(result[key], receipt[key])
    const { state, observedRows, missingRows } = receipt.creditCoverage
    const group = credits[state]
    accumulate(group, receipt.reportedActualCredits)
    group.observedRows += observedRows
    group.missingRows += missingRows
  }
  for (const group of Object.values(credits)) {
    if (group.observedRows) group.creditsPerObservedRow = group.total / group.observedRows
  }
  return result
}

const options = ['firecrawl', 'context-dev', 'bright-data', 'scraperapi', 'scrapingbee',
  'zenrows', 'apify', 'playwright', 'dataforseo', 'stay_current', 'unknown']
const reasons = ['lower_total_cost', 'pdf_credit_multiplier', 'reddit_domain_403', 'json_extraction_accuracy',
  'lower_latency', 'free_tier_sufficient', 'stay_put_avoid_migration', 'needs_enterprise_sla', 'abstained', 'unknown']
const choice = values => ({ type: 'string', enum: values })

export const decisionProperties = {
  schema: choice(['decision.receipt.v1']),
  site: choice(['creditdiff']),
  actorSource: choice(['human', 'agent', 'human-assisted', 'unknown']),
  decisionStage: choice(['agent_recommendation', 'human_confirmed_selection', 'human_confirmed_stay_put',
    'reported_adoption', 'abstained', 'unknown']),
  selectedOption: choice([...options, 'abstained']),
  rejectedTopAlternative: choice([...options, 'none']),
  primaryReasons: { type: 'array', items: choice(reasons), minItems: 1, maxItems: 4, uniqueItems: true },
  workloadBucket: choice(['under_1k', '1k_to_10k', '10k_to_50k', '50k_to_250k', '250k_plus', 'unknown']),
  hadNonZeroSavings: { type: ['boolean', 'null'] },
  adoptionExplicitlyReported: { type: 'boolean', default: false },
  agentHost: choice(['none', 'claude_code', 'codex', 'cursor', 'browser_webmcp', 'cli', 'other', 'unknown']),
}

export const decisionSchema = {
  type: 'object',
  properties: decisionProperties,
  required: Object.keys(decisionProperties).filter(key => key !== 'agentHost' && key !== 'adoptionExplicitlyReported'),
  additionalProperties: false,
}

export function parseDecisionReceipt(input) {
  const invalid = () => { throw RangeError('Invalid decision receipt') }
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !Object.hasOwn(decisionProperties, key)) ||
      decisionSchema.required.some(key => !Object.hasOwn(input, key))) invalid()

  const receipt = {}
  for (const [key, field] of Object.entries(decisionProperties)) {
    if (key === 'agentHost' && !Object.hasOwn(input, key)) continue
    const value = Object.hasOwn(input, key) ? input[key] : field.default
    if (key === 'primaryReasons') {
      if (!Array.isArray(value) || value.length < field.minItems || value.length > field.maxItems) invalid()
      const items = [...value]
      if (new Set(items).size !== items.length || items.some(item => !field.items.enum.includes(item))) invalid()
      receipt[key] = items
      continue
    }
    if (field.enum) {
      if (!field.enum.includes(value)) invalid()
    } else if (typeof value !== 'boolean' && !(key === 'hadNonZeroSavings' && value === null)) {
      invalid()
    }
    receipt[key] = value
  }

  const { actorSource, decisionStage, selectedOption, adoptionExplicitlyReported } = receipt
  const human = actorSource === 'human' || actorSource === 'human-assisted'
  if (adoptionExplicitlyReported !== (decisionStage === 'reported_adoption')) invalid()
  if (adoptionExplicitlyReported && (!human || ['unknown', 'abstained'].includes(selectedOption))) invalid()
  if (decisionStage === 'human_confirmed_selection' &&
      (!human || ['unknown', 'abstained', 'stay_current'].includes(selectedOption))) invalid()
  if (decisionStage === 'agent_recommendation' &&
      (!['agent', 'human-assisted'].includes(actorSource) || selectedOption === 'abstained')) invalid()
  if (decisionStage === 'human_confirmed_stay_put' && (!human || selectedOption !== 'stay_current')) invalid()
  if (decisionStage === 'abstained' && selectedOption !== 'abstained') invalid()

  return receipt
}

export function aggregateDecisionReceipts(receipts) {
  if (!Array.isArray(receipts)) throw RangeError('Invalid decision receipts')
  const byDecisionStage = zeros(decisionProperties.decisionStage.enum)
  const byActorSource = zeros(decisionProperties.actorSource.enum)
  for (const input of receipts) {
    const { actorSource, decisionStage } = parseDecisionReceipt(input)
    byDecisionStage[decisionStage]++
    byActorSource[actorSource]++
  }
  return {
    byDecisionStage, byActorSource,
    confirmedSelections: byDecisionStage.human_confirmed_selection,
    reportedAdoptions: byDecisionStage.reported_adoption,
  }
}

export function formatDecisionReceipt(input) {
  return {
    receipt: parseDecisionReceipt(input),
    githubIssueUrl,
    instructions: 'Review the receipt and get human approval before pasting only the receipt JSON into a public GitHub issue. Nothing was sent.',
  }
}
