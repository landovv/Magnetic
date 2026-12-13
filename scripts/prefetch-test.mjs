import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const main = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];
await main.waitForSelector(".sidebar", { timeout: 20000 });

const mix = main.locator(".pl-item--yt", { hasText: "полярный полюс" }).first();
await mix.click();
await main.waitForSelector(".rows .row", { timeout: 10000 });

// Play a row far down the list, almost certainly not cached yet.
const row = main.locator(".rows .row").nth(200);
await row.dblclick();
console.log("playing an uncached row…");

let sawBuffering = false;
let started = false;
let seconds = "0:00";
for (let i = 0; i < 60; i++) {
  await main.waitForTimeout(1200);
  const meta = await main.locator(".now__artist").innerText().catch(() => "");
  if (meta.includes("загрузка")) sawBuffering = true;
  seconds = await main.locator(".progress .time").nth(0).innerText().catch(() => "0:00");
  if (seconds && seconds !== "0:00") {
    started = true;
    break;
  }
}
const title = await main.locator(".now__title").innerText().catch(() => "");
console.log("RESULT started:", started, "time:", seconds, "sawBuffering:", sawBuffering, "track:", title);
// Give the next-track prefetch time to land.
await main.waitForTimeout(25000);
await browser.close().catch(() => {});
