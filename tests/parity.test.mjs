import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { compareWorkloads } from "../src/lib/compare.mjs";

// Captured from the original 2026-12-22 standalone calculator. Includes all
// sorted rows, plan names, quote limits, credits, packs and unrounded costs.
test("480 workload results match the verified calculator", () => {
  const expected = {
  "static": "69888f59874c12ddeefe58401936d6a2cfb9aeda8db5eb435b69c3369fcd01d6",
  "js": "2585f2a31e4fecc8cf962c7e8a75525b0d5d76fdb3ac685acccf0057bcb17015",
  "antibot": "98fe12d6c1e28aaadb5b8a9f5039c8e5a3aa4bbf8743c7ef426e2400781fad74",
  "stealth": "5fbe7443ef827a3cc7a2511452b7a9ecdc8004b5b633d42574c0eff2c1ff13c8"
};
  for (const mode of ["static","js","antibot","stealth"]) {
    const hash = createHash("sha256");
    for (const billing of ["monthly","annual"])
    for (const pages of [1,15000,15001,50000,100000,100001,332667,500000,1000000,1000001])
    for (const concurrency of [5,20,101])
    for (const retryFactor of [1,1.25]) {
      const result = compareWorkloads({ mode,billing,pages,concurrency,retryFactor });
      hash.update(JSON.stringify(result));
    }
    assert.equal(hash.digest("hex"), expected[mode], mode);
  }
});
