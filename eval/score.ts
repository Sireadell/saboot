// node eval/score.ts <dev|unseen> <haiku|sonnet> [ours|plain|both]
// Prints case by case results for the dev set only.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { bundle, checkCase, type Report } from "../src/agent.ts";
import { hidePersonal, type Paper } from "../src/papers.ts";
import { noTrace } from "../src/trace.ts";
import { cached } from "./cache.ts";

const [set = "dev", model = "haiku", who = "both"] = process.argv.slice(2);
const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
type Case = { n: number; outcome: string; basis: string; letter: string; record: string; family: string; policy: string[] };
const split = JSON.parse(read("split.json")) as Record<"dev" | "unseen", number[]>;
const all = JSON.parse(read("cases.json")).cases as Case[];
const cases = split[set as "dev" | "unseen"].map((n) => all.find((c) => c.n === n)!);
const ask = cached(model);

export const papersFor = (c: Case): Paper[] => [
  { id: "letter", kind: "letter", title: "The insurer's ground", pages: [c.letter] },
  { id: "record", kind: "other", title: "The Ombudsman's summary of the record", pages: [c.record] },
  { id: "family", kind: "family", title: "The family's side", pages: [c.family] },
  ...(c.policy.length ? [{ id: "policy", kind: "policy" as const, title: "Policy wording quoted in the decision", pages: [c.policy.join("\n")] }] : []),
];

// A second, separate search for every quote the report shows, so findQuote is not marking its own work.
const flat = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[‘’‛`]/g, "'").replace(/[“”„]/g, '"').replace(/[‐-―−]/g, "-").replace(/\s+/g, " ");
function badQuotes(r: Report, papers: Paper[]): number {
  const shown = [
    ...r.reasons.flatMap((x) => [x.reason.source, ...x.findings.flatMap((f) => [f.source, ...(f.rebutted ? [f.rebutted] : []), ...(f.pulledBy ? [f.pulledBy] : [])])]),
    ...(r.calculations ?? []).flatMap((c) => c.sources),
  ];
  return shown.filter((s) => !papers.find((p) => p.id === s.paper)?.pages.some((t) => flat(t).includes(flat(s.quote)))).length;
}

const win = (o: string) => o !== "REFUSED";
const count = <T>(a: T[], f: (x: T) => unknown) => a.filter(f).length;
mkdirSync(new URL("../runs/eval/", import.meta.url), { recursive: true });
const save = (name: string, data: unknown) => writeFileSync(new URL(`../runs/eval/${set}-${model}-${name}.json`, import.meta.url), JSON.stringify(data));

if (who !== "plain") {
  const results = await Promise.all(cases.map(async (c) => {
    const papers = papersFor(c);
    try {
      const r = await checkCase(papers, ask, noTrace);
      return { c, r, bad: badQuotes(r, papers) };
    } catch (e) { return { c, r: undefined, bad: 0, error: String(e).slice(0, 200) }; }
  }));
  save("ours", results);
  const ok = results.filter((x) => x.r);
  const firm = ok.filter((x) => x.r!.outlook === "STRONG" || x.r!.outlook === "WEAK");
  const leanRight = (x: (typeof ok)[number]) => x.r!.lean && (x.r!.lean.side === "PAY") === win(x.c.outcome);
  const asked = ok.filter((x) => x.r!.nextPaper === "the full policy wording");
  console.log(set, model, "ours", {
    cases: cases.length, errors: cases.length - ok.length,
    firm: firm.length, firmRight: count(firm, (x) => (x.r!.outlook === "STRONG") === win(x.c.outcome)),
    firmRightAndReasonType: count(firm, (x) => (x.r!.outlook === "STRONG") === win(x.c.outcome) && x.r!.lean?.basis === x.c.basis),
    firmFalseHope: count(firm, (x) => x.r!.outlook === "STRONG" && !win(x.c.outcome)),
    firmGaveUpWrongly: count(firm, (x) => x.r!.outlook === "WEAK" && win(x.c.outcome)),
    leanRight: count(ok, leanRight), leanRightAndReasonType: count(ok, (x) => leanRight(x) && x.r!.lean!.basis === x.c.basis),
    leanFalseHope: count(ok, (x) => x.r!.lean?.side === "PAY" && !win(x.c.outcome)),
    leanGaveUpWrongly: count(ok, (x) => x.r!.lean?.side === "REFUSE" && win(x.c.outcome)),
    askedForPolicy: asked.length, policyReallyAbsent: count(asked, (x) => !x.c.policy.length), casesWithoutPolicy: count(ok, (x) => !x.c.policy.length),
    badQuotes: results.reduce((s, x) => s + x.bad, 0), quotesDropped: ok.reduce((s, x) => s + x.r!.dropped.length, 0),
    droppedByDateCheck: ok.reduce((s, x) => s + count(x.r!.dropped, (d) => d.step === "date check"), 0),
  });
  if (set === "dev") for (const x of results) console.log(x.c.n, x.c.outcome, x.c.basis, "|", x.r ? `${x.r.outlook} ${x.r.lean?.side} ${x.r.lean?.basis} policy=${x.c.policy.length} ${x.r.reasons.map((r) => `${r.verdict.status}(${r.findings.length})`).join(" ")}` : x.error);
}

if (who !== "ours") {
  const answers = new Map<number, string[]>();
  for (let i = 0; i < cases.length; i += 7) {
    const batch = cases.slice(i, i + 7);
    const reply = await ask(`${read("plain.txt")}\n${batch.map((c) => `=== CASE ${c.n} ===\n${bundle(hidePersonal(papersFor(c)).papers)}`).join("\n\n")}`);
    for (const line of reply.split("\n")) {
      const p = line.split("|").map((x) => x.replace(/[*`]/g, "").trim());
      const n = Number(/CASE\s*(\d+)/i.exec(p[0] ?? "")?.[1]);
      if (p.length >= 3 && batch.some((c) => c.n === n)) answers.set(n, p);
    }
  }
  save("plain", [...answers]);
  const got = cases.filter((c) => answers.has(c.n));
  const said = (c: Case) => win(answers.get(c.n)![1].toUpperCase());
  const right = (c: Case) => said(c) === win(c.outcome);
  console.log(set, model, "plain", {
    cases: cases.length, unanswered: cases.length - got.length, right: count(got, right),
    rightAndReasonType: count(got, (c) => right(c) && answers.get(c.n)![2].toUpperCase() === c.basis),
    falseHope: count(got, (c) => said(c) && !win(c.outcome)), gaveUpWrongly: count(got, (c) => !said(c) && win(c.outcome)),
  });
  if (set === "dev") for (const c of got) console.log(c.n, c.outcome, c.basis, "|", answers.get(c.n)!.slice(1, 3).join(" "));
}
