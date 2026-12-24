// Ordinary code decides what each refusal reason is worth. The AI only points at quotes.
import type { Found, Kind, Paper } from "./papers.ts";

export type Side = "for_refusal" | "against_refusal";
export type Finding = { side: Side; role: "policy_term" | "fact"; why: string; source: Found; kind: Kind; rebutted?: Found };
export type Status = "BACKED" | "DISPUTED" | "CONTRADICTED" | "NOT_PROVED";
export type Verdict = { status: Status; because: string; need: Kind | null };

export function decide(findings: Finding[], papers: Paper[]): Verdict {
  // A side's own word is not proof: the refusal letter cannot prove itself, and neither can the family's statement.
  const live = findings.filter((f) => !f.rebutted && f.kind !== "letter");
  const term = live.filter((f) => f.role === "policy_term" && f.kind === "policy" && f.side === "for_refusal");
  const facts = live.filter((f) => f.role === "fact" && f.side === "for_refusal" && f.kind !== "family");
  const admitted = live.filter((f) => f.role === "fact" && f.side === "for_refusal" && f.kind === "family");
  const against = live.filter((f) => f.side === "against_refusal" && f.kind !== "family");
  const has = (k: Kind) => papers.some((p) => p.kind === k);
  const supported = facts.length + admitted.length > 0;

  if (!has("policy")) return { status: "NOT_PROVED", because: "The policy is not here, so the rule the insurer relies on cannot be checked.", need: "policy" };
  if (against.length && term.length && supported) return { status: "DISPUTED", because: "The papers support both sides on this reason.", need: null };
  if (against.length) return { status: "CONTRADICTED", because: "The papers speak against this reason.", need: null };
  if (!term.length) return { status: "NOT_PROVED", because: "No policy term supporting this reason was found in the policy.", need: null };
  if (!supported) return { status: "NOT_PROVED", because: "The policy has the term, but no paper shows that it applies here.", need: has("hospital") ? null : "hospital" };
  return { status: "BACKED", because: "The policy has the term and the papers show it applies.", need: null };
}

export type Outlook = "STRONG" | "ARGUABLE" | "WEAK" | "NEED_PAPER";
// One reason that fully stands is enough for a refusal to stand.
export function outlook(v: Verdict[]): Outlook {
  if (!v.length) return "NEED_PAPER";
  if (v.some((x) => x.status === "BACKED")) return "WEAK";
  if (v.some((x) => x.need)) return "NEED_PAPER";
  if (v.some((x) => x.status === "DISPUTED")) return "ARGUABLE";
  return v.some((x) => x.status === "CONTRADICTED") ? "STRONG" : "ARGUABLE";
}
