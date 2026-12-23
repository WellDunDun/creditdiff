import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { TARGETS, evaluateTarget } from '../scripts/check-pricing-drift.mjs'

function invoke(...args) {
  const run = spawnSync(process.execPath,['bin/creditdiff.mjs', ...args],{encoding:'utf8'})
  assert.equal(run.status,0,run.stderr)
  assert.doesNotMatch(run.stdout,/affili[a]te|cou[p]on|dis[c]ount|[?&](?:(?:fp_)?ref|via|utm[_]\w+)=/i)
  return run.stdout
}

test('compare arguments and sorted annual cost estimates', () => {
  const result = JSON.parse(invoke('compare','--pages','100000','--mode','antibot','--json'))
  assert.equal(result.rows.length,8)
  assert.equal(result.rows[0].name,'Context.dev')
  assert.equal(result.rows[0].monthly,90)
  const annual = JSON.parse(invoke('compare','--pages','100','--mode','js','--billing','annual','--concurrency','5','--retry','1.1','--apify-cu-scale','3','--json'))
  assert.equal(annual.requests,110)
  assert.equal(annual.rows.find(r=>r.name==='Firecrawl').monthly,16)
})

test('packed sample and explicit path yield identical reports', () => {
  const path = 'fixtures/sample-benchmark-workload.jsonl'
  assert.equal(invoke('audit',path,'--json'),invoke('audit','--sample','--json'))
  assert.match(invoke('audit',path),/45 billed\/estimated vs 25 advertised/)
  const args = ['diff',path,'--from','2026-10','--to','2026-12']
  assert.match(invoke(...args),/Monthly change \$0.00/)
  assert.equal(JSON.parse(invoke(...args,'--monthly-scale','300','--json')).delta,-15)
})

test('invalid argument combinations fail with a readable message', () => {
  for (const args of [['audit'],['audit','--sample','extra'],['compare','--pages','0'],['compare','--mode','bad'],['diff','--sample'],['diff','--sample','--from','2026-12','--to','2026-10'],['audit','--sample','--bad']]) {
    const result = spawnSync(process.execPath,['bin/creditdiff.mjs',...args],{encoding:'utf8'})
    assert.equal(result.status,1)
    assert.match(result.stderr,/creditdiff:/)
    assert.equal(result.stdout,'')
  }
})

test('seven official price checks distinguish drift from failed downloads', () => {
  assert.equal(new Set(TARGETS.map(t=>t.vendor)).size,7)
  for (const target of TARGETS) {
    assert.equal(new URL(target.url).search,'')
    assert.equal(evaluateTarget(target,200,target.anchors.join(' ')).status,'pass')
    assert.equal(evaluateTarget(target,200,'').status,'drift')
    assert.equal(evaluateTarget(target,503,'').status,'error')
  }
  assert.equal(evaluateTarget({anchors:['$19']},200,'$190').status,'drift')
})

test('CLI prints official sources beside canonical guides and includes all guides in JSON', () => {
  const site = 'https://creditdiff.com'
  const { guides, sources } = JSON.parse(invoke('audit', '--sample', '--json'))
  assert.deepEqual(Object.values(guides.providers).sort(), ['apify', 'bright-data', 'context-dev', 'firecrawl', 'scraperapi', 'scrapingbee', 'zenrows'].map(s => site + '/providers/' + s))
  assert.equal(guides.comparison, site + '/compare/firecrawl-vs-context-dev')
  for (const args of [['compare'], ['audit', '--sample'], ['diff', '--sample', '--from', '2026-10', '--to', '2026-12']]) {
    const text = invoke(...args)
    for (const [name, [source]] of Object.entries(sources)) assert.ok(text.includes(source + ' · ' + guides.providers[name]))
    assert.deepEqual(JSON.parse(invoke(...args, '--json')).guides, guides)
  }
  assert.match(invoke('--help'), /creditdiff mcp/)
})
