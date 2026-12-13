import { chromium } from "playwright";

const DEBUG_URL = "http://127.0.0.1:9222";

const browser = await chromium.connectOverCDP(DEBUG_URL);
const context = browser.contexts()[0] ?? (await browser.newContext());
let page = context.pages().find((p) => p.url().includes("1420"));
if (!page) {
  page = await context.waitForEvent("page", { timeout: 15000 }).catch(() => null);
}
if (!page) {
  const pages = context.pages();
  page = pages[pages.length - 1];
}
console.log("[play] page:", page.url());

const errors = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

await page.waitForSelector(".sidebar", { timeout: 20000 });

// Open the non-gated Rick Astley playlist from the sidebar.
const item = page.locator(".pl-item--yt", { hasText: "Rick Astley" }).first();
console.log("[play] rick playlist count:", await page.locator(".pl-item--yt", { hasText: "Rick Astley" }).count());
await item.click();
await page.waitForSelector(".rows .row", { timeout: 10000 });

// Play the first row.
await page.locator(".rows .row").first().dblclick();
console.log("[play] started, waiting for download + playback…");

// Poll the progress time until it moves (yt-dlp download can take a while).
let advanced = false;
let lastTime = "0:00";
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(1500);
  const t = await page.locator(".progress .time").nth(1).innerText().catch(() => "?");
  const cur = await page.locator(".progress .time").nth(0).innerText().catch(() => "?");
  lastTime = cur;
  if (cur && cur !== "0:00" && cur !== "?") {
    advanced = true;
    console.log("[play] time now:", cur, "/", t);
    break;
  }
}

const title = await page.locator(".now__title").innerText().catch(() => "");
const toast = await page.locator(".toast").innerText().catch(() => "");
console.log("[play] track:", title);
console.log("[play] elapsed:", lastTime, "advanced:", advanced);
console.log("[play] toast:", toast);
console.log("[play] console errors:", JSON.stringify(errors.slice(0, 8)));

await page.screenshot({ path: "tmp/screens/e2e-4-yt-playing.png" });
await browser.close().catch(() => {});
