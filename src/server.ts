// The website. Cases live in memory only, under random ids, and are thrown away after a while.
// Nothing a person uploads is written to disk or to the log.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Ask, Report } from "./agent.ts";
import {
  addPaper, approve, caseRules, check, confirmPayment, draftLetter, markFiled, markSentByFamily, newCase, nextStep, ombudsmanPack,
  paymentMissing, receive, record, send, setLetterDate, skipPaper, standing, uncheckedSentences, type CaseState, type Draft, type Event, type Need,
} from "./case.ts";
import { addDays } from "./deadlines.ts";
import { testInbox, type TestInbox } from "./mail.ts";
import { apiModel, cliModel, providerFrom, type Model } from "./model.ts";
import type { Paper } from "./papers.ts";
import { LIMITS, readFile, textPages, Unreadable, type See } from "./read-file.ts";
import { noTrace, type Tracer } from "./trace.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

// Ready-made answers the visitor can give in the insurer's place. They name nobody.
export const REPLIES = [
  { id: "ack", label: "Only says it was received", text: "Dear Policyholder,\nWe acknowledge receipt of your representation. It has been forwarded to the concerned team and is under review. We will revert in due course." },
  { id: "new_reason", label: "Refuses again, with a new reason", text: "Dear Policyholder,\nWe have reviewed your representation and we maintain our decision to reject the claim. We also observe that intimation of the hospital admission was not given within the time required under the policy. The claim therefore remains rejected." },
  { id: "document", label: "Asks for a paper", text: "Dear Policyholder,\nTo review your representation, please send us the treating doctor's certificate stating since when the illness was known. We will take a decision after receiving it." },
  { id: "paid", label: "Says it will pay", text: "Dear Policyholder,\nOn review, your claim has been approved in full. The approved amount will be credited to your registered bank account within seven working days." },
];

const PAPER_KINDS = ["letter", "policy", "hospital", "family", "other"];
const NEEDS = ["letter", "policy", "hospital", "document"];
// Anything that changes what a letter should say. A draft older than the latest of these is not shown.
const FACTS: Event["kind"][] = ["letter_date", "paper_added", "checked", "reply_arrived", "reply_read", "payment_confirmed", "payment_missing", "sent"];

type Saved = { date: string; model: string; report: Report; draft?: Draft; replyAnswers?: Record<string, string[]> };
type Sample = { key: string; names: string[]; papers: Paper[]; invented: boolean; title: string; note: string; source?: { name: string; url: string }; outcome?: string; saved?: Saved };
type Job = { kind: "check" | "draft" | "reply"; running: boolean; steps: { step: string; state: "working" | "done" | "failed" }[]; error?: string };
type Session = {
  state: CaseState; inbox: TestInbox; sample?: Sample; created: number; used: number; practiceDays: number;
  job?: Job; busy: boolean; savedReport?: Report; savedDraftId?: string; replayed?: boolean; uploaded: number;
};
export type Options = {
  env?: Record<string, string | undefined>;
  model?: { ask: Ask; see?: See; name: string };
  casesDir?: string; savedDir?: string;
  today?: () => string;
  now?: () => number;
};

class Refuse extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export const indiaToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

