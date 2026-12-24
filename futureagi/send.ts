// Turns the recorded steps of one run into an OpenTelemetry trace and sends it to Future AGI.
import { randomBytes } from "node:crypto";
import type { Step } from "../src/trace.ts";

export type Keys = { traces: string; apiKey: string; secretKey: string };
type Value = string | number | boolean;

const text = (v: unknown) => (v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v));
const attr = (key: string, v: Value) => ({ key, value: typeof v === "string" ? { stringValue: v } : typeof v === "boolean" ? { boolValue: v } : { doubleValue: v } });
const nano = (ms: number) => `${Math.round(ms)}000000`;

// What each step is, so the app draws the agent, its AI calls and its code checks differently.
function kind(s: Step): string {
  if (s.parent === null) return "agent";
  if (s.name === "ai call") return "llm";
  if (/^(verify|check|decide|date)/.test(s.name)) return "guardrail";
  return "chain";
}

// `top` is put on the first step only. The evals read it, so they run once per case.
export function traceBody(steps: Step[], project: string, top: Record<string, Value> = {}, newId = (n: number) => randomBytes(n).toString("hex")) {
  if (steps.filter((s) => s.parent === null).length !== 1) throw new Error("A run must have exactly one first step.");
  const traceId = newId(16), ids = new Map(steps.map((s) => [s.id, newId(8)]));
  const spans = [...steps].sort((a, b) => a.id - b.id).map((s) => {
    const ai = s.name === "ai call" && s.input && typeof s.input === "object" ? (s.input as { model?: string; prompt?: string }) : undefined;
    const fields: Record<string, Value> = {
      "fi.span.kind": kind(s), "input.value": ai?.prompt ?? text(s.input), "output.value": s.error ?? text(s.output),
      ...(ai?.model ? { "gen_ai.request.model": ai.model } : {}), ...(s.parent === null ? top : {}),
    };
    return {
      traceId, spanId: ids.get(s.id)!, ...(s.parent === null ? {} : { parentSpanId: ids.get(s.parent)! }), name: s.name, kind: 1,
      startTimeUnixNano: nano(s.at), endTimeUnixNano: nano(s.at + Math.max(s.ms, 1)),
      attributes: Object.entries(fields).map(([k, v]) => attr(k, v)), status: s.error ? { code: 2, message: s.error } : { code: 1 },
    };
  });
  return {
    traceId,
    body: { resourceSpans: [{
      resource: { attributes: [attr("project_name", project), attr("service.name", project), attr("project_type", "observe")] },
      scopeSpans: [{ scope: { name: "saboot" }, spans }],
    }] },
  };
}

export async function sendTrace(keys: Keys, body: unknown): Promise<void> {
  for (let tries = 1; ; tries++) {
    const res = await fetch(`${keys.traces}/v1/traces`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Api-Key": keys.apiKey, "X-Secret-Key": keys.secretKey },
      body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    });
    const said = await res.text();
    if (res.ok) {
      const rejected = Number(said && said.startsWith("{") ? (JSON.parse(said).partialSuccess?.rejectedSpans ?? 0) : 0);
      if (rejected) throw new Error(`Future AGI turned away ${rejected} steps.`);
      return;
    }
    if (tries >= 4 || (res.status !== 429 && res.status !== 503)) throw new Error(`Future AGI answered ${res.status}: ${said.slice(0, 200)}`);
    await new Promise((r) => setTimeout(r, 1000 * tries));
  }
}
