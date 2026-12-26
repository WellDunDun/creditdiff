# Worked audit — should a catalog team migrate?

A synthetic Firecrawl customer requires PDF parsing and JSON extraction. They would spend $60 switching and require payback within 12 months. The [seven attempts](../fixtures/sample-workload.jsonl) include one 429 followed by a successful retry, a retired page returning 404, an eight-page PDF and a JSON extraction.

## Replay with CreditDiff 0.1.4

Run from the skill directory with the installed CreditDiff 0.1.4 CLI (or `node bin/creditdiff.mjs audit --export-receipt skills/scraping-api-cost-audit/fixtures/sample-workload.jsonl` from the repository root). Legacy `0.1.2` exported `creditdiff.telemetry.v1`.

```sh
creditdiff audit fixtures/sample-workload.jsonl --monthly-scale 1000 --concurrency 5 --json
creditdiff audit --export-receipt fixtures/sample-workload.jsonl
```

This synthetic example also works as a zero-install, stateless query at `https://creditdiff.com/mcp`. Remote inputs reach CreditDiff. For private logs use local `npx -y creditdiff mcp` or the installed CLI. Package resolution can contact npm.

For the equivalent stdio call, give `creditdiff_audit_workload` the entire file text as `workload`, with `runsPerMonth` set to 1000 and `concurrency` to 5. The CLI report and MCP structured result agree on these fields.

```json
{
  "requests": 7000,
  "successes": 5000,
  "summary": {"advertised":7,"observed":17,"observedCount":7,"billed":17,"modeled":17,"delta":10},
  "winner": "Context.dev",
  "savings": 4,
  "savingsSuppressedReason": null
}
```

The local v2 export covers one run. The 404 lands in `httpOtherKnown`. All seven rows supplied credits, including zero for the 429. Monthly spend and latency were unavailable and remain null. Exclude the entire legacy v1 export from measured aggregates.

```json
{
  "schema": "creditdiff.telemetry.v2",
  "pricingSnapshot": "2026-12-22",
  "provider": "firecrawl",
  "mode": "static",
  "counts": {
    "totalRequests":7, "pdfRequests":1, "statusKnownRows":7, "statusUnknownRows":0,
    "http2xx":5, "http403":0, "http429":1, "http5xx":0, "httpOtherKnown":1
  },
  "reportedActualCredits": 17,
  "reportedMonthlyUsd": null,
  "p50LatencyMs": null,
  "creditCoverage": {"observedRows":7, "missingRows":0, "state":"complete"},
  "measurementProvenance": {"reportedMonthlyUsd":"unknown", "p50LatencyMs":"unknown"}
}
```

## Decide

**Stay put.** At the December 22, 2026 paid-plan snapshot, Context.dev PAYG models 10,000 credits at $20/month. Firecrawl Hobby plus one pack models 17,000 credits at $24/month. Even if quality matches, $4/month takes 15 months to recover $60. Revisit if switching costs fall to $48 or less.

All seven statuses were supplied. The synthetic credits match the model, but no invoice or extraction quality was verified. Six rows lack required capabilities. Bright Data's $7.50 success estimate and $10.50 all-attempt estimate both exclude the required processing.

## Consented preview

In this example the human confirms staying put after reviewing the analysis and requests a local preview. Pass this object to `creditdiff_format_decision_receipt`. The returned `receipt` is identical. Staying with the incumbent saves zero against itself.

```json
{
  "schema": "decision.receipt.v1",
  "site": "creditdiff",
  "actorSource": "human-assisted",
  "decisionStage": "human_confirmed_stay_put",
  "selectedOption": "stay_current",
  "rejectedTopAlternative": "context-dev",
  "primaryReasons": ["stay_put_avoid_migration"],
  "workloadBucket": "1k_to_10k",
  "hadNonZeroSavings": false,
  "adoptionExplicitlyReported": false
}
```

Stop at the preview. Permission to format does not grant permission to publish. Only the user may manually share after reviewing the exact JSON and explicitly consenting to the public destination.
