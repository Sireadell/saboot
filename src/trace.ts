// Records every step. Plain file for now; the same calls will also go to Future AGI once it is running.
import { appendFileSync, mkdirSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
export type Tracer = <T>(name: string, input: unknown, work: () => Promise<T>) => Promise<T>;

export function fileTracer(file: string): Tracer {
  mkdirSync(file.replace(/[\\/][^\\/]*$/, ""), { recursive: true });
  const inside = new AsyncLocalStorage<number>(); let last = 0;
  return async (name, input, work) => {
    const id = ++last, parent = inside.getStore() ?? null, start = Date.now();
    const log = (more: object) => appendFileSync(file, JSON.stringify({ id, parent, name, ms: Date.now() - start, input, ...more }) + "\n");
    try { const output = await inside.run(id, work); log({ output }); return output; }
    catch (e) { log({ error: String(e) }); throw e; }
  };
}
export const noTrace: Tracer = (_n, _i, work) => work();
