import { PRICING } from './compare.mjs'

export const githubIssueUrl = 'https://github.com/WellDunDun/creditdiff/issues/new?template=community-benchmark-receipt.yml'

function bounded(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw RangeError('Invalid receipt measurement')
  return value
}

// Count one actual input run. Never project monthly repetitions or assumed 200s.
export function buildTelemetryReceipt(report, { reportedMonthlyUsd = 0, p50LatencyMs = 0 } = {}) {
  if (!Array.isArray(report.details) || !report.details.length) throw RangeError('Invalid receipt rows')
  const modes = new Map([['static', 0], ['js', 0], ['antibot', 0], ['stealth', 0]])
  const counts = { totalRequests: report.details.length, pdfRequests: 0, http200: 0, http403: 0, http429: 0, http5xx: 0 }
  let reportedActualCredits = 0
  for (const row of report.details) {
    if (!modes.has(row.mode)) throw RangeError('Invalid receipt mode')
    modes.set(row.mode, modes.get(row.mode) + 1)
    if (row.pdfPages > 0) counts.pdfRequests++
    if (row.actualCredits !== undefined) reportedActualCredits += bounded(row.actualCredits)
    if (!row.statusSupplied) continue
    if (row.status === 200) counts.http200++
    if (row.status === 403) counts.http403++
    if (row.status === 429) counts.http429++
    if (row.status >= 500 && row.status <= 599) counts.http5xx++
  }
  // Stable ordering breaks ties independently of the order of private input rows.
  const [[mode]] = [...modes].sort((a, b) => b[1] - a[1])
  return {
    schema: 'creditdiff.telemetry.v1',
    pricingSnapshot: PRICING.verified,
    provider: 'firecrawl',
    mode,
    counts,
    reportedActualCredits: bounded(reportedActualCredits),
    reportedMonthlyUsd: bounded(reportedMonthlyUsd),
    p50LatencyMs: bounded(p50LatencyMs),
  }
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

export function formatDecisionReceipt(input) {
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
  if (decisionStage === 'human_confirmed_selection' && !human) invalid()
  if (decisionStage === 'human_confirmed_stay_put' && (!human || selectedOption !== 'stay_current')) invalid()
  if (decisionStage === 'abstained' && selectedOption !== 'abstained') invalid()

  return {
    receipt,
    githubIssueUrl,
    instructions: 'Review the receipt and get human approval before pasting only the receipt JSON into a public GitHub issue. Nothing was sent.',
  }
}
