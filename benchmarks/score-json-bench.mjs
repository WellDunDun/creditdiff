#!/usr/bin/env node
/**
 * Standalone, zero-dependency verifier and scorer for CreditDiff's
 * December 23, 2026 12-URL Structured JSON Extraction Benchmark.
 *
 * Verifies raw artifact SHA-256 against the immutable correction manifest,
 * independently checks every response object against the recorded JSON Schema,
 * and reproduces both primary scores and the five-field sensitivity rubric.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const rawPath = resolve(dir, 'json-extract-2026-12-23.json');
const manifestPath = resolve(dir, 'json-extract-2026-12-23.corrections.json');

function percentile(values, p) {
  const s = [...values].sort((a, b) => a - b);
  const rank = (s.length - 1) * p;
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return Math.round(s[lo] + (s[hi] - s[lo]) * (rank - lo));
}

function matchesSchemaType(value, expectedType) {
  const allowed = Array.isArray(expectedType) ? expectedType : [expectedType];
  return allowed.some((t) => {
    if (t === 'null') return value === null;
    if (t === 'number') return typeof value === 'number' && Number.isFinite(value);
    return typeof value === t;
  });
}

function conformsToSchema(obj, schema) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  for (const key of schema.required ?? []) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) return false;
  }
  for (const [key, def] of Object.entries(schema.properties ?? {})) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && !matchesSchemaType(obj[key], def.type)) {
      return false;
    }
  }
  return true;
}

export function scoreJsonBenchmark() {
  const rawBytes = readFileSync(rawPath);
  const sha256 = createHash('sha256').update(rawBytes).digest('hex');
  const raw = JSON.parse(rawBytes.toString('utf8'));
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  if (sha256 !== manifest.targetSha256 || rawBytes.length !== manifest.targetBytes) {
    throw new Error(
      `Original artifact mismatch! Expected sha256=${manifest.targetSha256} (${manifest.targetBytes}B), got sha256=${sha256} (${rawBytes.length}B)`
    );
  }

  const overrides = new Map(manifest.corrections.map((c) => [c.rowId, c]));

  function evaluate(provider, { useCorrections = true, cloudflareEnterprise = true } = {}) {
    let http200 = 0;
    let schemaValid = 0;
    let pricingClassifiedCorrect = 0;
    let monthlyPriceMatches = 0;
    let abstentionExactNullPass = 0;
    let primaryCombinedPass = 0;
    let fiveFieldRubricPass = 0;
    let individualFieldChecksPassed = 0;
    let actualCreditsTotal = 0;
    const latencies = [];

    for (const row of raw.rows) {
      const res = row[provider];
      const data = res?.data ?? null;
      if (res.status === 200) http200++;
      if (conformsToSchema(data, raw.schema)) schemaValid++;
      actualCreditsTotal += Number(res.credits) || 0;
      latencies.push(res.ms);

      const expectedMonthly =
        useCorrections && overrides.has(row.id)
          ? overrides.get(row.id).correctedValue
          : row.expected.monthly_usd;
      const expectedEnterprise =
        row.id === '07' ? cloudflareEnterprise : row.expected.enterprise;

      const brandNonEmpty = typeof data?.brand_name === 'string' && data.brand_name.trim().length > 0;
      const clsMatch = data?.is_pricing_page === row.expected.is_pricing_page;
      const freeMatch = data?.has_free_tier_or_trial === row.expected.has_free;
      const priceMatch = data?.starter_monthly_usd === expectedMonthly;
      const entMatch = data?.enterprise_tier_mentioned === expectedEnterprise;

      individualFieldChecksPassed +=
        Number(brandNonEmpty) + Number(clsMatch) + Number(freeMatch) + Number(priceMatch) + Number(entMatch);

      if (brandNonEmpty && clsMatch && freeMatch && priceMatch && entMatch) {
        fiveFieldRubricPass++;
      }

      if (row.bucket === 'pricing') {
        if (data?.is_pricing_page === true) pricingClassifiedCorrect++;
        if (priceMatch) monthlyPriceMatches++;
        if (data?.is_pricing_page === true && priceMatch) primaryCombinedPass++;
      } else if (row.bucket === 'abstention') {
        if (data?.is_pricing_page === false && data?.starter_monthly_usd === null) {
          abstentionExactNullPass++;
          primaryCombinedPass++;
        }
      }
    }

    return {
      attempts: raw.rows.length,
      http200,
      schemaValid,
      pricingClassifiedCorrect,
      monthlyPriceMatches,
      abstentionExactNullPass,
      primaryCombinedPass,
      fiveFieldRubricPass,
      individualFieldChecksPassed,
      individualFieldChecksTotal: raw.rows.length * 5,
      actualCreditsTotal,
      creditsPerPrimaryDecision: Number((actualCreditsTotal / primaryCombinedPass).toFixed(2)),
      creditsPerFiveFieldRubricPass: Number((actualCreditsTotal / fiveFieldRubricPass).toFixed(2)),
      p50LatencyMs: percentile(latencies, 0.5),
      p95LatencyMs: percentile(latencies, 0.95),
    };
  }

  return {
    artifactSha256: sha256,
    artifactBytes: rawBytes.length,
    manifestVersion: manifest.manifestVersion,
    correctionsApplied: manifest.corrections.map((c) => ({
      rowId: c.rowId,
      url: c.url,
      from: c.originalValue,
      to: c.correctedValue,
      verifiedDate: c.verifiedDate,
    })),
    primaryAndStoredRubric: {
      contextDev: evaluate('context-dev', { useCorrections: true, cloudflareEnterprise: true }),
      firecrawl: evaluate('firecrawl', { useCorrections: true, cloudflareEnterprise: true }),
    },
    sensitivityCloudflareEnterpriseFalse: {
      contextDev: evaluate('context-dev', { useCorrections: true, cloudflareEnterprise: false }),
      firecrawl: evaluate('firecrawl', { useCorrections: true, cloudflareEnterprise: false }),
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(scoreJsonBenchmark(), null, 2));
}
