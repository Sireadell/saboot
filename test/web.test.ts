import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApp, type Options } from "../src/server.ts";
import { apiModel, providerFrom } from "../src/model.ts";
import { readFile, sniff, textPages } from "../src/read-file.ts";
import { noTrace } from "../src/trace.ts";

const listen = async (server: Server) => {
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const none = mkdtempSync(join(tmpdir(), "saboot-test-"));
process.on("exit", () => rmSync(none, { recursive: true, force: true }));

// Stands in for the AI, answering each kind of question for the invented strong case.
const replies: [RegExp, unknown][] = [
  [/^Read a refused/, { reasons: [{ claim: "Diabetes is a pre-existing disease.", quote: "excluded under clause 4.1", findings: [
    { side: "for_refusal", role: "policy_term", paper: "policy", quote: "complications are excluded until 36 months of continuous cover", why: "The clause.", said_by: "record", weight: "decisive" },
    { side: "against_refusal", role: "fact", paper: "policy", quote: "First policy with us: 10 June 2018", why: "Cover is older than the wait.", said_by: "record", weight: "decisive" }] }], dates: [], amounts: [] }],
  [/^Check this reading/, { rebuttals: [], lean: { side: "PAY", basis: "WORDING" } }],
  [/^Write the argument part/, { lines: [{ reason: 1, text: "My first policy was taken on 10 June 2018.", sources: [{ paper: "policy", quote: "First policy with us: 10 June 2018" }] }] }],
  [/^Check sentences/, { bad: [] }],
  [/^Read an insurer's reply/, { kind: "acknowledgement", quote: "We acknowledge receipt of your representation", reasons: [] }],
];
const prompts: string[] = [];
const fake = { name: "fake", ask: async (p: string) => { prompts.push(p); return JSON.stringify(replies.find(([re]) => re.test(p))?.[1] ?? {}); } };

async function app(options: Options = {}) {
  const server = createApp({ env: {}, savedDir: none, ...options });
  const base = await listen(server);
  const call = async (path: string, init?: RequestInit) => {
    const res = await fetch(base + path, init);
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, headers: res.headers, body: (type.includes("json") ? await res.json() : await res.text()) as any };
  };
  const post = (path: string, data: unknown = {}) => call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const finished = async (id: string) => {
    for (;;) {
      const r = await call(`/api/cases/${id}`);
      if (!r.body.job?.running) return r.body;
      await new Promise((ok) => setTimeout(ok, 20));
    }
  };
  return { server, base, call, post, finished, close: () => { server.closeAllConnections(); server.close(); } };
}
const raw = (body: Uint8Array | string) => ({ method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: body as any });

function tinyPdf(pages: string[]): Uint8Array {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const kids: string[] = [];
  for (const text of pages) {
    const stream = text ? `BT /F1 12 Tf 40 700 Td (${text}) Tj ET` : "";
    kids.push(`${objects.length + 1} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`;
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

test("files are recognised by what is inside them", async () => {
  assert.equal(sniff(tinyPdf(["x"])), "application/pdf");
  assert.equal(sniff(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])), "image/png");
  assert.equal(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniff(new TextEncoder().encode("नमस्ते")), "text/plain");
  assert.equal(sniff(new Uint8Array([0x4d, 0x5a, 0, 0, 3])), undefined);
  assert.deepEqual(textPages("one\ftwo"), ["one", "two"]);
});

test("a PDF is read page by page, and scans and photos need the reader", async () => {
  const got = await readFile(tinyPdf(["The claim is not payable under clause 4.1", "The second page of this letter is here"]));
  assert.equal(got.how, "pdf");
  assert.equal(got.pages.length, 2);
  assert.match(got.pages[0], /not payable under clause 4\.1/);
  await assert.rejects(readFile(tinyPdf([""])), /AI reader/);
  await assert.rejects(readFile(new Uint8Array([0xff, 0xd8, 0xff, 1])), /AI reader/);
  const see = async () => '{"pages":["Read from the picture"]}';
  assert.deepEqual(await readFile(tinyPdf([""]), see), { pages: ["Read from the picture"], how: "scan" });
  assert.deepEqual(await readFile(new Uint8Array([0xff, 0xd8, 0xff, 1]), see), { pages: ["Read from the picture"], how: "photo" });
  await assert.rejects(readFile(new Uint8Array([0xff, 0xd8, 0xff, 1]), async () => "sorry"), /could not be understood/);
  await assert.rejects(readFile(tinyPdf(Array(31).fill("a page"))), /limit is 30/);
  await assert.rejects(readFile(new TextEncoder().encode("%PDF-1.4 broken")), /damaged|cannot be opened/);
});

test("uploads are limited and checked", async () => {
  const a = await app();
  try {
    assert.equal((await a.call("/api/read", raw(tinyPdf(["The claim is rejected under the policy"])))).body.how, "pdf");
    const bad = await a.call("/api/read", raw(new Uint8Array([0x4d, 0x5a, 0, 0, 1])));
    assert.equal(bad.status, 422);
    assert.match(bad.body.error, /cannot be read/);
    const big = await a.call("/api/read", raw(new Uint8Array(9 * 1024 * 1024))).catch(() => ({ status: 413 }));
    assert.equal(big.status, 413);
    const { body: c } = await a.post("/api/cases", {});
    assert.equal((await a.post(`/api/cases/${c.id}/papers`, { kind: "virus", pages: ["x"] })).status, 400);
    assert.equal((await a.call(`/api/cases/${c.id}/papers`, { method: "POST", body: "kind=letter" })).status, 415);
    assert.equal((await a.post(`/api/cases/${c.id}/papers`, { kind: "letter", pages: ["x".repeat(300_000)] })).status, 422);
  } finally { a.close(); }
});

test("with no AI key the examples and papers work, and live runs say they are off", async () => {
  const a = await app();
  try {
    assert.deepEqual((await a.call("/health")).body, { ok: true, ai: false });
    const start = (await a.call("/api/start")).body;
    assert.equal(start.ai, false);
    assert.ok(start.samples.length >= 2);
    const { body: c } = await a.post("/api/cases", { sample: "invented-strong" });
    assert.equal(c.papers.length, 4);
    assert.equal(c.sample.invented, true);
    const run = await a.post(`/api/cases/${c.id}/check`, {});
    assert.equal(run.status, 503);
    assert.match(run.body.error, /off on this server/);
    assert.equal((await a.call(`/api/cases/${c.id}/pack`)).status, 200);
  } finally { a.close(); }
});

test("a saved run is shown with its date and can carry the journey without a key", async () => {
  const dir = mkdtempSync(join(tmpdir(), "saboot-saved-"));
  const a = await app({ model: fake, savedDir: none });
  try {
    const { body: c } = await a.post("/api/cases", { sample: "invented-strong" });
    await a.post(`/api/cases/${c.id}/check`);
    const report = (await a.finished(c.id)).report;
    assert.equal(report.reasons.length, 1);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(dir, "invented-strong.json"), JSON.stringify({ date: "2024-12-20", model: "fake", report, replyAnswers: { ack: [JSON.stringify(replies.at(-1)![1])] } }));
    const b = await app({ savedDir: dir });
    const { body: d } = await b.post("/api/cases", { sample: "invented-strong" });
    assert.equal(d.saved.date, "2024-12-20");
    assert.equal(d.report.reasons.length, 1);
    assert.equal(d.ai, false);
    assert.deepEqual(d.sample.savedReplies, ["ack"]);
    // A ready reply is read with the kept answer; anything else says live runs are off.
    const { REPLIES } = await import("../src/server.ts");
    assert.equal((await b.post(`/api/cases/${d.id}/reply`, { text: "Something the visitor typed" })).status, 503);
    await b.post(`/api/cases/${d.id}/reply`, { text: REPLIES[0].text });
    assert.equal((await b.finished(d.id)).job.error, undefined);
    b.close();
  } finally { a.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("approval covers one exact text, and any change voids it", async () => {
  const a = await app({ model: fake });
  try {
    const { body: c } = await a.post("/api/cases", { sample: "invented-strong" });
    const id = c.id;
    await a.post(`/api/cases/${id}/check`);
    await a.finished(id);
    await a.post(`/api/cases/${id}/draft`, { to: "insurer" });
    const drafted = await a.finished(id);
    const d = drafted.draft;
    assert.ok(d, drafted.job?.error);
    const words = { draftId: d.id, subject: d.subject, body: d.body };
    assert.match((await a.post(`/api/cases/${id}/send`, words)).body.error, /not been approved/);
    const ok = await a.post(`/api/cases/${id}/approve`, words);
    assert.equal(ok.body.step.kind, "send");
    const changed = await a.post(`/api/cases/${id}/send`, { ...words, body: d.body + "." });
    assert.equal(changed.status, 409);
    assert.match(changed.body.error, /not been approved/);
    const sent = await a.post(`/api/cases/${id}/send`, words);
    assert.equal(sent.body.sent.length, 1);
    assert.equal(sent.body.step.kind, "wait");
    assert.equal((await a.post(`/api/cases/${id}/send`, words)).status, 409);
    await a.post(`/api/cases/${id}/reply`, { text: "Dear Policyholder,\nWe acknowledge receipt of your representation. It is under review." });
    const after = await a.finished(id);
    assert.equal(after.job.error, undefined);
    const later = await a.post(`/api/cases/${id}/wait`, { days: 40 });
    assert.equal(later.body.step.kind, "file_ombudsman");
    const pack = (await a.call(`/api/cases/${id}/pack`)).body;
    assert.equal(pack.ready, true);
    assert.match(pack.complaint.body, /Insurance Ombudsman/);
    assert.doesNotMatch(JSON.stringify(pack), /legal advice/);
  } finally { a.close(); }
});

test("HTML inside a paper stays text", async () => {
  const a = await app();
  try {
    const { body: c } = await a.post("/api/cases", {});
    const nasty = '<img src=x onerror="alert(1)"><script>alert(2)</script> claim rejected';
    const r = await a.post(`/api/cases/${c.id}/papers`, { kind: "letter", title: "<b>x</b>", pages: [nasty] });
    assert.equal(r.body.papers[0].pages[0], nasty);
    assert.match(r.headers.get("content-type")!, /^application\/json/);
    assert.match(r.headers.get("content-security-policy")!, /default-src 'self'/);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    // The page has no way to turn a string into HTML.
    const page = readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
    assert.doesNotMatch(page, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  } finally { a.close(); }
});

test("one visitor cannot open another's case, and delete removes it", async () => {
  const a = await app();
  try {
    const { body: one } = await a.post("/api/cases", {});
    const { body: two } = await a.post("/api/cases", {});
    assert.notEqual(one.id, two.id);
    assert.match(one.id, /^[0-9a-f-]{36}$/);
    await a.post(`/api/cases/${one.id}/papers`, { kind: "letter", pages: ["private words of the first family"] });
    assert.doesNotMatch(JSON.stringify((await a.call(`/api/cases/${two.id}`)).body), /private words/);
    assert.equal((await a.call("/api/cases/00000000-0000-0000-0000-000000000000")).status, 404);
    assert.equal((await a.call("/api/cases")).status, 404);
    assert.equal((await a.call("/../package.json")).status, 404);
    await a.call(`/api/cases/${one.id}`, { method: "DELETE" });
    assert.equal((await a.call(`/api/cases/${one.id}`)).status, 404);
  } finally { a.close(); }
});

test("cases expire", async () => {
  let t = 1_000_000;
  const a = await app({ now: () => t });
  try {
    const { body: c } = await a.post("/api/cases", {});
    t += 3 * 3_600_000;
    assert.equal((await a.call(`/api/cases/${c.id}`)).status, 404);
  } finally { a.close(); }
});

test("rate limits and the daily cap on AI calls hold", async () => {
  const a = await app({ model: fake, env: { DAILY_AI_CALLS: "1", NEW_CASES_PER_HOUR: "3" } });
  try {
    const { body: c } = await a.post("/api/cases", { sample: "invented-strong" });
    await a.post(`/api/cases/${c.id}/check`);
    assert.match((await a.finished(c.id)).job.error, /limit of AI runs/);
    await a.post("/api/cases", {});
    await a.post("/api/cases", {});
    assert.equal((await a.post("/api/cases", {})).status, 429);
  } finally { a.close(); }
});

test("nothing from a paper reaches the log", async () => {
  const seen: string[] = [], was = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...x: unknown[]) => { seen.push(x.join(" ")); };
  const a = await app({ model: { name: "broken", ask: async () => { throw new TypeError("SECRETWORD inside an error"); } } });
  try {
    const { body: c } = await a.post("/api/cases", {});
    await a.post(`/api/cases/${c.id}/papers`, { kind: "letter", pages: ["SECRETWORD claim rejected"] });
    await a.post(`/api/cases/${c.id}/check`);
    const v = await a.finished(c.id);
    assert.doesNotMatch(v.job.error, /SECRETWORD/);
    await a.call("/api/read", raw(new TextEncoder().encode("%PDF-SECRETWORD")));
    assert.doesNotMatch(seen.join("\n"), /SECRETWORD/);
  } finally { Object.assign(console, was); a.close(); }
});

async function fakeProvider(answers: { status: number; body?: unknown; delay?: number }[]) {
  const got: { url: string; headers: Record<string, any>; body: any }[] = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const c of req) text += c;
    got.push({ url: req.url!, headers: req.headers, body: JSON.parse(text) });
    const a = answers[Math.min(got.length, answers.length) - 1];
    setTimeout(() => { res.writeHead(a.status, { "content-type": "application/json" }); res.end(JSON.stringify(a.body ?? {})); }, a.delay ?? 0);
  });
  const url = await listen(server);
  return { url, got, close: () => { server.closeAllConnections(); server.close(); } };
}
const anthropicOk = { status: 200, body: { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "{}" }] } };
const openaiOk = { status: 200, body: { status: "completed", output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: "{}" }] }] } };

