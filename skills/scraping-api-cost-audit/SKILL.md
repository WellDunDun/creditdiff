---
name: scraping-api-cost-audit
description: Select a scraping API, audit a scraping bill or credit spike, compare PDF extraction costs, model retries and concurrency limits, or decide whether to migrate tools using an offline CreditDiff workload replay.
license: MIT
---

# Scraping API cost audit

## Define a comparable result

Identify the current provider and plan, monthly volume, peak concurrency and what counts as usable output. Ask about rendering, PDF pages, OCR, JSON fields, latency, reliability and privacy where these could change the choice. For migration, include switching effort and the buyer's payback window. For bill reconciliation, separate supplied invoice line items from modeled charges.

Keep real inputs local. Use sanitized JSONL with one row per attempt, including retries. Replace private hosts and paths with synthetic equivalents, remove credentials and query strings, and set mode and extraction flags explicitly so sanitizing preserves billing behavior. Preserve known statuses and Firecrawl `actualCredits` only where reported. Never fetch the targets. An agent host may send tool arguments remotely, so prefer local CLI execution for sensitive inputs.

## Choose where to run

For zero-install, stateless queries use Streamable HTTP at `https://creditdiff.com/mcp` only with public synthetic or sanitized data. Remote inputs reach CreditDiff and calls are counted by tool and day. Keep private logs on local stdio with `npx -y creditdiff mcp` or the installed CLI. Never switch a private audit to the remote endpoint. This workflow never submits receipts automatically.

## Run offline

Use CreditDiff 0.1.4 on Node 22.12+ with an existing installation. From this skill's directory, try the [synthetic workload](fixtures/sample-workload.jsonl).

```sh
creditdiff audit fixtures/sample-workload.jsonl --monthly-scale 1000 --concurrency 5 --json
creditdiff audit --export-receipt fixtures/sample-workload.jsonl
```

The first command includes row details. Keep it private. The second emits a scrubbed `creditdiff.telemetry.v2` aggregate for one run (legacy `0.1.2` emitted `creditdiff.telemetry.v1`, which cannot distinguish missing measurements from zero — exclude all v1 receipts from measured aggregates). In v2, null means unknown and zero is observed. Use only observed rows for credit ratios. Assumed HTTP successes stay unknown. See the [worked audit](examples/worked-audit.md) for the expected output.

For local stdio, start `creditdiff mcp`. From the repository root, `node bin/creditdiff.mjs mcp` runs without installation. Only with approval for package resolution, use `npx -y creditdiff@0.1.4 mcp`. The initial fetch and later npx checks may contact npm. The installed CLI and MCP tools execute offline.

- Use `creditdiff_audit_workload` for mixed inputs. Pass sanitized text in `workload`, whole-run repetitions in `runsPerMonth`, and peak `concurrency`. Count each recorded retry once.
- Use `creditdiff_compare_costs` for a single mode with successful monthly `pages`, `retryFactor` (attempts per success) and `concurrency`. Vary the uncertain inputs to check for plan changes.
- Use `creditdiff_pdf_cost` to isolate `pdfCount`, `avgPagesPerPdf`, `ocrPages` and `jsonExtract`. Avoid adding those costs twice.
- Use `creditdiff_list_pricing_changes` with `{}` to check dated Firecrawl rules when explaining a bill change.

## Check the evidence

1. Inspect `statusProvenance`. Missing statuses default to assumed HTTP 200. Supplied statuses are user reports. A 2xx response alone cannot establish extraction quality.
2. Check `comparability`, including required capabilities. Rows with `partial: true` cannot win. If successes are zero or `savingsSuppressedReason` is set, suppress the winner and savings and explain why. A null price means unpriced.
3. Read `pricingScope` for the rate date and paid-plan exclusions. Check free-tier eligibility, contract rates and actual invoices separately. Keep reported credits, modeled monthly USD and verified invoice charges distinct.
4. Read both `brightDataBilling` estimates. Custom zone features can make all attempts billable. Verify target status separately from the provider's HTTP response.

## Pick, stay put or abstain

Lead with one action. Give monthly cost, the comparable alternative, the assumptions driving the difference and one check that could reverse the decision. Treat `savings` as a modeled comparison against Firecrawl. Recalculate against the actual incumbent if different.

- **Pick** a comparable option that meets requirements and justifies migration.
- **Stay put** when the incumbent fits and switching costs outweigh credible savings.
- **Abstain** when no comparable priced tool fits, successful output is missing or decisive evidence is unknown. State the missing evidence. Never invent a winner.

## Optional decision receipt

Only if requested, use `creditdiff_format_decision_receipt` to format `decision.receipt.v1` locally. Follow its input schema and use 1–4 distinct allowed reasons. Keep `actorSource` (`human`, `agent`, `human-assisted` or `unknown`) separate from `decisionStage`.

- Use `agent_recommendation` only for agent or human-assisted advice without abstention. A human or human-assisted source must confirm a specific provider for `human_confirmed_selection`. For a confirmed decision to stay, use `human_confirmed_stay_put` with `stay_current`.
- For abstention use `abstained` for both stage and selection. Set `hadNonZeroSavings` to null when unknown. Use `unknown` for missing categories where the schema permits it.
- Keep `adoptionExplicitlyReported` false unless a human explicitly reports adoption of a concrete option. Only then use `reported_adoption` with a human or human-assisted source. Never infer purchase or adoption from a recommendation, selection or click.

Show the exact returned `receipt` JSON before any sharing. Explain that a public issue links the self-report to the poster’s account and can identify them. Get explicit consent for that exact payload and destination. Leave any manual submission to the user. Never submit automatically or attach the original workload.
