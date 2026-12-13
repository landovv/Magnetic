import { readFileSync } from "node:fs";
import { join } from "node:path";

const statePath = join(process.env.APPDATA, "app.volna.desktop", "library-state.json");
const state = JSON.parse(readFileSync(statePath, "utf8"));
const s = state.settings ?? {};
const token = (s.vkToken ?? "").trim();
const ua =
  (s.vkUserAgent ?? "").trim() ||
  "VKAndroidApp/5.52-4543 (Android 4.4.2; SDK 19; armeabi-v7a; Xiaomi Redmi 4X; ru; 720x1280)";

if (!token) {
  console.log("NO TOKEN");
  process.exit(0);
}

const pl = (state.vkPlaylists ?? [])[0];
const first = pl?.tracks?.[0];

async function call(method, params) {
  const q = new URLSearchParams({ v: "5.199", access_token: token, ...params });
  const res = await fetch(`https://api.vk.com/method/${method}`, {
    headers: { "User-Agent": ua },
    method: "POST",
    body: q,
  });
  return res.json();
}

function redact(value) {
  const text = JSON.stringify(value) ?? String(value);
  return text.replaceAll(token, "«TOKEN»");
}

if (first) {
  const r = await call("audio.getById", { audios: `${first.owner_id}_${first.id}` });
  const item = r?.response?.[0];
  if (item) {
    console.log("audio.getById keys:", Object.keys(item).join(", "));
    console.log("thumb:", redact(item.thumb));
    console.log("album:", redact(item.album));
    console.log("main_artists:", redact(item.main_artists));
  } else {
    console.log("audio.getById:", redact(r));
  }
}

const list = await call("audio.get", {
  owner_id: String(pl?.owner ?? ""),
  album_id: String(pl?.id?.split("_")[1] ?? ""),
  count: "3",
});
const item0 = list?.response?.items?.[0];
if (item0) {
  console.log("audio.get item keys:", Object.keys(item0).join(", "));
  console.log("audio.get thumb:", redact(item0.thumb));
} else {
  console.log("audio.get:", redact(list));
}

const pls = await call("audio.getPlaylists", { owner_id: String(pl?.owner ?? ""), count: "5" });
const pl0 = pls?.response?.items?.[0];
if (pl0) {
  console.log("audio.getPlaylists item keys:", Object.keys(pl0).join(", "));
  console.log("audio.getPlaylists photo:", redact(pl0.photo));
  console.log("audio.getPlaylists thumb:", redact(pl0.thumb));
} else {
  console.log("audio.getPlaylists:", redact(pls));
}

const coverUrl = item0?.album?.thumb?.photo_600 ?? pl0?.photo?.photo_600;
if (coverUrl) {
  for (const referer of [null, "https://vk.com/"]) {
    try {
      const res = await fetch(coverUrl, { headers: referer ? { Referer: referer } : {} });
      const buf = await res.arrayBuffer();
      console.log(
        `img referer=${referer ? "vk.com" : "none"}:`,
        res.status,
        res.headers.get("content-type"),
        buf.byteLength,
      );
    } catch (e) {
      console.log(`img referer=${referer}: ERR ${e.message}`);
    }
  }
}
