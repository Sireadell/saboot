import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCase } from "../src/agent.ts";
import { decide, outlook, type Finding } from "../src/judge.ts";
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

const fake = (findings: object[], rebuttals: object[] = []) => async (p: string) =>
  JSON.stringify(p.startsWith("Split") ? { reasons: [{ claim: "Two year wait", quote: "excluded for two years" }] } : p.startsWith("An insurer") ? { findings } : { rebuttals });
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
  assert.equal(seen.length, 3);
  assert.ok(seen.every((p) => !p.includes("43210")));
});
