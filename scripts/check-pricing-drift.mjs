import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const target = (vendor, url, ...anchors) => ({ vendor, url, anchors });
export const TARGETS = [
  target('Firecrawl', 'https://www.firecrawl.dev/pricing',
    '$19', '$83', '$99', '$333', '$399', '$599', '$749', '15,000', '100,000', '500,000', '1,000,000'),
  target('Firecrawl', 'https://docs.firecrawl.dev/features/enhanced-mode', '1 credit'),
  target('ScrapingBee', 'https://www.scrapingbee.com/pricing/',
    '$19', '$49', '$99', '$249', '$599', '100,000', '250,000', '1,000,000', '3,000,000'),
  target('ScrapingBee', 'https://www.scrapingbee.com/documentation/', '1, 5, 10, 25 or 75'),
  target('ScraperAPI', 'https://scraperapi.com/pricing.md',
    '$49/month', '$149/month', '$299/month', '$475/month', '$975/month', '$1,975/month'),
  target('ScraperAPI', 'https://docs.scraperapi.com/getting-started/quick-start/credits-and-requests-costs.md',
    '10 API Credits', '25 API Credits', '75 API Credits'),
  target('Bright Data', 'https://brightdata.com/pricing/web-unlocker', '1.5', '$ 499', '383K', '1.3'),
  target('ZenRows', 'https://www.zenrows.com/pricing',
    '45,000', '250,000', '1,200,000', '5,000,000', '25 credits', '5 credits'),
  target('Apify', 'https://apify.com/pricing', '$19', '$199', '$999', '$0.2', '$0.16', '$0.13', '$8', '$7.5', '$7'),
  target('Context.dev', 'https://www.context.dev/pricing',
    '$2', '$30', '$90', '$350', '$650', '20,000', '100,000', '500,000', '1,000'),
];

export function normalizeText(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|svg)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi,
      (_, tag, attrs, body) => tag.toLowerCase() === 'script' &&
        /\stype\s*=\s*["']?application\/ld\+json(?=["'\s;]|$)/i.test(attrs) ? ' ' + body + ' ' : ' ')
    .replace(/<\/?[a-z!][^>]*>/gi, ' ')
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, code) => {
      const value = Number(code.replace(/^x/i, '0x'));
      return value <= 0x10ffff ? String.fromCodePoint(value) : ' ';
    })
    .replace(/&(?:nbsp|thinsp|ensp|emsp);/gi, ' ')
    .replace(/&dollar;/gi, '$')
    .replace(/&percnt;/gi, '%')
    .replace(/\s+/g, ' ')
    .replace(/\$ +(?=\d)/g, '$')
    .replace(/(\d) +%/g, '$1%')
    .trim();
}

function hasAnchor(text, anchor) {
  const literal = normalizeText(anchor).replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
  // Reject partial amounts and counts, including the tail of a grouped number.
  const start = /^\d/.test(anchor) ? '(?<![\\w.]|\\d,)' : '';
  const end = /\d$/.test(anchor) ? '(?!\\w|[.,]\\d)' : /\w$/.test(anchor) ? '\\b' : '';
  return new RegExp(start + literal + end, 'i').test(text);
}

export function evaluateTarget({ vendor, url, anchors }, httpStatus, body) {
  const text = httpStatus === 200 ? normalizeText(body) : '';
  const missingAnchors = anchors.filter(anchor => !hasAnchor(text, anchor));
  const status = httpStatus !== 200 ? 'error' : missingAnchors.length ? 'drift' : 'pass';
  return { vendor, url, status, httpStatus, missingAnchors };
}

export async function runDriftCheck({ targets = TARGETS, fetchFn = fetch, timeout = 15000 } = {}) {
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2147483647) {
    throw new Error('--timeout must be an integer from 1 to 2147483647 ms');
  }
  const timestamp = new Date().toISOString();
  const results = await Promise.all(targets.map(async item => {
    let response;
    try {
      response = await fetchFn(item.url, { signal: AbortSignal.timeout(timeout) });
      return evaluateTarget(item, response.status, await response.text());
    } catch (error) {
      return { ...evaluateTarget(item, response?.status ?? null, ''), status: 'error', error: error.message };
    }
  }));
  const ok = results.every(result => result.status === 'pass');
  return { timestamp, status: ok ? 'pass' : 'fail', exitCode: ok ? 0 : 1, results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: {
      json: { type: 'boolean' }, timeout: { type: 'string', default: '15000' },
    } });
    const report = await runDriftCheck({ timeout: Number(values.timeout) });
    if (values.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      for (const result of report.results) {
        const { status, vendor, url, httpStatus, missingAnchors, error } = result;
        console.log([status.toUpperCase(), vendor, url, 'HTTP ' + (httpStatus ?? 'N/A'),
          error, missingAnchors.length && 'missing ' + JSON.stringify(missingAnchors)].filter(Boolean).join(' '));
      }
    }
    process.exitCode = report.exitCode;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
