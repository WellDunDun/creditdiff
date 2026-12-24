#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { buildTelemetryReceipt } from '../src/lib/receipts.mjs'
import { guides } from '../src/lib/guides.mjs'
import { parseArgs } from 'node:util'
import { compareWorkloads, PRICING } from '../src/lib/compare.mjs'
import { parseWorkload, audit, sources } from '../src/lib/audit.mjs'

const help = `CreditDiff · local scraping API billing estimates in USD
creditdiff compare --pages 100000 --mode static|js|antibot|stealth [--billing monthly|annual] [--retry 1]
creditdiff audit <file.txt|file.jsonl|sitemap.xml> [--monthly-scale 1] [--export-receipt]
creditdiff diff <file> --from 2026-10 --to 2026-12 [--monthly-scale 1]
creditdiff mcp  (local read-only MCP server over stdio)
Compare, audit and diff accept --concurrency N, --apify-cu-scale N and --json.
Use --sample instead of a file to replay the 25-URL benchmark.`
const usd = n => n == null ? 'quote required' : '$' + n.toFixed(n > 0 && n < 1 ? 4 : 2)
const signed = n => n > 0 ? '+' + n : String(n)
const price = r => r.reason?.startsWith('Model cutoff') ? 'unmodeled' : usd(r.monthly)
const plans = rows => rows.map(r => [r.name, price(r), r.plan ?? r.reason, r.credits == null ? '' : r.credits + ' credits', r.partial ? '[' + r.coverageNote + ']' : ''].filter(Boolean).join('  ').trimEnd())
function changes({before,after,delta,assumption,history}) {
  return [
    ...[before,after].map(r => r.month+'  Firecrawl '+r.credits+' credits · '+(r.plan ?? r.reason)+' · '+price(r)+' (Hobby '+r.hobby+', enhanced '+r.enhanced+'×)'),
    'Monthly change '+(delta == null ? 'unavailable' : usd(delta)), assumption, ...history.map(r => [r.date,r.rule,r.source].join(' · '))
  ]
}

