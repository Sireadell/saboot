import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCase } from "../src/agent.ts";
import { decide, onlyNamed, outlook, secondLook, type Finding, type Status, type Verdict } from "../src/judge.ts";
import { findQuote, hidePersonal, type Kind, type Paper } from "../src/papers.ts";
import { noTrace } from "../src/trace.ts";

const papers: Paper[] = [
  { id: "letter", kind: "letter", title: "Refusal", pages: ["Your claim is refused. Cataract surgery is excluded for two years."] },
  { id: "policy", kind: "policy", title: "Policy", pages: ["Cover starts 1 March 2010.", "Cataract is not covered during the first  two\nyears of cover. After that it is covered in full. Limit Rs. 40,000 per eye."] },
  { id: "hospital", kind: "hospital", title: "Discharge", pages: ["Admitted 5 April 2013 for “cataract – left eye”. Patient’s phone 98765 43210."] },
];

test("finds a quote across odd spacing, quotes and dashes, with the right page", () => {
  assert.equal(findQuote(papers, "policy", "during the first two years")?.page, 2);
  assert.equal(findQuote(papers, "hospital", `for "cataract - left eye"`)?.quote, "for “cataract – left eye”");
});
test("rejects changed, stitched, half-word, too short and wrong-paper quotes", () => {
  for (const q of ["during the first three years", "Cataract is covered", "Cataract is not covered. Limit Rs. 40,000", "ataract is not covered", "two years", ""]) assert.equal(findQuote(papers, "policy", q), undefined, q);
  assert.equal(findQuote(papers, "letter", "during the first two years"), undefined);
  assert.equal(findQuote(papers, "nothing", "during the first two years"), undefined);
});
test("a cut quote still shows the whole sentence, so 'not' cannot be hidden", () => {
  assert.match(findQuote(papers, "policy", "covered during the first two years")!.sentence, /^Cataract is not covered .* of cover\.$/);
  assert.match(findQuote(papers, "policy", "40,000 per eye")!.sentence, /^Limit Rs\. 40,000/);
});
test("personal details are hidden and can be put back", () => {
  const raw: Paper[] = [{ id: "a", kind: "family", title: "Asha Rao", pages: ["Asha Rao, asha@x.in, 98765 43210, +91 9876543211, ABCDE1234F, 1234 5678 9012. Claim 123/45/6789012345 for Rs 1,25,000."] }];
  const h = hidePersonal(raw, ["Asha Rao"]);
  assert.doesNotMatch(h.papers[0].pages[0] + h.papers[0].title, /Asha|asha|43210|43211|ABCDE|9012\./);
  assert.match(h.papers[0].pages[0], /123\/45\/6789012345 for Rs 1,25,000/);
  assert.equal(h.show(h.papers[0].pages[0]), raw[0].pages[0]);
});

const f = (side: Finding["side"], role: Finding["role"], kind: Kind): Finding => ({ side, role, kind, why: "", source: { paper: kind, page: 1, start: 0, end: 1, quote: "", sentence: kind + role } });
const T = f("for_refusal", "policy_term", "policy"), F = f("for_refusal", "fact", "hospital"), A = f("against_refusal", "fact", "hospital");
test("code decides the status", () => {
  assert.equal(decide([T, F], papers).status, "BACKED");
  assert.equal(decide([T, F, A], papers).status, "DISPUTED");
  assert.equal(decide([T, A], papers).status, "CONTRADICTED");
  assert.equal(decide([T], papers).status, "NOT_PROVED");
  assert.equal(decide([F], papers).status, "NOT_PROVED");
  assert.equal(decide([T, F], papers.filter((p) => p.kind !== "policy")).need, "policy");
});
test("neither side can prove its case with its own word, but an admission counts", () => {
  assert.equal(decide([T, f("for_refusal", "fact", "letter")], papers).status, "NOT_PROVED");
  assert.equal(decide([T, F, f("against_refusal", "fact", "family")], papers).status, "BACKED");
  assert.equal(decide([T, f("for_refusal", "fact", "family")], papers).status, "BACKED");
});
test("one reason that stands makes the case weak, whatever the others are", () => {
  const v = (status: "BACKED" | "CONTRADICTED" | "DISPUTED") => ({ status, because: "", need: null });
  assert.equal(outlook([v("CONTRADICTED"), v("BACKED")]), "WEAK");
  assert.equal(outlook([v("CONTRADICTED")]), "STRONG");
  assert.equal(outlook([v("CONTRADICTED"), v("DISPUTED")]), "ARGUABLE");
});

const fake = (findings: object[], rebuttals: object[] = [], more: object = {}) => async (p: string) =>
  JSON.stringify(p.startsWith("Read") ? { reasons: [{ claim: "Two year wait", quote: "excluded for two years", findings }], ...more } : { rebuttals, lean: { side: "PAY", basis: "WORDING" } });
