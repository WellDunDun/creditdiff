const site = 'https://creditdiff.com'
const slugs = {
  Firecrawl: 'firecrawl', 'Context.dev': 'context-dev', 'Bright Data Web Unlocker': 'bright-data',
  ScraperAPI: 'scraperapi', ScrapingBee: 'scrapingbee', ZenRows: 'zenrows', Apify: 'apify',
}
export const guides = {
  providers: Object.fromEntries(Object.entries(slugs).map(([name, slug]) => [name, site + '/providers/' + slug])),
  comparison: site + '/compare/firecrawl-vs-context-dev',
  audit: site + '/audit',
  calculator: site + '/calculator',
  pdf: site + '/firecrawl-pdf-cost',
  changes: site + '/changes',
}

export function guidedRows(rows) {
  return rows.map(row => ({ ...row, guideUrl: guides.providers[row.name] ?? guides.calculator }))
}
