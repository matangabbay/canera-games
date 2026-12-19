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
const MAX_BODIES = 4; // group games (freeze, X) see up to 4 players; duel and race use the 2 biggest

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
canvas.addEventListener("pointerdown", onDown);
canvas.addEventListener("pointermove", onMove);
window.addEventListener("pointerup", onUp);
window.addEventListener("pointercancel", onUp);

// ---------- Play mode: camera or touch ----------
// Camera mode: the body is the controller. Touch mode: no camera at all, the
// games are played with a finger on the screen. Records are kept separately.

export const input = { touch: localStorage.getItem("mode") === "touch" };
export function setTouchMode(on) {
  input.touch = on;
  localStorage.setItem("mode", on ? "touch" : "camera");
}
// Storage key for a record: touch-mode records are separate.
export const recordKey = (name) => (input.touch ? `${name}-touch` : name);

// Finger on the screen (touch mode). x/y: where the main finger is (or was
// last); dx/dy: how far it moved since the game last asked (pointerDelta);
// taps: every finger that touched the screen, with its time.
// Each tap gets a number (seq): games read "the taps after number N", which
// never drops or repeats a tap (frame times and event times can disagree by
// a few milliseconds, so comparing times could do both).
export const pointer = { down: false, x: 0, y: 0, dx: 0, dy: 0, taps: [], id: null, seen: false, seq: 0 };
function onDown(e) {
  if (!input.touch) return;
  e.preventDefault();
  pointer.taps.push({ x: e.clientX, y: e.clientY, t: performance.now(), seq: ++pointer.seq });
  if (pointer.taps.length > 60) pointer.taps.splice(0, 30);
  if (pointer.id == null || !pointer.down) {
    // Keep getting this finger's moves even over the score pills or buttons.
    try { canvas.setPointerCapture(e.pointerId); } catch { /* not supported */ }
    pointer.id = e.pointerId;
    pointer.down = true;
    pointer.seen = true;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
  }
}
function onMove(e) {
  if (!input.touch || e.pointerId !== pointer.id || !pointer.down) return;
  e.preventDefault();
  pointer.dx += e.clientX - pointer.x;
  pointer.dy += e.clientY - pointer.y;
  pointer.x = e.clientX;
  pointer.y = e.clientY;
}
function onUp(e) {
  if (e.pointerId === pointer.id) { pointer.down = false; pointer.id = null; }
}
// Movement since the last call (for dragging something by the finger's motion).
export function pointerDelta() {
  const d = { x: pointer.dx, y: pointer.dy };
  pointer.dx = pointer.dy = 0;
  return d;
}
// Taps since a time.
export function tapsSince(t) {
  return pointer.taps.filter((p) => p.t > t);
}
// The number of the latest tap, and the taps after a number.
export const tapSeq = () => pointer.seq;
export function tapsAfter(seq) {
  return pointer.taps.filter((p) => p.seq > seq);
}
// Screen areas covered by the score pills and the buttons at the top (CSS px,
// grown by pad), so games can keep things to tap away from them.
export function hudRects(pad = 0) {
  const hud = document.getElementById("hud");
  if (!hud || hud.hidden) return [];
  return [...hud.querySelectorAll(".pill, .icon-btn")]
    .filter((e) => !e.hidden && e.getClientRects().length)
    .map((e) => {
      const r = e.getBoundingClientRect();
      return { x0: r.left - pad, y0: r.top - pad, x1: r.right + pad, y1: r.bottom + pad };
    });
}
// Would a circle at x, y with radius r touch the score or the buttons?
export function underHud(x, y, r = 0, pad = 12) {
  return hudRects(pad).some((q) => x + r > q.x0 && x - r < q.x1 && y + r > q.y0 && y - r < q.y1);
}
export function resetPointer() {
  Object.assign(pointer, { down: false, dx: 0, dy: 0, taps: [], id: null, seen: false });
}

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

