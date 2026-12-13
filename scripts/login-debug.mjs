import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const main = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];
await main.waitForSelector(".sidebar", { timeout: 20000 });
await main.getByRole("button", { name: "Настройки", exact: true }).click();
await main.waitForTimeout(600);

const buttons = await main.locator("button").evaluateAll((els) =>
  els.map((e) => (e.textContent || "").trim()).filter(Boolean),
);
console.log("BUTTONS:", JSON.stringify(buttons, null, 0));

const panelButtons = await main
  .locator('.panel:has(h2:text("YouTube")) button')
  .evaluateAll((els) => els.map((e) => (e.textContent || "").trim()));
console.log("YT PANEL BUTTONS:", JSON.stringify(panelButtons));
await browser.close().catch(() => {});
