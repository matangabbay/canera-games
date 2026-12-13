// "צא מהאיקס" – a camera-based movement game.
// The phone camera sees the player; MediaPipe Pose finds their body; red X
// columns appear and the player must get their whole body out of them
// before the countdown ends.
//
// Add ?demo to the URL to play without a camera (arrow keys / drag to move).

const MP_VERSION = "1.4.0";
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

const DEMO = new URLSearchParams(location.search).has("demo");

// Pose landmarks we check: nose, shoulders, elbows, wrists, hips, knees, ankles.
const BODY_POINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const MIN_VISIBILITY = 0.5;
const MIN_POINTS_FOR_BODY = 4;   // how many points must be seen to count as "in frame"
const POSE_STALE_MS = 500;       // forget the pose if no detection for this long
const CALIBRATE_MS = 1500;       // body must be seen this long before the first round
const RESULT_MS = 1400;          // pause after each round
const START_LIVES = 3;

const $ = (id) => document.getElementById(id);
const canvas = $("stage");
const ctx = canvas.getContext("2d");
const video = $("video");

const ui = {
  hud: $("hud"), score: $("score"), lives: $("lives"), banner: $("banner"),
  menu: $("menu"), over: $("over"), start: $("btn-start"), again: $("btn-again"),
  toMenu: $("btn-menu"), flip: $("btn-flip"), exit: $("btn-exit"),
  error: $("error"), bestLine: $("best-line"), finalScore: $("final-score"),
  finalBest: $("final-best"),
};

let landmarker = null;
let stream = null;
let facing = localStorage.getItem("facing") || "user";
let audio = null;
let wakeLock = null;

// Latest detected body points in screen (CSS pixel) coordinates.
let bodyPoints = [];
let bodySeenAt = -Infinity;
let lastVideoTime = -1;

const game = {
  state: "menu", // menu | loading | calibrate | play | result | over
  score: 0,
  lives: START_LIVES,
  round: 0,
  cols: 4,
  xCols: new Set(),
  roundStart: 0,
  roundDur: 5000,
  lastTick: 0,
  calibrateSince: null,
  resultUntil: 0,
  resultGood: false,
  best: Number(localStorage.getItem("best")) || 0,
};

// ---------- Layout ----------

let W = 0, H = 0;
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resize);
resize();

const mirrored = () => DEMO || facing === "user";

// Where the video is drawn so it covers the screen (like object-fit: cover).
function videoRect() {
  const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  const s = Math.max(W / vw, H / vh);
  const w = vw * s, h = vh * s;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

// ---------- Camera & model ----------

async function startCamera() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("הדפדפן לא מאפשר גישה למצלמה. פתח את המשחק ב-Safari או Chrome בכתובת https.");
  }
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.srcObject = stream;
  await video.play();
  lastVideoTime = -1;
}

