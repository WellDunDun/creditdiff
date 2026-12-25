import test from 'node:test'
import assert from 'node:assert/strict'
import { formatDecisionReceipt, parseDecisionReceipt, aggregateDecisionReceipts } from '../src/lib/receipts.mjs'

const human = {
  schema: 'decision.receipt.v1', site: 'creditdiff', actorSource: 'human',
  decisionStage: 'human_confirmed_selection', selectedOption: 'context-dev',
  rejectedTopAlternative: 'firecrawl', primaryReasons: ['pdf_credit_multiplier', 'reddit_domain_403'],
  workloadBucket: '10k_to_50k', hadNonZeroSavings: true, adoptionExplicitlyReported: false,
}
const adoption = { ...human, decisionStage: 'reported_adoption', adoptionExplicitlyReported: true }

for (const [name, receipt] of Object.entries({
  'human choice': human,
  'human staying put': { ...human, decisionStage: 'human_confirmed_stay_put', selectedOption: 'stay_current', agentHost: 'none' },
  'agent recommendation': { ...human, actorSource: 'agent', decisionStage: 'agent_recommendation', agentHost: 'codex' },
  'human-assisted confirmation': { ...human, actorSource: 'human-assisted', agentHost: 'claude_code' },
  'unknown source and abstention': { ...human, actorSource: 'unknown', decisionStage: 'abstained',
    selectedOption: 'abstained', rejectedTopAlternative: 'none', workloadBucket: 'unknown',
    hadNonZeroSavings: null, primaryReasons: ['abstained'] },
  'explicit adoption': adoption,
})) {
  test('decision receipt accepts ' + name, () => {
    assert.deepEqual(formatDecisionReceipt(receipt).receipt, receipt)
  })
}

test('decision receipt rejects unsupported adoption and contradictory stages', () => {
  for (const invalid of [
    { ...adoption, actorSource: 'agent' }, { ...adoption, actorSource: 'unknown' },
    { ...adoption, adoptionExplicitlyReported: false }, { ...adoption, selectedOption: 'unknown' },
    { ...adoption, selectedOption: 'abstained' }, { ...adoption, decisionStage: 'agent_recommendation' },
    { ...adoption, decisionStage: 'human_confirmed_selection' },
    { ...adoption, decisionStage: 'abstained', selectedOption: 'abstained' },
    { ...human, decisionStage: 'abstained' }, { ...human, decisionStage: 'human_confirmed_stay_put' },
    { ...human, decisionStage: 'human_confirmed_stay_put', selectedOption: 'stay_current', actorSource: 'agent' },
  ]) assert.throws(() => formatDecisionReceipt(invalid), RangeError)
  const { adoptionExplicitlyReported, ...unconfirmed } = adoption
  assert.throws(() => formatDecisionReceipt(unconfirmed), RangeError)
  assert.deepEqual(formatDecisionReceipt({ ...unconfirmed, decisionStage: human.decisionStage }).receipt, human)
})

test('confirmed selections require a provider and agent advice requires an agent source', () => {
  const advice = { ...human, decisionStage: 'agent_recommendation', actorSource: 'agent' }
  for (const input of [
    ...['unknown', 'abstained', 'stay_current'].map(selectedOption => ({ ...human, selectedOption })),
    ...['agent', 'unknown'].map(actorSource => ({ ...human, actorSource })),
    ...['human', 'unknown'].map(actorSource => ({ ...advice, actorSource })),
    { ...advice, selectedOption: 'abstained' }, { ...advice, adoptionExplicitlyReported: true },
  ]) {
    assert.throws(() => formatDecisionReceipt(input), RangeError)
    assert.throws(() => parseDecisionReceipt(input), RangeError)
    assert.throws(() => aggregateDecisionReceipts([human, input]), RangeError)
  }
  assert.doesNotThrow(() => parseDecisionReceipt({ ...advice, actorSource: 'human-assisted', selectedOption: 'stay_current' }))
})

test('only confirmed provider selections and explicit adoptions enter their respective counts', () => {
  const others = [
    { ...human, actorSource: 'agent', decisionStage: 'agent_recommendation' },
    { ...human, actorSource: 'unknown', decisionStage: 'abstained', selectedOption: 'abstained' },
    { ...human, actorSource: 'unknown', decisionStage: 'unknown', selectedOption: 'unknown' },
    { ...human, actorSource: 'human-assisted', decisionStage: 'human_confirmed_stay_put', selectedOption: 'stay_current' },
  ]
  assert.equal(aggregateDecisionReceipts(others).confirmedSelections, 0)
  assert.equal(aggregateDecisionReceipts(others).reportedAdoptions, 0)
  assert.equal(aggregateDecisionReceipts([adoption]).confirmedSelections, 0)
  assert.deepEqual(aggregateDecisionReceipts([human, adoption, ...others]), {
    byDecisionStage: { human_confirmed_selection: 1, reported_adoption: 1, agent_recommendation: 1,
      abstained: 1, unknown: 1, human_confirmed_stay_put: 1 },
    byActorSource: { human: 2, agent: 1, unknown: 2, 'human-assisted': 1 },
    confirmedSelections: 1, reportedAdoptions: 1,
  })
})
