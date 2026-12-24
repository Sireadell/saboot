// node eval/stability.ts [model] : runs a few cases twice with no cache and reports how often the answer changes.
import { readFileSync } from "node:fs";
import { checkCase } from "../src/agent.ts";
import { cliModel } from "../src/model.ts";
import type { Paper } from "../src/papers.ts";
import { rulesAsPaper } from "../src/rules.ts";
import { noTrace } from "../src/trace.ts";

const model = process.argv[2] ?? "haiku";
const ask = cliModel(model, noTrace, 2);
const json = (f: string) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
const invented = json("../cases/invented-strong/case.json");
const set: { name: string; papers: Paper[]; names: string[] }[] = [
  { name: "invented-strong", papers: [...invented.papers, rulesAsPaper("2024-12-02")], names: invented.names },
  ...[13, 17, 31, 22].map((n) => {
    const c = json("cases.json").cases.find((x: { n: number }) => x.n === n);
    return { name: `dev ${n}`, names: [], papers: [
      { id: "letter", kind: "letter" as const, title: "The insurer's ground", pages: [c.letter] },
      { id: "record", kind: "other" as const, title: "The Ombudsman's summary of the record", pages: [c.record] },
      { id: "family", kind: "family" as const, title: "The family's side", pages: [c.family] },
      { id: "policy", kind: "policy" as const, title: "Policy wording quoted in the decision", pages: [c.policy.join("\n")] },
    ] };
  }),
];
let outlooks = 0, statuses = 0;
for (const c of set) {
  const [a, b] = await Promise.all([1, 2].map(() => checkCase(c.papers, ask, noTrace, c.names)));
  const s = (r: typeof a) => r.reasons.map((x) => x.verdict.status).sort().join(" ");
  if (a.outlook !== b.outlook) outlooks++;
  if (s(a) !== s(b)) statuses++;
  console.log(c.name, "|", a.outlook, s(a), "|", b.outlook, s(b));
}
console.log({ model, cases: set.length, outlookChanged: outlooks, statusChanged: statuses });
