// Papers, and the check that a quote is really in them.
export type Kind = "letter" | "policy" | "hospital" | "family" | "other";
export type Paper = { id: string; kind: Kind; title: string; pages: string[] };
export type Found = { paper: string; page: number; start: number; end: number; quote: string; sentence: string };

// Simplifies text for comparing, and remembers where each character came from.
function flat(s: string): { text: string; at: number[] } {
  let text = ""; const at: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s[i].normalize("NFKC").toLowerCase();
    if (/[‘’‛`]/.test(s[i])) c = "'";
    else if (/[“”„]/.test(s[i])) c = '"';
    else if (/[‐-―−]/.test(s[i])) c = "-";
    else if (/\s/.test(s[i])) c = " ";
    if (c === " " && (text === "" || text.endsWith(" "))) continue;
    for (const ch of c) { text += ch; at.push(i); }
  }
  return { text, at };
}

const wordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

// Finds the quote word for word. Returns undefined when it is not there, which means the claim resting on it is dropped.
export function findQuote(papers: Paper[], paperId: string, quote: string): Found | undefined {
  const q = flat(quote).text.trim();
  if (q.split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length < 3) return undefined;
  const p = papers.find((x) => x.id === paperId);
  if (!p) return undefined;
  for (let n = 0; n < p.pages.length; n++) {
    const page = p.pages[n], f = flat(page);
    for (let i = f.text.indexOf(q); i >= 0; i = f.text.indexOf(q, i + 1)) {
      if ((wordChar(q[0]) && wordChar(f.text[i - 1])) || (wordChar(q.at(-1)) && wordChar(f.text[i + q.length]))) continue;
      const start = f.at[i], end = f.at[i + q.length - 1] + 1;
      return { paper: p.id, page: n + 1, start, end, quote: page.slice(start, end), sentence: sentenceAround(page, start, end) };
    }
  }
  return undefined;
}

// The whole sentence is always shown, so a cut quote cannot hide a "not".
export function sentenceAround(page: string, start: number, end: number): string {
  const edge = /(?<!\b(?:rs|no|dr|mr|mrs|ms|st|vs|cl|sr|smt|i\.e|e\.g|\d))[.!?](?=\s+["'(]?[A-Z])|\n\s*\n/gi;
  let from = 0, to = page.length;
  for (const m of page.matchAll(edge)) {
    const after = m.index + m[0].length;
    if (after <= start) from = after;
    else if (m.index >= end - 1) { to = after; break; }
  }
  return page.slice(from, to).replace(/\s+/g, " ").trim();
}

// Personal details are swapped for labels before any AI model sees a page.
const SECRET: [string, RegExp][] = [
  ["EMAIL", /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  ["PAN", /\b[A-Z]{5}\d{4}[A-Z]\b/g],
  ["AADHAAR", /\b\d{4}[ -]\d{4}[ -]\d{4}\b/g],
  ["PHONE", /(?<![\d/-])(?:\+91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?![\d/-])/g],
];
export function hidePersonal(papers: Paper[], names: string[] = []): { papers: Paper[]; show: (s: string) => string } {
  const label = new Map<string, string>();
  const swap = (tag: string) => (m: string) => {
    if (!label.has(m)) label.set(m, `[${tag} ${label.size + 1}]`);
    return label.get(m)!;
  };
  const nameRules = names.filter((n) => n.trim().length > 2).sort((a, b) => b.length - a.length)
    .map((n): [string, RegExp] => ["NAME", new RegExp(`(?<!\\p{L})${n.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`, "giu")]);
  const hide = (s: string) => [...SECRET, ...nameRules].reduce((t, [tag, re]) => t.replace(re, swap(tag)), s);
  const out = papers.map((p) => ({ ...p, title: hide(p.title), pages: p.pages.map(hide) }));
  const show = (s: string) => [...label].reduce((t, [real, tag]) => t.replaceAll(tag, real), s);
  return { papers: out, show };
}
