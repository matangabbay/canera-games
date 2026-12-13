// Shared pieces for every game: camera, body tracking, drawing helpers,
// sound, banner and HUD.

const MP_VERSION = "1.4.0";
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

const GESTURE_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";

const MIN_VISIBILITY = 0.5;
const MIN_POINTS_FOR_BODY = 4;
const POSE_STALE_MS = 500; // forget bodies if nothing was detected for this long
const MAX_BODIES = 2;

// Add ?demo to the URL to play without a camera (fake bodies, keyboard/mouse).
export const DEMO = new URLSearchParams(location.search).has("demo");

export const $ = (id) => document.getElementById(id);
export const canvas = $("stage");
export const ctx = canvas.getContext("2d");
const video = $("video");

// ---------- Layout ----------

export const view = { W: 0, H: 0 };
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  view.W = window.innerWidth;
  view.H = window.innerHeight;
  canvas.width = Math.round(view.W * dpr);
  canvas.height = Math.round(view.H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resize);
resize();

// ---------- Camera & model ----------

export const camera = { facing: localStorage.getItem("facing") || "user", stream: null };
export const mirrored = () => DEMO || camera.facing === "user";

// Where the video is drawn so it covers the screen (like object-fit: cover).
function videoRect() {
  const { W, H } = view;
  const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  const s = Math.max(W / vw, H / vh);
  const w = vw * s, h = vh * s;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

export async function startCamera() {
  if (DEMO) return;
  if (camera.stream) camera.stream.getTracks().forEach((t) => t.stop());
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("הדפדפן לא מאפשר גישה למצלמה. פתח את המשחק ב-Safari או Chrome בכתובת https.");
  }
  camera.stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: camera.facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } },
  });
  video.srcObject = camera.stream;
  await video.play();
  lastVideoTime = -1;
}

let visionLib = null;
async function vision() {
  if (!visionLib) {
    const mod = await import(`${MP_BASE}/vision_bundle.mjs`);
    const fileset = await mod.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    visionLib = { mod, fileset };
  }
  return visionLib;
}

let landmarker = null;
export async function loadModel() {
  if (DEMO || landmarker) return;
  const { mod: { PoseLandmarker }, fileset } = await vision();
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: "VIDEO",
    numPoses: MAX_BODIES,
  });
  try {
    landmarker = await PoseLandmarker.createFromOptions(fileset, options("GPU"));
  } catch (e) {
    console.warn("GPU delegate failed, falling back to CPU", e);
    landmarker = await PoseLandmarker.createFromOptions(fileset, options("CPU"));
  }
}

// ---------- Thumbs-up (hand gesture) ----------
// The gesture model needs the hand to be fairly big in the picture, and from
// 2-3 meters it is tiny. So we use the body tracking to find each wrist, cut
// out a square around the hand, enlarge it, and look for a thumbs-up there.

let gesture = null;
let gestureLoading = null;
export function loadGesture() {
  if (DEMO) return Promise.resolve();
  gestureLoading ??= (async () => {
    const { mod: { GestureRecognizer }, fileset } = await vision();
    const options = (delegate) => ({
      baseOptions: { modelAssetPath: GESTURE_URL, delegate },
      runningMode: "IMAGE",
      numHands: 1,
      minHandDetectionConfidence: 0.3,
      minHandPresenceConfidence: 0.3,
    });
    try {
      gesture = await GestureRecognizer.createFromOptions(fileset, options("GPU"));
    } catch (e) {
      console.warn("GPU delegate failed for gestures, falling back to CPU", e);
      gesture = await GestureRecognizer.createFromOptions(fileset, options("CPU"));
    }
    gesture.recognize(crop); // warm-up: the first run is slow, do it while "loading"
  })();
  return gestureLoading;
}

const CROP = 256;
const crop = document.createElement("canvas");
crop.width = crop.height = CROP;
const cropCtx = crop.getContext("2d", { willReadFrequently: false });

