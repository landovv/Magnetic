import { chromium } from "playwright";

const browser = await chromium.launch({
  args: ["--no-proxy-server", "--proxy-bypass-list=*"],
  proxy: { server: "direct://" },
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
const errors = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

await page.goto("http://127.0.0.1:1420", { waitUntil: "load" });
await page.waitForSelector(".sidebar");
await page.getByRole("button", { name: "Настройки", exact: true }).click();
await page.waitForTimeout(400);
await page.locator(".view").evaluate((el) => {
  el.scrollTop = el.scrollHeight;
});
await page.waitForTimeout(400);
await page.screenshot({ path: "tmp/screens/11-settings-youtube.png" });
console.log("ERRORS:", JSON.stringify(errors));
await browser.close();