const term = { side: "for_refusal", role: "policy_term", paper: "policy", quote: "not covered during the first two years", why: "wait" };
const later = { side: "against_refusal", role: "fact", paper: "hospital", quote: "Admitted 5 April 2013", why: "after the wait" };
test("an invented quote is dropped and cannot change the result", async () => {
  const r = await checkCase(papers, fake([term, later, { side: "for_refusal", role: "fact", paper: "hospital", quote: "surgery was in the first year", why: "x" }]), noTrace);
  assert.equal(r.reasons[0].verdict.status, "CONTRADICTED");
  assert.deepEqual(r.dropped.map((d) => d.quote), ["surgery was in the first year"]);
});
test("a rebuttal needs its own real source, and not the insurer's letter", async () => {
  const st = async (reb: object) => (await checkCase(papers, fake([term, later], [reb]), noTrace)).reasons[0].verdict.status;
  assert.equal(await st({ finding: 2, paper: "policy", quote: "Cover starts 1 March 2010" }), "NOT_PROVED");
  assert.equal(await st({ finding: 2, paper: "letter", quote: "Your claim is refused" }), "CONTRADICTED");
  assert.equal(await st({ finding: 2, paper: "policy", quote: "cover began last week" }), "CONTRADICTED");
  assert.equal(await st({ finding: 9, paper: "policy", quote: "Cover starts 1 March 2010" }), "CONTRADICTED");
});
test("stops with an error instead of guessing when the AI reply is unreadable", async () => {
  await assert.rejects(checkCase(papers, async () => "sorry", noTrace));
  await assert.rejects(checkCase(papers.slice(1), fake([]), noTrace), /no refusal letter/);
});
test("the phone number never reaches the AI", async () => {
  const seen: string[] = []; const a = fake([term, later]);
  await checkCase(papers, async (p) => (seen.push(p), a(p)), noTrace);
  assert.equal(seen.length, 2);
  assert.ok(seen.every((p) => !p.includes("43210")));
});

test("a supporting point cannot overturn a reason, and a side's claim repeated in a record is not proof", () => {
  assert.equal(decide([T, F, { ...A, weight: "supporting" }], papers).status, "BACKED");
  assert.equal(decide([T, F, { ...A, saidBy: "family" }], papers).status, "BACKED");
  assert.equal(decide([T, { ...F, saidBy: "insurer" }], papers).status, "NOT_PROVED");
  assert.equal(decide([T, F, { ...A, role: "fairness" }], papers).status, "BACKED");
  assert.equal(decide([T], papers, "ended").status, "CONTRADICTED");
  assert.equal(decide([T], papers, "running").status, "BACKED");
});

const timed: Paper[] = [
  { id: "letter", kind: "letter", title: "Refusal", pages: ["Your claim is refused. Cataract surgery is excluded for two years."] },
  { id: "policy", kind: "policy", title: "Policy", pages: ["Cataract is not covered during the first two years of cover."] },
  { id: "hospital", kind: "hospital", title: "Record", pages: ["The first policy began on 01.03.2010. Admitted on 5 April 2013 for cataract. Claimed Rs. 40,000 and paid Rs. 0 only."] },
];
const dates = [
  { what: "cover_start", date: "2010-03-01", paper: "hospital", quote: "first policy began on 01.03.2010", first: true },
  { what: "admission", date: "2013-04-05", paper: "hospital", quote: "Admitted on 5 April 2013" },
];
const waitingCase = (findings: object[], d: object[]) => checkCase(timed, async (p) => JSON.stringify(p.startsWith("Read")
  ? { reasons: [{ claim: "Two year wait", quote: "excluded for two years", waiting: { paper: "policy", quote: "during the first two years" }, findings }], dates: d }
  : { rebuttals: [] }), noTrace);

test("code does the waiting period sum and drops a finding that disagrees with it", async () => {
  const wrong = { side: "for_refusal", role: "fact", paper: "hospital", quote: "Admitted on 5 April 2013", why: "Admission was within the waiting period." };
  const r = await waitingCase([term, wrong], dates);
  assert.deepEqual(r.calculations!.map((c) => c.what), ["cover", "waiting"]);
  assert.equal(r.calculations![0].value, 37);
  assert.equal(r.reasons[0].findings.length, 1);
  assert.equal(r.dropped[0].step, "date check");
  assert.equal(r.reasons[0].verdict.status, "CONTRADICTED");
  assert.equal(r.outlook, "STRONG");
  assert.equal(r.lean!.side, "PAY");
});
test("a date the quote does not contain is never used", async () => {
  const r = await waitingCase([term], [{ ...dates[0], date: "2009-03-01" }, dates[1]]);
  assert.deepEqual(r.calculations, []);
  assert.equal(r.reasons[0].verdict.status, "NOT_PROVED");
});

