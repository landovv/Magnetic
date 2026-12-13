import { chromium } from "playwright";

const browser = await chromium.launch({
  args: ["--no-proxy-server", "--proxy-bypass-list=*"],
  proxy: { server: "direct://" },
});
const page = await browser.newPage();
const errors = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
await page.goto("http://127.0.0.1:1420", { waitUntil: "load" });
await page.waitForSelector(".sidebar").catch(() => {});
await page.waitForTimeout(800);
const buttons = await page.locator(".sidebar button").allInnerTexts().catch(() => []);
const html = await page.locator(".sidebar .nav").first().innerHTML().catch(() => "");
console.log("BUTTONS:", JSON.stringify(buttons));
console.log("ERRORS:", JSON.stringify(errors));
console.log("HAS_SETTINGS:", html.includes("Настройки"));
await browser.close();
