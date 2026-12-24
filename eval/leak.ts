// Keeps the ruling out of the papers the agent is tested on.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const NAME = /\b(Shri|Smt|Sri|Sh|Mr|Mrs|Ms|Kum|Km)\b\.?\s*[A-Z]/;
const RULING = /\b(ombudsman|forum|i hold|i am of|held that|observed|upheld|uphold|justified|unjustified|dismiss(ed)?|award(ed)?|tenable|hence|therefore|in view of|instant case|in this case|present case|complainant|respondent|complaint|attracted|hit by|rightly|wrongly|relief|ex[- ]?gratia|directed|considering|decision|(the|this) claim (is|was)|company (was|ought)|representative|pleaded)\b/i;

// True when a sentence offered as policy wording is really somebody talking about this case.
export function leaksClause(text: string, decidingQuote: string): boolean {
  const plain = text.replace(/\b(he\s*\/\s*she|his\s*\/\s*her|him\s*\/\s*her)\b/gi, "");
  if (NAME.test(text) || RULING.test(text) || /\b(he|she|his|her)\b/i.test(plain)) return true;
  const words = norm(decidingQuote).split(" "), t = ` ${norm(text)} `;
  return words.some((_, i) => i + 8 <= words.length && t.includes(` ${words.slice(i, i + 8).join(" ")} `));
}

// For the neutral summary and the two sides' arguments: anything that reports a finding.
export const leaksRecord = (text: string) => /ombudsman (held|found|observ|direct|noted|opin|consider)|this forum|\bheld that|justified in|award is|complaint is (allowed|dismissed)|hereby|not tenable/i.test(text);

export const hideNames = (s: string) => s.replace(/\b(Shri|Smt|Sri|Sh|Mr|Mrs|Ms|Kum|Km)\b\.?(\s*[A-Z][a-z.]*)+/g, "[NAME]");
