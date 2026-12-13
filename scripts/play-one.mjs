import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const main = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];
await main.waitForSelector(".sidebar", { timeout: 20000 });

const mix = main.locator(".pl-item--yt", { hasText: "полярный полюс" }).first();
await mix.click();
await main.waitForSelector(".rows .row", { timeout: 10000 });

await main.locator(".rows .row").nth(0).dblclick();
console.log("playing row 0 on a fresh app (empty cache)…");

let seconds = "0:00";
for (let i = 0; i < 60; i++) {
  await main.waitForTimeout(1200);
  seconds = await main.locator(".progress .time").nth(0).innerText().catch(() => "0:00");
  if (seconds && seconds !== "0:00") break;
}
const title = await main.locator(".now__title").innerText().catch(() => "");
console.log("started, time:", seconds, "track:", title);
await main.waitForTimeout(22000); // allow the next-track prefetch to land
await browser.close().catch(() => {});
