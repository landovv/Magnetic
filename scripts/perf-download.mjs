import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const context = browser.contexts()[0] ?? (await browser.newContext());
const page = context.pages().find((p) => p.url().includes("1420")) ?? context.pages().slice(-1)[0];
await page.waitForSelector(".sidebar", { timeout: 20000 });

// Start a real download and, while it runs, measure main-thread responsiveness
// (animation frames) and how fast the UI reacts to a click.
const res = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const id = "aqz-KE-bpKQ"; // a video that is not in the cache yet
  let frames = 0;
  let maxGap = 0;
  let last = performance.now();
  let running = true;
  const tick = () => {
    const n = performance.now();
    if (n - last > maxGap) maxGap = n - last;
    last = n;
    frames++;
    if (running) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  const t0 = performance.now();
  const p = invoke("youtube_audio", { videoId: id, cookies: null }).catch((e) => "ERR:" + String(e).slice(0, 60));
  await new Promise((r) => setTimeout(r, 500));
  const btn = [...document.querySelectorAll(".sidebar button")].find((b) => (b.textContent || "").includes("Главная"));
  const c0 = performance.now();
  if (btn) btn.click();
  const clickDt = performance.now() - c0;
  const result = await p;
  running = false;
  return {
    durationMs: Math.round(performance.now() - t0),
    animationFrames: frames,
    longestFrameGapMs: Math.round(maxGap),
    clickHandledInMs: Math.round(clickDt),
    clicked: !!btn,
    outcome: String(result).slice(0, 70),
  };
});
console.log("PERF:", JSON.stringify(res, null, 0));
await page.screenshot({ path: "tmp/screens/perf-download.png" });
await browser.close().catch(() => {});
