# CreditDiff

Replay a URL list, sitemap or sanitized usage log locally across Firecrawl, Context.dev, ScraperAPI, Bright Data Web Unlocker, ScrapingBee, ZenRows, Apify and self-managed Playwright. Node 22.12+ and no runtime dependencies. The CLI reads one local file, never fetches targets and sends no telemetry. Installing with npx can contact the package registry. Use the checkout offline with `./bin/creditdiff.mjs` in place of `npx creditdiff`.

```sh
npx creditdiff compare --pages 100000 --mode antibot --billing monthly --concurrency 20 --retry 1 --apify-cu-scale 1 --json
npx creditdiff audit --sample
npx creditdiff audit urls.txt --monthly-scale 30
npx creditdiff audit sitemap.xml --json
npx creditdiff diff usage.jsonl --from 2026-10 --to 2026-12
npx creditdiff diff --sample --monthly-scale 300 --from 2026-10 --to 2026-12
```

## Inputs

One HTTP(S) URL per line, optionally followed by a space and a PDF page count. A sitemap must contain a urlset with url/loc entries. Indexes are never followed. For precise results use one JSON object per attempt, including retries. Remove credentials and private query strings. Reports include URLs.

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

MIT · Daniel Petro