test("no key means no live model", () => {
  assert.equal(providerFrom({}), undefined);
  assert.throws(() => apiModel(noTrace, { env: {} }), /No AI key/);
});

test("Anthropic requests have the documented shape, with a picture, and retry a busy server", async () => {
  const p = await fakeProvider([{ status: 529 }, anthropicOk]);
  try {
    const traced: string[] = [];
    const m = apiModel(async (name, input, work) => { traced.push(name + JSON.stringify(input)); return work(); }, { env: { ANTHROPIC_API_KEY: "test-key", MODEL_API_URL: p.url }, waitMs: 1 });
    assert.equal(await m.see("read this", { mime: "image/png", data: new Uint8Array([1, 2, 3]) }), "{}");
    assert.equal(p.got.length, 2);
    const r = p.got[1];
    assert.equal(r.url, "/v1/messages");
    assert.equal(r.headers["x-api-key"], "test-key");
    assert.equal(r.headers["anthropic-version"], "2026-10-21");
    assert.equal(r.body.model, "claude-sonnet-5-6");
    assert.equal(r.body.temperature, undefined);
    assert.deepEqual(r.body.messages[0].content[0], { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } });
    assert.match(traced[0], /ai call/);
    assert.doesNotMatch(traced[0], /AQID|test-key/);
    await m.see("read", { mime: "application/pdf", data: new Uint8Array([1]) });
    assert.equal(p.got.at(-1)!.body.messages[0].content[0].type, "document");
  } finally { p.close(); }
});

