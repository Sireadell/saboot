// node src/run.ts cases/demo [model]
import { readFileSync } from "node:fs";
import { checkCase } from "./agent.ts";
import { cliModel } from "./model.ts";
import { fileTracer } from "./trace.ts";
const [dir = "cases/demo", model = "sonnet"] = process.argv.slice(2);
const c = JSON.parse(readFileSync(`${dir}/case.json`, "utf8"));
const file = `runs/${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`;
const trace = fileTracer(file);
const r = await trace("whole case", { dir, model }, () => checkCase(c.papers, cliModel(model, trace), trace, c.names));
for (const [i, x] of r.reasons.entries()) {
  console.log(`\n${i + 1}. ${x.reason.claim}\n   ${x.verdict.status}: ${x.verdict.because}`);
  for (const f of x.findings) console.log(`   ${f.side === "for_refusal" ? "insurer" : "family "} ${f.role} [${f.source.paper} p${f.source.page}] "${f.source.quote}"${f.rebutted ? `\n           KNOCKED OUT by [${f.rebutted.paper} p${f.rebutted.page}] "${f.rebutted.quote}"` : ""}`);
}
console.log(`\nOutlook: ${r.outlook}. Next paper: ${r.nextPaper ?? "none"}. Quotes thrown away: ${r.dropped.length}`);
for (const d of r.dropped) console.log(`   dropped (${d.step}) [${d.paper}] "${d.quote}"`);
console.log(`Steps saved in ${file}`);
