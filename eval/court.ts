// node eval/court.ts [haiku|sonnet] : the four court cases that were never looked at while building, three fresh runs each.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { checkCase } from "../src/agent.ts";
import { rulesAsPaper } from "../src/rules.ts";
import { noTrace } from "../src/trace.ts";
import { cached } from "./cache.ts";

const model = process.argv[2] ?? "sonnet";
const json = (f: string) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
const expected = json("court/expected.json") as Record<string, string>;
// The day of each refusal, so the rules are those in force then. The abdominal pain decision gives no refusal date, so the discharge date is used.
const refused: Record<string, string> = { "real-cardiac-death": "2021-07-03", "real-overseas-heart": "2009-08-22", "real-abdominal-pain": "2017-10-30", "real-knee-surgery": "2016-03-08" };

// One run at a time, so only two AI calls are open at once.
const results = [];
for (const run of [1, 2, 3]) {
  const ask = cached(model, `run ${run}`);
  results.push(...await Promise.all(Object.keys(refused).map(async (name) => {
  const c = json(`court/${name}.json`);
  const rules = rulesAsPaper(refused[name]);
  try {
    const r = await checkCase([...c.papers, ...(rules.pages.length ? [rules] : [])], ask, noTrace, c.names);
    return { name, run, decided: expected[name], outlook: r.outlook, lean: r.lean?.side, reasons: r.reasons.map((x) => x.verdict.status), report: r };
  } catch (e) { return { name, run, decided: expected[name], error: String(e).slice(0, 200) }; }
})));
}
mkdirSync(new URL("../runs/eval/", import.meta.url), { recursive: true });
writeFileSync(new URL(`../runs/eval/court-${model}.json`, import.meta.url), JSON.stringify(results, null, 1));
for (const x of results) console.log(x.name, x.run, "| decided", x.decided, "|", "error" in x ? x.error : `${x.outlook} lean ${x.lean} ${x.reasons!.join(" ")}`);