test("OpenAI requests have the documented shape and are not stored", async () => {
  const p = await fakeProvider([openaiOk]);
  try {
    const m = apiModel(noTrace, { env: { OPENAI_API_KEY: "k2", MODEL_NAME: "some-model", MODEL_API_URL: p.url } });
    assert.equal(await m("hello"), "{}");
    await m.see("read", { mime: "application/pdf", data: new Uint8Array([1]) });
    assert.equal(p.got[0].url, "/v1/responses");
    assert.equal(p.got[0].headers.authorization, "Bearer k2");
    assert.equal(p.got[0].body.model, "some-model");
    assert.equal(p.got[0].body.store, false);
    assert.equal(p.got[1].body.input[0].content[0].type, "input_file");
  } finally { p.close(); }
});

test("a refused, cut off, rejected or slow answer is an error, never a guess", async () => {
  const run = async (answer: { status: number; body?: unknown; delay?: number }, expect: RegExp, calls: number) => {
    const p = await fakeProvider([answer]);
    try {
      const m = apiModel(noTrace, { env: { ANTHROPIC_API_KEY: "k", MODEL_API_URL: p.url }, waitMs: 1, retries: 1, timeoutMs: 150 });
      await assert.rejects(m("q"), expect);
      assert.equal(p.got.length, calls);
    } finally { p.close(); }
  };
  await run({ status: 200, body: { stop_reason: "refusal", content: [] } }, /did not finish/, 1);
  await run({ status: 200, body: { stop_reason: "max_tokens", content: [{ type: "text", text: "half" }] } }, /did not finish/, 1);
  await run({ status: 400, body: { error: { message: "the paper said SECRET" } } }, /^Error: The AI service answered with error 400\.$/, 1);
  await run({ status: 500 }, /error 500/, 2);
  await run({ status: 200, delay: 600, body: {} }, /too long/, 2);
});

