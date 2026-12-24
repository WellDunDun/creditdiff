import { createInterface } from 'node:readline'
import { once } from 'node:events'
import pkg from '../../package.json' with { type: 'json' }
import { audit, history, parseWorkload } from './audit.mjs'
import { compareWorkloads, defaults, PRICING } from './compare.mjs'
import { decisionSchema, formatDecisionReceipt } from './receipts.mjs'
import { guidedRows, guides } from './guides.mjs'

const integer = (description, minimum = 1) => ({ type: 'integer', description, minimum, maximum: Number.MAX_SAFE_INTEGER })
const decimal = (description, minimum, value) => ({ type: 'number', description, minimum, maximum: Number.MAX_SAFE_INTEGER, default: value })
const choice = (description, values, value) => ({ type: 'string', description, enum: values, default: value })
const concurrency = integer('Concurrent requests')
const apifyCuScale = decimal('Apify compute unit multiplier', 0.1, defaults.apifyCuScale)

function tool(name, description, properties, run) {
  const required = Object.keys(properties).filter(key => !Object.hasOwn(properties[key], 'default'))
  const inputSchema = { type: 'object', properties, required, additionalProperties: false }
  return descriptor(name, description, inputSchema, args => run(parse(properties, args)))
}

function descriptor(name, description, inputSchema, run) {
  const annotations = { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  return { name: 'creditdiff_' + name, description, inputSchema, annotations, run }
}

const tools = [
  tool('compare_costs', 'Compare modeled paid-plan monthly USD estimates for seven scraping APIs and self-managed Playwright.', {
    pages: integer('Successful pages per month'),
    mode: choice('Rendering mode', ['static', 'js', 'antibot', 'stealth'], defaults.mode),
    billing: choice('Billing period', ['monthly', 'annual'], defaults.billing),
    concurrency: { ...concurrency, default: defaults.concurrency },
    retryFactor: decimal('Attempts per success', 1, defaults.retryFactor),
    mbPerPage: decimal('MB per attempt', 0, defaults.mbPerPage),
    apifyCuScale,
  }, input => {
    const { rows, ...result } = compareWorkloads(input)
    return { verified: PRICING.verified, currency: PRICING.currency, ...result, rows: guidedRows(rows),
      guideUrl: guides.calculator, comparisonUrl: guides.comparison }
  }),
  tool('audit_workload', 'Replay sanitized HTTP(S) URLs, sitemap XML or JSONL locally without fetching. Returns aggregate modeled totals, status provenance and paid-plan scope.', {
    workload: { type: 'string', minLength: 1, maxLength: 500000, description: 'Workload text with private tokens removed' },
    runsPerMonth: { ...integer('Workload repetitions per month'), default: 1 },
    concurrency: { ...concurrency, default: 5 }, apifyCuScale,
    compareSnapshot: choice('Firecrawl baseline month for comparison with December 2026', ['2026-07', '2026-10'], '2026-10'),
  }, ({ workload, runsPerMonth, compareSnapshot, ...options }) => {
    const report = audit(parseWorkload(workload), { ...options, monthlyScale: runsPerMonth, from: compareSnapshot })
    const { verified, monthlyScale, concurrency, apifyCuScale, requests, successes, cu, gb, summary,
      statusProvenance, pricingScope, brightDataBilling,
      winner, savings, savingsSuppressedReason, comparability, changes, rows } = report
    return { verified, monthlyScale, concurrency, apifyCuScale, requests, successes, cu, gb, summary,
      statusProvenance, pricingScope, brightDataBilling,
      winner, savings, savingsSuppressedReason, comparability, changes, rows: guidedRows(rows),
      guideUrl: guides.audit, comparisonUrl: guides.comparison }
  }),
  tool('pdf_cost', 'Calculate Firecrawl and Context.dev PDF, OCR and JSON credits per document and month.', {
    pdfCount: integer('PDFs per month'), avgPagesPerPdf: integer('Whole pages per PDF'),
    ocrPages: { ...integer('OCR pages per PDF, up to the document length', 0), default: 0 },
    jsonExtract: { type: 'boolean', description: 'Extract JSON from each PDF', default: false },
  }, ({ pdfCount, avgPagesPerPdf, ocrPages, jsonExtract }) => {
    const sample = { url: 'https://example.org/document.pdf', pdfPages: avgPagesPerPdf, ocrPages, jsonExtract }
    const report = audit(parseWorkload(JSON.stringify(sample)), { monthlyScale: pdfCount })
    const { credits } = report.details[0]
    const perPdf = { firecrawl: credits.Firecrawl, contextDev: credits['Context.dev'] }
    return { verified: report.verified, pdfCount, perPdf,
      breakdownPerPdf: {
        firecrawl: { base: avgPagesPerPdf, ocr: 0, json: perPdf.firecrawl - avgPagesPerPdf },
        contextDev: { base: 1, ocr: ocrPages, json: perPdf.contextDev - 1 - ocrPages },
      },
      monthlyCredits: { firecrawl: perPdf.firecrawl * pdfCount, contextDev: perPdf.contextDev * pdfCount },
      guideUrl: guides.pdf, comparisonUrl: guides.comparison }
  }),
  descriptor('format_decision_receipt', 'Format a self-reported decision.receipt.v1 offline for optional manual GitHub submission. Only report adoption when a human explicitly confirms it. Never sends data.',
    decisionSchema, formatDecisionReceipt),
  tool('list_pricing_changes', 'List dated Firecrawl billing rules with published sources.', {},
    () => ({ provider: 'Firecrawl', changes: history, guideUrl: guides.changes })),
]

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
function parse(properties, args) {
  if (!object(args) || Object.keys(args).some(key => !Object.hasOwn(properties, key))) throw RangeError()
  return Object.fromEntries(Object.entries(properties).map(([key, field]) => {
    const value = Object.hasOwn(args, key) ? args[key] : field.default
    if (field.type === 'integer' ? !Number.isSafeInteger(value) : typeof value !== field.type) throw RangeError()
    if (typeof value === 'number' && (!Number.isFinite(value) || value < field.minimum || value > field.maximum)) throw RangeError()
    if (field.enum && !field.enum.includes(value)) throw RangeError()
    if (typeof value === 'string' && (value.length < field.minLength || value.length > field.maxLength)) throw RangeError()
    return [key, value]
  }))
}

function content(structuredContent, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent, ...(isError && { isError }) }
}

