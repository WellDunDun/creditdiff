import { defaults, PRICING, priceTotals } from './compare.mjs'

export const history = [
  { date: '2025-05-08', rule: 'Enhanced Mode costs 5 credits', source: 'https://www.firecrawl.dev/changelog/may5' },
  { date: '2026-08-17', rule: 'Enhanced Mode returns to 1 credit', source: 'https://www.firecrawl.dev/changelog/may5' },
  { date: '2026-10-29', rule: 'Hobby includes 5,000 credits', source: 'https://www.firecrawl.dev/blog/web-search-api' },
  { date: '2026-12-21', rule: 'Hobby includes 15,000 credits', source: 'https://www.firecrawl.dev/blog/best-enterprise-scraping-services' },
]
export const sources = Object.fromEntries([...PRICING.vendors, PRICING.apify, PRICING.unlocker].map(v => [v.name, v.sources]))

function integer(n, min = 1, max = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(n) && n >= min && n <= max
}

function classify(url) {
  const path = url.hostname + url.pathname + url.hash
  if (/\bstealth\b/i.test(path)) return 'stealth'
  if (/\b(amazon|ebay|protected|antibot|captcha|cloudflare|shop|products?)\b/i.test(path)) return 'antibot'
  if (/\b(app|dashboard|spa|react|angular|js)\b|#\//i.test(path)) return 'js'
  return 'static'
}

function parseLine(text, line) {
  const invalid = field => { throw Error('Line ' + line + ': invalid ' + field) }
  let data
  if (text.startsWith('{')) {
    try { data = JSON.parse(text) } catch { invalid('JSON') }
  } else {
    const match = /^(\S+?)(?:(?:\s+|,\s*)(?:pages=)?(\d+))?$/.exec(text)
    if (!match) invalid('URL or page count')
    data = { url: match[1], pdfPages: match[2] && Number(match[2]) }
  }
  if (typeof data.url !== 'string' || !/^https?:\/\/[^\s]+$/i.test(data.url)) invalid('HTTP(S) URL')
  let url
  try { url = new URL(data.url) } catch { invalid('URL') }
  if (url.username || url.password) invalid('URL with credentials')
  const { status = 200, actualCredits, ocrPages = 0 } = data
  const mode = data.mode === 'pdf' ? 'static' : data.mode ?? classify(url)
  if (!['static','js','antibot','stealth'].includes(mode)) invalid('mode')
  const jsonExtract = data.jsonExtract ?? (url.searchParams.get('format') === 'json' || url.searchParams.get('jsonExtract') === 'true')
  if (typeof jsonExtract !== 'boolean') invalid('jsonExtract')
  if (!integer(status, 100, 599)) invalid('status')
  if (actualCredits !== undefined && !integer(actualCredits, 0)) invalid('actualCredits')
  const pdf = /\.pdf$/i.test(url.pathname) || data.mode === 'pdf' || data.pdfPages !== undefined
  const pdfPages = pdf ? (data.pdfPages === undefined ? 1 : data.pdfPages) : 0
  if (pdf && !integer(pdfPages)) invalid('pdfPages')
  if (!integer(ocrPages, 0, pdfPages)) invalid('ocrPages')
  return { url:data.url, mode, status, jsonExtract, pdfPages, ocrPages, actualCredits, line }
}

// Read only URL entries. Never resolve XML entities, sitemap indexes or network references.
function sitemap(xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('XML declarations with entities are unsupported')
  const clean = xml.replace(/<!--[\s\S]*?-->/g, '')
  if (!/<(?:[\w-]+:)?urlset\b/i.test(clean)) throw Error('Use a sitemap urlset, not an index')
  const entries = clean.matchAll(/<((?:[\w-]+:)?)(?:url)\b[^>]*>([\s\S]*?)<\/\1url\s*>/gi)
  const entities = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}
  return Array.from(entries, ([, prefix, body], i) => {
    const loc = body.match(new RegExp('<'+prefix+'loc\\b[^>]*>([\\s\\S]*?)</'+prefix+'loc\\s*>','i'))?.[1].trim()
    if (!loc) throw Error('Missing sitemap location at entry ' + (i+1))
    const raw = loc.startsWith('<![CDATA[') ? loc.slice(9,-3) : loc.replace(/&(amp|lt|gt|apos|quot|#x[\da-f]+|#\d+);/gi,
      (_, key) => entities[key] ?? String.fromCodePoint(Number(key.replace(/^#x/i,'0x').replace(/^#/,''))))
    return parseLine(JSON.stringify({url:raw}), i+1)
  })
}

export function parseWorkload(text) {
  const records = text.trimStart().startsWith('<') ? sitemap(text) :
    text.split(/\r?\n/).flatMap((s,i) => s.trim() ? [parseLine(s.trim(), i+1)] : [])
  if (!records.length) throw Error('Add a URL list, JSONL log or sitemap first.')
  return records
}

function firecrawl(record, enhanced = 1) {
  if ([401,403,429].includes(record.status)) return 0
  const base = ['stealth','antibot'].includes(record.mode) ? enhanced : 1
  return (record.pdfPages || 1) * (base + (record.jsonExtract ? 4 : 0))
}

function explain(record) {
  const { mode, status, jsonExtract, ocrPages } = record
  const success = status >= 200 && status < 300
  const credits = Object.fromEntries(PRICING.vendors.map(v => [v.name, v.rates[mode]]))
  if (![200,404,410].includes(status)) credits.ScrapingBee = 0
  if (![200,404].includes(status)) credits.ScraperAPI = 0
  if (!success && ![404,410].includes(status)) credits.ZenRows = 0
  credits.Firecrawl = firecrawl(record)
  credits['Context.dev'] = success ? 1 + ocrPages + (jsonExtract ? 4 : 0) : Number(status === 404)
  return { ...record, success, credits, billed:record.actualCredits ?? credits.Firecrawl }
}

function change(records, totals, state, requests, successes, from, to, scale) {
  // Isolate the two documented changes. Hold other prices and pack sizes fixed.
  function snapshot(month) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < '2025-05' || month > '2026-12') throw Error('Use YYYY-MM from 2025-05 through 2026-12')
    const enhanced = month < '2026-08' ? 5 : 1
    const hobby = month < '2026-12' ? 5000 : 15000
    const credits = records.reduce((n,r) => n + firecrawl(r, enhanced),0) * scale
    const vendor = structuredClone(PRICING.vendors.find(v => v.name === 'Firecrawl'))
    vendor.plans[0][1] = hobby
    const usage = { ...totals, credits:{ Firecrawl:credits } }
    const row = priceTotals(state, requests, successes, usage, [vendor]).rows.find(r => r.name === 'Firecrawl')
    if (!row) throw Error('Missing Firecrawl pricing')
    return { month, enhanced, hobby, ...row, credits }
  }
  const before = snapshot(from), after = snapshot(to)
  if (from >= to) throw Error('Choose a later end month')
  const delta = before.monthly == null || after.monthly == null ? null : after.monthly - before.monthly
  return { before, after, delta, history, assumption:'Isolated Firecrawl rules, other rates fixed. October Hobby allowance assumed for earlier months.' }
}

export function audit(records, { monthlyScale = 1, concurrency = 5, apifyCuScale = 1, from = '2026-10', to = '2026-12' } = {}) {
  if (!records.length || !integer(monthlyScale) || !integer(concurrency) || !Number.isFinite(apifyCuScale) || apifyCuScale < 0.1) throw Error('Use positive whole runs and concurrency, and a CU multiplier of at least 0.1.')
  const details = records.map(explain)
  const sum = fn => details.reduce((total,r) => total + fn(r), 0)
  const requests = details.length * monthlyScale
  const successes = sum(r => Number(r.success)) * monthlyScale
  const state = { ...defaults, pages:successes || requests, concurrency, apifyCuScale }
  const credits = Object.fromEntries(PRICING.vendors.map(v => [v.name, sum(r => r.credits[v.name]) * monthlyScale]))
  const cu = sum(r => PRICING.apify.baseCuPer1k[r.mode] * 100) * monthlyScale / 100000 * apifyCuScale
  if (!Number.isSafeInteger(requests) || !Number.isFinite(cu)) throw Error('Workload too large')
  const gb = sum(r => PRICING.apify.residentialModes.includes(r.mode) ? 1 : 0) * monthlyScale * state.mbPerPage / 1024
  const totals = {credits, cu, gb}
  const { rows } = priceTotals(state, requests, successes, totals)
  const observed = sum(r => r.actualCredits ?? 0)
  const observedCount = sum(r => Number(r.actualCredits !== undefined))
  const billed = sum(r => r.billed)
  if (!integer(billed * monthlyScale,0)) throw Error('Workload too large')
  const current = rows.find(r => r.name === 'Firecrawl').monthly
  const savings = current == null ? null : current - rows[0].monthly
  const changes = change(records, totals, state, requests, successes, from, to, monthlyScale)
  return { verified:PRICING.verified, sources, monthlyScale, concurrency, apifyCuScale, requests, successes, cu, gb,
    summary:{ advertised:details.length, observed, observedCount, billed, modeled:credits.Firecrawl/monthlyScale, delta:billed-details.length },
    rows, savings, changes, details }
}
