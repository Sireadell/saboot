// node futureagi/collect.ts : gathers recorded runs into futureagi/runs.json for publish.ts.
// "before" and "after" are the same cases and the same AI model, before and after the fix.
// The first AI step uses the same saved answers in both. The second step was asked again, because its question changed.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Paper } from "../src/papers.ts";
import { rulesAsPaper } from "../src/rules.ts";
import type { Step } from "../src/trace.ts";
import type { Run } from "./publish.ts";
import { traceBody } from "./send.ts";

const at = (f: string) => new URL(`../${f}`, import.meta.url);
const json = (f: string) => JSON.parse(readFileSync(at(f), "utf8"));
const steps = (f: string): Step[] => readFileSync(at(f), "utf8").trim().split("\n").map((l) => JSON.parse(l));
// These runs were recorded part by part, so one outer step is put round them, from the first start to the last end.
function whole(parts: Step[], key: string, report: Run["report"]): Step[] {
  const at = Math.min(...parts.map((s) => s.at)), end = Math.max(...parts.map((s) => s.at + s.ms));
  return [{ id: 0, parent: null, name: "check the claim", at, ms: end - at, input: key, output: { outlook: report.outlook, reasons: report.reasons.map((r) => r.verdict.status) } }, ...parts.map((s) => ({ ...s, parent: s.parent ?? 0 }))];
}
const decided = json("eval/court/expected.json") as Record<string, string>;
const cases = json("eval/cases.json").cases as { n: number; letter: string; record: string; family: string; policy: string[] }[];
const split = json("eval/split.json") as { dev: number[]; unseen: number[] };
const papersOf = (n: number): Paper[] => {
  const c = cases.find((x) => x.n === n)!;
  return [
    { id: "letter", kind: "letter", title: "The insurer's ground", pages: [c.letter] },
    { id: "record", kind: "other", title: "The Ombudsman's summary of the record", pages: [c.record] },
    { id: "family", kind: "family", title: "The family's side", pages: [c.family] },
    ...(c.policy.length ? [{ id: "policy", kind: "policy" as const, title: "Policy wording quoted in the decision", pages: [c.policy.join("\n")] }] : []),
  ];
};

const court = [["real-cancer-injections", "cases/real-cancer-injections/case.json", "2022-09-17"], ["real-cancer-limit", "eval/court/real-cancer-limit.json", "2023-09-01"]];
type Saved = { n: number; outcome: string; report?: Run["report"] };
const dev = { before: json("runs/eval/before-haiku-dev.json") as Saved[], after: json("runs/eval/after-haiku-dev.json") as Saved[] };
// A case that ended in an error on either side has nothing to score, so it is left out of both.
const both = split.dev.filter((n) => dev.before.find((x) => x.n === n)?.report && dev.after.find((x) => x.n === n)?.report);

const runs: Run[] = [];
for (const label of ["before", "after"] as const) {
  const project = `saboot-${label}-the-fix`;
  for (const [name, file, day] of court) for (const i of [1, 2, 3]) {
    const f = `runs/eval/${label}-haiku-${name}-run${i}`;
    const key = `${name}, run ${i}`, report = json(`${f}.json`);
    runs.push({ project, key, decided: decided[name], papers: [...json(file).papers, rulesAsPaper(day)], report, steps: whole(steps(`${f}.steps.jsonl`), key, report) });
  }
  for (const n of both) {
    const x = dev[label].find((y) => y.n === n)!, key = `ombudsman case ${n}`;
    runs.push({ project, key, decided: x.outcome, papers: papersOf(n), report: x.report!, steps: whole(steps(`runs/eval/${label}-haiku-dev-case${n}.steps.jsonl`), key, x.report!) });
  }
}
// Extra recorded runs, one file each, such as a full run timed live.
if (existsSync(at("runs/futureagi-extra.json"))) runs.push(...json("runs/futureagi-extra.json"));
for (const r of runs) traceBody(r.steps, r.project); // Fails here, not on GitHub, if a run cannot be sent.
writeFileSync(at("futureagi/runs.json"), JSON.stringify(runs));
console.log(runs.length, "runs;", "left out:", split.dev.filter((n) => !both.includes(n)).join(" ") || "none");