async function loadModel() {
  if (landmarker) return;
  const { FilesetResolver, PoseLandmarker } = await import(`${MP_BASE}/vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: "VIDEO",
    numPoses: 1,
  });
  try {
    landmarker = await PoseLandmarker.createFromOptions(fileset, options("GPU"));
  } catch (e) {
    console.warn("GPU delegate failed, falling back to CPU", e);
    landmarker = await PoseLandmarker.createFromOptions(fileset, options("CPU"));
  }
}

function cameraErrorText(err) {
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

// ---------- Body detection ----------

function detect(now) {
  if (DEMO) {
    bodyPoints = demoBody();
    bodySeenAt = now;
    return;
  }
  if (!landmarker || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;

  const result = landmarker.detectForVideo(video, now);
  const lm = result.landmarks?.[0];
  if (!lm) return;

  const r = videoRect();
  const pts = [];
  for (const i of BODY_POINTS) {
    const p = lm[i];
    if (!p || (p.visibility ?? 1) < MIN_VISIBILITY) continue;
    const nx = mirrored() ? 1 - p.x : p.x;
    const x = r.x + nx * r.w;
    const y = r.y + p.y * r.h;
    if (x < 0 || x > W || y < 0 || y > H) continue; // outside what the screen shows
    pts.push({ x, y });
  }
  if (pts.length >= MIN_POINTS_FOR_BODY) {
    bodyPoints = pts;
    bodySeenAt = now;
  }
}

const bodyVisible = (now) => now - bodySeenAt < POSE_STALE_MS && bodyPoints.length >= MIN_POINTS_FOR_BODY;
const colOf = (x) => Math.min(game.cols - 1, Math.max(0, Math.floor((x / W) * game.cols)));
const pointsInX = () => bodyPoints.filter((p) => game.xCols.has(colOf(p.x)));

function bodyCenterCol() {
  const avg = bodyPoints.reduce((s, p) => s + p.x, 0) / bodyPoints.length;
  return colOf(avg);
}

// ---------- Demo mode (no camera) ----------

const demo = { x: 0.5, keys: new Set() };
function demoBody() {
  if (demo.keys.has("ArrowLeft")) demo.x = Math.max(0.05, demo.x - 0.012);
  if (demo.keys.has("ArrowRight")) demo.x = Math.min(0.95, demo.x + 0.012);
  const cx = demo.x * W, top = H * 0.25, h = H * 0.6, s = h / 6;
  return [
    { x: cx, y: top },                                         // head
    { x: cx - s * 0.6, y: top + s }, { x: cx + s * 0.6, y: top + s },       // shoulders
    { x: cx - s * 0.9, y: top + s * 2 }, { x: cx + s * 0.9, y: top + s * 2 }, // elbows
    { x: cx - s, y: top + s * 2.8 }, { x: cx + s, y: top + s * 2.8 },     // wrists
    { x: cx - s * 0.4, y: top + s * 3 }, { x: cx + s * 0.4, y: top + s * 3 }, // hips
    { x: cx - s * 0.45, y: top + s * 4.4 }, { x: cx + s * 0.45, y: top + s * 4.4 },
    { x: cx - s * 0.5, y: top + s * 5.8 }, { x: cx + s * 0.5, y: top + s * 5.8 },
  ];
}
if (DEMO) {
  window.addEventListener("keydown", (e) => demo.keys.add(e.key));
  window.addEventListener("keyup", (e) => demo.keys.delete(e.key));
  canvas.addEventListener("pointermove", (e) => { if (e.buttons || e.pointerType === "mouse") demo.x = e.clientX / W; });
}

// ---------- Sound ----------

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
const sfx = {
  tick: () => beep(660, 120, "square", 0.08),
  go: () => beep(880, 180, "square", 0.12),
  good: () => { beep(660, 120); setTimeout(() => beep(990, 200), 110); },
  bad: () => beep(160, 450, "sawtooth", 0.18),
};

// ---------- Game flow ----------

function showBanner(text, kind = "") {
  ui.banner.textContent = text;
  ui.banner.className = kind;
  ui.banner.hidden = !text;
}

function updateHud() {
  ui.score.textContent = `⭐ ${game.score}`;
  ui.lives.textContent = "❤️".repeat(Math.max(0, game.lives)) || "—";
}

function resetGame() {
  game.score = 0;
  game.lives = START_LIVES;
  game.round = 0;
  game.xCols = new Set();
  game.calibrateSince = null;
  game.state = "calibrate";
  updateHud();
}

function startRound(now) {
  game.round++;
  game.cols = W >= H ? 4 : 3;
  const maxX = game.cols - 1;
  const want = game.round <= 2 ? 1 : game.round <= 6 ? Math.min(2, maxX) : maxX;

  // Always put an X where the player is standing, so they have to move.
  const xs = new Set();
  if (bodyVisible(now)) xs.add(bodyCenterCol());
  const others = [...Array(game.cols).keys()].filter((c) => !xs.has(c)).sort(() => Math.random() - 0.5);
  while (xs.size < want) xs.add(others.pop());

  game.xCols = xs;
  game.roundDur = Math.max(2200, 5000 - (game.round - 1) * 150);
  game.roundStart = now;
  game.lastTick = Math.ceil(game.roundDur / 1000);
  game.state = "play";
  showBanner("");
  sfx.go();
}

function endRound(now) {
  let msg;
  if (!bodyVisible(now)) {
    game.resultGood = false;
    msg = "לא רואים אותך! 👀";
  } else if (pointsInX().length > 0) {
    game.resultGood = false;
    msg = "נתפסת באיקס! ❌";
  } else {
    game.resultGood = true;
    msg = ["יופי! ✅", "מעולה! 🔥", "בדיוק בזמן! ⚡"][Math.floor(Math.random() * 3)];
  }
  if (game.resultGood) { game.score++; sfx.good(); }
  else { game.lives--; sfx.bad(); }
  updateHud();
  showBanner(msg, game.resultGood ? "good" : "bad");
  game.state = "result";
  game.resultUntil = now + RESULT_MS;
}

function gameOver() {
  game.state = "over";
  showBanner("");
  if (game.score > game.best) {
    game.best = game.score;
    localStorage.setItem("best", String(game.best));
  }
  ui.finalScore.textContent = game.score;
  ui.finalBest.textContent = `השיא שלך: ${game.best}`;
  ui.hud.hidden = true;
  ui.over.hidden = false;
}

function update(now) {
  switch (game.state) {
    case "calibrate": {
      if (bodyVisible(now)) {
        game.calibrateSince ??= now;
        const left = Math.ceil((CALIBRATE_MS - (now - game.calibrateSince)) / 1000);
        showBanner(`רואים אותך! מתחילים… ${Math.max(left, 1)}`);
        if (now - game.calibrateSince >= CALIBRATE_MS) startRound(now);
      } else {
        game.calibrateSince = null;
        showBanner("עמוד כך שכל הגוף ייראה במסך");
      }
      break;
    }
    case "play": {
      const left = game.roundDur - (now - game.roundStart);
      const sec = Math.ceil(left / 1000);
      if (sec < game.lastTick && sec > 0) { game.lastTick = sec; sfx.tick(); }
      if (left <= 0) endRound(now);
      break;
    }
    case "result":
      if (now >= game.resultUntil) {
        if (game.lives <= 0) gameOver();
        else startRound(now);
      }
      break;
  }
}

// ---------- Drawing ----------

function drawCamera() {
  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, W, H);
  if (DEMO) {
    ctx.fillStyle = "#1b2130";
    ctx.fillRect(0, 0, W, H);
    return;
  }
  if (video.readyState < 2) return;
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

function drawZones(now) {
  if (game.state !== "play" && game.state !== "result") return;
  const cw = W / game.cols;
  const caught = new Set(pointsInX().map((p) => colOf(p.x)));
  const pulse = 0.5 + 0.5 * Math.sin(now / 90);

  for (let c = 0; c < game.cols; c++) {
    const x = c * cw;
    if (game.xCols.has(c)) {
      const hot = caught.has(c);
      ctx.fillStyle = `rgba(239, 68, 68, ${hot ? 0.38 + 0.2 * pulse : 0.3})`;
      ctx.fillRect(x, 0, cw, H);
      // Big X
      const size = Math.min(cw, H) * 0.55;
      const cx = x + cw / 2, cy = H / 2;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = Math.max(10, size * 0.12);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cx - size / 2, cy - size / 2); ctx.lineTo(cx + size / 2, cy + size / 2);
      ctx.moveTo(cx + size / 2, cy - size / 2); ctx.lineTo(cx - size / 2, cy + size / 2);
      ctx.stroke();
    } else {
      ctx.strokeStyle = "rgba(74, 222, 128, 0.55)";
      ctx.lineWidth = 4;
      ctx.strokeRect(x + 4, 4, cw - 8, H - 8);
    }
  }
}

function drawBody(now) {
  if (!bodyVisible(now)) return;
  const inX = game.state === "play" || game.state === "result";
  for (const p of bodyPoints) {
    const bad = inX && game.xCols.has(colOf(p.x));
    ctx.beginPath();
    ctx.arc(p.x, p.y, bad ? 11 : 8, 0, Math.PI * 2);
    ctx.fillStyle = bad ? "#ef4444" : "#ffffff";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0,0,0,.6)";
    ctx.stroke();
  }
}

function drawCountdown(now) {
  if (game.state !== "play") return;
  const left = Math.max(0, game.roundDur - (now - game.roundStart));
  const frac = left / game.roundDur;

  // Shrinking bar along the top
  ctx.fillStyle = "rgba(0,0,0,.45)";
  ctx.fillRect(0, 0, W, 10);
  ctx.fillStyle = frac > 0.4 ? "#facc15" : "#ef4444";
  ctx.fillRect(W * (1 - frac) / 2, 0, W * frac, 10);

  // Big number
  const n = Math.ceil(left / 1000);
  const fs = Math.min(W, H) * 0.22;
  ctx.font = `800 ${fs}px system-ui, -apple-system, Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = fs * 0.08;
  ctx.strokeStyle = "rgba(0,0,0,.7)";
  ctx.strokeText(String(n), W / 2, H * 0.2);
  ctx.fillStyle = "#fff";
  ctx.fillText(String(n), W / 2, H * 0.2);
}

function frame(now) {
  if (game.state !== "menu" && game.state !== "loading") detect(now);
  update(now);
  drawCamera();
  drawZones(now);
  drawBody(now);
  drawCountdown(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- UI wiring ----------

function setFacing(f) {
  facing = f;
  localStorage.setItem("facing", f);
  document.querySelectorAll(".seg").forEach((b) => b.classList.toggle("active", b.dataset.facing === f));
}
document.querySelectorAll(".seg").forEach((b) => b.addEventListener("click", () => setFacing(b.dataset.facing)));
setFacing(facing);

function showMenu() {
  game.state = "menu";
  showBanner("");
  ui.hud.hidden = true;
  ui.over.hidden = true;
  ui.menu.hidden = false;
  ui.bestLine.textContent = game.best ? `השיא שלך: ${game.best}` : "";
}

async function requestWakeLock() {
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* not supported */ }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && game.state !== "menu") requestWakeLock();
});

async function start() {
  ui.error.hidden = true;
  ui.start.disabled = true;
  ui.start.textContent = "טוען…";
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    audio.resume?.();
    if (!DEMO) await Promise.all([startCamera(), loadModel()]);
    requestWakeLock();
    ui.menu.hidden = true;
    ui.hud.hidden = false;
    resetGame();
  } catch (err) {
    console.error(err);
    ui.error.textContent = cameraErrorText(err);
    ui.error.hidden = false;
    game.state = "menu";
  } finally {
    ui.start.disabled = false;
    ui.start.textContent = "התחל";
  }
}

ui.start.addEventListener("click", start);
ui.again.addEventListener("click", () => {
  ui.over.hidden = true;
  ui.hud.hidden = false;
  resetGame();
});
ui.toMenu.addEventListener("click", showMenu);
ui.exit.addEventListener("click", showMenu);
ui.flip.addEventListener("click", async () => {
  if (DEMO) return;
  setFacing(facing === "user" ? "environment" : "user");
  try { await startCamera(); } catch (err) { showBanner(cameraErrorText(err), "bad"); }
});

showMenu();
