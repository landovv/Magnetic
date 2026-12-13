import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const main = context.pages().find((p) => p.url().includes("1420")) ?? context.pages()[0];

await main.waitForTimeout(4000);
const state = await main.evaluate(() => ({
  yaItems: [...document.querySelectorAll(".pl-item--ya")].map((n) => n.textContent?.replace(/\s+/g, " ").trim()),
  yaTitles: [...document.querySelectorAll(".pl-item--ya .pl-item__title")].map((n) => n.textContent?.trim()),
  navActive: document.querySelector(".nav__item[aria-current='page'] span")?.textContent ?? null,
  toast: document.querySelector(".toast")?.textContent ?? null,
  plCountText: document.querySelector(".sb__playlists-head")?.textContent ?? null,
  bodyStart: document.body.innerText.slice(0, 220),
}));
console.log(JSON.stringify(state, null, 2));
await browser.close().catch(() => {});
