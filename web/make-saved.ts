// Makes the saved run shown for an example case: node web/make-saved.ts <case folder name> [model]
// The answers used to read each ready reply are kept, so the example can be walked through with no AI key.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { approve, check, draftLetter, newCase, receive, record, send, type CaseState } from "../src/case.ts";
import { testInbox } from "../src/mail.ts";
import { cliModel } from "../src/model.ts";
import { indiaToday, REPLIES } from "../src/server.ts";
import { noTrace } from "../src/trace.ts";

const [key = "invented-strong", model = "sonnet"] = process.argv.slice(2);
const c = JSON.parse(readFileSync(new URL(`../cases/${key}/case.json`, import.meta.url), "utf8"));
const out = new URL(`./saved/${key}.json`, import.meta.url);
const today = indiaToday(), replyAnswers: Record<string, string[]> = {};
let kept: string[] = [];
const live = cliModel(model, noTrace);
let calls = 0;
const ask = async (prompt: string) => {
  calls++;
  const answer = await live(prompt);
  kept.push(answer);
  return answer;
};

const state = newCase(c.papers, c.names ?? [], today);
const report = await check(state, ask, noTrace, today);
const draft = await draftLetter(state, ask, noTrace, today, "insurer");
mkdirSync(new URL("./saved/", import.meta.url), { recursive: true });
const save = () => writeFileSync(out, JSON.stringify({ date: today, model, report, draft, replyAnswers }, null, 1));
save();
console.log(`check and letter saved (${calls} AI calls)`);

const base: CaseState = structuredClone(state);
for (const [i, r] of (process.argv.includes("--no-replies") ? [] : REPLIES).entries()) {
  const copy = structuredClone(base);
  copy.id = `${base.id}-${i}`;
  approve(copy, draft, today);
  kept = [];
  await send(copy, draft, testInbox(), today);
  try {
    const got = await receive(copy, r.text, ask, noTrace, today);
    console.log(`reply "${r.id}": ${got.reply}${got.changed.length ? `, new reason: ${got.changed.join(" ")}` : ""}`);
    replyAnswers[r.id] = kept;
    save();
  } catch (e) { console.log(`reply "${r.id}" could not be saved: ${String(e)}`); }
}
console.log(`${calls} AI calls`);
