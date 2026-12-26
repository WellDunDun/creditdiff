# CreditDiff

Replay a URL list, sitemap or sanitized usage log locally across Firecrawl, Context.dev, ScraperAPI, Bright Data Web Unlocker, ScrapingBee, ZenRows, Apify and self-managed Playwright. Node 22.12+ and no runtime dependencies. The CLI reads one local file, never fetches targets and sends no telemetry. Installing with npx can contact the package registry. Use the checkout offline with `./bin/creditdiff.mjs` in place of `npx creditdiff`.

```sh
npx creditdiff compare --pages 100000 --mode antibot --billing monthly --concurrency 20 --retry 1 --apify-cu-scale 1 --json
npx creditdiff audit --sample
npx creditdiff audit urls.txt --monthly-scale 30
npx creditdiff audit sitemap.xml --json
npx creditdiff audit usage.jsonl --export-receipt
npx creditdiff diff usage.jsonl --from 2026-10 --to 2026-12
npx creditdiff diff --sample --monthly-scale 300 --from 2026-10 --to 2026-12
```

`npx creditdiff audit usage.jsonl --export-receipt` (since `0.1.3`, or `node bin/creditdiff.mjs audit --export-receipt usage.jsonl` from this checkout) emits `creditdiff.telemetry.v2` for one input run. It reports the most frequent mode and excludes URLs, filenames and headers. Legacy `0.1.2` emitted `creditdiff.telemetry.v1`, whose receipts are excluded from measured aggregates because missing values and zero were indistinguishable.

V2 reports known and unknown HTTP status counts. Assumed successes stay unknown. `creditCoverage` shows how many rows supplied actual Firecrawl credits. A partial sum covers only those rows. Missing measurements are `null`, including monthly USD and latency in CLI exports. An explicit zero is observed.

