import snapshot from '../data/pricing.json' with { type: 'json' }
export const PRICING = snapshot

export const defaults = {
  pages: 50000, mode: 'antibot', billing: 'monthly', concurrency: 20, retryFactor: 1, apifyCuScale: 1,
  vps: 40, proxyPerGb: 4, mbPerPage: 1.5, opsHours: 4, hourlyRate: 80
}

function unlockerMonthly(billableCount) {
  const u = PRICING.unlocker
  const payg = billableCount * u.paygPerThousand / 1000
  const scale = u.scaleMonthly + Math.max(0, billableCount - u.included) * u.extraPerThousand / 1000
  return Number(Math.min(payg, scale).toFixed(4))
}

export function buildPricingScope() {
  return {
    scope: PRICING.scope,
    rateSnapshotDate: PRICING.verified,
    rateSnapshotNote: 'Pricing verified date is a published rate snapshot, not outcome or invoice proof.',
    paidOnlyExclusions: 'Models paid recurring plans and no-minimum PAYG only. Excludes free tiers and conditional free+pack paths (e.g., eligible single-team Firecrawl Free 1,000 credits/mo at $0 + $5/2,500 packs at concurrency 2, Context.dev 1,000/mo free, Bright Data 5,000/mo free, Apify $5 free). Rankings are modeled paid-plan estimates, not lowest all-plan cost or actual bill savings.',
  }
}

export function brightDataBilling(requests, successes) {
  return {
    defaultMode: 'success-count-estimate',
    successCountMonthlyUsd: unlockerMonthly(successes),
    allAttemptsMonthlyUsd: unlockerMonthly(requests),
    caveat: 'Default Web Unlocker bills target successes; enabling custom zone features bills 100% of attempts, and provider HTTP 200 differs from target x-brd-status-code. Estimates are not invoices.',
    sources: [
      'https://docs.brightdata.com/products/web-unlocker/introduction#faq',
      'https://docs.brightdata.com/products/web-unlocker/send-your-first-request',
    ],
  }
}

/**
 * @typedef {{ name: string, credits?: number, packs?: number } & (
 *   { monthly: number, perThousand: number, plan: string, reason?: never } |
 *   { monthly: null, perThousand: null, reason: string, plan?: never }
 * )} Estimate
 * @returns {{ requests: number, rows: Estimate[], insight: string, pricingScope: ReturnType<typeof buildPricingScope>, brightDataBilling: ReturnType<typeof brightDataBilling> }}
 */
export function compareWorkloads(input = {}) {
  const state = { ...defaults, ...input }
  const { pages, mode, billing, retryFactor } = state
  if (!['static','js','antibot','stealth'].includes(mode)) throw RangeError('Invalid mode')
  if (!['monthly','annual'].includes(billing)) throw RangeError('Invalid billing')
  for (const key of Object.keys(defaults)) {
    if (typeof defaults[key] !== 'number') continue
    const n = state[key]
    const integer = key === 'pages' || key === 'concurrency'
    const min = integer || key === 'retryFactor' ? 1 : key === 'apifyCuScale' ? 0.1 : 0
    if (!Number.isFinite(n) || n > Number.MAX_SAFE_INTEGER ||
        n < min || (integer && !Number.isInteger(n))) {
      throw RangeError('Invalid value for ' + key)
    }
  }
  // Round fractional attempts up, avoiding floating point artifacts like 100 * 1.1.
  const [digits, fraction = ''] = String(retryFactor).split('.')
  const denominator = 10n ** BigInt(fraction.length)
  const requests = Number((BigInt(pages) * BigInt(digits + fraction) + denominator - 1n) / denominator)
  return {
    ...priceTotals(state, requests, pages),
    pricingScope: buildPricingScope(),
    brightDataBilling: brightDataBilling(requests, pages),
  }
}

