import { chromium } from "playwright";

const browser = await chromium.launch({
  args: ["--no-proxy-server", "--proxy-bypass-list=*"],
  proxy: { server: "direct://" },
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
await page.goto("http://127.0.0.1:1420", { waitUntil: "load" });
await page.waitForSelector(".hero__wave canvas", { timeout: 15000 });
await page.waitForTimeout(700);

// dark
await page.locator(".hero__wave").screenshot({ path: "tmp/screens/hero-dark.png" });

// switch to light
await page.getByRole("button", { name: "Настройки", exact: true }).click();
await page.getByRole("tab", { name: "Светлая" }).click();
await page.waitForTimeout(500);
await page.getByRole("button", { name: "Главная", exact: true }).click();
await page.waitForTimeout(500);
await page.locator(".hero__wave").screenshot({ path: "tmp/screens/hero-light.png" });

await browser.close();
console.log("done");