The CLI keeps both receipt types local. After human review and approval, optionally paste only the receipt into a [public GitHub issue](https://github.com/WellDunDun/creditdiff/issues/new?template=community-benchmark-receipt.yml). Your account is visible and anonymity is not guaranteed. Self-reports stay separate from lab results and never affect rankings.

## Remote MCP for public examples

CreditDiff 0.1.4 supports zero-install, stateless Streamable HTTP at `https://creditdiff.com/mcp`. Remote inputs reach CreditDiff. Use synthetic or sanitized workloads only. For private logs, use local `npx -y creditdiff mcp` or the installed CLI. Keep secrets out of agent prompts.

The [server card](https://creditdiff.com/.well-known/mcp/server-card.json) lists the five local tools plus remote benchmark lookup and an optional receipt submission tool. Remote usage counts are grouped by tool and day. Submission stores the reviewed receipt as an unverified self-report only after explicit approval. The local server has no submission tool.

## Local MCP server for coding agents

`creditdiff` includes a zero-dependency local MCP server over stdio (also listed on the [Glama MCP Server Directory](https://glama.ai/mcp/servers/WellDunDun/creditdiff)). Register it directly with `npx`:

**Claude Code**

```sh
claude mcp add creditdiff -- npx -y creditdiff mcp
```

**Cursor** and other clients that read `mcpServers` JSON (in Cursor, use `.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "creditdiff": { "command": "npx", "args": ["-y", "creditdiff", "mcp"] }
  }
}
```

**Codex** uses TOML in `~/.codex/config.toml` for its native configuration.

```toml
[mcp_servers.creditdiff]
command = "npx"
args = ["-y", "creditdiff", "mcp"]
```

To run offline from a local checkout instead of `npx`, use `node "$PWD/bin/creditdiff.mjs" mcp` (or `"command": "node", "args": ["/absolute/path/to/creditdiff/bin/creditdiff.mjs", "mcp"]`).

### Agent usage

Ask the agent to compare 100,000 protected pages a month, then check the assumptions behind the cheapest comparable provider. The server reads JSON-RPC messages over stdio and uses the bundled pricing snapshot. It needs no API key, reads no workload files, makes no network calls and returns links for humans to open. Your agent host may process prompts remotely. Remove secrets before sharing any input.

- `creditdiff_compare_costs` accepts `{"pages":100000,"mode":"antibot"}` and returns eight modeled paid-plan monthly estimates, `pricingScope` (explicitly excluding free tiers and conditional free+pack paths), and `brightDataBilling` (success-count estimate vs all-attempt upper bound when custom zone features are enabled).
- `creditdiff_audit_workload` accepts `{"workload":"https://example.org/report.pdf 6","runsPerMonth":1000}`. Only aggregates leave the server. Returns `statusProvenance` (supplied user-reported vs assumed HTTP 200 counts, `networkFetched: false`), `pricingScope`, and `brightDataBilling`. Check `comparability` before quoting a winner. Rows marked `partial` omit required PDF, OCR or JSON work and cannot win. Zero successes suppress the winner, savings and cost per thousand successes. Check `savingsSuppressedReason` and never treat a null estimate as zero.
- `creditdiff_pdf_cost` accepts `{"pdfCount":50,"avgPagesPerPdf":6,"ocrPages":2,"jsonExtract":true}` and breaks down credits per PDF and month.
- `creditdiff_list_pricing_changes` accepts `{}` and returns dated Firecrawl rules and sources.
- `creditdiff_format_decision_receipt` validates closed choices and returns a `decision.receipt.v1` receipt, issue link and instructions. For example, pass `{"schema":"decision.receipt.v1","site":"creditdiff","actorSource":"agent","decisionStage":"agent_recommendation","selectedOption":"context-dev","rejectedTopAlternative":"firecrawl","primaryReasons":["pdf_credit_multiplier"],"workloadBucket":"10k_to_50k","hadNonZeroSavings":true,"agentHost":"codex"}`. Agent recommendations require an agent or human-assisted source. A confirmed selection requires a human or human-assisted choice of provider. Staying put and abstaining have separate stages. Only a human or human-assisted decision with explicit confirmation can report adoption. The confirmation flag defaults to false.

Use the returned `guideUrl` for the relevant CreditDiff page. Self-managed Playwright links to the calculator. CLI JSON reports include a top-level `guides` map. Prices use paid plans and pay-as-you-go rates. The model stops at the highest included credit allowance even where additional packs are available.

## Inputs

One HTTP(S) URL per line, optionally followed by a space and a PDF page count. A sitemap must contain a urlset with url/loc entries. Indexes are never followed. For precise results use one JSON object per attempt, including retries. Remove credentials and private query strings. CLI reports include URLs with query strings and fragments removed after classification.

```jsonl
{"url":"https://example.org/report.pdf","pdfPages":16,"ocrPages":2,"actualCredits":16}
{"url":"https://example.org/app","mode":"js","jsonExtract":true,"status":200}
{"url":"https://example.org/shop","mode":"antibot","status":429,"actualCredits":0}
```

Modes are static, js, antibot and stealth. Omitted modes use path and hostname hints. Missing PDF counts default to one. Use pdfPages to flag extensionless files. JSON extraction defaults off unless format=json or jsonExtract=true appears in the query. Status defaults to 200. actualCredits means observed Firecrawl credits. Missing observations use estimates in the per-run summary. Cross-provider and history estimates always use rules.

## Reading the estimates

Monthly scale repeats the entire input before selecting one paid plan per provider. Audit and diff default to five concurrent requests. Compare defaults to 20, supports monthly or annual billing, and rounds up attempts per success. Generic compare treats retries as billable except for success-only Web Unlocker. In audit, 2xx denotes success. Firecrawl excludes 401/403/429, counts PDF pages and adds four credits per page for JSON. Context.dev charges one per success plus four per successful JSON extraction and one per recovered OCR page. A 404 costs one base credit. ScrapingBee bills 200, 404 and 410. ScraperAPI bills 200 and 404. ZenRows bills successes plus 404 and 410. Early cancellations and domain-specific rates are excluded. Extra processing on those services is unpriced. Check equivalent output quality before switching.

Apify uses 0.05, 0.5, 0.5 and 0.75 CU per thousand attempts respectively. Adjust with --apify-cu-scale. Residential modes use 1.5 MB per attempt. Playwright includes $40 server, $4/GB and four hours at $80. Free quotas excluded. Quotes are never ranked as zero.

Diff isolates documented Firecrawl rule changes in month-end scenarios from May 2025 through December 2026. October’s 5,000-credit Hobby allowance and December’s 15,000 differ by $15 at 13,500 credits with current $5 packs of 3,000. Earlier months assume October’s allowance. The August 2026 Enhanced Mode update changes protected attempts from five to one. Other terms stay fixed. See the dated official sources in diff output. These are estimates, not historical invoices.

The sample records Firecrawl response charges from December 22, 2026. PDF counts are inferred from those charges. The separate Context.dev run also returned 25 successes. Run `npm test` locally. The optional weekly workflow checks published pricing text without accessing workloads.

## Reproduce the December 23 JSON extraction benchmark

The raw 12-URL extraction receipt (`benchmarks/json-extract-2026-12-23.json`, SHA-256 `f135e8132893618f8189463db739decf61c0eaecdf2a3b65361adf7b7ceb8038`), its immutable scoring-key correction manifest (`benchmarks/json-extract-2026-12-23.corrections.json`), and the standalone verifier live in `benchmarks/`:

```sh
node benchmarks/score-json-bench.mjs
```

It checks the artifact digest, validates every response against the recorded 5-field JSON Schema, and prints both the primary scores (`12/12` Context.dev vs `9/12` Firecrawl) and the five-field editorial sensitivity rubric (`9/12` vs `5/12`).

MIT · Daniel Petro
