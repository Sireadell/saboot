// node eval/fresh.ts [haiku|sonnet] : decisions collected after the checking code was finished. One run each, next to the same AI asked directly.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { bundle, checkCase, type Report } from "../src/agent.ts";
import { hidePersonal, type Paper } from "../src/papers.ts";
import { rulesAsPaper } from "../src/rules.ts";
import { noTrace } from "../src/trace.ts";
import { cached } from "./cache.ts";

const model = process.argv[2] ?? "sonnet";
const at = (f: string) => new URL(f, import.meta.url);
const json = (f: string) => JSON.parse(readFileSync(at(f), "utf8"));
const expected = json("fresh/expected.json") as Record<string, string>;
type Case = { name: string; decided: string; refused: string; names: string[]; papers: Paper[] };
const cases: Case[] = readdirSync(at("fresh/")).filter((f) => f !== "expected.json" && f.endsWith(".json")).sort().map((f) => {
  const name = f.replace(".json", "");
  if (!expected[name]) throw new Error(`No decision recorded for ${name}.`);
  return { ...json(`fresh/${f}`), name, decided: expected[name] };
});
const ask = cached(model);
const win = (o: string) => o !== "REFUSED";
const count = <T>(a: T[], f: (x: T) => unknown) => a.filter(f).length;
const flat = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[‘’‛`]/g, "'").replace(/[“”„]/g, '"').replace(/[‐-―−]/g, "-").replace(/\s+/g, " ");
const papersOf = (c: Case) => { const rules = rulesAsPaper(c.refused); return [...c.papers, ...(rules.pages.length ? [rules] : [])]; };

// A second, separate search for every quote shown. Names are hidden first, as they are for the AI.
function badQuotes(r: Report, papers: Paper[], names: string[]): number {
  const seen = [...papers, ...hidePersonal(papers, names).papers];
  const shown = [
    ...r.reasons.flatMap((x) => [x.reason.source, ...x.findings.flatMap((f) => [f.source, ...(f.rebutted ? [f.rebutted] : []), ...(f.pulledBy ? [f.pulledBy] : [])])]),
    ...(r.calculations ?? []).flatMap((c) => c.sources),
  ];
  return count(shown, (s) => !seen.some((p) => p.id === s.paper && p.pages.some((t) => flat(t).includes(flat(s.quote)))));
}

const ours = await Promise.all(cases.map(async (c) => {
  const papers = papersOf(c);
  try { const r = await checkCase(papers, ask, noTrace, c.names); return { c, r, bad: badQuotes(r, papers, c.names) }; }
  catch (e) { return { c, r: undefined, bad: 0, error: String(e).slice(0, 200) }; }
}));

const plain = new Map<string, string>();
const prompt = readFileSync(at("plain.txt"), "utf8").replace("between 2005 and 2014", "between 2005 and 2023");
for (let i = 0; i < cases.length; i += 7) {
  const batch = cases.slice(i, i + 7);
  const reply = await ask(`${prompt}\n${batch.map((c, j) => `=== CASE ${i + j + 1} ===\n${bundle(hidePersonal(papersOf(c), c.names).papers)}`).join("\n\n")}`);
  for (const line of reply.split("\n")) {
    const p = line.split("|").map((x) => x.replace(/[*`]/g, "").trim());
    const c = cases[Number(/CASE\s*(\d+)/i.exec(p[0] ?? "")?.[1]) - 1];
    if (p.length >= 3 && c && batch.includes(c)) plain.set(c.name, p[1].toUpperCase());
  }
}

mkdirSync(at("../runs/eval/"), { recursive: true });
writeFileSync(at(`../runs/eval/fresh-${model}.json`), JSON.stringify({ ours, plain: [...plain] }, null, 1));
for (const x of ours) console.log(x.c.name, "| decided", x.c.decided, "|", x.r ? `${x.r.outlook} lean ${x.r.lean?.side} ${x.r.reasons.map((r) => r.verdict.status).join(" ")}` : x.error, "| plain", plain.get(x.c.name) ?? "none");
const ok = ours.filter((x) => x.r), firm = ok.filter((x) => x.r!.outlook === "STRONG" || x.r!.outlook === "WEAK");
const pay = (x: (typeof ours)[number]) => x.r!.lean?.side === "PAY", got = cases.filter((c) => plain.has(c.name));
console.log(model, "ours", {
  cases: cases.length, errors: cases.length - ok.length, leanRight: count(ok, (x) => x.r!.lean && pay(x) === win(x.c.decided)),
  falseHope: count(ok, (x) => pay(x) && !win(x.c.decided)), gaveUpWrongly: count(ok, (x) => x.r!.lean?.side === "REFUSE" && win(x.c.decided)),
  firm: firm.length, firmRight: count(firm, (x) => (x.r!.outlook === "STRONG") === win(x.c.decided)), badQuotes: ours.reduce((s, x) => s + x.bad, 0),
});
console.log(model, "plain", {
  answered: got.length, right: count(got, (c) => win(plain.get(c.name)!) === win(c.decided)),
  falseHope: count(got, (c) => win(plain.get(c.name)!) && !win(c.decided)), gaveUpWrongly: count(got, (c) => !win(plain.get(c.name)!) && win(c.decided)),
});
