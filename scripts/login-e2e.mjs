import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const main = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];
await main.waitForSelector(".sidebar", { timeout: 20000 });
await main.getByRole("button", { name: "Настройки", exact: true }).click();
await main.waitForTimeout(500);

const btn = main.locator('.panel:has(h2:text("YouTube")) button').filter({ hasText: /Войти/ }).first();
console.log("button before:", (await btn.innerText()).trim());
await btn.click();

const popup = await context.waitForEvent("page", { timeout: 25000 }).catch(() => null);
console.log("popup:", popup ? popup.url() : "none");

// Wait until the command resolves: the button stops saying "Ожидаю вход…".
let resolved = false;
for (let i = 0; i < 60; i++) {
  await main.waitForTimeout(1500);
  const label = (await btn.innerText().catch(() => "")).trim();
  const toast = await main.locator(".toast").innerText().catch(() => "");
  if (!label.includes("Ожидаю")) {
    console.log("resolved. button:", label, "| toast:", JSON.stringify(toast));
    resolved = true;
    break;
  }
  if (popup && popup.isClosed()) {
    console.log("popup closed by itself");
    break;
  }
}
if (!resolved) {
  const label = (await btn.innerText().catch(() => "")).trim();
  console.log("still pending after wait; button:", label, "| popup url:", popup && !popup.isClosed() ? popup.url() : "closed/none");
  await popup?.close().catch(() => {});
}
await main.screenshot({ path: "tmp/screens/e2e-8-login-done.png" });
await browser.close().catch(() => {});
