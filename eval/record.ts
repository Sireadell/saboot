// node eval/record.ts <before|after> [model] : saves full reports for the court cases (3 fresh runs each) and the dev set.
// The court cases have been seen while building, so they are never part of the unseen result.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Paper } from "../src/papers.ts";
import { fileURLToPath } from "node:url";
import { rulesAsPaper } from "../src/rules.ts";
import { fileTracer } from "../src/trace.ts";
import { cached } from "./cache.ts";

const [label = "after", model = "haiku", src = "../src"] = process.argv.slice(2);
const { checkCase } = (await import(`${src}/agent.ts`)) as typeof import("../src/agent.ts");
const json = (f: URL) => JSON.parse(readFileSync(f, "utf8"));
const out = new URL("../runs/eval/", import.meta.url);
mkdirSync(out, { recursive: true });
const save = (name: string, data: unknown) => writeFileSync(new URL(`${label}-${model}-${name}.json`, out), JSON.stringify(data, null, 1));

// Rules in force on the day of the last refusal, not today's.
const court: Record<string, string> = { "real-cancer-injections": "2022-09-17", "real-cancer-limit": "2023-09-01" };
const files = Object.keys(court).map((name) => ({ name, url: new URL(name === "real-cancer-limit" ? `./court/${name}.json` : `../cases/${name}/case.json`, import.meta.url) }));
// Every step, prompts and replies included, goes beside the report. A replay from the cache has no real timings.
const traced = (name: string, ask: (p: string) => Promise<string>) => {
  const file = new URL(`${label}-${model}-${name}.steps.jsonl`, out);
  rmSync(file, { force: true });
  const trace = fileTracer(fileURLToPath(file));
  return { trace, ask: (prompt: string) => trace("ai call", { model, prompt }, () => ask(prompt)) };
};
const line = (r: Awaited<ReturnType<typeof checkCase>>) => `${r.outlook} ${r.reasons.map((x) => x.verdict.status).join(" ")}`;

for (const f of files) {
  const c = json(f.url);
  const papers: Paper[] = [...c.papers, rulesAsPaper(court[f.name])];
  for (const run of [1, 2, 3]) {
    try {
      const t = traced(`${f.name}-run${run}`, cached(model, `run ${run}`));
      const r = await checkCase(papers, t.ask, t.trace, c.names);
      save(`${f.name}-run${run}`, r);
      console.log(f.name, run, line(r));
    } catch (e) { save(`${f.name}-run${run}`, { error: String(e) }); console.log(f.name, run, String(e).slice(0, 150)); }
  }
}

const split = json(new URL("split.json", import.meta.url));
const all = json(new URL("cases.json", import.meta.url)).cases;
const dev = await Promise.all(split.dev.map(async (n: number) => {
  const c = all.find((x: { n: number }) => x.n === n);
  const papers: Paper[] = [
    { id: "letter", kind: "letter", title: "The insurer's ground", pages: [c.letter] },
    { id: "record", kind: "other", title: "The Ombudsman's summary of the record", pages: [c.record] },
    { id: "family", kind: "family", title: "The family's side", pages: [c.family] },
    ...(c.policy.length ? [{ id: "policy", kind: "policy" as const, title: "Policy wording quoted in the decision", pages: [c.policy.join("\n")] }] : []),
  ];
  try { const t = traced(`dev-case${n}`, cached(model)); const r = await checkCase(papers, t.ask, t.trace); console.log("dev", n, c.outcome, line(r)); return { n, outcome: c.outcome, report: r }; }
  catch (e) { console.log("dev", n, c.outcome, String(e).slice(0, 150)); return { n, outcome: c.outcome, error: String(e) }; }
}));
save("dev", dev);