// True if anyone in the picture is showing a thumbs-up right now.
export function thumbsUp(now) {
  if (DEMO) return !!demo.thumbsUp?.();
  if (!gesture || video.readyState < 2) return false;
  const r = videoRect();
  const vw = video.videoWidth, vh = video.videoHeight;
  const toVideo = (x, y) => {
    let nx = (x - r.x) / r.w;
    if (mirrored()) nx = 1 - nx;
    return { x: nx * vw, y: ((y - r.y) / r.h) * vh };
  };

  for (const b of bodies(now)) {
    const t = torso(b);
    if (!t) continue;
    for (const [wi, ei] of [[15, 13], [16, 14]]) {
      const w = b[wi];
      if (!w) continue;
      const e = b[ei];
      // The hand continues past the wrist, in the elbow -> wrist direction.
      const cx = e ? w.x + (w.x - e.x) * 0.4 : w.x;
      const cy = e ? w.y + (w.y - e.y) * 0.4 : w.y;
      const c = toVideo(cx, cy);
      const side = ((t.len * 1.1) / r.w) * vw;
      cropCtx.fillStyle = "#000";
      cropCtx.fillRect(0, 0, CROP, CROP);
      cropCtx.drawImage(video, c.x - side / 2, c.y - side / 2, side, side, 0, 0, CROP, CROP);
      const top = gesture.recognize(crop).gestures?.[0]?.[0];
      if (top && top.categoryName === "Thumb_Up" && top.score > 0.5) return true;
    }
  }
  return false;
}

export function errorText(err) {
  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "אין הרשאה למצלמה. אשר גישה למצלמה בהגדרות הדפדפן ונסה שוב.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "לא נמצאה מצלמה מתאימה. נסה לבחור את המצלמה השנייה.";
  }
  if (name === "NotReadableError") {
    return "המצלמה תפוסה על ידי אפליקציה אחרת. סגור אותה ונסה שוב.";
  }
  return err?.message || "משהו השתבש בטעינת המשחק. נסה לרענן את הדף.";
}

// ---------- Body tracking ----------
// A "body" is an array of 33 MediaPipe pose landmarks in screen pixels:
// each entry is {x, y} or null when that point is not visible.

const pose = { list: [], at: -Infinity };
let lastVideoTime = -1;

// Games set this in demo mode to produce fake bodies.
export const demo = { bodies: () => [] };
if (DEMO) window.__demo = demo; // test hook

export function detect(now) {
  if (DEMO) {
    pose.list = demo.bodies();
    pose.at = now;
    return;
  }
  if (!landmarker || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;

  const result = landmarker.detectForVideo(video, now);
  const r = videoRect();
  const list = [];
  for (const lm of result.landmarks || []) {
    let seen = 0;
    const body = lm.map((p) => {
      if ((p.visibility ?? 1) < MIN_VISIBILITY) return null;
      const nx = mirrored() ? 1 - p.x : p.x;
      seen++;
      return { x: r.x + nx * r.w, y: r.y + p.y * r.h };
    });
    if (seen >= MIN_POINTS_FOR_BODY) list.push(body);
  }
  if (list.length) {
    pose.list = list;
    pose.at = now;
  }
}

export const bodies = (now) => (now - pose.at < POSE_STALE_MS ? pose.list : []);

// Time of the latest detection with bodies in it; changes once per new camera frame.
export const poseStamp = () => pose.at;

// Shoulder/hip line of a body, used to measure poses independent of distance.
export function torso(body) {
  const sh = [body[11], body[12]].filter(Boolean);
  const hp = [body[23], body[24]].filter(Boolean);
  if (!sh.length || !hp.length) return null;
  const avg = (arr, k) => arr.reduce((s, p) => s + p[k], 0) / arr.length;
  const sy = avg(sh, "y"), hy = avg(hp, "y");
  const len = hy - sy;
  if (len < 10) return null;
  return { sy, hy, len, cx: (avg(sh, "x") + avg(hp, "x")) / 2, hx: avg(hp, "x") };
}

// Fake body for demo mode. crouch: 0..1. gun: -1 (pointing left), 1 (right) or 0.
export function fakeBody(cx, { crouch = 0, gun = 0 } = {}) {
  const { H } = view;
  const h = H * 0.62 * (1 - 0.35 * crouch);
  const top = H * 0.94 - h, s = h / 6;
  const P = (x, y) => ({ x, y });
  const b = Array(33).fill(null);
  b[0] = P(cx, top);
  b[11] = P(cx - s * 0.6, top + s); b[12] = P(cx + s * 0.6, top + s);
  b[13] = P(cx - s * 0.9, top + 2 * s); b[14] = P(cx + s * 0.9, top + 2 * s);
  b[15] = P(cx - s, top + 2.8 * s); b[16] = P(cx + s, top + 2.8 * s);
  b[23] = P(cx - s * 0.4, top + 3 * s); b[24] = P(cx + s * 0.4, top + 3 * s);
  b[25] = P(cx - s * 0.45, top + 4.4 * s); b[26] = P(cx + s * 0.45, top + 4.4 * s);
  b[27] = P(cx - s * 0.5, top + 5.8 * s); b[28] = P(cx + s * 0.5, top + 5.8 * s);
  if (gun) {
    const sh = gun > 0 ? b[12] : b[11];
    b[gun > 0 ? 14 : 13] = P(sh.x + gun * s * 0.9, sh.y + s * 0.1);
    b[gun > 0 ? 16 : 15] = P(sh.x + gun * s * 1.8, sh.y + s * 0.1);
  }
  return b;
}

// ---------- Drawing ----------

export function drawCamera() {
  const { W, H } = view;
  ctx.fillStyle = DEMO ? "#1b2130" : "#0b0d12";
  ctx.fillRect(0, 0, W, H);
  if (DEMO || video.readyState < 2) return;
  const r = videoRect();
  ctx.save();
  if (mirrored()) {
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, W - r.x - r.w, r.y, r.w, r.h);
  } else {
    ctx.drawImage(video, r.x, r.y, r.w, r.h);
  }
  ctx.restore();
}

