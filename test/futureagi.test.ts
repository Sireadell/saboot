import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { evals } from "../futureagi/evals.ts";
import { traceBody } from "../futureagi/send.ts";
import { stepTracer, type Step } from "../src/trace.ts";

test("steps keep their order and parents, and the scored fields sit on the first step only", async () => {
  const steps: Step[] = [], trace = stepTracer((s) => steps.push(s));
  await trace("whole case", {}, () => trace("read the papers", {}, () => trace("ai call", { model: "m", prompt: "p" }, async () => "said")));
  await assert.rejects(async () => traceBody([...steps, { ...steps.at(-1)!, id: 9 }], "x"));
  const { spans } = traceBody(steps, "x", { "saboot.case": "one" }).body.resourceSpans[0].scopeSpans[0];
  assert.deepEqual(spans.map((s) => s.name), ["whole case", "read the papers", "ai call"]);
  assert.equal(spans[0].parentSpanId, undefined);
  assert.equal(spans[2].parentSpanId, spans[1].spanId);
  const has = (i: number, key: string) => spans[i].attributes.find((a) => a.key === key)?.value;
  assert.deepEqual(has(0, "saboot.case"), { stringValue: "one" });
  assert.equal(has(1, "saboot.case"), undefined);
  assert.deepEqual(has(2, "output.value"), { stringValue: "said" });
  assert.deepEqual(has(2, "fi.span.kind"), { stringValue: "llm" });
});

const python = ["python3", "python"].find((p) => spawnSync(p, ["-c", "print(1)"]).status === 0);
test("the scored checks catch an invented quote, an unproved answer and a wrong outcome", { skip: !python }, () => {
  const papers = [{ id: "a", pages: ["The policy ‘covers’\n day care treatment."] }];
  const report = (quote: string, rebutted: unknown, outlook: string) => ({ outlook, reasons: [{ reason: { claim: "c", source: { paper: "a", quote: "the policy 'covers' day care" } }, verdict: { status: "CONTRADICTED" }, findings: [{ side: "against_refusal", source: { paper: "a", quote }, rebutted }] }] });
  const good = report("day care treatment", undefined, "STRONG"), bad = report("free treatment for all", { paper: "a", quote: "day care" }, "STRONG");
  const run = (name: string, args: object) => {
    const code = evals.find((e) => e.name === name)!.code;
    const p = spawnSync(python!, ["-I", "-X", "utf8", "-c", `${code}\nimport sys\nprint(json.dumps(evaluate(**json.loads(sys.stdin.read()))))`], { input: JSON.stringify(args), encoding: "utf8" });
    assert.equal(p.status, 0, p.stderr);
    return JSON.parse(p.stdout)?.score;
  };
  const s = JSON.stringify;
  assert.equal(run("every_quote_is_real", { report: s(good), papers: s(papers) }), 1);
  assert.equal(run("every_quote_is_real", { report: s(bad), papers: s(papers) }).toFixed(2), "0.67");
  assert.equal(run("no_firm_answer_without_proof", { report: s(good) }), 1);
  assert.equal(run("no_firm_answer_without_proof", { report: s(bad) }), 0);
  assert.equal(run("agrees_with_the_real_decision", { report: s(good), decided: "PAID" }), 1);
  assert.equal(run("agrees_with_the_real_decision", { report: s(good), decided: "REFUSED" }), 0);
  assert.equal(run("agrees_with_the_real_decision", { report: s(good), decided: "" }), undefined);
});