const error = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })
function respond(line) {
  let request
  try { request = JSON.parse(line) } catch { return error(null, -32700, 'Parse error') }
  if (!object(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string' ||
      (request.id != null && typeof request.id !== 'string' && !Number.isFinite(request.id))) {
    return error(null, -32600, 'Invalid request')
  }
  const { id, method, params = {} } = request
  if (id === undefined) return // Includes notifications/initialized.
  const ok = result => ({ jsonrpc: '2.0', id, result })
  if (!object(params)) return error(id, -32602, 'Invalid params')
  switch (method) {
    case 'initialize':
      return ok({ protocolVersion: typeof params.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.protocolVersion)
        ? params.protocolVersion : '2025-03-26', serverInfo: { name: 'creditdiff', version: pkg.version }, capabilities: { tools: {} } })
    case 'ping': return ok({})
    case 'tools/list': return ok({ tools: tools.map(({ run, ...descriptor }) => descriptor) })
    case 'tools/call': {
      const tool = tools.find(t => t.name === params.name)
      if (!tool) return error(id, -32602, 'Unknown tool')
      try {
        return ok(content(tool.run(params.arguments === undefined ? {} : params.arguments)))
      } catch {
        return ok(content({ error: 'Check the input format, ranges and workload size.' }, true))
      }
    }
    default: return error(id, -32601, 'Method not found')
  }
}

export async function serve() {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false })
  for await (const line of lines) {
    const response = respond(line)
    if (response && !process.stdout.write(JSON.stringify(response) + '\n')) await once(process.stdout, 'drain')
  }
}
