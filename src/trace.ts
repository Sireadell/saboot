// Records every step. futureagi/send.ts turns these records into Future AGI traces.
import { appendFileSync, mkdirSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
export type Step = { id: number; parent: number | null; name: string; at: number; ms: number; input: unknown; output?: unknown; error?: string };
export type Tracer = <T>(name: string, input: unknown, work: () => Promise<T>) => Promise<T>;

export function stepTracer(keep: (step: Step) => void): Tracer {
  const inside = new AsyncLocalStorage<number>(); let last = 0;
  return async (name, input, work) => {
    const id = ++last, parent = inside.getStore() ?? null, at = Date.now();
    const done = (more: Pick<Step, "output" | "error">) => keep({ id, parent, name, at, ms: Date.now() - at, input, ...more });
    try { const output = await inside.run(id, work); done({ output }); return output; }
    catch (e) { done({ error: String(e) }); throw e; }
  };
}
export function fileTracer(file: string): Tracer {
  mkdirSync(file.replace(/[\\/][^\\/]*$/, ""), { recursive: true });
  return stepTracer((step) => appendFileSync(file, JSON.stringify(step) + "\n"));
}
export const noTrace: Tracer = (_n, _i, work) => work();
