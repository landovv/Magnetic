// Captures the main screens for a quick visual review. Run while `npm run dev` is up:
//   node scripts/screenshots.mjs
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const out = join(process.cwd(), "tmp", "screens");
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  args: ["--autoplay-policy=no-user-gesture-required", "--no-proxy-server", "--proxy-bypass-list=*"],
  proxy: { server: "direct://" },
});
const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 });

const shot = async (name) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, `${name}.png`) });
  console.log("shot", name);
};

await page.goto("http://127.0.0.1:1420", { waitUntil: "load" });
await page.waitForSelector(".hero");
await shot("01-home");

await page.locator(".hero__actions .btn--primary").click();
await page.waitForTimeout(900);
await shot("02-home-playing");

const nav = (name) => page.locator(".sidebar").getByRole("button", { name, exact: true }).click();

await nav("Коллекция");
await shot("03-collection");

await nav("Моя волна");
await shot("04-wave");

await nav("Поиск");
await page.locator(".searchbar input").fill("свет");
await shot("05-search");

await nav("Главная");
await page.waitForSelector(".card__cover");
await page.locator(".card__cover").first().click();
await shot("06-album");

await page.locator(".now__cover").click();
await shot("07-now");

await nav("Настройки");
await shot("08-settings");

await page.getByRole("tab", { name: "Светлая" }).click();
await page.waitForTimeout(400);
await shot("09-settings-light");

await nav("Главная");
await shot("10-home-light");

await nav("Настройки");
await page.getByRole("tab", { name: "Тёмная" }).click();

await browser.close();
console.log("done:", out);