export function loadSamples(casesDir: string, savedDir: string): Sample[] {
  if (!existsSync(casesDir)) return [];
  const out: Sample[] = [];
  for (const dir of readdirSync(casesDir, { withFileTypes: true })) {
    const file = join(casesDir, dir.name, "case.json");
    if (!dir.isDirectory() || !existsSync(file)) continue;
    try {
      const c = JSON.parse(readFileSync(file, "utf8"));
      const invented = dir.name.startsWith("invented");
      const savedFile = join(savedDir, `${dir.name}.json`);
      const src = c.source ?? {};
      const name = dir.name.replace(/^(invented|real)-/, "").replaceAll("-", " ");
      newCase(c.papers, c.names ?? [], "2000-01-01");
      out.push({
        key: dir.name, names: c.names ?? [], papers: c.papers, invented,
        title: c.title ?? (invented ? `Invented sample: ${name} case` : `Court case: ${name}`),
        note: typeof c.note === "string" ? c.note : "",
        source: typeof src.url === "string" && /^https:\/\//.test(src.url) ? { name: [src.court, src.case].filter(Boolean).join(", ") || "Court order", url: src.url } : undefined,
        outcome: typeof c.outcome?.summary === "string" ? c.outcome.summary : undefined,
        saved: existsSync(savedFile) ? JSON.parse(readFileSync(savedFile, "utf8")) : undefined,
      });
    } catch { console.error(`A sample case could not be loaded: ${dir.name}`); }
  }
  // A real decided case opens first. Among invented ones, the strong one.
  return out.sort((a, b) => Number(a.invented) - Number(b.invented) || Number(!a.saved) - Number(!b.saved) || Number(a.key !== "invented-strong") - Number(b.key !== "invented-strong") || a.key.localeCompare(b.key));
}

function limiter(now: () => number) {
  const seen = new Map<string, number[]>();
  return (key: string, most: number, windowMs: number) => {
    if (seen.size > 5000) seen.clear();
    const t = now(), list = (seen.get(key) ?? []).filter((x) => t - x < windowMs);
    if (list.length >= most) throw new Refuse(429, "Too many requests from your connection. Please wait a little and try again.");
    list.push(t); seen.set(key, list);
  };
}

// What the person watching a run sees. Only the step names are kept, never what was in the papers.
function progress(job: Job): Tracer {
  const words: Record<string, string> = {
    "read the papers": "read", "split refusal": "read", "argue against ourselves": "argue",
    "draft letter": "draft", "read reply": "reply",
  };
  return async (name, _input, work) => {
    const step = words[name] ?? (name.startsWith("reason ") ? "reason" : undefined);
    if (!step) return work();
    const line = { step, state: "working" as "working" | "done" | "failed" };
    job.steps.push(line);
    try { const v = await work(); line.state = "done"; return v; }
    catch (e) { line.state = "failed"; throw e; }
  };
}

const safeMessage = (e: unknown) =>
  e instanceof SyntaxError ? "The AI reply could not be read. Nothing was changed. Please try again."
  : e instanceof Error && (e.constructor === Error || e instanceof Unreadable || e instanceof Refuse) && !/[\\/]src[\\/]|Model call failed|ENOENT/.test(e.message) ? e.message
  : "Something went wrong on our side. Nothing was changed. Please try again.";

