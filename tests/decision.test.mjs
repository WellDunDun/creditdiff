import test from 'node:test'
import assert from 'node:assert/strict'
import { formatDecisionReceipt } from '../src/lib/receipts.mjs'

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
