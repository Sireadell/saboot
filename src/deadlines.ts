// Every date and money limit, worked out by code. All the numbers sit in one table.
// Each entry names the rule it rests on (see src/rules.ts and docs/SOURCES.md).

export const LIMITS = {
  insurerShouldAnswerDays: { value: 14, rule: "grievance-14-days" },
  insurerReplyMonths: { value: 1, rule: "ombudsman-insurer-first" },
  ombudsmanYears: { value: 1, rule: "ombudsman-one-year" },
  ombudsmanMaxRs: { value: 50_00_000, rule: "ombudsman-limit-50-lakh" },
  awardDays: { value: 30, rule: "ombudsman-award-penalty" },
  lateAwardRsPerDay: { value: 5_000, rule: "ombudsman-award-penalty" },
};

const DAY = 86_400_000;
function parts(date: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const [y, mo, d] = m ? [+m[1], +m[2], +m[3]] : [0, 0, 0];
  if (!m || mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) throw new Error(`"${date}" is not a real date in the form YYYY-MM-DD.`);
  return [y, mo, d];
}
const daysIn = (y: number, month: number) => new Date(Date.UTC(y, month, 0)).getUTCDate();
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (date: string) => { const [y, m, d] = parts(date); return Date.UTC(y, m - 1, d); };

export const checkDate = (date: string) => { parts(date); return date; };
export const addDays = (date: string, n: number) => iso(ms(date) + n * DAY);
export const daysBetween = (from: string, to: string) => Math.round((ms(to) - ms(from)) / DAY);
// The same day of a later month, or the last day of that month when it is shorter (31 January gives 29 February in a leap year).
export function addMonths(date: string, n: number): string {
  const [y, m, d] = parts(date);
  const total = y * 12 + (m - 1) + n, year = Math.floor(total / 12), month = (total % 12) + 1;
  return iso(Date.UTC(year, month - 1, Math.min(d, daysIn(year, month))));
}
export const addYears = (date: string, n: number) => addMonths(date, n * 12);

// The last day the insurer has to answer a complaint.
export const insurerReplyDue = (complainedOn: string) => addMonths(complainedOn, LIMITS.insurerReplyMonths.value);

// When the family may go to the ombudsman: as soon as the insurer refuses, or after a month of no real answer,
// and no later than a year after that. When a refusal comes after the month is over, the year is counted from the
// earlier of the two, so the family is never told it has more time than it does.
export function ombudsmanWindow(complainedOn: string, refusedOn?: string): { from: string; until: string } {
  const due = insurerReplyDue(complainedOn);
  const from = refusedOn && refusedOn <= due ? refusedOn : addDays(due, 1);
  const start = refusedOn && refusedOn < due ? refusedOn : due;
  return { from, until: addYears(start, LIMITS.ombudsmanYears.value) };
}

export const withinLimit = (rupees: number) => rupees <= LIMITS.ombudsmanMaxRs.value;

// What is owed when an award is not honoured in time. receivedOn is the day the insurer got the award.
export function lateAward(receivedOn: string, on: string): { dueBy: string; daysLate: number; rupees: number } {
  const dueBy = addDays(receivedOn, LIMITS.awardDays.value);
  const daysLate = Math.max(0, daysBetween(dueBy, on));
  return { dueBy, daysLate, rupees: daysLate * LIMITS.lateAwardRsPerDay.value };
}

export const rupees = (n: number) => `Rs. ${n.toLocaleString("en-IN")}`;
// The first amount of money written in a text, if any.
export function amountIn(text: string): number | undefined {
  const m = /(?:\bRs\.?|\bINR|₹)\s*(\d[\d,]*(?:\.\d+)?)(?:\s*(lakhs?|lacs?|crores?))?/i.exec(text);
  if (!m) return undefined;
  const unit = m[2]?.toLowerCase().startsWith("c") ? 1e7 : m[2] ? 1e5 : 1;
  return Math.round(Number(m[1].replaceAll(",", "")) * unit * 100) / 100;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
export const longDate = (date: string) => {
  const [y, m, d] = parts(date);
  return `${d} ${MONTHS[m - 1][0].toUpperCase()}${MONTHS[m - 1].slice(1)} ${y}`;
};
// Finds written dates ("2 December 2024", "December 2, 2024", "02/12/2024", "2024-12-02") and hands back the rest of the text.
export function datesIn(text: string): { dates: string[]; rest: string } {
  const month = `(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")}|sept)\\.?`;
  const dates: string[] = [];
  const take = (re: RegExp, pick: (m: string[]) => [string, string, string]) => {
    text = text.replace(re, (...m: string[]) => {
      const [y, mo, d] = pick(m);
      const n = /^\d+$/.test(mo) ? +mo : MONTHS.findIndex((x) => x.startsWith(mo.toLowerCase().slice(0, 3))) + 1;
      const date = `${y}-${String(n).padStart(2, "0")}-${d.padStart(2, "0")}`;
      try { parts(date); } catch { return m[0]; }
      dates.push(date);
      return " ";
    });
  };
  take(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => [m[1], m[2], m[3]]);
  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[ -](?:of )?${month},?[ -](\\d{4})\\b`, "gi"), (m) => [m[3], m[2], m[1]]);
  take(new RegExp(`\\b${month} (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})\\b`, "gi"), (m) => [m[3], m[1], m[2]]);
  take(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g, (m) => [m[3], m[2], m[1]]);
  return { dates, rest: text };
}
