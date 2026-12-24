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
