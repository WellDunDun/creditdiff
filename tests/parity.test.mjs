import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { compareWorkloads } from "../src/lib/compare.mjs";

// Captured from the original 2026-12-22 standalone calculator. Includes all
// sorted rows, plan names, quote limits, credits, packs and unrounded costs.
// 2026-12-23: 120 null-monthly Firecrawl/Context.dev reasons above 1M
// now describe a model cutoff. Zero numeric changes across all 480 cases.
test("480 workload results match the verified calculator", () => {
  const expected = {
  "static": "6d17f55d027966c080858c3bc9e8ac96d3b43af72a845ec793a3ddcf8c43e906",
  "js": "cd86454d65874f2e1460d3a6dd7221e42718e8435cf5ffcbe7019046172b183d",
  "antibot": "e9c52a66424b033e13a820d56587e8b6ed76f731491d3652d2e3b14c90f4165a",
  "stealth": "cb2cf26216dd3ae002e723b384a47a42a5f669455537bd9e2133bc46e8edce82"
};
  for (const mode of ["static","js","antibot","stealth"]) {
    const hash = createHash("sha256");
    for (const billing of ["monthly","annual"])
    for (const pages of [1,15000,15001,50000,100000,100001,332667,500000,1000000,1000001])
    for (const concurrency of [5,20,101])
    for (const retryFactor of [1,1.25]) {
      const { requests, rows, insight } = compareWorkloads({ mode,billing,pages,concurrency,retryFactor });
      hash.update(JSON.stringify({ requests, rows, insight }));
    }
    assert.equal(hash.digest("hex"), expected[mode], mode);
  }
});