export function stopCamera() {
  if (camera.stream) camera.stream.getTracks().forEach((t) => t.stop());
  camera.stream = null;
  video.srcObject = null;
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
    // A bit more forgiving than the defaults (0.5): keeps tracking players who
    // are far away or partly in shadow.
    minPoseDetectionConfidence: 0.4,
    minPosePresenceConfidence: 0.4,
    minTrackingConfidence: 0.4,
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

const pose = { list: [], raw: [], at: -Infinity };
let lastVideoTime = -1;

// For demo mode: games set this to produce fake bodies.
export const demo = { bodies: () => [] };

// ---------- Smoothing ----------
// The tracking "shivers" a few pixels from frame to frame even when a player
// stands still. Every point goes through a One Euro filter: strong smoothing
// while the point is still, almost none while it moves fast (so no lag on a
// real move). Each person is followed from frame to frame, so two players'
// points are never mixed up, and a point that vanishes for a moment (a hand
// in front of the body) keeps its last place for a short while.

const SMOOTH_MIN_CUTOFF = 1.4; // Hz: smoothing when still (lower = smoother)
const SMOOTH_BETA = 4;         // how fast smoothing fades as the point speeds up
const SMOOTH_D_CUTOFF = 1;     // Hz: smoothing of the speed estimate
const HOLD_MS = 160;           // keep a vanished point this long
const MATCH_DIST = 0.3;        // a person moves less than this between frames (screen heights)

let tracks = [];

const lowpass = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

function centroid(body) {
  let x = 0, y = 0, n = 0;
  for (const i of [0, 11, 12, 23, 24]) if (body[i]) { x += body[i].x; y += body[i].y; n++; }
  if (!n) for (const p of body) if (p) { x += p.x; y += p.y; n++; }
  return n ? { x: x / n, y: y / n } : { x: 0, y: 0 };
}

function smooth(list, now) {
  const H = view.H || 1;
  const centers = list.map(centroid);
  // Match each body to the nearest person from the previous frames.
  const pairs = [];
  centers.forEach((c, i) => tracks.forEach((tr, j) => {
    const d = Math.hypot(c.x - tr.c.x, c.y - tr.c.y) / H;
    if (d < MATCH_DIST) pairs.push([d, i, j]);
  }));
  pairs.sort((a, b) => a[0] - b[0]);
  const owner = list.map(() => null), used = new Set();
  for (const [, i, j] of pairs) if (owner[i] == null && !used.has(j)) { owner[i] = j; used.add(j); }

  const next = [];
  const out = list.map((body, i) => {
    const tr = owner[i] != null ? tracks[owner[i]] : { f: Array(body.length).fill(null) };
    tr.c = centers[i];
    tr.t = now;
    next.push(tr);
    return body.map((p, k) => {
      const f = tr.f[k];
      if (!p) {
        if (f && now - f.t <= HOLD_MS) return { x: f.x, y: f.y };
        tr.f[k] = null;
        return null;
      }
      if (!f || now - f.t > HOLD_MS * 2) {
        tr.f[k] = { x: p.x, y: p.y, dx: 0, dy: 0, t: now };
        return { x: p.x, y: p.y };
      }
      const dt = Math.max(0.004, (now - f.t) / 1000);
      const ad = lowpass(SMOOTH_D_CUTOFF, dt);
      f.dx += ((p.x - f.x) / dt - f.dx) * ad;
      f.dy += ((p.y - f.y) / dt - f.dy) * ad;
      const a = lowpass(SMOOTH_MIN_CUTOFF + (SMOOTH_BETA * Math.hypot(f.dx, f.dy)) / H, dt);
      f.x += (p.x - f.x) * a;
      f.y += (p.y - f.y) * a;
      f.t = now;
      return { x: f.x, y: f.y };
    });
  });
  // People not seen this frame are kept a little longer (they may come back).
  for (const tr of tracks) if (!next.includes(tr) && now - tr.t < 600) next.push(tr);
  tracks = next;
  return out;
}

export function detect(now) {
  if (DEMO) {
    pose.list = pose.raw = demo.bodies();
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
    pose.raw = list;
    pose.list = smooth(list, now);
    pose.at = now;
  }
}

export const _smooth = smooth; // for tests

// Smoothed bodies: steady points, for almost everything.
export const bodies = (now) => (now - pose.at < POSE_STALE_MS ? pose.list : []);
// Unsmoothed bodies, exactly as tracked: for precise timing (the duel).
export const rawBodies = (now) => (now - pose.at < POSE_STALE_MS ? pose.raw : []);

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

export const FONT = 'Rubik, "Heebo", system-ui, -apple-system, Arial, sans-serif';
export const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

// Soft dark edges over the camera picture: the game graphics stand out and
// the picture looks less "raw".
let vignette = null, vignetteKey = "";
function vignetteFill() {
  const { W, H } = view;
  const key = `${W}x${H}`;
  if (key !== vignetteKey) {
    vignetteKey = key;
    vignette = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.3, W / 2, H * 0.5, Math.hypot(W, H) * 0.62);
    vignette.addColorStop(0, "rgba(4, 6, 14, 0.05)");
    vignette.addColorStop(1, "rgba(4, 6, 14, 0.62)");
  }
  return vignette;
}

