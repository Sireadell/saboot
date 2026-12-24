import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rules, rulesAsPaper } from "../src/rules.ts";
import { findQuote } from "../src/papers.ts";

const squash = (s: string) => s.replace(/-\s*\n\s*/g, "-").replace(/\s+/g, " ").trim();
const date = /^\d{4}-\d{2}-\d{2}$/;

test("every rule has all its fields", () => {
  assert.ok(rules.length > 10);
  assert.equal(new Set(rules.map((r) => r.id)).size, rules.length);
  for (const r of rules) {
    for (const v of [r.id, r.title, r.text, r.source.name, r.source.url, r.source.para]) assert.ok(v.trim(), r.id);
    assert.match(r.source.url, /^https:\/\//, r.id);
    assert.match(r.from, date, r.id);
    assert.match(r.checked, date, r.id);
    if (r.to) assert.ok(date.test(r.to) && r.to > r.from, r.id);
  }
});

test("every rule text is in the saved excerpt of its source", () => {
  for (const r of rules) {
    const excerpt = readFileSync(new URL(`../rules/excerpts/${r.excerpt}`, import.meta.url), "utf8");
    assert.ok(squash(excerpt).includes(squash(r.text)), r.id);
    assert.ok(excerpt.includes(r.source.url), r.id);
  }
});

test("rulesAsPaper keeps only rules in force on the date", () => {
  const all = (on: string) => rulesAsPaper(on).pages.join("\n");
  assert.equal(rulesAsPaper("2025-01-01").id, "rules");
  assert.equal(rulesAsPaper("2025-01-01").kind, "other");
  assert.match(all("2025-01-01"), /sixty continuous months/);
  assert.doesNotMatch(all("2025-01-01"), /eight continuous years|48 months/);
  assert.match(all("2023-06-01"), /eight continuous years/);
  assert.match(all("2023-06-01"), /48 months prior/);
  assert.doesNotMatch(all("2023-06-01"), /sixty continuous months|fifty lakhs/);
  assert.equal(rulesAsPaper("2000-01-01").pages.length, 0);
});

test("a rule can be quoted from the rules paper", () => {
  const paper = rulesAsPaper("2025-01-01");
  assert.ok(findQuote([paper], "rules", "No claim shall be repudiated without the approval of PMC"));
});
