// node futureagi/publish.ts <runs.json> <out folder>
// Signs in to a self-hosted Future AGI, sends every recorded run, scores them there and saves the scores.
// Needs FAGI_ADMIN_EMAIL and FAGI_ADMIN_PASSWORD. FI_BASE_URL and FI_TRACES_URL default to the self-host ports.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Report } from "../src/agent.ts";
import type { Paper } from "../src/papers.ts";
import type { Step } from "../src/trace.ts";
import { evals } from "./evals.ts";
import { sendTrace, traceBody } from "./send.ts";

export type Run = { project: string; key: string; decided?: string; papers: Paper[]; report: Report; steps: Step[] };

const [file, out = "runs/futureagi"] = process.argv.slice(2);
const base = process.env.FI_BASE_URL ?? "http://localhost:8000", traces = process.env.FI_TRACES_URL ?? "http://localhost:4318";
const runs = JSON.parse(readFileSync(file, "utf8")) as Run[];
mkdirSync(out, { recursive: true });

let auth: Record<string, string> = {};
async function call<T = any>(method: string, path: string, data?: unknown): Promise<T> {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...auth }, body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(60_000) });
  const said = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${said.slice(0, 500)}`);
  return said ? JSON.parse(said) : undefined;
}
async function until<T>(what: string, seconds: number, look: () => Promise<T | undefined>): Promise<T> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 2000))) {
    const v = await look();
    if (v !== undefined) return v;
  }
  throw new Error(`Waited ${seconds} seconds for ${what}.`);
}

const token = await call("POST", "/accounts/token/", { email: process.env.FAGI_ADMIN_EMAIL, password: process.env.FAGI_ADMIN_PASSWORD, remember_me: true });
auth = { Authorization: `Bearer ${token.access}` };
const me = await call("GET", "/accounts/user-info/");
auth = { ...auth, "X-Organization-Id": me.organization.id, "X-Workspace-Id": me.default_workspace_id };
const { data: k } = await call("GET", "/accounts/keys/");

const sent = new Map<string, string[]>();
for (const r of runs) {
  const top: Record<string, string> = { "saboot.case": r.key, "saboot.papers": JSON.stringify(r.papers), "saboot.report": JSON.stringify(r.report), ...(r.decided ? { "saboot.decided": r.decided } : {}) };
  const { traceId, body } = traceBody(r.steps, r.project, top);
  await sendTrace({ traces, apiKey: k.api_key, secretKey: k.secret_key }, body);
  sent.set(r.project, [...(sent.get(r.project) ?? []), traceId]);
}
console.log(`Sent ${runs.length} runs.`);

const templates = new Map<string, string>();
for (const e of evals) {
  const { name, description, output_type, pass_threshold, code } = e;
  templates.set(name, (await call("POST", "/model-hub/eval-templates/create-v2/", { name, description, output_type, pass_threshold, code, eval_type: "code", code_language: "python" })).result.id);
}

const projects: { name: string; id: string; task: string }[] = [];
for (const name of new Set(runs.map((r) => r.project))) {
  const id = await until(`the project ${name}`, 90, async () => {
    const list = await call("GET", `/tracer/project/list_projects/?project_type=observe&page_number=0&page_size=50`);
    writeFileSync(`${out}/projects.json`, JSON.stringify(list, null, 1));
    return (JSON.stringify(list).match(/\{[^{}]*\}/g) ?? []).map((x) => JSON.parse(x)).find((p) => p.name === name)?.id as string | undefined;
  });
  // A check only looks at runs that are already stored, so wait until every one can be read back.
  await until(`all runs of ${name} to be stored`, 180, async () => {
    const list = JSON.stringify(await call("GET", `/tracer/trace/list_traces_of_session/?project_id=${id}&page_number=0&page_size=500`)).replaceAll("-", "");
    return sent.get(name)!.every((t) => list.includes(t)) || undefined;
  });
  // Comparing with the real decision only makes sense where every case in the project has one.
  const decided = runs.filter((r) => r.project === name).every((r) => r.decided);
  const ids: string[] = [];
  for (const e of evals.filter((x) => decided || x.name !== "agrees_with_the_real_decision")) {
    const c = await call("POST", "/tracer/custom-eval-config/", { project: id, eval_template: templates.get(e.name), name: e.name, mapping: e.mapping, config: { mapping: e.mapping }, error_localizer: false });
    ids.push(c.result.id);
  }
  const times = runs.filter((r) => r.project === name).flatMap((r) => r.steps.map((s) => s.at));
  const task = await call("POST", "/tracer/eval-task/", {
    name: `Saboot checks: ${name}`, project: id, evals: ids, run_type: "historical", row_type: "spans", spans_limit: 100000, sampling_rate: 100,
    filters: { project_id: id, observation_type: ["agent"], date_range: [new Date(Math.min(...times) - 3_600_000).toISOString(), new Date(Date.now() + 3_600_000).toISOString()] },
  });
  projects.push({ name, id, task: task.result.id });
}
for (const p of projects) {
  await until(`the checks on ${p.name}`, 240, async () => {
    const t = await call("GET", `/tracer/eval-task/${p.task}/`);
    if (t.status === "failed") throw new Error(`The checks on ${p.name} failed.`);
    return t.status === "completed" ? true : undefined;
  });
  const { result: c } = await call("GET", `/tracer/eval-task/get_eval_task_logs/?eval_task_id=${p.task}`);
  console.log(`Checked ${p.name}: ${c.total_count} scores, ${c.success_count} done, ${c.skipped_count} skipped, ${c.errors_count} errors`, JSON.stringify(c.error_groups));
  const inProject = runs.filter((r) => r.project === p.name), want = inProject.length * (inProject.every((r) => r.decided) ? evals.length : evals.length - 1);
  if (c.success_count < want) { console.log(`Expected at least ${want} scores.`); process.exitCode = 1; }
}
writeFileSync(`${out}/projects.json`, JSON.stringify(projects, null, 1));