// Touch mode backdrop: deep blue with two slowly drifting colored glows.
function drawTouchBackdrop() {
  const { W, H } = view;
  const t = performance.now() / 1000;
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#151a36");
  bg.addColorStop(1, "#070912");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = (x, y, r, rgb) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${rgb},.28)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  };
  const R = Math.max(W, H) * 0.6;
  glow(W * (0.25 + 0.08 * Math.sin(t * 0.3)), H * (0.2 + 0.1 * Math.cos(t * 0.25)), R, "255,95,143");
  glow(W * (0.78 + 0.07 * Math.cos(t * 0.27)), H * (0.85 + 0.08 * Math.sin(t * 0.33)), R, "79,70,229");
}

export function drawCamera() {
  const { W, H } = view;
  if (input.touch) {
    drawTouchBackdrop();
  } else if (DEMO || video.readyState < 2) {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#1a2140");
    bg.addColorStop(1, "#0b0e1a");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  } else {
    ctx.fillStyle = "#05070d";
    ctx.fillRect(0, 0, W, H);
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
  ctx.fillStyle = vignetteFill();
  ctx.fillRect(0, 0, W, H);
}

const BONES = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
];
const JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

// Neon-style skeleton: a soft wide glow, a colored line and a bright core.
export function drawSkeleton(body, color, width = 6) {
  const path = new Path2D();
  for (const [a, b] of BONES) {
    if (body[a] && body[b]) { path.moveTo(body[a].x, body[a].y); path.lineTo(body[b].x, body[b].y); }
  }
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = width * 3;
  ctx.stroke(path);
  ctx.globalAlpha = 1;
  ctx.lineWidth = width;
  ctx.stroke(path);
  ctx.strokeStyle = "rgba(255,255,255,.55)";
  ctx.lineWidth = Math.max(1.5, width * 0.32);
  ctx.stroke(path);

  // Joints
  ctx.fillStyle = "#fff";
  for (const i of JOINTS) {
    const p = body[i];
    if (!p) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, width * 0.62, 0, Math.PI * 2);
    ctx.fill();
  }
  // Head: a glowing ring sized from the shoulders
  if (body[0]) {
    const sw = body[11] && body[12] ? Math.hypot(body[11].x - body[12].x, body[11].y - body[12].y) : width * 9;
    const r = Math.max(width * 2.2, sw * 0.32);
    ctx.beginPath();
    ctx.arc(body[0].x, body[0].y, r, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = width * 2.6;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = width * 0.8;
    ctx.stroke();
  }
  ctx.restore();
}

export function dot(p, r, fill) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, r * 1.9, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.globalAlpha = 0.25;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "rgba(0,0,0,.55)";
  ctx.stroke();
  ctx.restore();
}

