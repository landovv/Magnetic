import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const main = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];
await main.waitForSelector(".sidebar", { timeout: 20000 });

// Open the mix that contains the previously-gated track.
const mix = main.locator(".pl-item--yt", { hasText: "полярный полюс" }).first();
await mix.click();
await main.waitForSelector(".rows .row", { timeout: 10000 });
await main.locator(".rows .row").first().dblclick();
console.log("playing gated track (download via cookies)…");

let advanced = false;
let cur = "0:00";
for (let i = 0; i < 50; i++) {
  await main.waitForTimeout(1500);
  cur = await main.locator(".progress .time").nth(0).innerText().catch(() => "?");
  const toast = await main.locator(".toast").innerText().catch(() => "");
  if (cur && cur !== "0:00" && cur !== "?") {
    advanced = true;
    break;
  }
  if (toast && /не удалось|требует|Не удал/i.test(toast)) {
    console.log("toast error:", JSON.stringify(toast));
    break;
  }
}
const total = await main.locator(".progress .time").nth(1).innerText().catch(() => "?");
console.log("RESULT advanced:", advanced, "time:", cur, "/", total);
await main.screenshot({ path: "tmp/screens/e2e-9-gated-playing.png" });
await browser.close().catch(() => {});