// Pick one plan per provider after aggregating every mode in a mixed workload.
/** @returns {{ requests: number, rows: Estimate[], insight: string }} */
export function priceTotals(state, requests, successes, totals, vendors = PRICING.vendors) {
  const { pages, mode, billing, concurrency, vps, proxyPerGb, mbPerPage, opsHours, hourlyRate } = state
  const rows = vendors.map(({name, rates, plans, packPrice, paygPerThousand}) => {
    const credits = totals?.credits[name] ?? requests * rates[mode]
    if (!Number.isSafeInteger(credits)) throw RangeError('Workload too large')
    const [, ceiling,,, limit, topPack] = plans.at(-1)
    const reasons = []
    if (credits > ceiling) reasons.push('above ' + ceiling.toLocaleString('en-US') + ' credits')
    if (concurrency > limit) reasons.push('concurrency exceeds ' + limit)
    if (reasons.length) {
      const modelCutoffOnly = credits > ceiling && concurrency <= limit && Boolean(topPack)
      const reason = modelCutoffOnly
        ? 'Model cutoff — above ' + ceiling.toLocaleString('en-US') + ' included credits (documented top-ups or custom plan not auto-modeled)'
        : 'Enterprise quote required — ' + reasons.join(', ')
      return {name, credits, monthly:null, perThousand:null, reason}
    }
    const options = []
    for (const [plan, included, price, annual, max, pack] of plans) {
      if (max < concurrency) continue
      if (plan === 'PAYG') {
        options.push({ name, credits, plan, packs:0, monthly:credits * paygPerThousand / 1000, included })
        continue
      }
      if (!pack && credits > included) continue
      const packs = pack ? Math.ceil(Math.max(0, credits - included) / pack) : 0
      const monthly = (billing === 'annual' ? annual ?? price : price) + (packs ? packs * packPrice : 0)
      options.push({ name, credits, plan, packs, monthly, included })
    }
    const { included, ...best } = options.sort((a,b) => a.monthly - b.monthly || b.included - a.included || a.packs - b.packs)[0]
    return best
  })
  rows.push(apifyCost(state, requests, totals))
  const u = PRICING.unlocker
  const payg = successes * u.paygPerThousand / 1000
  const scale = u.scaleMonthly + Math.max(0, successes - u.included) * u.extraPerThousand / 1000
  rows.push({ name:u.name, plan:payg <= scale ? 'PAYG' : 'Scale', monthly:Math.min(payg, scale) })
  rows.push({ name:'Self-managed Playwright', plan:'Proxy + ops',
    monthly:vps + requests * mbPerPage / 1024 * proxyPerGb + opsHours * hourlyRate })
  for (const row of rows) {
    if (row.monthly === null) continue
    row.perThousand = row.monthly * 1000 / pages
    if (!(Math.max(row.monthly, row.perThousand) <= Number.MAX_SAFE_INTEGER / 100)) throw RangeError('Cost too large')
  }
  rows.sort((a,b) => (a.monthly ?? Infinity) - (b.monthly ?? Infinity))
  const crossover = Math.floor(u.scaleMonthly * 1000 / u.paygPerThousand) + 1
  return { requests, rows, insight:'Bright Data Scale first beats PAYG at ' + crossover.toLocaleString('en-US') + ' successful pages/month.' }
}

function apifyCost({ mode, billing, concurrency, apifyCuScale, mbPerPage }, requests, totals) {
  const { name, plans, baseCuPer1k, residentialModes } = PRICING.apify
  const cu = totals?.cu ?? requests / 1000 * baseCuPer1k[mode] * apifyCuScale
  const gb = totals?.gb ?? (residentialModes.includes(mode) ? requests * mbPerPage / 1024 : 0)
  const usageFor = plan => cu * plan.cuRate + gb * plan.resProxyPerGb
  let best
  for (const plan of plans) {
    if (concurrency > plan.concurrency) continue
    const usage = usageFor(plan)
    if (usage > plan.maxSpendLimit) continue
    const monthly = billing === 'annual'
      ? plan.annualPrice + Math.max(0, usage - plan.includedUsage)
      : Math.max(plan.includedUsage, usage)
    if (!best || monthly < best.monthly) best = { name, plan:plan.plan, monthly }
  }
  if (best) return best
  const top = plans.at(-1)
  const reasons = []
  if (concurrency > top.concurrency) reasons.push('concurrency exceeds ' + top.concurrency)
  if (usageFor(top) > top.maxSpendLimit) reasons.push(top.plan + ' usage exceeds $' + top.maxSpendLimit.toLocaleString('en-US') + ' monthly spend limit')
  return { name, monthly:null, perThousand:null, reason:'Enterprise quote required — ' + reasons.join(', ') }
}
