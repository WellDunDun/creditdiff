import test from "node:test";
import assert from "node:assert/strict";
import { audit, parseWorkload } from "../src/lib/audit.mjs";
import { readFileSync } from "node:fs";
const fixture = readFileSync("fixtures/sample-benchmark-workload.jsonl","utf8");
const replay = (input, options) => audit(parseWorkload(input),options);

test("real corpus, dated Hobby and enhanced-mode replays", () => {
  const result = replay(fixture);
  assert.deepEqual(result.summary,{advertised:25,observed:45,observedCount:25,billed:45,modeled:45,delta:20});
  assert.equal(result.rows.length,8);
  assert.equal(result.rows.find(r => r.name === "Context.dev").credits,25);
  assert.deepEqual(result.details.filter(r => r.pdfPages).map(r => r.billed),[1,1,1,6,16]);
  assert.equal(result.changes.delta,0);
  const scaled = replay(fixture,{monthlyScale:300});
  assert.equal(scaled.changes.before.monthly,34);
  assert.equal(scaled.changes.after.monthly,19);
  assert.equal(scaled.changes.delta,-15);
  const {before,after,delta} = replay(fixture,{monthlyScale:300,from:"2026-07",to:"2026-08"}).changes;
  assert.deepEqual([before.credits,after.credits,delta],[19500,13500,-10]);
});

test("URL hints and sitemap escaping preserve duplicate attempts", () => {
  const records = parseWorkload("https://docs.example/x\nhttps://example.org/app\nhttps://shop.example.org/x\nhttps://example.org/file.PDF 16\nhttps://example.org/file.pdf,3");
  assert.deepEqual(records.map(r=>r.mode),["static","js","antibot","static","static"]);
  assert.equal(audit(records).summary.modeled,22);
  const xml = '<urlset><url><loc>https://example.org/?a=1&amp;format=json</loc><image:loc>https://other.example</image:loc></url><url><loc><![CDATA[https://example.org/?a=1&format=json]]></loc></url></urlset>';
  const result = replay(xml);
  assert.equal(result.details[0].url,result.details[1].url);
  assert.equal(result.summary.modeled,10);
});

test("observations remain distinct from replay, JSON per page, OCR per recovered page", () => {
  const result = replay('{"url":"https://example.org/a.pdf","pdfPages":6,"ocrPages":2,"jsonExtract":true,"actualCredits":0}');
  assert.equal(result.summary.billed,0);
  assert.equal(result.summary.modeled,30);
  assert.equal(result.details[0].credits["Context.dev"],7);
});

test("failed requests, scaled mixed modes, compute and success-only pricing", () => {
  const log = [401,403,429,200].map((status,i)=> JSON.stringify({url:"https://example.org",status,mode:["static","js","antibot","stealth"][i]})).join("\n");
  const result = replay(log,{monthlyScale:1000,apifyCuScale:2});
  const row = name => result.rows.find(r => r.name === name);
  assert.equal(result.successes,1000);
  assert.equal(row("Bright Data Web Unlocker").monthly,1.5);
  assert.equal(row("Firecrawl").credits,1000);
  assert.equal(row("ScrapingBee").credits,75000);
  assert.equal(row("ScraperAPI").credits,75000);
  assert.equal(row("ZenRows").credits,25000);
  assert.equal(result.cu,3.6);
  assert.equal(result.gb,3000/1024);
  assert.equal(replay('{"url":"https://example.org","status":404,"jsonExtract":true}').details[0].credits["Context.dev"],1);
});

test("invalid records, scales and unknown snapshots fail closed", () => {
  for (const input of ["", "file:///private", "https://foo:bar@host", "https://example.org 0", "{", "<sitemapindex/>", "<!DOCTYPE x><urlset/>",
    ...[{mode:"foo"},{actualCredits:-1},{pdfPages:-1},{status:"401"},{ocrPages:2},{jsonExtract:"true"}].map(fields=>JSON.stringify({url:"https://example.org",...fields}))])
    assert.throws(()=>replay(input),input);
  for (const options of [{monthlyScale:0},{monthlyScale:1.5},{concurrency:0},{apifyCuScale:0},{from:"2026-12"},{to:"2027-01"},{from:"2026-00"}])
    assert.throws(()=>replay(fixture, options));
});

test("provider-specific billable failure statuses", () => {
  const report = replay([404,410,403,200].map(status => JSON.stringify({url:"https://example.org/x",mode:"js",status})).join("\n"));
  assert.deepEqual(report.details.map(r => r.credits.ScrapingBee), [5,5,0,5]);
  assert.deepEqual(report.details.map(r => r.credits.ScraperAPI), [10,0,0,10]);
  assert.deepEqual(report.details.map(r => r.credits.ZenRows), [5,5,0,5]);
});
