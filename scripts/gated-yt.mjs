import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
let page = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];
await page.waitForSelector(".sidebar", { timeout: 20000 });

// Open the mix playlist and try a track known to be gated.
const mix = page.locator(".pl-item--yt", { hasText: "полярный полюс" }).first();
await mix.click();
await page.waitForSelector(".rows .row", { timeout: 10000 });
await page.locator(".rows .row").first().dblclick();
console.log("[gated] playing first (gated) track…");

let toast = "";
for (let i = 0; i < 30; i++) {
  await page.waitForTimeout(1500);
  toast = await page.locator(".toast").innerText().catch(() => "");
  if (toast && !toast.includes("Загружаю")) break;
}
console.log("[gated] toast:", JSON.stringify(toast));
await page.screenshot({ path: "tmp/screens/e2e-5-gated.png" });
await browser.close().catch(() => {});
