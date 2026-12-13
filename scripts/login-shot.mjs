import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const main = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];
await main.waitForSelector(".sidebar", { timeout: 20000 });

await main.getByRole("button", { name: "Настройки", exact: true }).click();
await main.waitForTimeout(500);

const loginBtn = main.getByRole("button", { name: "Войти", exact: true });
console.log("login button count:", await loginBtn.count());
await loginBtn.first().click();
console.log("clicked Войти; waiting for sign-in window…");

const popup = await context.waitForEvent("page", { timeout: 25000 }).catch(() => null);
if (!popup) {
  console.log("no sign-in window appeared");
} else {
  await popup.waitForLoadState("domcontentloaded").catch(() => {});
  await popup.waitForTimeout(4000);
  console.log("popup url:", popup.url());
  console.log("popup title:", await popup.title().catch(() => ""));
  await popup.screenshot({ path: "tmp/screens/e2e-6-login-window.png" }).catch((e) => console.log("shot err", e.message));
}

// Close it: the pending command should reject and the UI should recover.
await popup?.close().catch(() => {});
await main.waitForTimeout(1500);
const toast = await main.locator(".toast").innerText().catch(() => "");
console.log("toast after close:", JSON.stringify(toast));
await main.screenshot({ path: "tmp/screens/e2e-7-login-cancelled.png" });
await browser.close().catch(() => {});
