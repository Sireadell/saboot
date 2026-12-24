// Ordinary code decides what each refusal reason is worth. The AI only points at quotes.
import type { Found, Kind, Paper } from "./papers.ts";

export type Side = "for_refusal" | "against_refusal";
export type Role = "policy_term" | "fact" | "procedure" | "fairness";
// pulledBy: other wording, in the policy or an official rule, that can be read against this clause.
// weight: "decisive" would settle the reason on its own, "supporting" would not. Left out means decisive.
// saidBy: a paper can merely report what one side claims. That is still that side's word, not proof.
export type Finding = { side: Side; role: Role; why: string; source: Found; kind: Kind; rebutted?: Found; weight?: "decisive" | "supporting"; pulledBy?: Found; saidBy?: "insurer" | "family" | "record" };
export type Status = "BACKED" | "DISPUTED" | "CONTRADICTED" | "NOT_PROVED";
export type Verdict = { status: Status; because: string; need: Kind | null; settled?: boolean };
// settled: dates or an official rule decided it, so no opinion can reopen it.
// The official rules paper (id "rules") is not about this family. It can defeat a ground, but it proves nothing against them.
const isRule = (f: Finding) => f.source.paper === "rules";

// "The diseases mentioned in clause 4.3" names a term without saying what it says, so it cannot back a reason.
const POINTS_AT = /\b(mentioned|listed|specified|stated|described|referred to|given|set out|as per|under|in)\b[\s\S]{0,20}\b(clause|section|exclusion|condition|para(graph)?|item)s?( no\.?)?\s*[\d.()a-z]*\d[\d.()a-z]*/gi;
export const onlyNamed = (quote: string) => { const rest = quote.replace(POINTS_AT, " "); return rest !== quote && (rest.match(/[a-z]{2,}/gi) ?? []).length < 4; };

// Set only when the reason rests on a waiting period and code could work out the dates.
export type Timing = "ended" | "running";

export function decide(findings: Finding[], papers: Paper[], timing?: Timing): Verdict {
  // A side's own word is not proof: the refusal letter cannot prove itself, and neither can the family's statement.
  const live = findings.filter((f) => !f.rebutted && f.kind !== "letter");
  const byFamily = (f: Finding) => f.kind === "family" || f.saidBy === "family";
  const byInsurer = (f: Finding) => f.saidBy === "insurer" && f.kind !== "policy";
  const term = live.some((f) => f.role === "policy_term" && f.kind === "policy" && f.side === "for_refusal" && !onlyNamed(f.source.sentence));
  // An admission by the family counts against the family. The insurer's own claim does not count for the insurer.
  const supported = timing === "running" || live.some((f) => f.role === "fact" && f.side === "for_refusal" && !byInsurer(f) && !isRule(f));
  const against = live.filter((f) => f.side === "against_refusal" && f.role !== "fairness" && !byFamily(f));
  const decisive = against.some((f) => f.weight !== "supporting");
  const plea = findings.some((f) => f.role === "fairness" && !f.rebutted) ? " There is also a hardship point, which sometimes wins part payment." : "";
  const has = (k: Kind) => papers.some((p) => p.kind === k);
  const v = (status: Status, because: string, need: Kind | null = null): Verdict => ({ status, because: because + plea, need });

  // Arithmetic and regulation settle a reason the same way every time, whatever else the AI noticed.
  if (against.some((f) => isRule(f) && f.weight !== "supporting")) return { ...v("CONTRADICTED", "An official rule speaks against this reason."), settled: true };
  if (!has("policy")) return v("NOT_PROVED", "The policy is not here, so the rule the insurer relies on cannot be checked.", "policy");
  if (timing === "ended") return { ...v("CONTRADICTED", "By the dates in the papers the waiting period had ended."), settled: true };
  if (decisive && term && supported) return v("DISPUTED", "The papers support both sides on this reason.");
  if (decisive) return v("CONTRADICTED", "The papers speak against this reason.");
  if (!term && live.some((f) => f.role === "policy_term" && f.kind === "policy" && f.side === "for_refusal")) return v("NOT_PROVED", "The papers name the clause the insurer relies on but do not say what it says.", "policy");
  if (!term) return v("NOT_PROVED", "No policy term supporting this reason was found in the policy.");
  if (!supported) return v("NOT_PROVED", "The policy has the term, but no paper shows that it applies here.", has("hospital") ? null : "hospital");
  // Unclear insurer wording is read the policyholder's way, so a clause that other wording pulls against is not settled.
  const pull = live.find((f) => f.role === "policy_term" && f.side === "for_refusal" && f.pulledBy)?.pulledBy;
  if (pull) return v("DISPUTED", `The insurer has a term and the facts fit it, but other wording can be read the other way: "${pull.quote}".`);
  return v("BACKED", "The policy has the term and the papers show it applies.");
}

export type Outlook = "STRONG" | "ARGUABLE" | "WEAK" | "NEED_PAPER";
// One reason that fully stands is enough for a refusal to stand.
export function outlook(v: Verdict[]): Outlook {
  if (!v.length) return "NEED_PAPER";
  if (v.some((x) => x.status === "BACKED")) return "WEAK";
  if (v.some((x) => x.need)) return "NEED_PAPER";
  if (v.some((x) => x.status === "DISPUTED")) return "ARGUABLE";
  return v.every((x) => x.status === "CONTRADICTED") ? "STRONG" : "ARGUABLE";
}

// A firm answer needs two judges: this code, and the AI's own view of the whole case. When they differ, the case is open.
export function secondLook(v: Verdict[], side?: "PAY" | "REFUSE"): Verdict[] {
  const view = outlook(v), against = view === "WEAK" ? "PAY" : view === "STRONG" ? "REFUSE" : undefined;
  if (!side || side !== against) return v;
  const firm = view === "WEAK" ? "BACKED" : "CONTRADICTED";
  return v.map((x) => (x.status === firm && !x.settled ? { ...x, status: "DISPUTED", because: `${x.because} A second look at the whole case came out the other way, so this reason is open.` } : x));
}