async function main([command,...args]) {
  if (!command || command === '--help' || args.includes('--help')) return console.log(help)
  if (command === 'mcp') {
    if (args.length) throw Error('Usage: creditdiff mcp')
    const { serve } = await import('../src/lib/mcp.mjs')
    return serve()
  }
  if (!['compare','audit','diff'].includes(command)) throw Error('Unknown command. See --help.')
  const compare = command === 'compare'
  const flags = ['concurrency','apify-cu-scale', ...(compare ? ['pages','mode','billing','retry'] : ['monthly-scale']), ...(command === 'diff' ? ['from','to'] : [])]
  const options = Object.fromEntries(flags.map(key => [key,{type:'string'}]))
  options.json = {type:'boolean'}
  if (command === 'audit') options['export-receipt'] = {type:'boolean'}
  if (!compare) options.sample = {type:'boolean'}
  const {values:v,positionals} = parseArgs({args,options,allowPositionals:true})
  if (positionals.length !== (compare || v.sample ? 0 : 1)) throw Error(help)
  const params = { concurrency:Number(v.concurrency ?? (compare ? 20 : 5)), apifyCuScale:Number(v['apify-cu-scale'] ?? 1) }
  let result, lines
  if (compare) {
    result = { ...compareWorkloads({...params, pages:Number(v.pages ?? 50000), mode:v.mode ?? 'antibot',
      billing:v.billing ?? 'monthly', retryFactor:Number(v.retry ?? 1)}), verified:PRICING.verified, sources }
    const bd = result.brightDataBilling
    lines = [
      result.requests+' attempts/month · paid-plan estimates only (free tiers excluded)',
      ...plans(result.rows),
      result.insight,
      'Bright Data Web Unlocker · ' + usd(bd.successCountMonthlyUsd) + ' success-count estimate vs ' + usd(bd.allAttemptsMonthlyUsd) + ' if all ' + result.requests + ' attempts billable (custom zone features; not an invoice)',
    ]
  } else {
    if (command === 'diff' && (!v.from || !v.to)) throw Error('Specify --from and --to in YYYY-MM format')
    const path = v.sample ? new URL('../fixtures/sample-benchmark-workload.jsonl',import.meta.url) : positionals[0]
    const records = parseWorkload(readFileSync(path,'utf8'))
    const report = audit(records,{...params, monthlyScale:Number(v['monthly-scale'] ?? 1), from:v.from, to:v.to})
    if (v['export-receipt']) return console.log(JSON.stringify(buildTelemetryReceipt(report), null, 2))
    if (command === 'diff') {
      result = report.changes
      lines = changes(result)
    } else {
      // Classify using the full input, then omit query strings and fragments from displayed URLs.
      report.details = report.details.map(row => ({ ...row, url: row.url.split(/[?#]/, 1)[0] }))
      result = report
      const s = report.summary
      const deviations = report.details.filter(r => r.billed !== 1 || r.billed !== r.credits.Firecrawl || r.mode !== 'static' || r.ocrPages || r.jsonExtract)
      const sp = report.statusProvenance
      const bd = report.brightDataBilling
      lines = [
        'Firecrawl per run · '+s.billed+' billed/estimated vs '+s.advertised+' advertised ('+signed(s.delta)+')',
        s.observed+' observed across '+s.observedCount+' rows · '+s.modeled+' modeled across all rows',
        'Status provenance (no network fetch) · '+sp.inputRows.supplied+' user-reported (not provider-verified), '+sp.inputRows.assumed+' assumed HTTP 200',
        ...deviations.map(r => [r.url, r.mode, 'HTTP '+r.status+(r.statusSupplied ? ' user-reported' : ' assumed'), r.pdfPages && r.pdfPages+' PDF pages', r.jsonExtract && 'JSON',
          r.ocrPages && r.ocrPages+' OCR pages', r.billed+(r.actualCredits == null ? ' estimated' : ' observed'),
          ...Object.entries(r.credits).map(([k,n])=>k+' '+n)].filter(Boolean).join(' · ')),
        report.requests+' monthly attempts · '+report.successes+' modeled successes ('+sp.monthlySuccesses.userReported+' user-reported, '+sp.monthlySuccesses.assumed+' assumed) · '+report.concurrency+' concurrent',
        ...plans(report.rows),
        'Bright Data Web Unlocker · '+usd(bd.successCountMonthlyUsd)+' success-count estimate vs '+usd(bd.allAttemptsMonthlyUsd)+' if all '+report.requests+' attempts billable (custom zone features; not an invoice)',
        report.savingsSuppressedReason ? 'Savings suppressed · ' + report.savingsSuppressedReason :
          report.savings == null ? 'Savings unavailable · Firecrawl cost unmodeled' : 'Projected paid-plan savings vs modeled Firecrawl to ' + report.winner + ' ' + usd(report.savings) + '/mo (comparable deliverables; not an actual bill)',
        ...changes(report.changes)
      ]
    }
  }
  if (v.json) return console.log(JSON.stringify({...result, guides},null,2))
  console.log(['CreditDiff · monthly USD · rate snapshot '+PRICING.verified+' (not outcome or invoice proof)',...lines,
    'Paid recurring plans and no-minimum PAYG only — excludes free tiers (e.g., eligible Firecrawl Free 1,000/mo at $0 + $5/2,500 packs at concurrency 2). Apify CU is an editable assumption. Other tools may require separate PDF or extraction work.',
    guides.comparison, compare ? guides.calculator : command === 'audit' ? guides.audit : guides.changes,
    ...Object.entries(sources).map(([name,urls]) => name+' '+urls[0]+' · '+guides.providers[name])].join('\n'))
}
try { await main(process.argv.slice(2)) } catch (error) {
  console.error('creditdiff: '+error.message)
  process.exitCode = 1
}
