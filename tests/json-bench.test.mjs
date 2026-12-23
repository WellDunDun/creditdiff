import test from 'node:test'
import assert from 'node:assert/strict'
import { scoreJsonBenchmark } from '../benchmarks/score-json-bench.mjs'

test('Dec 23 12-URL JSON receipt reproduces exact SHA-256, schema validity, primary and sensitivity scores', () => {
  const report = scoreJsonBenchmark()
  assert.equal(report.artifactSha256, 'f135e8132893618f8189463db739decf61c0eaecdf2a3b65361adf7b7ceb8038')
  assert.equal(report.artifactBytes, 14220)
  assert.equal(report.correctionsApplied.length, 3)

  const { contextDev, firecrawl } = report.primaryAndStoredRubric
  assert.equal(contextDev.schemaValid, 12)
  assert.equal(firecrawl.schemaValid, 12)
  assert.equal(contextDev.monthlyPriceMatches, 8)
  assert.equal(firecrawl.monthlyPriceMatches, 6)
  assert.equal(contextDev.abstentionExactNullPass, 4)
  assert.equal(firecrawl.abstentionExactNullPass, 3)
  assert.equal(contextDev.primaryCombinedPass, 12)
  assert.equal(firecrawl.primaryCombinedPass, 9)
  assert.equal(contextDev.creditsPerPrimaryDecision, 5)
  assert.equal(firecrawl.creditsPerPrimaryDecision, 6.67)
  assert.equal(contextDev.fiveFieldRubricPass, 9)
  assert.equal(firecrawl.fiveFieldRubricPass, 5)
  assert.equal(contextDev.individualFieldChecksPassed, 55)
  assert.equal(firecrawl.individualFieldChecksPassed, 51)
  assert.equal(contextDev.p50LatencyMs, 1325)
  assert.equal(contextDev.p95LatencyMs, 2135)
  assert.equal(firecrawl.p50LatencyMs, 2013)
  assert.equal(firecrawl.p95LatencyMs, 10622)

  assert.equal(report.sensitivityCloudflareEnterpriseFalse.contextDev.fiveFieldRubricPass, 10)
  assert.equal(report.sensitivityCloudflareEnterpriseFalse.contextDev.creditsPerFiveFieldRubricPass, 6)
})
