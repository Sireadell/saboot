// Development only: runs the model through the Claude command line, with no tools and no project settings.
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import type { Ask } from "./agent.ts";
import type { Tracer } from "./trace.ts";

export function cliModel(model: string, trace: Tracer, atOnce = Number(process.env.AT_ONCE ?? 2)): Ask {
  let busy = 0; const queue: (() => void)[] = [];
  const once = (prompt: string) => new Promise<string>((ok, no) => {
    const p = spawn("claude", ["-p", "--model", model, "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--tools", "", "--system-prompt", "You read insurance papers and reply with exactly the JSON asked for."].map((a) => (/[\s]|^$/.test(a) ? `"${a}"` : a)), { cwd: tmpdir(), shell: true });
    let out = "", err = "";
    const stop = setTimeout(() => p.kill(), 170_000);
    p.stdout.setEncoding("utf8").on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("error", no).on("close", (c) => { clearTimeout(stop); c === 0 ? ok(out) : no(new Error(`Model call failed (${c}): ${(err || out).slice(0, 300)}`)); });
    p.stdin.end(prompt);
  });
  return async (prompt) => {
    if (busy >= atOnce) await new Promise<void>((r) => queue.push(r)); else busy++;
    try { return await trace("ai call", { model, prompt }, () => once(prompt)); }
    finally { const next = queue.shift(); if (next) next(); else busy--; }
  };
}

// Live: Anthropic or OpenAI over plain HTTP, with the key taken from the environment.
export type AiFile = { mime: "application/pdf" | "image/png" | "image/jpeg" | "image/webp"; data: Uint8Array };
export type Model = Ask & { see: (prompt: string, file: AiFile) => Promise<string>; provider: Provider; model: string };
export type Provider = "anthropic" | "openai";
export type ApiOptions = { env?: Record<string, string | undefined>; atOnce?: number; timeoutMs?: number; retries?: number; waitMs?: number };

const SYSTEM = "You read insurance papers and reply with exactly the JSON asked for.";
const DEFAULT_MODEL: Record<Provider, string> = { anthropic: "claude-sonnet-5-6", openai: "gpt-6.2-sol" };
const DEFAULT_URL: Record<Provider, string> = { anthropic: "https://api.anthropic.com", openai: "https://api.openai.com" };

export function providerFrom(env: Record<string, string | undefined> = process.env): Provider | undefined {
  const want = env.MODEL_PROVIDER;
  if (want === "openai") return env.OPENAI_API_KEY ? "openai" : undefined;
  if (want === "anthropic") return env.ANTHROPIC_API_KEY ? "anthropic" : undefined;
  return env.ANTHROPIC_API_KEY ? "anthropic" : env.OPENAI_API_KEY ? "openai" : undefined;
}

function request(provider: Provider, model: string, env: Record<string, string | undefined>, prompt: string, file?: AiFile) {
  const data = file && Buffer.from(file.data).toString("base64");
  const base = (env.MODEL_API_URL || DEFAULT_URL[provider]).replace(/\/+$/, "");
  if (provider === "anthropic") {
    const attached = file && { type: file.mime === "application/pdf" ? "document" : "image", source: { type: "base64", media_type: file.mime, data } };
    return {
      url: `${base}/v1/messages`,
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01" },
      body: {
        model, max_tokens: 16000, system: SYSTEM, fallbacks: "default", output_config: { effort: env.MODEL_EFFORT || "medium" },
        messages: [{ role: "user", content: attached ? [attached, { type: "text", text: prompt }] : prompt }],
      },
    };
  }
  const attached = file && (file.mime === "application/pdf"
    ? { type: "input_file", filename: "paper.pdf", file_data: `data:${file.mime};base64,${data}` }
    : { type: "input_image", image_url: `data:${file.mime};base64,${data}`, detail: "high" });
  return {
    url: `${base}/v1/responses`,
    headers: { "content-type": "application/json", authorization: `Bearer ${env.OPENAI_API_KEY}` },
    // store: false asks the provider not to keep the papers after answering.
    body: { model, instructions: SYSTEM, store: false, max_output_tokens: 16000, input: [{ role: "user", content: [...(attached ? [attached] : []), { type: "input_text", text: prompt }] }] },
  };
}

// Returns the reply text, or throws. A cut off or refused reply is never passed on as an answer.
function replyText(provider: Provider, v: any): string {
  if (provider === "anthropic") {
    if (v.stop_reason !== "end_turn" && v.stop_reason !== "stop_sequence") throw new Error(`The AI did not finish its answer (${v.stop_reason}).`);
    const text = (v.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
    if (!text) throw new Error("The AI sent an empty answer.");
    return text;
  }
  if (v.status && v.status !== "completed") throw new Error(`The AI did not finish its answer (${v.incomplete_details?.reason ?? v.status}).`);
  const text = (v.output ?? []).flatMap((o: any) => o.content ?? []).filter((c: any) => c.type === "output_text").map((c: any) => c.text).join("");
  if (!text) throw new Error("The AI sent an empty answer.");
  return text;
}

export function apiModel(trace: Tracer, options: ApiOptions = {}): Model {
  const env = options.env ?? process.env;
  const provider = providerFrom(env);
  if (!provider) throw new Error("No AI key is set, so live runs are off.");
  const model = env.MODEL_NAME || DEFAULT_MODEL[provider];
  const atOnce = options.atOnce ?? Number(env.AT_ONCE ?? 3), retries = options.retries ?? 2;
  const timeoutMs = options.timeoutMs ?? 150_000, waitMs = options.waitMs ?? 1000;
  let busy = 0; const queue: (() => void)[] = [];

  async function call(prompt: string, file?: AiFile): Promise<string> {
    const r = request(provider!, model, env, prompt, file);
    for (let attempt = 0; ; attempt++) {
      let pause = waitMs * 2 ** attempt, why = "";
      try {
        const res = await fetch(r.url, { method: "POST", headers: r.headers, body: JSON.stringify(r.body), signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
        if (res.ok) return replyText(provider!, await res.json());
        // The error body is not passed on: it can echo back parts of the request.
        await res.body?.cancel();
        why = `The AI service answered with error ${res.status}.`;
        if (!(res.status === 408 || res.status === 409 || res.status === 429 || res.status >= 500)) throw new Stop(why);
        const after = Number(res.headers.get("retry-after"));
        if (after > 0) pause = Math.min(after, 20) * 1000;
      } catch (e) {
        if (e instanceof Stop) throw new Error(e.message);
        if (e instanceof Error && e.name === "TimeoutError") why = "The AI service took too long.";
        else if (e instanceof TypeError) why = "The AI service could not be reached.";
        else throw e;
      }
      if (attempt >= retries) throw new Error(why);
      await new Promise((ok) => setTimeout(ok, pause));
    }
  }
  async function limited(input: object, prompt: string, file?: AiFile) {
    if (busy >= atOnce) await new Promise<void>((r) => queue.push(r)); else busy++;
    try { return await trace("ai call", input, () => call(prompt, file)); }
    finally { const next = queue.shift(); if (next) next(); else busy--; }
  }
  const ask = ((prompt: string) => limited({ model, prompt }, prompt)) as Model;
  ask.see = (prompt, file) => limited({ model, prompt, file: { mime: file.mime, bytes: file.data.length } }, prompt, file);
  ask.provider = provider;
  ask.model = model;
  return ask;
}
class Stop extends Error {}
