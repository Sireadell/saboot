// Ordinary code does every date and money sum. The AI only points at the words they come from.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += y < 50 ? 2000 : 1900;
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1900 && y <= 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}

// Every full calendar date in a piece of text, Indian style: 05/04/2013 is 5 April. A month and year alone is not a date.
export function parseDates(text: string): string[] {
  const out: string[] = [];
  const add = (y: string, m: number, d: string) => { const v = iso(Number(y), m, Number(d)); if (v) out.push(v); };
  for (const m of text.matchAll(/(?<!\d)(\d{4})-(\d\d)-(\d\d)(?!\d)/g)) add(m[1], Number(m[2]), m[3]);
  for (const m of text.matchAll(/(?<![\d./-])(\d{1,2})\s?([./-])\s?(\d{1,2})\s?\2\s?(\d{4}|\d\d)(?!\d)/g)) add(m[4], Number(m[3]), m[1]);
  const num = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  for (const m of text.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+(?:of\\s+)?${MONTH}\\.?,?[\\s-]+(\\d{4})`, "gi"))) add(m[3], num(m[2]), m[1]);
  for (const m of text.matchAll(new RegExp(`(?<![a-z])${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`, "gi"))) add(m[3], num(m[1]), m[2]);
  return [...new Set(out)];
}

const WORDS: Record<string, number> = { one: 1, first: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, eighteen: 18, "twenty four": 24, "thirty": 30, "thirty six": 36, "forty eight": 48, sixty: 60, ninety: 90 };

// Lengths of time written in a clause: "two years", "48 months", "30 days".
export function parseLengths(text: string): { n: number; unit: "days" | "months" }[] {
  const t = text.toLowerCase().replace(/-/g, " ");
  const word = Object.keys(WORDS).sort((a, b) => b.length - a.length).join("|");
  return [...t.matchAll(new RegExp(`(?<![a-z\\d])(\\d{1,3}|${word})\\s*(?:\\([^)]{1,12}\\)\\s*)?(?:consecutive |continuous )?(days?|months?|years?|yrs?)(?![a-z])`, "g"))].map((m) => {
    const n = WORDS[m[1]] ?? Number(m[1]);
    return m[2].startsWith("d") ? { n, unit: "days" as const } : { n: m[2].startsWith("m") ? n : n * 12, unit: "months" as const };
  });
}

// Rupee amounts: "Rs.2,50,000/-", "Rs 2 lakh", "INR 75000".
export function parseMoney(text: string): number[] {
  return [...text.matchAll(/(?:\brs\b\.?|\binr\b|₹)\s*(\d[\d,]*(?:\.\d+)?)(\s*(?:lakhs?|lacs?)\b)?/gi)]
    .map((m) => Math.round(Number(m[1].replace(/,/g, "")) * (m[2] ? 100_000 : 1) * 100) / 100)
    .filter((n) => Number.isFinite(n) && n > 0);
}

const at = (d: string) => new Date(`${d}T00:00:00Z`);
export const daysBetween = (from: string, to: string) => Math.round((at(to).getTime() - at(from).getTime()) / 86_400_000);

// Completed months from one date to another. 31 January to 28 February counts as one month.
export function monthsBetween(from: string, to: string): number {
  if (to < from) return -monthsBetween(to, from);
  const a = at(from), b = at(to);
  let n = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  const lastDay = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 0)).getUTCDate();
  if (b.getUTCDate() < Math.min(a.getUTCDate(), lastDay)) n--;
  return n;
}

export const coverMonths = (coverStart: string, admission: string) => Math.max(0, monthsBetween(coverStart, admission));
export const waitingEnded = (coverStart: string, admission: string, months: number) => coverMonths(coverStart, admission) >= months;

// The 60 month moratorium is the rule of the IRDAI health circular of 2024. It says nothing about earlier claims.
export const MORATORIUM_MONTHS = 60, MORATORIUM_FROM = "2024-04-01";
export function moratorium(coverStart: string, admission: string): { completed: boolean; inForce: boolean; applies: boolean } {
  const completed = coverMonths(coverStart, admission) >= MORATORIUM_MONTHS, inForce = admission >= MORATORIUM_FROM;
  return { completed, inForce, applies: completed && inForce };
}