test("an admission date alone does not prove the insurer was told late", async () => {
  const notice: Paper[] = [
    { id: "letter", kind: "letter", title: "Refusal", pages: ["The insurer was not told about the admission in time."] },
    { id: "policy", kind: "policy", title: "Policy", pages: ["The insurer must be told of an emergency within 24 hours."] },
    { id: "hospital", kind: "hospital", title: "Record", pages: ["Admitted 5 April 2013 with chest pain."] },
  ];
  const r = await checkCase(notice, async (p) => JSON.stringify(p.startsWith("Read") ? { reasons: [{ claim: "The insurer was not told in time", quote: "was not told about the admission in time", findings: [
    { side: "for_refusal", role: "policy_term", paper: "policy", quote: "told of an emergency within 24 hours", why: "rule" },
    { side: "for_refusal", role: "fact", paper: "hospital", quote: "Admitted 5 April 2013", why: "date" },
  ] }] } : { rebuttals: [] }), noTrace);
  assert.equal(r.reasons[0].verdict.status, "NOT_PROVED");
  assert.equal(r.dropped[0].step, "absence check");
});
test("an ended waiting period settles a pre-existing reason the same way whatever else is found", async () => {
  const ped: Paper[] = [
    { id: "letter", kind: "letter", title: "Refusal", pages: ["Refused because it is a pre-existing disease."] },
    { id: "policy", kind: "policy", title: "Policy", pages: ["A pre-existing disease is excluded until 36 months of continuous cover have passed."] },
    { id: "hospital", kind: "hospital", title: "Record", pages: ["First policy began 10 June 2018. Admitted 3 November 2024. Diabetes since 2016 on tablets."] },
  ];
  const reply = (findings: object[]) => async (p: string) => JSON.stringify(p.startsWith("Read") ? { reasons: [{ claim: "It is a pre-existing disease", quote: "it is a pre-existing disease", findings }], dates: [
    { what: "cover_start", date: "2018-06-10", paper: "hospital", quote: "First policy began 10 June 2018" },
    { what: "admission", date: "2024-11-03", paper: "hospital", quote: "Admitted 3 November 2024" },
  ] } : { rebuttals: [] });
  for (const findings of [[], [{ side: "for_refusal", role: "fact", paper: "hospital", quote: "Diabetes since 2016 on tablets", why: "history" }]]) {
    assert.equal((await checkCase(ped, reply(findings), noTrace)).reasons[0].verdict.status, "CONTRADICTED");
  }
});
test("an official rule can defeat a ground even with no policy, but not a moratorium that has not run", async () => {
  const official: Paper = { id: "rules", kind: "other", title: "Rules", pages: ["No claim shall be rejected or closed for delayed intimation of claim.", "After sixty continuous months of cover the moratorium period is over."] };
  const run = async (quote: string) => (await checkCase([papers[0], official], async (p) => JSON.stringify(p.startsWith("Read") ? { reasons: [{ claim: "Refused", quote: "Your claim is refused", findings: [
    { side: "against_refusal", role: "policy_term", paper: "rules", quote, why: "rule", weight: "decisive" }] }] } : { rebuttals: [] }), noTrace)).reasons[0].verdict;
  assert.equal((await run("No claim shall be rejected or closed")).status, "CONTRADICTED");
  assert.equal((await run("sixty continuous months of cover")).need, "policy");
});

test("wording that pulls the other way makes a backed reason disputed, only when it is really in the policy", async () => {
  assert.equal(decide([{ ...T, pulledBy: T.source }, F], papers).status, "DISPUTED");
  const wait = { side: "for_refusal", role: "fact", paper: "hospital", quote: "Admitted 5 April 2013", why: "surgery" };
  const run = async (quote: string, paper = "policy") => (await checkCase(papers, async (p) => JSON.stringify(p.startsWith("Read")
    ? { reasons: [{ claim: "Two year wait", quote: "excluded for two years", findings: [term, wait] }] }
    : { rebuttals: [], conflicts: [{ finding: 1, paper, quote, reasonable: true }] }), noTrace)).reasons[0].verdict.status;
  assert.equal(await run("After that it is covered in full"), "DISPUTED");
  assert.equal(await run("words that are not there"), "BACKED");
  assert.equal(await run("cataract – left eye", "hospital"), "BACKED");
});

test("a firm answer needs the code and the AI's own view to agree, unless dates or a rule settled it", () => {
  const v = (status: Status, settled?: boolean): Verdict => ({ status, because: "x", need: null, settled });
  assert.equal(outlook(secondLook([v("BACKED")], "PAY")), "ARGUABLE");
  assert.equal(outlook(secondLook([v("BACKED")], "REFUSE")), "WEAK");
  assert.equal(outlook(secondLook([v("BACKED")], undefined)), "WEAK");
  assert.equal(outlook(secondLook([v("CONTRADICTED")], "REFUSE")), "ARGUABLE");
  assert.equal(outlook(secondLook([v("CONTRADICTED", true)], "REFUSE")), "STRONG");
  assert.deepEqual(secondLook([v("NOT_PROVED"), v("DISPUTED")], "PAY").map((x) => x.status), ["NOT_PROVED", "DISPUTED"]);
});

test("a clause that is only named does not count as a policy term", () => {
  assert.ok(onlyNamed("the diseases mentioned in clause 4.3"));
  assert.ok(onlyNamed("As per exclusion clause No. 4.1"));
  for (const real of ["Under clause 4.1 joint replacement is not payable for four years.", "Dental treatment is excluded.", "treatment relating to all psychiatric and psychosomatic disorder", "4.3 This clause is not applicable for Arogya Raksha."]) assert.ok(!onlyNamed(real), real);
});