// Big outlined text drawn on the canvas. size is a fraction of the short screen side.
export function bigText(text, x, y, size, color = "#fff") {
  const fs = Math.min(view.W, view.H) * size;
  ctx.font = `800 ${fs}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = fs * 0.14;
  ctx.strokeStyle = "rgba(4, 6, 14, .78)";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

// Shrinking time bar along the top of the screen: green, then amber, then red.
export function timeBar(frac) {
  const { W } = view;
  const f = Math.max(0, Math.min(1, frac));
  const h = 8, y = 4;
  ctx.save();
  ctx.fillStyle = "rgba(4, 6, 14, .5)";
  ctx.beginPath();
  ctx.roundRect(W * 0.04, y, W * 0.92, h, h / 2);
  ctx.fill();
  const color = f > 0.55 ? "#4ade80" : f > 0.3 ? "#facc15" : "#f87171";
  const w = W * 0.92 * f;
  if (w > 1) {
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    ctx.roundRect((W - w) / 2 - 4, y - 4, w + 8, h + 8, h);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.roundRect((W - w) / 2, y, w, h, h / 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------- Sound ----------

let audio = null;
export function initAudio() {
  audio ??= new (window.AudioContext || window.webkitAudioContext)();
  audio.resume?.();
}

function beep(freq, ms, type = "sine", vol = 0.2, at = 0) {
  if (!audio) return;
  const t = audio.currentTime + at;
  const o = audio.createOscillator();
  const g = audio.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.008); // no click at the start
  g.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000);
  o.connect(g).connect(audio.destination);
  o.start(t);
  o.stop(t + ms / 1000 + 0.02);
}

let noiseBuf = null;
// Filtered noise: whooshes, slices and explosions.
function noise(ms, { type = "bandpass", freq = 1800, to = null, q = 1, vol = 0.3 } = {}) {
  if (!audio) return;
  if (!noiseBuf) {
    noiseBuf = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = audio.currentTime, len = ms / 1000;
  const src = audio.createBufferSource();
  src.buffer = noiseBuf;
  const f = audio.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (to) f.frequency.exponentialRampToValueAtTime(to, t + len);
  const g = audio.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + len);
  src.connect(f).connect(g).connect(audio.destination);
  src.start(t);
  src.stop(t + len + 0.02);
}

function bang() {
  noise(450, { type: "lowpass", freq: 3000, to: 200, q: 0.7, vol: 0.9 });
  beep(90, 300, "sine", 0.35);
}

export const sfx = {
  tick: () => beep(740, 90, "square", 0.06),
  go: () => { beep(880, 160, "square", 0.1); beep(1320, 220, "triangle", 0.1, 0.06); },
  good: () => { beep(784, 110, "triangle", 0.16); beep(1175, 200, "triangle", 0.14, 0.09); },
  bad: () => { beep(196, 420, "sawtooth", 0.12); beep(147, 480, "square", 0.06, 0.05); },
  bang,
  slice: () => noise(160, { freq: 2600, to: 900, q: 1.4, vol: 0.35 }),
  whoosh: () => noise(300, { freq: 500, to: 2200, q: 0.8, vol: 0.18 }),
  pop: () => beep(520 + Math.random() * 200, 70, "sine", 0.12),
  win: () => [523, 659, 784, 1047].forEach((f, i) => beep(f, 260, "triangle", 0.16, i * 0.12)),
  record: () => {
    [523, 659, 784, 1047, 1319].forEach((f, i) => beep(f, 240, "triangle", 0.15, i * 0.1));
    beep(1568, 600, "sine", 0.1, 0.5);
  },
};

// ---------- Music ----------
// A synthesized dance loop (drums, bass, chords, a bouncy lead), for the
// freeze game. It is scheduled a little ahead of time on the audio clock, so
// it keeps a steady beat; stopping cuts it at once (that is the game!).

const BPM = 124;
const STEP = 60 / BPM / 4; // a 16th note, in seconds
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
// Chord progressions (MIDI notes); one is picked for each song.
const SONGS = [
  [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]], // Am F C G
  [[48, 52, 55], [55, 59, 62], [57, 60, 64], [53, 57, 60]], // C G Am F
  [[50, 53, 57], [58, 62, 65], [53, 57, 60], [48, 52, 55]], // Dm Bb F C
];
const LEAD = [0, 2, 1, 2, 0, 1, 2, 1, 0, 2, 1, 2, 2, 1, 0, 1]; // chord tone per 8th

let bus = null, musicTimer = 0, musicStep = 0, musicNext = 0, song = SONGS[0];

function tone(freq, at, dur, type, vol, dest = bus) {
  const o = audio.createOscillator();
  const g = audio.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(vol, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.001, at + dur);
  o.connect(g).connect(dest);
  o.start(at);
  o.stop(at + dur + 0.02);
}

function kick(at) {
  const o = audio.createOscillator();
  const g = audio.createGain();
  o.frequency.setValueAtTime(150, at);
  o.frequency.exponentialRampToValueAtTime(42, at + 0.16);
  g.gain.setValueAtTime(0.9, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + 0.28);
  o.connect(g).connect(bus);
  o.start(at);
  o.stop(at + 0.3);
}

function hiss(at, dur, freq, type, vol) {
  if (!noiseBuf) {
    noiseBuf = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = audio.createBufferSource();
  src.buffer = noiseBuf;
  const f = audio.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  const g = audio.createGain();
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + dur);
  src.connect(f).connect(g).connect(bus);
  src.start(at, Math.random() * 0.5);
  src.stop(at + dur + 0.02);
}

function playStep(i, t) {
  const s = i % 16;
  const chord = song[Math.floor(i / 16) % song.length];
  if (s % 4 === 0) kick(t);
  if (s === 4 || s === 12) hiss(t, 0.16, 1800, "bandpass", 0.35);  // clap
  if (s % 4 === 2) hiss(t, 0.05, 8000, "highpass", 0.16);          // open hat
  else if (s % 2 === 1) hiss(t, 0.03, 9000, "highpass", 0.06);     // closed hat
  if ([0, 3, 6, 8, 10, 11, 14].includes(s)) tone(mtof(chord[0] - 24), t, STEP * 1.6, "triangle", 0.32);
  if (s === 0 || s === 8) for (const n of chord) tone(mtof(n), t, STEP * 7, "sawtooth", 0.025);
  if (s % 2 === 0) tone(mtof(chord[LEAD[(s / 2 + Math.floor(i / 16) * 3) % 16]] + 12), t, STEP * 0.9, "square", 0.05);
}

function scheduleMusic() {
  while (musicNext < audio.currentTime + 0.15) {
    playStep(musicStep++, musicNext);
    musicNext += STEP;
  }
}

export const music = {
  get playing() { return !!bus; },
  start() {
    if (!audio || bus) return;
    song = SONGS[Math.floor(Math.random() * SONGS.length)];
    bus = audio.createGain();
    bus.gain.value = 0.8;
    bus.connect(audio.destination);
    musicStep = 0;
    musicNext = audio.currentTime + 0.05;
    scheduleMusic();
    musicTimer = setInterval(scheduleMusic, 25);
  },
  // Stop right away (with a record-scratch sound when scratch is true).
  stop(scratch = false) {
    clearInterval(musicTimer);
    if (!bus) return;
    const b = bus, t = audio.currentTime;
    bus = null;
    b.gain.cancelScheduledValues(t);
    b.gain.setValueAtTime(b.gain.value, t);
    b.gain.linearRampToValueAtTime(0, t + 0.04);
    setTimeout(() => b.disconnect(), 400);
    if (scratch) noise(260, { freq: 2400, to: 250, q: 3, vol: 0.45 });
  },
};

// ---------- Banner, HUD, game-over screen ----------

const ui = {
  banner: $("banner"), hudA: $("hud-a"), hudB: $("hud-b"),
  over: $("over"), overTitle: $("over-title"), overBig: $("over-big"), overSub: $("over-sub"), hud: $("hud"),
  overExtra: $("over-extra"),
};

export function banner(text, kind = "") {
  const b = ui.banner;
  if (b.textContent !== text || b.dataset.kind !== kind) {
    b.textContent = text;
    b.dataset.kind = kind;
    b.className = kind;
    void b.offsetWidth; // restart the pop-in animation
    b.className = `${kind} pop`;
  }
  b.hidden = !text;
}

function setPill(el, text) {
  if (el.textContent === text) return;
  el.textContent = text;
  el.classList.remove("bump");
  void el.offsetWidth;
  el.classList.add("bump");
}

export function hud(a, b) {
  setPill(ui.hudA, a);
  setPill(ui.hudB, b);
}

// The big result counts up when it starts with a number ("12 נקודות", "9.42 שנ'").
let countAnim = 0;
function countUp(el, text) {
  cancelAnimationFrame(countAnim);
  const m = /^(\d+(?:\.(\d+))?)(.*)$/s.exec(text);
  if (!m || Number(m[1]) === 0) { el.textContent = text; return; }
  const to = Number(m[1]), dec = m[2]?.length || 0, rest = m[3];
  const t0 = performance.now(), dur = 700;
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = (to * e).toFixed(dec) + rest;
    if (k < 1) countAnim = requestAnimationFrame(step);
  };
  step(t0);
}

// extra: an optional element (e.g. a records table) shown under the text.
// opts.win: a celebration (new record or a win): golden title.
// opts.share: the text for "share result" (otherwise one is made from big).
export function showOver(title, big, sub, extra, opts = {}) {
  banner("");
  ui.overTitle.textContent = title;
  countUp(ui.overBig, big);
  ui.overSub.textContent = sub || "";
  ui.overExtra.replaceChildren(...(extra ? [extra] : []));
  ui.over.classList.toggle("win", !!opts.win);
  ui.over.dataset.share = opts.share || "";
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
