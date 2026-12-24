// node screenshots.mjs <projects.json> <out folder>. Run by the workflow, where Playwright is installed.
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
const [file, out] = process.argv.slice(2);
const ui = process.env.FAGI_UI ?? "http://localhost:3000";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const shot = async (name) => { await page.waitForTimeout(6000); await page.screenshot({ path: `${out}/${name}.png` }); console.log(name, new URL(page.url()).pathname); };
await page.goto(`${ui}/auth/jwt/login`);
await page.getByLabel(/email/i).fill(process.env.FAGI_ADMIN_EMAIL);
await page.getByLabel("Password", { exact: true }).fill(process.env.FAGI_ADMIN_PASSWORD);
await page.getByRole("button", { name: "Log in", exact: true }).click();
// The first sign-in goes to a page that asks for the organisation's name. The dashboard works without it.
await page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 60_000 });
await page.waitForTimeout(3000);
for (const [i, p] of JSON.parse(readFileSync(file, "utf8")).entries()) {
  try {
    await page.goto(`${ui}/dashboard/observe/${p.id}/llm-tracing`);
    const first = page.locator('.ag-row [col-id="trace_name"]').filter({ hasText: /\w/ }).first();
    await first.waitFor({ timeout: 60_000 });
    await shot(`${i + 1}-traces`);
    // Open the same court case before and after the fix. The full run has only one row.
    const same = page.locator(".ag-row").filter({ hasText: "real-cancer-injections, run 2" }).locator('[col-id="trace_name"]').first();
    await ((await same.count()) ? same : first).click({ timeout: 30_000 });
    await shot(`${i + 1}-steps`);
    await page.getByRole("tab", { name: "Evals" }).first().click({ timeout: 15_000 });
    await shot(`${i + 1}-scores`);
  } catch (e) { console.log(`Screenshot problem: ${String(e).slice(0, 300)}`); await shot(`${i + 1}-problem`); process.exitCode = 1; }
}
await browser.close();
