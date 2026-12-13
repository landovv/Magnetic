/** Cover thumbnails at the size each surface actually needs. Rows use a small
 *  preview so scrolling stays cheap; the deck and page headers ask the CDNs for
 *  a sharp one instead of upscaling a 200 px image. */
const YANDEX = ["https://music-avatars.music.yandex.net/", "https://avatars.yandex.net/"];

function isYandex(url: string): boolean {
  return YANDEX.some((host) => url.startsWith(host));
}

// SoundCloud отдаёт обложку в нескольких размерах, а имя файла заканчивается
// суффиксом размера (например `-large.jpg` = 100px, `-t500x500.jpg` = 500px).
// Мы сами подставляем нужный суффикс, чтобы картинка не была мыльной.
const SC_SIZE =
  /-(?:mini|tiny|small|badge|t67x67|large|t300x300|crop|t500x500|original)\.(jpe?g|png|gif|webp)/i;

function isSoundcloud(url: string): boolean {
  return url.includes("sndcdn.com");
}

function scArtwork(url: string, size: string): string {
  return url.replace(SC_SIZE, `-${size}.$1`);
}

export function smallThumb(url?: string): string | undefined {
  if (!url) return undefined;
  // Yandex avatars carry the requested size as the last path segment.
  if (isYandex(url)) return url.replace(/\/\d+x\d+$/, "/100x100");
  // YouTube stills: mqdefault (320x180) -> default (120x90).
  if (url.startsWith("https://i.ytimg.com/")) {
    return url.replace(/\/mqdefault\.jpg$/, "/default.jpg");
  }
  // SoundCloud в мелких списках: 100px достаточно даже для Retina.
  if (isSoundcloud(url)) return scArtwork(url, "large");
  // VK links are signed, so their size parameters must not be touched.
  return url;
}

export function mediumThumb(url?: string): string | undefined {
  if (!url) return undefined;
  if (isYandex(url)) return url.replace(/\/\d+x\d+$/, "/400x400");
  if (url.startsWith("https://i.ytimg.com/")) {
    return url.replace(/\/(?:mq|hq|sd|maxres)default\.jpg$/, "/hqdefault.jpg");
  }
  // SoundCloud в карточках: 500px хватает с запасом под Retina.
  if (isSoundcloud(url)) return scArtwork(url, "t500x500");
  return url;
}

export function largeThumb(url?: string): string | undefined {
  if (!url) return undefined;
  if (isYandex(url)) return url.replace(/\/\d+x\d+$/, "/700x700");
  if (url.startsWith("https://i.ytimg.com/")) {
    return url.replace(/\/(?:mq|hq|sd|maxres)default\.jpg$/, "/maxresdefault.jpg");
  }
  // На большой обложке берём исходник (максимум качества); если его нет,
  // Cover.tsx откатится на 500px.
  if (isSoundcloud(url)) return scArtwork(url, "original");
  return url;
}
