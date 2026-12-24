// Every AI reply is kept by the hash of its prompt, so a rerun costs nothing and a long run can resume.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Ask } from "../src/agent.ts";
import { cliModel } from "../src/model.ts";
import { noTrace } from "../src/trace.ts";

const dir = new URL("../runs/cache/", import.meta.url);

// A salt asks for a fresh reply to the same prompt, to see how much answers move from run to run.
export function cached(model: string, salt = ""): Ask {
  mkdirSync(dir, { recursive: true });
  const live = cliModel(model, noTrace, 2);
  return async (prompt) => {
    const file = new URL(createHash("sha256").update(`${model}\n${salt ? salt + "\n" : ""}${prompt}`).digest("hex") + ".txt", dir);
    if (existsSync(file)) return readFileSync(file, "utf8");
    appendFileSync(new URL("calls.log", dir), `${new Date().toISOString()} ${model}\n`);
    const reply = await live(prompt);
    writeFileSync(file, reply);
    return reply;
  };
}
