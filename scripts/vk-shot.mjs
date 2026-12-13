import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const main = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];
await main.waitForSelector(".sidebar", { timeout: 20000 });

// Confirm the new backend commands are live.
const info = await main
  .evaluate(async () => {
    try {
      return await window.__TAURI_INTERNALS__.invoke("cache_info", { limitMb: 1024 });
    } catch (e) {
      return "ERR: " + String(e);
    }
  })
  .catch((e) => "EVAL ERR: " + e.message);
console.log("cache_info:", JSON.stringify(info));

await main.getByRole("button", { name: "Настройки", exact: true }).click();
await main.waitForTimeout(500);
await main.locator(".view").evaluate((el) => {
  el.scrollTop = el.scrollHeight * 0.45;
});
await main.waitForTimeout(500);
await main.screenshot({ path: "tmp/screens/12-settings-vk.png" });
await browser.close().catch(() => {});
