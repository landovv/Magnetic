import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  Camera,
  Check,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Minus,
  Square,
  User,
  X,
} from "lucide-react";
import { useProfile } from "../store/profile";
import { useSettings } from "../store/settings";
import { useToast } from "../store/toast";
import { VkIcon, YoutubeIcon, YandexIcon, SpotifyIcon, SoundCloudIcon } from "../components/icons";
import { makeAvatar } from "../lib/avatar";
import { inTauri, vkLogin, yandexLogin, youtubeLogin, spotifyLogin, soundcloudLogin } from "../lib/tauri";
import { syncYandexPlaylists } from "../lib/yandex";
import { syncYoutubePlaylists } from "../lib/youtube";
import { syncVkPlaylists } from "../lib/vk";
import { syncSpotifyPlaylists } from "../lib/spotify";
import { syncSoundcloudPlaylists } from "../lib/soundcloud";
import {
  claimUsername,
  getMyProfile,
  lookupProfileByEmail,
  normalizeUsername,
  socialReady,
  SocialError,
  usernameStatus,
  type ProfilePreview,
  type PublicProfile,
  type UsernameStatus,
} from "../lib/api";
import {
  AuthError,
  authMessage,
  beginRegistration,
  emailLinkConfirmed,
  finishLinkedAccount,
  resendConfirmation,
  signIn,
} from "../lib/auth";
import { peekAuthIntent, takeAuthIntent } from "../lib/authIntent";
import { isOwner } from "../lib/owner";
import { peekSession } from "../lib/supabase";
import { hexToRgb } from "../lib/theme";
import logo from "../assets/logo-solid.png";

type NameState = UsernameStatus | "idle" | "checking" | "short";
type Mode = "signup" | "signin" | "link";
type Phase = "identity" | "credentials" | "verify" | "import";
type ImportSource = "ya" | "yt" | "vk" | "sp" | "sc";
type Tone = "error" | "quiet" | "ok";
type Notice = { text: string; tone: Tone; action?: { label: string; run: () => void } };
type Verify = { flow: "signup" | "link"; email: string };
type FinishedProfile = {
  name: string;
  username: string;
  hue: number;
  avatar: string;
  bio: string;
};

/** Where the freshly registered user can pull their playlists from. */
const IMPORT_SOURCES: {
  id: ImportSource;
  name: string;
  note: string;
  Icon: typeof YandexIcon;
}[] = [
  { id: "ya", name: "Яндекс Музыка", note: "Плейлисты и «Моя волна»", Icon: YandexIcon },
  { id: "yt", name: "YouTube", note: "Плейлисты и подписки", Icon: YoutubeIcon },
  { id: "vk", name: "VK", note: "Аудиозаписи и плейлисты", Icon: VkIcon },
  { id: "sp", name: "Spotify", note: "Плейлисты (метаданные)", Icon: SpotifyIcon },
  { id: "sc", name: "SoundCloud", note: "Плейлисты и лайки", Icon: SoundCloudIcon },
];