test("the letter's date is asked for when it is not clear, and impossible or future dates are refused", async () => {
  const a = await app();
  try {
    const { body: c } = await a.post("/api/cases", {});
    const added = await a.post(`/api/cases/${c.id}/papers`, { kind: "letter", pages: ["Your claim is rejected under the policy terms."] });
    assert.equal(added.body.needsDate, true);
    for (const date of ["2025-02-30", "2999-01-01", "yesterday", "1800-01-01"]) assert.notEqual((await a.post(`/api/cases/${c.id}/letter-date`, { date })).status, 200, date);
    const set = await a.post(`/api/cases/${c.id}/letter-date`, { date: "2025-03-01" });
    assert.equal(set.body.needsDate, false);
    assert.ok(set.body.rules.pages.length > 0);
  } finally { a.close(); }
});

test("words the family wrote are marked as not checked, before and after approval", async () => {
  const a = await app({ model: fake });
  try {
    const { body: c } = await a.post("/api/cases", { sample: "invented-strong" });
    await a.post(`/api/cases/${c.id}/check`);
    await a.finished(c.id);
    await a.post(`/api/cases/${c.id}/draft`, { to: "insurer" });
    const d = (await a.finished(c.id)).draft;
    const words = { draftId: d.id, subject: d.subject, body: d.body };
    assert.deepEqual((await a.post(`/api/cases/${c.id}/unchecked`, words)).body.unchecked, []);
    const mine = { ...words, body: `${d.body}\nPlease also call me.` };
    assert.deepEqual((await a.post(`/api/cases/${c.id}/unchecked`, mine)).body.unchecked, ["Please also call me."]);
    const ok = await a.post(`/api/cases/${c.id}/approve`, mine);
    assert.deepEqual(ok.body.draft.unchecked, ["Please also call me."]);
    // A new date on the refusal letter changes which rules apply, so the approval no longer counts.
    const later = await a.post(`/api/cases/${c.id}/letter-date`, { date: "2024-12-02" });
    assert.equal(later.body.draft, null);
    assert.notEqual(later.body.step.kind, "send");
    assert.equal((await a.post(`/api/cases/${c.id}/send`, mine)).status, 409);
  } finally { a.close(); }
});