const BONES = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
];
export function drawSkeleton(body, color, width = 6) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const [a, b] of BONES) {
    if (body[a] && body[b]) { ctx.moveTo(body[a].x, body[a].y); ctx.lineTo(body[b].x, body[b].y); }
  }
  ctx.stroke();
  if (body[0]) {
    ctx.beginPath();
    ctx.arc(body[0].x, body[0].y, width * 2.2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

export function dot(p, r, fill) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(0,0,0,.6)";
  ctx.stroke();
}

// Big outlined text drawn on the canvas. size is a fraction of the short screen side.
export function bigText(text, x, y, size, color = "#fff") {
  const fs = Math.min(view.W, view.H) * size;
  ctx.font = `800 ${fs}px system-ui, -apple-system, Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = fs * 0.1;
  ctx.strokeStyle = "rgba(0,0,0,.75)";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

// Shrinking time bar along the top of the screen.
export function timeBar(frac) {
  const { W } = view;
  ctx.fillStyle = "rgba(0,0,0,.45)";
  ctx.fillRect(0, 0, W, 10);
  ctx.fillStyle = frac > 0.4 ? "#facc15" : "#ef4444";
  ctx.fillRect((W * (1 - frac)) / 2, 0, W * frac, 10);
}

// ---------- Sound ----------

let audio = null;
export function initAudio() {
  audio ??= new (window.AudioContext || window.webkitAudioContext)();
  audio.resume?.();
}

function beep(freq, ms, type = "sine", vol = 0.2) {
  if (!audio) return;
  const o = audio.createOscillator();
  const g = audio.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, audio.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + ms / 1000);
  o.connect(g).connect(audio.destination);
  o.start();
  o.stop(audio.currentTime + ms / 1000);
}

function bang() {
  if (!audio) return;
  const len = 0.35;
  const buf = audio.createBuffer(1, audio.sampleRate * len, audio.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3);
  const src = audio.createBufferSource();
  const g = audio.createGain();
  g.gain.value = 0.6;
  src.buffer = buf;
  src.connect(g).connect(audio.destination);
  src.start();
}

export const sfx = {
  tick: () => beep(660, 120, "square", 0.08),
  go: () => beep(880, 180, "square", 0.12),
  good: () => { beep(660, 120); setTimeout(() => beep(990, 200), 110); },
  bad: () => beep(160, 450, "sawtooth", 0.18),
  bang,
  win: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, 220, "triangle", 0.18), i * 130)),
};

// ---------- Banner, HUD, game-over screen ----------

const ui = {
  banner: $("banner"), hudA: $("hud-a"), hudB: $("hud-b"),
  over: $("over"), overTitle: $("over-title"), overBig: $("over-big"), overSub: $("over-sub"), hud: $("hud"),
  overExtra: $("over-extra"),
};

export function banner(text, kind = "") {
  if (ui.banner.textContent !== text) ui.banner.textContent = text;
  ui.banner.className = kind;
  ui.banner.hidden = !text;
}

export function hud(a, b) {
  ui.hudA.textContent = a;
  ui.hudB.textContent = b;
}

// extra: an optional element (e.g. a records table) shown under the text.
export function showOver(title, big, sub, extra) {
  banner("");
  ui.overTitle.textContent = title;
  ui.overBig.textContent = big;
  ui.overSub.textContent = sub || "";
  ui.overExtra.replaceChildren(...(extra ? [extra] : []));
  ui.hud.hidden = true;
  ui.over.hidden = false;
}

export const shuffle = (arr) => {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};
