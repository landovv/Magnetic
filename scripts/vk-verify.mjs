import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const main = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];
await main.waitForSelector(".sidebar", { timeout: 20000 });

await main.getByRole("button", { name: "Коллекция", exact: true }).click();
await main.waitForTimeout(800);
await main.screenshot({ path: "tmp/screens/13-collection-vk.png" });

await main.locator(".pl-item--vk").first().click();
await main.waitForTimeout(1200);

const report = await main.evaluate(() => {
  const imgs = [...document.querySelectorAll("img.cover-img")];
  const loaded = imgs.filter((i) => i.complete && i.naturalWidth > 0);
  const head = document.querySelector(".pagehead__cover img.cover-img");
  return {
    title: document.querySelector(".pagehead__title")?.textContent ?? null,
    total: imgs.length,
    loaded: loaded.length,
    rowCovers: imgs.filter((i) => i.closest(".row")).length,
    pageCoverLoaded: head ? head.complete && head.naturalWidth > 0 : false,
  };
});
console.log("playlist:", JSON.stringify(report));
await main.screenshot({ path: "tmp/screens/14-vk-covers.png" });
await browser.close().catch(() => {});