const geminiOk = { status: 200, body: { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "thinking aloud", thought: true }, { text: "{}" }] } }] } };

test("Gemini requests have the documented shape, with the key in a header and not in the address", async () => {
  const p = await fakeProvider([geminiOk]);
  try {
    assert.equal(providerFrom({ GEMINI_API_KEY: "g" }), "gemini");
    assert.equal(providerFrom({ MODEL_PROVIDER: "gemini", ANTHROPIC_API_KEY: "a" }), undefined);
    const m = apiModel(noTrace, { env: { GEMINI_API_KEY: "g-key", MODEL_API_URL: p.url } });
    assert.equal(await m("hello"), "{}");
    await m.see("read", { mime: "application/pdf", data: new Uint8Array([1, 2, 3]) });
    await m.see("read", { mime: "image/jpeg", data: new Uint8Array([1]) });
    const [text, pdf, photo] = p.got;
    assert.equal(text.url, "/v1beta/models/gemini-helium:generateContent");
    assert.doesNotMatch(text.url, /g-key|key=/);
    assert.equal(text.headers["x-goog-api-key"], "g-key");
    assert.equal(text.body.generationConfig.responseMimeType, "application/json");
    assert.ok(text.body.systemInstruction.parts[0].text);
    assert.deepEqual(pdf.body.contents[0].parts[0], { inlineData: { mimeType: "application/pdf", data: "AQID" } });
    assert.equal(photo.body.contents[0].parts[0].inlineData.mimeType, "image/jpeg");
    assert.equal(photo.body.contents[0].parts[1].text, "read");
  } finally { p.close(); }
});