const STATE_TEXT: Record<Exclude<NameState, "short">, string> = {
  idle: "",
  checking: "проверяю",
  ok: "свободен",
  taken: "занят",
  reserved: "зарезервирован",
  invalid: "a–z, 0–9, _",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function randomHue() {
  return Math.floor(Math.random() * 360);
}

function wait(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}

/** Both the setting and the OS preference ask for a still screen. */
function prefersStill() {
  return (
    document.documentElement.dataset.motion === "reduced" ||
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

function passwordInfo(value: string): { score: 0 | 1 | 2 | 3; label: string; tone: Tone | "wait" } {
  if (!value) return { score: 0, label: "", tone: "quiet" };
  if (value.length < 8) return { score: 1, label: "мало символов", tone: "error" };
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((rule) =>
    rule.test(value),
  ).length;
  if (value.length >= 12 && variety >= 3) {
    return { score: 3, label: "надёжный", tone: "ok" };
  }
  if (variety >= 2) return { score: 2, label: "хороший", tone: "wait" };
  return { score: 1, label: "простой", tone: "wait" };
}

function finishedFrom(remote: PublicProfile): FinishedProfile {
  return {
    name: remote.displayName || remote.username,
    username: remote.username,
    hue: remote.hue,
    avatar: remote.avatarUrl ?? "",
    bio: remote.bio,
  };
}

/** The blocks light up in the app's accent colour (#e0a24c by default). */
function accentRgb(): [number, number, number] {
  const [r, g, b] = hexToRgb(getComputedStyle(document.documentElement).getPropertyValue("--accent"));
  return [r / 255, g / 255, b / 255];
}

/** A quad that spans the canvas; its uv runs 0..1 across the whole view. */
const QUAD_VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

/** The flowing field behind trae.ai's hero: value-noise fbm pushed through two
    layers of warp and mapped between the two brand colours. It only ever feeds
    the pixel pass below, so it is drawn into an off-screen texture. */
const FLUID_FRAG = `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform vec2 uResolution;
uniform float uSpeed;
uniform float uDensity;
uniform float uStrength;
uniform float uFrequency;
uniform vec3 uColor1;
uniform vec3 uColor2;

vec2 hash(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}

float noise(vec2 p) {
  const float K1 = 0.366025404;
  const float K2 = 0.211324865;
  vec2 i = floor(p + (p.x + p.y) * K1);
  vec2 a = p - i + (i.x + i.y) * K2;
  vec2 o = (a.x > a.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec2 b = a - o + K2;
  vec2 c = a - 1.0 + 2.0 * K2;
  vec3 h = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
  vec3 n = h * h * h * h * vec3(dot(a, hash(i + 0.0)), dot(b, hash(i + o)), dot(c, hash(i + 1.0)));
  return dot(n, vec3(70.0));
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  float frequency = 1.0;
  for (int i = 0; i < 3; i++) {
    value += amplitude * noise(p * frequency);
    frequency *= 2.0;
    amplitude *= 0.5;
  }
  return value * 0.5 + 0.5;
}

void main() {
  vec2 st = vUv;
  float t = uTime * uSpeed;
  vec2 q = vec2(
    fbm(st * uDensity + vec2(0.0, 0.2 * t)),
    fbm(st * uDensity + vec2(1.2, -0.3 * t))
  );
  float n = fbm(st * uDensity + q * uFrequency);
  gl_FragColor = vec4(mix(uColor1, uColor2, n), 1.0);
}
`;

/** trae.ai's PixelationEffect: snaps the fluid to a grid of square blocks that
    each drift with the flow, then lights them green or white once the field
    under them crosses a threshold — the "cubes" surfacing out of the black. */
const PIXEL_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D inputTexture;
uniform vec2 resolution;
uniform float pixelSize;
uniform float pixelGap;
uniform float threshold;
uniform float greenRatio;
uniform float colorNoise;
uniform vec3 bgColor;
uniform vec3 greenColor;
uniform float uTime;
uniform vec2 uMouse;
uniform float uMouseRadius;
uniform float uMouseStrength;
uniform vec3 uColor1;
uniform vec3 uColor2;

float random(vec2 st) {
  return fract(sin(dot(st.xy, vec2(12.9898, 78.233))) * 43758.5453123);
}

vec2 hash(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}

float noise(vec2 p) {
  const float K1 = 0.366025404;
  const float K2 = 0.211324865;
  vec2 i = floor(p + (p.x + p.y) * K1);
  vec2 a = p - i + (i.x + i.y) * K2;
  vec2 o = (a.x > a.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec2 b = a - o + K2;
  vec2 c = a - 1.0 + 2.0 * K2;
  vec3 h = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
  vec3 n = h * h * h * h * vec3(dot(a, hash(i + 0.0)), dot(b, hash(i + o)), dot(c, hash(i + 1.0)));
  return dot(n, vec3(70.0));
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  float frequency = 1.0;
  for (int i = 0; i < 3; i++) {
    value += amplitude * noise(p * frequency);
    frequency *= 2.0;
    amplitude *= 0.5;
  }
  return value * 0.5 + 0.5;
}

vec2 computeFluidFlow(vec2 uv, float time, float speed, float density, float frequency) {
  vec2 q = vec2(
    fbm(uv * density + vec2(0.0, 0.2 * time * speed)),
    fbm(uv * density + vec2(1.2, -0.3 * time * speed))
  );
  vec2 flowVector = vec2(q.x * 0.3, q.y * 0.7) * 2.0;
  flowVector.x *= 0.5;
  flowVector.y *= 1.5;
  return flowVector;
}

void main() {
  float time = uTime;
  float speed = 0.15;
  float density = 1.5;
  float frequency = 2.5;

  vec2 pixelCoord = vUv * resolution;
  float totalSize = pixelSize + pixelGap;
  vec2 blockId = floor(pixelCoord / totalSize);
  vec2 blockCenterUV = (blockId * totalSize + vec2(pixelSize * 0.5)) / resolution;

  // Whole block shares one flow vector, so the grid drifts as a sheet.
  vec2 flow = computeFluidFlow(blockCenterUV, time, speed, density, frequency) * 35.0;
  vec2 blockPos = blockId * totalSize;
  vec2 posInBlock = pixelCoord - blockPos;

  // The gap between blocks stays background, which draws the seams.
  if (posInBlock.x > pixelSize || posInBlock.y > pixelSize) {
    gl_FragColor = vec4(bgColor, 1.0);
    return;
  }

  vec2 sampleUv = (blockPos - flow + vec2(pixelSize * 0.5)) / resolution;
  vec4 color = texture2D(inputTexture, sampleUv);
  float brightness = (color.r + color.g + color.b) / 3.0;
  float rand = random(blockId);
  float dynamicThreshold = threshold - 0.08 * rand;
  float dist = distance(blockCenterUV, uMouse);
  float mouseFactor = (1.0 - smoothstep(0.0, uMouseRadius, dist)) * uMouseStrength;

  if (brightness > dynamicThreshold) {
    if (rand < greenRatio) {
      vec3 green = greenColor;
      if (mouseFactor > 0.0) green = mix(green, uColor2, mouseFactor);
      gl_FragColor = vec4(green, 1.0);
    } else if (mouseFactor > 0.0) {
      gl_FragColor = vec4(mix(vec3(1.0), uColor1, mouseFactor), 1.0);
    } else {
      gl_FragColor = vec4(1.0);
    }
  } else {
    gl_FragColor = vec4(bgColor, 1.0);
  }
}
`;

/** The room behind the panel: trae.ai's flowing fluid field, quantised into a
    drifting grid of square blocks that surface as small green and white cubes
    out of the black. Two WebGL passes (field into a texture, then the pixel
    grid to screen) keep it cheap, and it holds one still frame when motion is
    reduced. Falls back to nothing if the machine has no WebGL. */
function CubeField() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    if (!gl) return;

    // Read the accent once, so every lit block matches the app's colour.
    const accent = accentRgb();
    // trae drives block density off a fixed-luminance field. Luminance-match the
    // accent so swapping the hue keeps the same density instead of flooding the
    // screen with lit blocks.
    const accentLum = (accent[0] + accent[1] + accent[2]) / 3;
    const fieldK = accentLum > 0.001 ? 0.562 / accentLum : 1;
    const fieldColor: [number, number, number] = [
      Math.min(1, accent[0] * fieldK),
      Math.min(1, accent[1] * fieldK),
      Math.min(1, accent[2] * fieldK),
    ];

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };

    const build = (fragment: string) => {
      const vs = compile(gl.VERTEX_SHADER, QUAD_VERT);
      const fs = compile(gl.FRAGMENT_SHADER, fragment);
      const program = vs && fs ? gl.createProgram() : null;
      if (!vs || !fs || !program) return null;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.bindAttribLocation(program, 0, "aPos");
      gl.linkProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return null;
      }
      return program;
    };

    const fluid = build(FLUID_FRAG);
    const pixel = build(PIXEL_FRAG);
    if (!fluid || !pixel) return;

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // The fluid pass lands here; the pixel pass reads it back as a texture.
    const fieldTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, fieldTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const field = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, field);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fieldTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    const locate = (program: WebGLProgram, names: string[]) => {
      const map: Record<string, WebGLUniformLocation | null> = {};
      for (const name of names) map[name] = gl.getUniformLocation(program, name);
      return map;
    };
    const fluidLoc = locate(fluid, [
      "uTime",
      "uResolution",
      "uSpeed",
      "uDensity",
      "uStrength",
      "uFrequency",
      "uColor1",
      "uColor2",
    ]);
    const pixelLoc = locate(pixel, [
      "inputTexture",
      "resolution",
      "pixelSize",
      "pixelGap",
      "threshold",
      "greenRatio",
      "colorNoise",
      "bgColor",
      "greenColor",
      "uTime",
      "uMouse",
      "uMouseRadius",
      "uMouseStrength",
      "uColor1",
      "uColor2",
    ]);

    // trae's canvas runs below native DPR so the block grid stays chunky.
    const dpr = Math.max(0.8, Math.min(window.devicePixelRatio || 1, 1.2));
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      gl.bindTexture(gl.TEXTURE_2D, fieldTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        canvas.width,
        canvas.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
    };
    resize();

    // The pointer nudges nearby blocks toward the other colour.
    const mouse = { x: 0.5, y: 0.5 };
    const target = { x: 0.5, y: 0.5 };
    const onMove = (event: globalThis.MouseEvent) => {
      target.x = event.clientX / window.innerWidth;
      target.y = 1 - event.clientY / window.innerHeight;
    };
    window.addEventListener("mousemove", onMove);

    const draw = (time: number) => {
      const width = canvas.width;
      const height = canvas.height;

      gl.bindFramebuffer(gl.FRAMEBUFFER, field);
      gl.viewport(0, 0, width, height);
      gl.useProgram(fluid);
      gl.uniform1f(fluidLoc.uTime, time);
      gl.uniform2f(fluidLoc.uResolution, width, height);
      gl.uniform1f(fluidLoc.uSpeed, 0.18);
      gl.uniform1f(fluidLoc.uDensity, 0.5);
      gl.uniform1f(fluidLoc.uStrength, 1.8);
      gl.uniform1f(fluidLoc.uFrequency, 4);
      gl.uniform3f(fluidLoc.uColor1, ...fieldColor);
      gl.uniform3f(fluidLoc.uColor2, 1, 1, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.useProgram(pixel);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fieldTex);
      gl.uniform1i(pixelLoc.inputTexture, 0);
      gl.uniform2f(pixelLoc.resolution, width, height);
      gl.uniform1f(pixelLoc.pixelSize, 5);
      gl.uniform1f(pixelLoc.pixelGap, 2);
      gl.uniform1f(pixelLoc.threshold, 0.87);
      gl.uniform1f(pixelLoc.greenRatio, 0.49);
      gl.uniform1f(pixelLoc.colorNoise, 0.5);
      gl.uniform3f(pixelLoc.bgColor, 0, 0, 0);
      gl.uniform3f(pixelLoc.greenColor, ...accent);
      gl.uniform1f(pixelLoc.uTime, time);
      gl.uniform2f(pixelLoc.uMouse, mouse.x, mouse.y);
      gl.uniform1f(pixelLoc.uMouseRadius, 0.3);
      gl.uniform1f(pixelLoc.uMouseStrength, 1.3);
      gl.uniform3f(pixelLoc.uColor1, ...accent);
      gl.uniform3f(pixelLoc.uColor2, 1, 1, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    const still = prefersStill();
    let raf = 0;
    let last = 0;
    let clock = 0;
    const frame = (now: number) => {
      if (!last) last = now;
      clock += Math.min((now - last) / 1000, 0.1);
      last = now;
      mouse.x += (target.x - mouse.x) * 0.08;
      mouse.y += (target.y - mouse.y) * 0.08;
      draw(clock);
      raf = requestAnimationFrame(frame);
    };

    if (still) draw(2.2);
    else raf = requestAnimationFrame(frame);

    const observer = new ResizeObserver(() => {
      resize();
      if (still) draw(2.2);
    });
    observer.observe(canvas);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("mousemove", onMove);
      gl.deleteBuffer(quad);
      gl.deleteTexture(fieldTex);
      gl.deleteFramebuffer(field);
      gl.deleteProgram(fluid);
      gl.deleteProgram(pixel);
    };
  }, []);

  return (
    <div className="onboard__grid" aria-hidden>
      <canvas ref={canvasRef} className="onboard__grid-canvas" />
    </div>
  );
}

export function OnboardingView() {
  const showToast = useToast((s) => s.show);
  const settings = useSettings();
  const initialProfile = useProfile.getState();
  const [initialMode] = useState<Mode>(() => peekAuthIntent() ?? "signup");
  const [mode, setMode] = useState<Mode>(initialMode);
  const [phase, setPhase] = useState<Phase>(() => {
    if (initialMode === "signin") return "credentials";
    if (initialMode === "link" && normalizeUsername(initialProfile.username ?? "").length >= 3) {
      return "credentials";
    }
    return "identity";
  });
  const [name, setName] = useState(initialProfile.name);
  const [username, setUsername] = useState(() =>
    normalizeUsername(initialProfile.username ?? ""),
  );
  const [ownUsername] = useState(() => normalizeUsername(initialProfile.username ?? ""));
  const [avatar, setAvatar] = useState(initialProfile.avatar ?? "");
  const [hue] = useState(() => {
    const current = initialProfile.hue;
    return current && current !== 210 ? current : randomHue();
  });
  const [email, setEmail] = useState("");
  const [lookup, setLookup] = useState<{ email: string; profile: ProfilePreview | null } | null>(
    null,
  );
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [nameState, setNameState] = useState<NameState>("idle");
  const [signedIn, setSignedIn] = useState(false);
  const [verify, setVerify] = useState<Verify | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [resendBusy, setResendBusy] = useState(false);
  const [message, setMessage] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [pending, setPending] = useState<FinishedProfile | null>(null);
  const [importBusy, setImportBusy] = useState<ImportSource | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const avatarInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const win = inTauri ? getCurrentWindow() : null;
  const displayName = name.replace(/\s+/g, " ").trim();

  useEffect(() => {
    if (!win) return;
    win.isMaximized().then(setMaximized).catch(() => {});
    const unlisten = win.onResized(() => {
      win.isMaximized().then(setMaximized).catch(() => {});
    });
    return () => {
      unlisten.then((f) => f()).catch(() => {});
    };
  }, [win]);

  useEffect(() => {
    // The initializer only peeks, so a double render cannot swallow the mode.
    takeAuthIntent();
  }, []);

  useEffect(() => {
    // Sign-in greeting: once the email looks real, ask the server (debounced)
    // for the profile behind it, so the header can show the avatar and name.
    if (!socialReady || mode !== "signin" || signedIn) return;
    const clean = email.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      lookupProfileByEmail(clean)
        .then((profile) => {
          if (alive) setLookup({ email: clean, profile });
        })
        .catch(() => {
          if (alive) setLookup({ email: clean, profile: null });
        });
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [mode, email, signedIn]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  // A permanent session can already exist without a local profile row — for
  // example after signing in elsewhere, or when the startup restore was
  // offline. In that case only the profile part is left.
  useEffect(() => {
    if (mode === "signin") return;
    let alive = true;
    void peekSession()
      .then((session) => {
        if (alive && session?.user && !session.user.is_anonymous) setSignedIn(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [mode]);

  useEffect(() => {
    const raw = username.trim();
    const value = normalizeUsername(username);
    if (raw.length === 0) {
      setNameState("idle");
      return;
    }
    if (value.length < 3) {
      setNameState("short");
      return;
    }
    if (ownUsername.length >= 3 && value === ownUsername) {
      setNameState("ok");
      return;
    }
    if (!socialReady) {
      setNameState("idle");
      return;
    }
    setNameState("checking");
    let alive = true;
    const timer = window.setTimeout(() => {
      void usernameStatus(value)
        .then((status) => {
          if (alive) setNameState(status);
        })
        .catch(() => {
          if (alive) setNameState("idle");
        });
    }, 320);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [username, ownUsername]);

  // Land the caret in the right field when a step appears.
  useEffect(() => {
    if (done) return;
    const id = window.setTimeout(() => {
      if (phase === "credentials") emailInput.current?.focus();
      else if (phase === "identity") nameInput.current?.focus();
    }, 220);
    return () => window.clearTimeout(id);
  }, [phase, done]);

  const clearMessage = () => {
    setMessage((current) => (current ? null : current));
  };

  const pickAvatar = () => avatarInput.current?.click();

  const onAvatarPicked = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
      showToast("Выберите картинку в PNG, JPEG, WebP или GIF");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      showToast("Фото слишком большое — до 20 МБ");
      return;
    }
    setAvatarBusy(true);
    try {
      setAvatar(await makeAvatar(file));
    } catch {
      showToast("Не удалось обработать это изображение");
    } finally {
      setAvatarBusy(false);
    }
  };

  const settle = async (final: FinishedProfile) => {
    setDone(true);
    setMessage(null);
    if (!prefersStill()) {
      await wait(320);
      setLeaving(true);
      await wait(250);
    }
    // One update: the app switches from onboarding to the main shell as soon
    // as `onboarded` flips, so the profile must already be complete here.
    useProfile.setState({ ...final, onboarded: true });
  };

  /** Claims the name and writes the profile. Throws on a server refusal. */
  const commitProfile = async (): Promise<void> => {
    const nextName = name.replace(/\s+/g, " ").trim().slice(0, 32);
    const nextUsername = normalizeUsername(username);
    let claimed = nextUsername;
    if (socialReady && nextUsername.length >= 3) {
      const claim = await claimUsername(nextUsername, {
        displayName: nextName,
        hue,
        avatarUrl: avatar || null,
        bio: "",
      });
      claimed = claim.username;
    }
    const final: FinishedProfile = {
      name: nextName,
      username: claimed,
      hue,
      avatar: avatar || "",
      bio: "",
    };
    // New accounts get one last step: pick where to pull playlists from.
    // The header still shows the freshly made profile, so it reads as part of
    // registration. Sign-in with an existing profile never reaches this path
    // with `mode === "signin"`, so it lands straight in the player.
    if (mode !== "signin") {
      setPending(final);
      setPhase("import");
      return;
    }
    await settle(final);
  };

  /** Leaves the import step for the player, whether or not a service was picked. */
  const finishOnboarding = async () => {
    if (!pending) return;
    await settle(pending);
  };

  /** Connects one service and pulls its playlists, mirroring the cabinet. */
  const importFrom = async (source: ImportSource) => {
    if (importBusy || busy) return;
    if (!inTauri) {
      showToast("Импорт работает в приложении, а не в браузере");
      return;
    }
    setImportBusy(source);
    try {
      if (source === "ya") {
        const path = await yandexLogin();
        settings.set({ yaCookies: path, yaSynced: false });
        await syncYandexPlaylists(path).catch(() => undefined);
      } else if (source === "yt") {
        const path = await youtubeLogin();
        settings.set({ ytCookies: path, ytSynced: false });
        await syncYoutubePlaylists(path).catch(() => undefined);
      } else if (source === "vk") {
        const token = await vkLogin();
        settings.set({ vkToken: token, vkSynced: false });
        await syncVkPlaylists(token, settings.vkUserAgent || undefined).catch(() => undefined);
      } else if (source === "sp") {
        const token = await spotifyLogin();
        settings.set({ spotifyToken: token, spotifySynced: false });
        await syncSpotifyPlaylists(token).catch(() => undefined);
      } else {
        const token = await soundcloudLogin();
        settings.set({ soundcloudToken: token, soundcloudSynced: false });
        await syncSoundcloudPlaylists(token).catch(() => undefined);
      }
      showToast("Сервис подключён — плейлисты подхватим");
      setImportBusy(null);
      await finishOnboarding();
    } catch (error) {
      const text = typeof error === "string" ? error.trim() : "";
      showToast(text && /[А-Яа-яЁё]/.test(text) ? text : "Не удалось подключить сервис");
      setImportBusy(null);
    }
  };

  const profileFailure = (error: unknown, accountReady: boolean) => {
    const code = error instanceof SocialError ? error.code : undefined;
    if (code === "23505") {
      if (accountReady) {
        setSignedIn(true);
        setPhase("identity");
        setMessage({ text: "Аккаунт создан, но этот юзернейм только что заняли. Выберите другой.", tone: "error" });
      } else {
        setMessage({ text: "Этот юзернейм уже занят.", tone: "error" });
      }
      return;
    }
    if (code === "22023") {
      setMessage({ text: "Проверьте юзернейм: 3–24 символа, a–z, 0–9, _", tone: "error" });
      return;
    }
    if (code === "P0001") {
      setMessage({ text: "Это имя зарезервировано. Выберите другое.", tone: "error" });
      return;
    }
    if (code === "28000") {
      setSignedIn(false);
      setMode("signin");
      setPhase("credentials");
      setMessage({ text: "Сессия входа истекла. Войдите ещё раз.", tone: "error" });
      return;
    }
    const text = error instanceof Error ? error.message : "";
    const network = /failed to fetch|network|load failed|fetch failed/i.test(text);
    if (accountReady) {
      setPhase("identity");
      setMessage({
        text: network
          ? "Аккаунт создан, но профиль не сохранился. Проверьте связь и попробуйте ещё раз."
          : "Аккаунт создан, но профиль не сохранился. Попробуйте ещё раз.",
        tone: "error",
      });
      return;
    }
    setMessage({
      text: network ? "Нет связи с сервером. Проверьте интернет и попробуйте снова." : text || "Не удалось сохранить профиль",
      tone: "error",
    });
  };

  const runProfileSave = async (accountReady: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      await commitProfile();
    } catch (error) {
      profileFailure(error, accountReady);
    } finally {
      setBusy(false);
    }
  };

  const submitIdentity = async () => {
    if (busy || done) return;
    const nextName = name.replace(/\s+/g, " ").trim().slice(0, 32);
    const nextUsername = normalizeUsername(username);

    if (!nextName) {
      setMessage({ text: "Введите имя", tone: "error" });
      return;
    }
    if (socialReady && nextUsername.length < 3) {
      setMessage({ text: "Придумайте юзернейм — по нему вас найдут.", tone: "error" });
      return;
    }
    if (nextUsername.length > 0 && nextUsername.length < 3) {
      setMessage({ text: "Юзернейм слишком короткий", tone: "error" });
      return;
    }
    if (socialReady && nextUsername.length >= 3 && nameState !== "ok" && nameState !== "idle") {
      setMessage({
        text:
          nameState === "taken"
            ? "Этот юзернейм уже занят"
            : nameState === "reserved"
              ? "Это имя зарезервировано"
              : nameState === "checking"
                ? "Секунду — проверяю юзернейм."
                : "Проверьте юзернейм",
        tone: "error",
      });
      return;
    }

    if (!socialReady) {
      // No Supabase project in this build: the original local-only profile
      // remains a first-class path, with no password step at all.
      setBusy(true);
      setMessage(null);
      try {
        await commitProfile();
      } catch (error) {
        profileFailure(error, false);
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    setMessage(null);
    try {
      const session = await peekSession().catch(() => null);
      if (session?.user && !session.user.is_anonymous) {
        setSignedIn(true);
        await commitProfile();
        return;
      }
      setBusy(false);
      setPhase("credentials");
    } catch (error) {
      profileFailure(error, true);
    } finally {
      setBusy(false);
    }
  };

  const submitCredentials = async () => {
    if (busy || done) return;
    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password;

    if (!EMAIL_RE.test(cleanEmail)) {
      setEmailTouched(true);
      setMessage({ text: "Проверьте адрес почты.", tone: "error" });
      return;
    }

    if (mode === "signin") {
      if (!cleanPassword) {
        setMessage({ text: "Введите пароль", tone: "error" });
        return;
      }
      setBusy(true);
      setMessage(null);
      try {
        const user = await signIn(cleanEmail, cleanPassword);
        let remote: PublicProfile | null;
        try {
          remote = await getMyProfile();
        } catch {
          // The password was accepted, so the session is live; only the
          // profile read failed. Retrying the sign-in is safe.
          setMessage({
            text: "Вход выполнен, но профиль не загрузился. Проверьте связь и войдите снова.",
            tone: "error",
          });
          return;
        }
        if (remote) {
          await settle(finishedFrom(remote));
          return;
        }
        setSignedIn(true);
        const metaName =
          typeof user.user_metadata?.display_name === "string"
            ? user.user_metadata.display_name
            : "";
        if (!name.trim() && metaName) setName(metaName.slice(0, 32));
        setMode("signup");
        setPhase("identity");
        setMessage({ text: "Вход выполнен. Осталось заполнить профиль.", tone: "ok" });
      } catch (error) {
        if (error instanceof AuthError && error.reason === "email_unconfirmed") {
          setVerify({ flow: "signup", email: cleanEmail });
          setCooldown(0);
          setPhase("verify");
          setMessage({
            text: "Почта ещё не подтверждена. Откройте письмо или отправьте его ещё раз.",
            tone: "quiet",
          });
          return;
        }
        setMessage({ text: authMessage(error), tone: "error" });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (signedIn) {
      await runProfileSave(true);
      return;
    }

    if (cleanPassword.length < 8) {
      setMessage({ text: "Пароль — минимум 8 символов.", tone: "error" });
      return;
    }

    setBusy(true);
    setMessage(null);
    try {
      const outcome = await beginRegistration(cleanEmail, cleanPassword, displayName);
      if (outcome.kind === "verify") {
        setVerify({ flow: outcome.flow, email: outcome.email });
        setCooldown(60);
        setPhase("verify");
        return;
      }
      setSignedIn(true);
      try {
        await commitProfile();
      } catch (profileError) {
        profileFailure(profileError, true);
      }
    } catch (error) {
      const emailTaken = error instanceof AuthError && error.reason === "email_taken";
      setMessage({
        text: authMessage(error),
        tone: "error",
        action: emailTaken
          ? {
              label: "войти",
              run: () => {
                setMessage(null);
                setVerify(null);
                setPassword("");
                setMode("signin");
                setPhase("credentials");
              },
            }
          : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const checkVerification = async () => {
    if (busy || done || !verify) return;
    setBusy(true);
    setMessage(null);
    try {
      if (verify.flow === "signup") {
        await signIn(verify.email, password);
      } else {
        const confirmed = await emailLinkConfirmed(verify.email);
        if (!confirmed) {
          setMessage({
            text: "Почта ещё не подтверждена. Иногда ссылке нужно несколько секунд.",
            tone: "quiet",
          });
          return;
        }
        await finishLinkedAccount(password);
      }
      setSignedIn(true);
      setVerify(null);
      setCooldown(0);
      try {
        await commitProfile();
      } catch (profileError) {
        profileFailure(profileError, true);
      }
    } catch (error) {
      if (error instanceof AuthError && error.reason === "email_unconfirmed") {
        setMessage({
          text: "Почта ещё не подтверждена. Откройте ссылку из письма и попробуйте снова.",
          tone: "quiet",
        });
        return;
      }
      setMessage({ text: authMessage(error), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const sendAgain = async () => {
    if (!verify || cooldown > 0 || resendBusy || busy) return;
    setResendBusy(true);
    setMessage(null);
    try {
      await resendConfirmation(verify.flow, verify.email);
      setCooldown(60);
      setMessage({ text: "Письмо отправлено ещё раз.", tone: "ok" });
    } catch (error) {
      setMessage({ text: authMessage(error), tone: "error" });
    } finally {
      setResendBusy(false);
    }
  };

  const switchMode = (next: "signup" | "signin") => {
    if (busy || done) return;
    setMessage(null);
    setVerify(null);
    setCooldown(0);
    setPassword("");
    setReveal(false);
    setSignedIn(false);
    setMode(next);
    setPhase(next === "signin" ? "credentials" : "identity");
  };

  const backToIdentity = () => {
    if (busy || done) return;
    setMessage(null);
    setPhase("identity");
  };

  const changeEmail = () => {
    if (busy || done) return;
    setVerify(null);
    setCooldown(0);
    setMessage(null);
    setPhase("credentials");
  };

  const onForm = (event: FormEvent) => {
    event.preventDefault();
    // The import step is driven by its own buttons, never the form's Enter.
    if (phase === "import") return;
    if (!canSubmit) return;
    if (phase === "verify") void checkVerification();
    else if (phase === "identity") void submitIdentity();
    else void submitCredentials();
  };

  const startDrag = (event: MouseEvent<HTMLElement>) => {
    if (!win) return;
    if ((event.target as HTMLElement).closest("button, input, a")) return;
    void win.startDragging().catch(() => {});
  };

  const magnet = (event: PointerEvent<HTMLButtonElement>) => {
    if (prefersStill() || event.currentTarget.disabled) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    event.currentTarget.style.setProperty("--pull-x", `${(x * 4).toFixed(2)}px`);
    event.currentTarget.style.setProperty("--pull-y", `${(y * 3).toFixed(2)}px`);
  };

  const releaseMagnet = (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.style.removeProperty("--pull-x");
    event.currentTarget.style.removeProperty("--pull-y");
  };

  const handle = normalizeUsername(username);
  const handleOk = handle.length === 0 || handle.length >= 3;
  const emailOk = EMAIL_RE.test(email.trim());
  const strength = passwordInfo(password);
  const identityReady =
    !busy &&
    !done &&
    name.trim().length > 0 &&
    handleOk &&
    (!socialReady
      ? true
      : handle.length >= 3 && (nameState === "ok" || nameState === "idle"));
  const credentialsReady =
    !busy &&
    !done &&
    (signedIn
      ? true
      : mode === "signin"
        ? emailOk && password.length > 0
        : emailOk && password.length >= 8);
  const canSubmit =
    phase === "verify"
      ? !busy && !done
      : phase === "identity"
        ? identityReady
        : credentialsReady;

  const shortfall = Math.max(0, 3 - handle.length);
  const statusText =
    nameState === "short"
      ? shortfall === 1
        ? "ещё 1 символ"
        : `ещё ${shortfall} символа`
      : STATE_TEXT[nameState];
  const statusTone =
    nameState === "ok"
      ? "ok"
      : nameState === "taken" || nameState === "reserved" || nameState === "invalid"
        ? "bad"
        : "quiet";
  const statusVisible = nameState !== "idle" && (nameState !== "short" || handle.length > 0);

  const showModes = !signedIn && phase !== "verify" && phase !== "import" && mode !== "link";
  const showSteps = !signedIn && mode === "signup" && phase !== "verify" && phase !== "import";
  /* Sign-in keeps a single full bar so the panel holds the same height as the
     two-step registration track and never jumps on the switch. */
  const showSigninStep = !signedIn && mode === "signin";
  const atSecondStep = phase !== "identity";

  const title =
    phase === "verify"
      ? "Проверьте почту"
      : phase === "import"
        ? pending?.name || displayName || "Готово"
        : mode === "signin"
          ? "Вход"
          : mode === "link"
            ? "Привяжите почту"
            : phase === "identity"
              ? displayName || "Профиль"
              : "Создать аккаунт";

  const copy =
    phase === "verify"
      ? `Ссылка отправлена на ${verify?.email ?? email}. Она откроется в браузере — подтвердите адрес и вернитесь сюда.`
      : phase === "import"
        ? "Откуда перенести плейлисты и подписки? Это займёт пару секунд — или пропустите и сделайте это позже в настройках."
        : mode === "signin"
          ? "Введите почту и пароль — библиотека и профиль будут на месте."
          : signedIn
            ? "Аккаунт готов. Придумайте имя и юзернейм для профиля."
            : phase === "identity"
              ? "Как к вам обращаться? Имя и юзернейм увидят в вашем профиле."
              : mode === "link"
                ? "Привяжите почту, чтобы входить с любого устройства. Пароль хранится только на сервере."
                : "";

  const defaultNote =
    phase === "verify"
      ? "Письмо иногда попадает в «Спам»."
      : !socialReady
        ? "Профиль сохранится только на этом устройстве."
        : "";

  const submitLabel = done
    ? "Готово"
    : busy
      ? phase === "identity"
        ? "Проверяем…"
        : phase === "verify"
          ? "Проверяем…"
          : mode === "signin"
            ? "Входим…"
            : mode === "link"
              ? "Привязываем…"
              : "Создаём аккаунт…"
      : phase === "verify"
        ? "Проверить подтверждение"
        : phase === "identity"
          ? !socialReady
            ? "Создать профиль"
            : signedIn
              ? "Сохранить профиль"
              : "Продолжить"
          : mode === "signin"
            ? "Войти"
            : signedIn
              ? "Сохранить профиль"
              : mode === "link"
                ? "Привязать почту"
                : "Создать аккаунт";

  // The header mirrors the profile step everywhere: an avatar, a name and a
  // @handle. On sign-in those come from the looked-up account once the email
  // resolves; until then a placeholder name and @username stand in, so the
  // panel reads the same as the registration tab.
  const cleanEmail = email.trim().toLowerCase();
  const preview = lookup && lookup.email === cleanEmail ? lookup.profile : null;
  const signinPlaceholder = mode === "signin" && !signedIn && phase !== "verify";
  const showPreview = signinPlaceholder && preview !== null;
  const headerName = showPreview
    ? preview.displayName || preview.username
    : signinPlaceholder
      ? "Профиль"
      : title;
  const headerHandle =
    phase === "identity"
      ? handle || "username"
      : phase === "import"
        ? pending?.username || ""
        : signinPlaceholder
          ? preview?.username || "username"
          : "";
  // Sign-in shows the looked-up account's photo (or nothing) — never the
  // profile photo drafted on the registration tab.
  const headerAvatar = showPreview
    ? preview.avatarUrl ?? ""
    : mode === "signin"
      ? ""
      : phase === "import"
        ? pending?.avatar || ""
        : avatar;
  const headerOwner = showPreview && isOwner(preview.username);
  // The identity block settles in only when a looked-up account actually lands,
  // never merely because the register/sign-in tab changed — the view key also
  // guards against an email that persists across that switch.
  const accountSig = showPreview ? preview.username : "";
  const accountView = `${mode}-${phase}`;
  const [revealAccount, setRevealAccount] = useState(false);
  const accountTrack = useRef({ sig: accountSig, view: accountView });
  useEffect(() => {
    const prev = accountTrack.current;
    if (prev.view !== accountView) {
      setRevealAccount(false);
    } else if (accountSig && accountSig !== prev.sig) {
      setRevealAccount(true);
    }
    accountTrack.current = { sig: accountSig, view: accountView };
  }, [accountSig, accountView]);

  return (
    <div
      className={`onboard${done ? " is-done" : ""}${leaving ? " is-leaving" : ""}`}
      aria-busy={busy}
    >
      <div className="onboard__ambient" aria-hidden>
        <span className="onboard__lamp onboard__lamp--a" />
        <span className="onboard__lamp onboard__lamp--b" />
        <span className="onboard__lamp onboard__lamp--c" />
        <span className="onboard__lamp onboard__lamp--d" />
      </div>
      <CubeField />

      <header className="onboard__bar" data-tauri-drag-region onMouseDown={startDrag}>
        <div className="onboard__brand">
          <img className="onboard__logo" src={logo} alt="" draggable={false} />
          <span className="onboard__wordmark">Magnetic</span>
        </div>
        <div className="winctl onboard__winctl">
          <button aria-label="Свернуть" onClick={() => void win?.minimize().catch(() => {})}>
            <Minus size={15} />
          </button>
          <button
            aria-label={maximized ? "Восстановить" : "Развернуть"}
            onClick={() => void win?.toggleMaximize().catch(() => {})}
          >
            {maximized ? <Copy size={13} /> : <Square size={13} />}
          </button>
          <button
            className="is-close"
            aria-label="Закрыть"
            onClick={() => void win?.close().catch(() => {})}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <div className="onboard__body">
        <div className="onboard__col">
          <form className="onboard__form" onSubmit={onForm}>
            <div className="onboard__swap">
              {showSteps || showSigninStep ? (
                <div
                  className="onboard__steps"
                  key="steps"
                  data-count={showSteps ? 2 : 1}
                  aria-hidden
                >
                  <i className="is-on" />
                  <i className={showSteps && atSecondStep ? "is-on" : undefined} />
                </div>
              ) : null}

              <div className="onboard__swap-in" key={`head-${mode}-${phase}`}>
                <div
                  className={`onboard__ident${revealAccount ? " is-reveal" : ""}`}
                  onAnimationEnd={(event) => {
                    if (event.animationName === "onboardReveal") setRevealAccount(false);
                  }}
                >
                  {phase === "identity" ? (
                    <button
                      type="button"
                      className="onboard__portrait"
                      onClick={pickAvatar}
                      disabled={avatarBusy || busy || done}
                      aria-label={avatar ? "Заменить фото профиля" : "Добавить фото профиля"}
                      title={avatar ? "Заменить фото" : "Добавить фото"}
                    >
                      <span
                        className={`onboard__avatar${avatar ? " has-photo" : ""}${
                          avatarBusy ? " is-busy" : ""
                        }`}
                      >
                        {avatar ? (
                          <img src={avatar} alt="" />
                        ) : (
                          <User className="onboard__monogram" aria-hidden />
                        )}
                        <span className="onboard__avatar-overlay" aria-hidden>
                          {avatarBusy ? (
                            <Loader2 size={22} className="spin" />
                          ) : (
                            <Camera size={22} />
                          )}
                        </span>
                      </span>
                    </button>
                  ) : (
                    <span className="onboard__portrait is-static" aria-hidden>
                      <span className={`onboard__avatar${headerAvatar ? " has-photo" : ""}`}>
                        {phase === "verify" ? (
                          <Mail size={22} />
                        ) : headerAvatar ? (
                          <img src={headerAvatar} alt="" />
                        ) : (
                          <User className="onboard__monogram" aria-hidden />
                        )}
                      </span>
                    </span>
                  )}

                  <div className="onboard__who">
                    <h1 className="onboard__title">
                      {headerName}
                      {headerOwner ? (
                        <Crown
                          className="onboard__crown"
                          size={22}
                          fill="currentColor"
                          strokeWidth={0}
                          aria-hidden
                        />
                      ) : null}
                    </h1>
                    {phase === "identity" || phase === "import" || mode === "signin" ? (
                      <span className="onboard__handle">
                        {headerHandle ? `@${headerHandle}` : ""}
                      </span>
                    ) : null}
                  </div>
                </div>

                {copy ? <p className="onboard__text">{copy}</p> : null}
              </div>

              {showModes ? (
                <div
                  className="onboard__modes"
                  key="modes"
                  data-mode={mode}
                  role="tablist"
                  aria-label="Режим"
                >
                  <span className="onboard__modes-glide" aria-hidden />
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "signup"}
                    className={`onboard__mode${mode === "signup" ? " is-on" : ""}`}
                    onClick={() => switchMode("signup")}
                    disabled={busy || done}
                  >
                    Регистрация
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "signin"}
                    className={`onboard__mode${mode === "signin" ? " is-on" : ""}`}
                    onClick={() => switchMode("signin")}
                    disabled={busy || done}
                  >
                    Вход
                  </button>
                </div>
              ) : null}

              <div className="onboard__swap-in" key={`body-${mode}-${phase}`}>
                {phase === "identity" ? (
                  <div className="onboard__fields">
                    <label className="onboard__field">
                      <span className="onboard__control">
                        <User size={16} className="onboard__control-icon" aria-hidden />
                        <input
                          ref={nameInput}
                          className="onboard__input"
                          placeholder="Как вас называть"
                          aria-label="Имя"
                          value={name}
                          maxLength={32}
                          onChange={(e) => {
                            setName(e.target.value);
                            clearMessage();
                          }}
                          spellCheck={false}
                          autoComplete="off"
                          disabled={busy || done}
                        />
                      </span>
                    </label>

                    <label className="onboard__field">
                      <span
                        className={`onboard__control${
                          nameState === "taken" || nameState === "reserved" ? " is-bad" : ""
                        }`}
                      >
                        <AtSign size={16} className="onboard__control-icon" aria-hidden />
                        <input
                          className="onboard__input"
                          placeholder="username"
                          aria-label="Юзернейм"
                          value={username}
                          maxLength={24}
                          onChange={(e) => {
                            setUsername(normalizeUsername(e.target.value).slice(0, 24));
                            clearMessage();
                          }}
                          spellCheck={false}
                          autoCapitalize="off"
                          autoCorrect="off"
                          autoComplete="off"
                          disabled={busy || done}
                        />
                        <span
                          className={`onboard__hint onboard__hint--${statusTone}${
                            statusVisible ? " is-visible" : ""
                          }`}
                          aria-live="polite"
                        >
                          {statusVisible ? (
                            <span className="onboard__hint-in" key={nameState}>
                              {nameState === "checking" ? (
                                <Loader2 size={11} className="spin" aria-hidden />
                              ) : statusTone === "ok" ? (
                                <Check size={12} aria-hidden />
                              ) : statusTone === "bad" ? (
                                <X size={12} aria-hidden />
                              ) : null}
                              {statusText}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </label>
                  </div>
                ) : phase === "verify" ? (
                  <div className="onboard__verify">
                    <div className="onboard__mailbox">
                      <span className="onboard__mailbox-dot" aria-hidden />
                      {verify?.email ?? email}
                    </div>
                    <button
                      type="button"
                      className="onboard__resend"
                      onClick={() => void sendAgain()}
                      disabled={cooldown > 0 || resendBusy || busy}
                    >
                      {resendBusy ? <Loader2 size={13} className="spin" aria-hidden /> : null}
                      {cooldown > 0
                        ? `Отправить ещё раз через ${cooldown} с`
                        : "Отправить письмо ещё раз"}
                    </button>
                  </div>
                ) : phase === "import" ? (
                  <div className="onboard__import">
                    <div className="onboard__sources">
                      {IMPORT_SOURCES.map(({ id, name: sourceName, note, Icon }) => (
                        <button
                          key={id}
                          type="button"
                          className="onboard__source"
                          onClick={() => void importFrom(id)}
                          disabled={importBusy !== null || busy || done}
                        >
                          <span className="onboard__source-badge">
                            <Icon size={24} aria-hidden />
                          </span>
                          <span className="onboard__source-text">
                            <span className="onboard__source-name">{sourceName}</span>
                            <span className="onboard__source-note">{note}</span>
                          </span>
                          {importBusy === id ? (
                            <Loader2 size={17} className="spin" aria-hidden />
                          ) : (
                            <ArrowRight size={16} className="onboard__source-go" aria-hidden />
                          )}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="onboard__skip"
                      onClick={() => void finishOnboarding()}
                      disabled={importBusy !== null || busy || done}
                    >
                      Пропустить
                    </button>
                  </div>
                ) : (
                  <div className="onboard__fields">
                    <label className="onboard__field">
                      <span
                        className={`onboard__control${
                          emailTouched && email.length > 0 && !emailOk ? " is-bad" : ""
                        }`}
                      >
                        <Mail size={16} className="onboard__control-icon" aria-hidden />
                        <input
                          ref={emailInput}
                          className="onboard__input"
                          type="email"
                          placeholder="you@example.com"
                          aria-label="Почта"
                          value={email}
                          maxLength={254}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            clearMessage();
                          }}
                          onBlur={() => setEmailTouched(true)}
                          autoComplete="email"
                          inputMode="email"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          aria-invalid={emailTouched && email.length > 0 && !emailOk}
                          disabled={busy || done}
                        />
                        {emailTouched && email.length > 0 && !emailOk ? (
                          <span
                            className="onboard__hint onboard__hint--bad"
                            aria-live="polite"
                          >
                            <span className="onboard__hint-in">
                              <X size={12} aria-hidden />
                              проверьте
                            </span>
                          </span>
                        ) : null}
                      </span>
                    </label>

                    <div className="onboard__field">
                      <span className="onboard__control">
                        <Lock size={16} className="onboard__control-icon" aria-hidden />
                        <input
                          className="onboard__input"
                          type={reveal ? "text" : "password"}
                          placeholder={mode === "signin" ? "Пароль" : "Минимум 8 символов"}
                          aria-label="Пароль"
                          value={password}
                          maxLength={72}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            clearMessage();
                          }}
                          autoComplete={mode === "signin" ? "current-password" : "new-password"}
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          disabled={busy || done}
                        />
                        <button
                          type="button"
                          className="onboard__peek"
                          onClick={() => setReveal((value) => !value)}
                          aria-label={reveal ? "Скрыть пароль" : "Показать пароль"}
                          aria-pressed={reveal}
                        >
                          {reveal ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </span>
                      {mode !== "signin" && password.length > 0 ? (
                        <span
                          className={`onboard__strength onboard__strength--${strength.tone}`}
                          aria-hidden
                        >
                          <span className="onboard__strength-bars">
                            {[1, 2, 3].map((level) => (
                              <i
                                key={level}
                                className={strength.score >= level ? "is-on" : undefined}
                              />
                            ))}
                          </span>
                          <em>{strength.label}</em>
                        </span>
                      ) : null}
                    </div>
                  </div>
                )}

                {phase === "import" ? null : (
                <>
                <button
                  type="submit"
                  className={`btn btn--primary onboard__submit${done ? " is-done" : ""}${
                    busy && !done ? " is-busy" : ""
                  }`}
                  disabled={done ? true : !canSubmit}
                  onPointerMove={magnet}
                  onPointerLeave={releaseMagnet}
                >
                  {busy || done ? (
                    done ? (
                      <Check size={18} className="onboard__check" aria-hidden />
                    ) : (
                      <Loader2 size={17} className="spin" aria-hidden />
                    )
                  ) : null}
                  <span>{submitLabel}</span>
                  {!busy && !done ? <ArrowRight size={17} aria-hidden /> : null}
                </button>

                <p
                  className={`onboard__footnote${message ? ` is-${message.tone}` : ""}`}
                  role={message?.tone === "error" ? "alert" : undefined}
                  aria-live="polite"
                >
                  {message ? (
                    <>
                      {message.text}
                      {message.action ? (
                        <button
                          type="button"
                          className="onboard__inline-action"
                          onClick={message.action.run}
                        >
                          {message.action.label}
                        </button>
                      ) : null}
                    </>
                  ) : (
                    defaultNote
                  )}
                </p>

                {phase !== "identity" && !signedIn && mode !== "signin" && socialReady ? (
                  <div className="onboard__links">
                    <button
                      type="button"
                      className="onboard__link"
                      onClick={phase === "verify" ? changeEmail : backToIdentity}
                      disabled={busy || done}
                    >
                      <ArrowLeft size={14} aria-hidden />
                      {phase === "verify" ? "Изменить почту" : "Назад к профилю"}
                    </button>
                  </div>
                ) : null}
                </>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>

      <input
        ref={avatarInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
        hidden
        onChange={onAvatarPicked}
      />
    </div>
  );
}
