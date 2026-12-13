import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const main = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];

const errors = [];
main.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
main.on("pageerror", (e) => errors.push("pageerror: " + e.message));

await main.reload();
await main.waitForSelector(".sidebar", { timeout: 20000 });
await main.waitForTimeout(2500);

await main.getByRole("button", { name: "Коллекция", exact: true }).click();
await main.waitForTimeout(700);

const liked = await main.evaluate(() => {
  const heart = document.querySelector(".row__like.is-on");
  return heart
    ? {
        color: getComputedStyle(heart).color,
        opacity: getComputedStyle(heart).opacity,
        fill: heart.querySelector("svg")?.getAttribute("fill"),
      }
    : null;
});

// Open the VK playlist to inspect ordinary rows without hovering.
await main.locator(".pl-item--vk").first().click();
await main.waitForTimeout(900);
const plain = await main.evaluate(() => {
  const hearts = [...document.querySelectorAll(".row .row__like")];
  const first = hearts[0];
  return {
    heartCount: hearts.length,
    moreButtons: document.querySelectorAll('button[aria-label="Ещё"]').length,
    firstOpacity: first ? getComputedStyle(first).opacity : null,
    rowActions: document.querySelector(".row .row__actions")?.children.length ?? null,
  };
});

console.log("liked heart:", JSON.stringify(liked));
console.log("plain rows:", JSON.stringify(plain));
console.log("console errors:", JSON.stringify(errors));
await main.screenshot({ path: "tmp/screens/23-heart-instead-dots.png" });
await browser.close().catch(() => {});