export function createApp(options: Options = {}): Server {
  const env = options.env ?? process.env, now = options.now ?? Date.now, today = options.today ?? indiaToday;
  const samples = loadSamples(options.casesDir ?? join(ROOT, "cases"), options.savedDir ?? join(ROOT, "web", "saved"));
  const sessions = new Map<string, Session>();
  const limit = limiter(now);
  const num = (v: string | undefined, d: number) => (Number.isFinite(Number(v)) && v ? Number(v) : d);
  const dailyCalls = num(env.DAILY_AI_CALLS, 200), maxCases = num(env.MAX_CASES, 100), idleMs = num(env.CASE_IDLE_MINUTES, 120) * 60_000;
  let day = "", calls = 0, running = 0, reading = 0;
  // Whether to warn that the AI company may use what is sent. On for Gemini unless switched off,
  // because the free tier allows it and the code cannot tell which tier a key is on.
  const google = !options.model && !env.SABOOT_DEV_CLI && providerFrom(env) === "gemini";
  const dataNotice = env.AI_DATA_NOTICE === "1" || (google && env.AI_DATA_NOTICE !== "0") ? (google ? "google" : "other") : null;

  let live: { ask: Ask; see?: See; name: string } | undefined = options.model;
  if (!live && env.SABOOT_DEV_CLI) live = { ask: cliModel(env.SABOOT_DEV_CLI, noTrace), name: env.SABOOT_DEV_CLI };
  else if (!live && providerFrom(env)) {
    const m: Model = apiModel(noTrace, { env });
    live = { ask: m, see: m.see, name: m.model };
  }
  const spend = () => {
    if (day !== today()) { day = today(); calls = 0; }
    if (calls >= dailyCalls) throw new Error("The limit of AI runs for today has been reached. Saved examples and your papers still work. Please try again tomorrow.");
    calls++;
  };
  const ask: Ask | undefined = live && (async (p) => { spend(); return live.ask(p); });
  const see: See | undefined = live?.see && (async (p, f) => { spend(); return live.see!(p, f); });
  const off = "Live AI runs are off on this server, so this step cannot run now. The saved examples, your papers and the deadlines still work.";

  // With no live AI, a ready reply to an example case is read with the answers kept from its saved run,
  // in the order they were given. Code still checks every quote in them against the papers.
  const askFor = (s: Session, incoming?: string): Ask => {
    if (ask) return ask;
    const preset = REPLIES.find((r) => r.text === incoming);
    const kept = preset && s.sample?.saved?.replyAnswers?.[preset.id];
    if (!kept) throw new Refuse(503, off);
    const left = [...kept];
    return async () => {
      s.replayed = true;
      const next = left.shift();
      if (next === undefined) throw new Error(off);
      return next;
    };
  };

  const sweep = () => {
    for (const [id, s] of sessions) if (!s.busy && (now() - s.used > idleMs || now() - s.created > 24 * 3_600_000)) sessions.delete(id);
  };
  const timer = setInterval(sweep, 60_000);
  timer.unref();

  const dayFor = (s: Session) => {
    const d = addDays(today(), s.practiceDays), last = s.state.events.at(-1)?.date;
    return last && last > d ? last : d;
  };

  function open(sample?: Sample): Session {
    sweep();
    if (sessions.size >= maxCases) {
      // Make room by dropping the case left alone the longest.
      const oldest = [...sessions].filter(([, s]) => !s.busy).sort((a, b) => a[1].used - b[1].used)[0];
      if (!oldest || now() - oldest[1].used < 10 * 60_000) throw new Refuse(503, "The site is full just now. Please try again in a few minutes.");
      sessions.delete(oldest[0]);
    }
    const state = newCase(sample?.papers ?? [], sample?.names ?? [], today());
    const s: Session = { state, inbox: testInbox(), sample, created: now(), used: now(), practiceDays: 0, busy: false, uploaded: 0 };
    if (sample?.saved) {
      const report = structuredClone(sample.saved.report);
      record(state, today(), { kind: "checked", report, paperIds: state.papers.map((p) => p.id) });
      state.report = report;
      s.savedReport = report;
      if (sample.saved.draft) {
        record(state, today(), { kind: "drafted", draft: structuredClone(sample.saved.draft) });
        s.savedDraftId = sample.saved.draft.id;
      }
    }
    sessions.set(state.id, s);
    return s;
  }

  function latestDraft(events: Event[], to?: Draft["to"]): Draft | undefined {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e.kind === "drafted" && (!to || e.draft.to === to)) return e.draft;
      if (FACTS.includes(e.kind)) return undefined;
    }
    return undefined;
  }

  function view(s: Session) {
    const day = dayFor(s), at = standing(s.state, day), step = nextStep(s.state, day);
    const draft = latestDraft(s.state.events);
    const approved = step.kind === "send" ? s.state.events.filter((e) => e.kind === "approved").at(-1) : undefined;
    const report = at.report ?? null;
    return {
      id: s.state.id,
      sample: s.sample ? { key: s.sample.key, title: s.sample.title, invented: s.sample.invented, note: s.sample.note, source: s.sample.source, outcome: s.sample.outcome, savedReplies: Object.keys(s.sample.saved?.replyAnswers ?? {}) } : null,
      today: day, practiceDays: s.practiceDays, ai: !!ask, reader: !!see,
      // True only while what is on screen is still the saved run, not something run now.
      saved: s.sample?.saved && report && (report === s.savedReport || s.replayed) ? { date: s.sample.saved.date, model: s.sample.saved.model } : null,
      savedDraft: !!draft && draft.id === s.savedDraftId,
      papers: s.state.papers, // The rules that may be used for this refusal, so that a click on one opens the page it came from.
      rules: caseRules(s.state, day), needsDate: !!s.state.needsLetterDate, realToday: today(),
      report, step,
      draft: approved?.kind === "approved" ? approved.draft : draft ?? null,
      approved: approved?.kind === "approved" ? approved.draft.id : null,
      sent: at.sent.map((e) => ({ date: e.date, subject: e.subject, body: e.body, by: e.by })),
      timeline: ombudsmanPack(s.state, day).timeline,
      status: {
        complainedOn: at.complainedOn ?? null, window: at.window ?? null, claimed: at.claimed ?? null, paid: at.paid,
        unpaid: at.balance ?? null, saysPaid: !!at.claim, unread: at.unread?.paperId ?? null,
        asked: at.request?.document?.name ?? null, filed: at.filed?.date ?? null,
        changes: at.changes.map((c) => ({ date: c.date, note: c.note })),
      },
      job: s.job ?? null,
    };
  }

  // A long AI step runs on its own while the page asks how it is going.
  function start(s: Session, kind: Job["kind"], work: (ask: Ask, trace: Tracer) => Promise<unknown>, incoming?: string) {
    if (running >= 3) throw new Refuse(503, "Several cases are being worked on right now. Please try again in a minute.");
    const model = askFor(s, incoming);
    const job: Job = { kind, running: true, steps: [] };
    s.job = job; s.busy = true; running++;
    work(model, progress(job))
      .catch((e) => { job.error = safeMessage(e); })
      .finally(() => { job.running = false; s.busy = false; running--; s.used = now(); });
  }

  async function body(req: IncomingMessage, most: number): Promise<Buffer> {
    if (Number(req.headers["content-length"]) > most) { req.resume(); throw new Refuse(413, "That is too large to send."); }
    const parts: Buffer[] = []; let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > most) throw new Refuse(413, "That is too large to send.");
      parts.push(chunk);
    }
    return Buffer.concat(parts);
  }
  async function json(req: IncomingMessage): Promise<Record<string, unknown>> {
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) throw new Refuse(415, "Send JSON.");
    const raw = await body(req, 1_000_000);
    try {
      const v = JSON.parse(raw.toString("utf8") || "{}");
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
    } catch { /* below */ }
    throw new Refuse(400, "That request could not be read.");
  }

  const headers = {
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
    "Permissions-Policy": "geolocation=(), microphone=(), payment=()", "Strict-Transport-Security": "max-age=31536000",
    "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin",
  };
  const reply = (res: ServerResponse, status: number, data: unknown, type = "application/json; charset=utf-8", cache = "no-store") => {
    res.writeHead(status, { ...headers, "Content-Type": type, "Cache-Control": cache });
    res.end(type.startsWith("application/json") ? JSON.stringify(data) : (data as Buffer));
  };

  const files: Record<string, [string, string]> = {
    "/": ["index.html", "text/html; charset=utf-8"], "/app.js": ["app.js", "text/javascript; charset=utf-8"],
    "/words.js": ["words.js", "text/javascript; charset=utf-8"], "/style.css": ["style.css", "text/css; charset=utf-8"],
  };

  async function route(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url ?? "/", "http://x").pathname, method = req.method ?? "GET";
    const forwarded = env.TRUST_PROXY === "1" ? String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim() : "";
    const ip = forwarded || req.socket.remoteAddress || "?";

    if (method === "GET" && path === "/health") return reply(res, 200, { ok: true, ai: !!ask });
    if (method === "GET" && files[path]) return reply(res, 200, readFileSync(join(ROOT, "web", files[path][0])), files[path][1], "no-cache");
    limit(`all ${ip}`, 300, 60_000);

    if (method === "GET" && path === "/api/start") return reply(res, 200, {
      ai: !!ask, reader: !!see, dataNotice, replies: REPLIES, limits: LIMITS,
      samples: samples.map((s) => ({ key: s.key, title: s.title, invented: s.invented, saved: s.saved?.date ?? null })),
    });
    if (method === "POST" && path === "/api/cases") {
      const input = await json(req);
      limit(`new ${ip}`, num(env.NEW_CASES_PER_HOUR, 30), 3_600_000);
      let sample: Sample | undefined;
      if (input.sample !== undefined) {
        sample = samples.find((s) => s.key === input.sample);
        if (!sample) throw new Refuse(404, "That example is not here.");
      }
      return reply(res, 201, view(open(sample)));
    }
    if (method === "POST" && path === "/api/read") {
      limit(`read ${ip}`, 12, 60_000);
      limit(`readh ${ip}`, 80, 3_600_000);
      // Two files at a time keeps a small server inside its memory.
      if (reading >= 2) throw new Refuse(503, "Other files are being read. Please try again in a few seconds.");
      reading++;
      try { return reply(res, 200, await readFile(await body(req, LIMITS.fileBytes), see)); }
      finally { reading--; }
    }

    const m = /^\/api\/cases\/([0-9a-f-]{36})(?:\/([a-z-]+))?$/.exec(path);
    if (!m) throw new Refuse(404, "There is nothing at this address.");
    const s = sessions.get(m[1]), action = m[2];
    if (!s || now() - s.used > idleMs) {
      if (s && !s.busy) sessions.delete(m[1]);
      throw new Refuse(404, "This case is gone. Cases are deleted after a while, or when you press delete.");
    }
    s.used = now();

    if (method === "GET" && !action) return reply(res, 200, view(s));
    if (method === "GET" && action === "pack") {
      const pack = ombudsmanPack(s.state, dayFor(s));
      return reply(res, 200, { ...pack, today: dayFor(s), inbox: "test" });
    }
    if (method === "DELETE" && !action) { sessions.delete(m[1]); return reply(res, 200, { deleted: true }); }
    if (method !== "POST" || !action) throw new Refuse(405, "That cannot be done here.");

    const input = await json(req);
    if (s.busy) throw new Refuse(409, "Please wait. Something is still running for this case.");
    if (s.state.events.length > 300 || s.state.papers.length > 20) throw new Refuse(409, "This case has grown too large. Please start a new one.");
    const day = dayFor(s);
    const text = (v: unknown, most: number) => {
      if (typeof v !== "string" || !v.trim() || v.length > most) throw new Refuse(400, "Some text is missing or too long.");
      return v;
    };
    const aiLimit = () => { limit(`ai ${ip}`, 6, 60_000); limit(`aih ${ip}`, 40, 3_600_000); };
    // A letter as the person sees it: the stored draft with whatever they changed.
    const shown = (): Draft => {
      const draft = [...s.state.events].reverse().flatMap((e) => (e.kind === "drafted" && e.draft.id === input.draftId ? [e.draft] : []))[0];
      if (!draft) throw new Refuse(409, "That letter is no longer the current one. Read the new one.");
      return { ...draft, subject: text(input.subject, 300).trim(), body: text(input.body, 30_000).replace(/\r\n/g, "\n") };
    };

    if (action === "papers") {
      const kind = String(input.kind);
      if (!PAPER_KINDS.includes(kind)) throw new Refuse(400, "Say what kind of paper this is.");
      if (!Array.isArray(input.pages) || !input.pages.every((p) => typeof p === "string") || input.pages.length > LIMITS.pages) throw new Refuse(400, "There is no text in this paper.");
      const pages = textPages((input.pages as string[]).join("\f"));
      s.uploaded += pages.join("").length;
      if (s.uploaded > 600_000) throw new Refuse(413, "This case already holds as much text as it can.");
      if (kind === "letter" && s.state.papers.some((p) => p.kind === "letter" && !p.id.startsWith("reply-"))) throw new Refuse(409, "This case already has a refusal letter. Add the insurer's later messages as replies.");
      let n = 1;
      while (s.state.papers.some((p) => p.id === `${kind}-${n}`)) n++;
      const title = (typeof input.title === "string" && input.title.trim().slice(0, 80)) || { letter: "Refusal letter", policy: "Policy wording", hospital: "Hospital paper", family: "Family's statement", other: "Other paper" }[kind]!;
      addPaper(s.state, { id: `${kind}-${n}`, kind: kind as Paper["kind"], title, pages }, day);
      if (typeof input.name === "string" && input.name.trim().length > 2 && !s.state.names.includes(input.name.trim()) && s.state.names.length < 5) s.state.names.push(input.name.trim().slice(0, 80));
    } else if (action === "letter-date") {
      const date = String(input.date ?? "");
      // A date that does not exist, such as 30 February, is refused by the check inside setLetterDate.
      if (!/^\d{4}-\d\d-\d\d$/.test(date) || date < "2000-01-01") throw new Refuse(400, "Enter the date written on the refusal letter.");
      if (date > today()) throw new Refuse(400, "The date on the letter cannot be in the future.");
      setLetterDate(s.state, date, day);
    } else if (action === "unchecked") {
      return reply(res, 200, { unchecked: uncheckedSentences(s.state, shown()) });
    } else if (action === "skip") {
      if (!NEEDS.includes(String(input.need))) throw new Refuse(400, "Say which paper you cannot get.");
      skipPaper(s.state, input.need as Need, day);
    } else if (action === "check") {
      aiLimit();
      if (input.fresh === true && !ask) throw new Refuse(503, off);
      start(s, "check", (model, trace) => check(s.state, model, trace, day));
      return reply(res, 202, view(s));
    } else if (action === "draft") {
      aiLimit();
      const to = input.to === "insurer" || input.to === "ombudsman" ? input.to : undefined;
      start(s, "draft", (model, trace) => draftLetter(s.state, model, trace, day, to));
      return reply(res, 202, view(s));
    } else if (action === "approve") {
      approve(s.state, shown(), day);
    } else if (action === "send") {
      await send(s.state, shown(), s.inbox, day);
    } else if (action === "sent-myself") {
      markSentByFamily(s.state, shown(), day);
    } else if (action === "reply") {
      aiLimit();
      const got = text(input.text, 20_000).replace(/\r\n/g, "\n").trim();
      start(s, "reply", (model, trace) => receive(s.state, got, model, trace, day), got);
      return reply(res, 202, view(s));
    } else if (action === "payment") {
      if (input.arrived === false) paymentMissing(s.state, day);
      else confirmPayment(s.state, Number(input.amount), day);
    } else if (action === "filed") {
      markFiled(s.state, day);
    } else if (action === "wait") {
      // For trying the site out: move this case's calendar forward, as if the insurer stayed silent.
      const days = Number(input.days);
      if (!Number.isInteger(days) || days < 1 || s.practiceDays + days > 800) throw new Refuse(400, "Choose a number of days.");
      s.practiceDays += days;
    } else throw new Refuse(404, "There is nothing at this address.");
    return reply(res, 200, view(s));
  }

  const server = createServer((req, res) => {
    route(req, res).catch((e) => {
      const message = safeMessage(e);
      if (message.startsWith("Something went wrong")) console.error(`Request failed: ${e instanceof Error ? e.name : typeof e}`);
      if (res.headersSent) return res.end();
      const status = e instanceof Refuse ? e.status : e instanceof Unreadable ? 422 : message.startsWith("Something went wrong") ? 500 : 409;
      reply(res, status, { error: message });
    });
  });
  server.requestTimeout = 200_000;
  server.on("close", () => clearInterval(timer));
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // One bad request must not take every other person's case with it.
  process.on("unhandledRejection", (e) => console.error(`Unhandled: ${e instanceof Error ? e.name : typeof e}`));
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, process.env.HOST || "0.0.0.0", () => console.log(`Saboot is on http://localhost:${port}`));
}