test("a blocked, cut off, empty or rate limited Gemini answer is an error", async () => {
  const run = async (answer: { status: number; body?: unknown }, expect: RegExp, calls = 1) => {
    const p = await fakeProvider([answer]);
    try {
      const m = apiModel(noTrace, { env: { GEMINI_API_KEY: "g", MODEL_NAME: "other-model", MODEL_API_URL: p.url }, waitMs: 1, retries: 1 });
      await assert.rejects(m("q"), expect);
      assert.equal(p.got.length, calls);
      assert.match(p.got[0].url, /other-model:generateContent$/);
    } finally { p.close(); }
  };
  const half = (finishReason: string) => ({ status: 200, body: { candidates: [{ finishReason, content: { parts: [{ text: "{\"a\":" }] } }] } });
  await run(half("MAX_TOKENS"), /did not finish/);
  await run(half("SAFETY"), /did not finish/);
  await run(half("RECITATION"), /did not finish/);
  await run({ status: 200, body: { promptFeedback: { blockReason: "PROHIBITED_CONTENT" } } }, /would not read/);
  await run({ status: 200, body: {} }, /empty answer/);
  await run({ status: 200, body: { candidates: [{ finishReason: "STOP", content: { parts: [] } }] } }, /empty answer/);
  await run({ status: 429, body: { error: { message: "SECRET" } } }, /^Error: The AI service is busy or has reached its limit\. Please try again in a few minutes\.$/, 2);
  await run({ status: 403 }, /error 403/);
});

test("the upload warning shows only when its setting is on", async () => {
  const notice = async (env: Record<string, string>) => {
    const a = await app({ env });
    try { return (await a.call("/api/start")).body.dataNotice; } finally { a.close(); }
  };
  assert.equal(await notice({}), null);
  assert.equal(await notice({ ANTHROPIC_API_KEY: "a" }), null);
  assert.equal(await notice({ GEMINI_API_KEY: "g" }), "google");
  assert.equal(await notice({ GEMINI_API_KEY: "g", AI_DATA_NOTICE: "0" }), null);
  assert.equal(await notice({ AI_DATA_NOTICE: "1" }), "other");
});
