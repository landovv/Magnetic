import { chromium } from "playwright";

const DEBUG_URL = "http://127.0.0.1:9222";
const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

const log = (...a) => console.log("[e2e]", ...a);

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
log("page url:", page.url());

const errors = [];
page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning") errors.push(`${m.type()}: ${m.text()}`);
});
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

await page.waitForSelector(".sidebar", { timeout: 20000 });

// Go to Settings.
await page.getByRole("button", { name: "Настройки", exact: true }).click();
await page.waitForTimeout(400);

// Paste the playlist URL and import.
const input = page.locator(".input");
await input.fill(VIDEO);
await page.getByRole("button", { name: "Добавить", exact: true }).click();
log("clicked import");
await page.locator(".pl-item--yt").first().waitFor({ timeout: 30000 }).catch(() => log("no sidebar item appeared"));
await page.waitForTimeout(600);
await page.screenshot({ path: "tmp/screens/e2e-1-imported.png" });

// Open the imported playlist from the sidebar item (labelled with the title).
const ytSidebar = page.locator(".pl-item--yt").first();
const hasSidebar = (await ytSidebar.count()) > 0;
log("sidebar yt playlists:", await page.locator(".pl-item--yt").count());

if (hasSidebar) {
  await ytSidebar.click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: "tmp/screens/e2e-2-playlist.png" });

  // Play the first track by double-clicking the first row.
  const firstRow = page.locator(".rows .row").first();
  if ((await firstRow.count()) > 0) {
    log("playing first row");
    await firstRow.dblclick();
    // Give yt-dlp time to fetch the audio, then a little playback time.
    await page.waitForTimeout(25000);
    await page.screenshot({ path: "tmp/screens/e2e-3-playing.png" });

    const nowTitle = await page.locator(".now__title").innerText().catch(() => "");
    const status = await page.locator(".level__label span").last().innerText().catch(() => "");
    const time = await page.locator(".now__text + *").count().catch(() => 0);
    log("now title:", nowTitle);
    log("signal label:", status);
    const playerTime = await page.locator(".progress .time").first().innerText().catch(() => "?");
    log("player time:", playerTime);
  }
}

log("console issues:", JSON.stringify(errors.slice(0, 12)));
await browser.close().catch(() => {});
