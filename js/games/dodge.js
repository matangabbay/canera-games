// "התחמקות": objects fly at the player in 3D. Each kind needs a different
// move when it arrives: jump over a low hurdle, duck under a high beam, or step
// aside from a tall block aimed at where the player is standing.
//
// Jump and duck are measured against the player's normal standing pose, which
// is learned during the countdown and slowly re-learned while playing.
//
// Touch mode: you fly a glowing orb by dragging a finger anywhere on the
// screen (it moves with the finger's motion, so the finger never hides it).
// Every object is aimed at the orb: a band from below, a band from above, a
// wall from the side or a ball. Be out of its outline when it arrives.
// Faster and more often than the camera version.

import {
  DEMO, view, ctx, bodies, poseStamp, torso, demo, fakeBody, drawSkeleton, bigText, sfx, banner, hud, showOver,
  input, pointer, pointerDelta, recordKey,
} from "../core.js";
import { createGate } from "./gate.js";
import * as scores from "../scores.js";
import { fx } from "../fx.js";

const gate = createGate();

const START_LIVES = 3;
// 3D: the camera faces the player like a mirror, so "toward the player" means
// coming from the camera (the TV) into the picture. Depth is the distance from
// the camera; the player stands at depth PLAYER_D. Objects start close to the
// camera (big, at the screen edges) and shrink while they fly into the scene,
// reaching the player's exact size and place at the moment of impact.
const PLAYER_D = 4;        // player's distance from the camera (depth units)
const START_D = 1.3;       // where objects appear
const END_D = 6;           // objects that flew past disappear here
const THICK = 0.6;         // thickness of each object
const HORIZON = 0.45;      // vanishing point height (fraction of the screen)

// Body movement needed, in torso lengths (shoulders-to-hips distance).
const JUMP_RISE = 0.18;    // hips higher than standing by this much
const DUCK_DROP = 0.4;     // shoulders lower than standing by this much
const HEAD_DROP = 0.5;     // ...or the head lower by this much

// When the move is checked, relative to the moment of impact (ms).
const WINDOW = { jump: [-300, 160], duck: [-160, 160], side: [-140, 140] };

const KINDS = {
  jump: { rgb: [251, 146, 60], label: "⬆ קפצו!" },  // low hurdle
  duck: { rgb: [168, 85, 247], label: "⬇ התכופפו!" }, // beam at head height
  side: { rgb: [239, 68, 68], label: "⬅ זוזו ➡" },   // big ball aimed at the player
  wall: { rgb: [56, 189, 248], label: "" },           // touch mode: a wall from one side
};
// Touch mode labels
const TOUCH_LABEL = { jump: "⬆ למעלה!", duck: "⬇ למטה!", side: "💨 זוזו!" };
const labelOf = (it) => (input.touch ? (it.kind === "wall" ? (it.fromLeft ? "➡ ימינה!" : "⬅ שמאלה!") : TOUCH_LABEL[it.kind]) : KINDS[it.kind].label);
const DRAG = 1.4; // touch mode: the orb moves this much faster than the finger

const g = {
  state: "calibrate", score: 0, lives: START_LIVES, items: [], samples: [], stand: null,
  nextSpawn: 0, lastImpact: 0, lastStamp: -1, flashUntil: 0, msgUntil: 0, endAt: 0,
  recent: [], best: 0, ship: { x: 0, y: 0 },
};
const SCORES = { legacy: "best-dodge", unit: "התחמקויות" };
const loadBest = () => scores.best("dodge", SCORES)?.v || 0;
const shipR = () => Math.min(view.W, view.H) * 0.035;

// ---------- Touch mode ----------

function moveShip() {
  const d = pointerDelta();
  const r = shipR();
  g.ship.x = Math.min(view.W - r, Math.max(r, g.ship.x + d.x * DRAG));
  g.ship.y = Math.min(view.H - r, Math.max(r + 50, g.ship.y + d.y * DRAG));
}

// An object aimed at the orb, leaving room to escape.
function spawnTouch(now) {
  const { W, H } = view;
  const { x, y } = g.ship;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const kinds = ["side"];
  if (y > H * 0.4) kinds.push("jump");
  if (y < H * 0.62) kinds.push("duck");
  kinds.push("wall");
  const [a, b] = g.recent.slice(-2);
  const options = a && a === b && kinds.length > 1 ? kinds.filter((k) => k !== a) : kinds;
  const kind = options[Math.floor(Math.random() * options.length)];
  g.recent.push(kind);

  const grow = Math.min(1, g.score / 40); // objects get bigger
  let rect, ballY = y, fromLeft = false;
  if (kind === "jump") rect = { x0: 0, x1: W, y0: Math.max(H * 0.32, y - rnd(0.08, 0.2 + 0.08 * grow) * H), y1: H };
  else if (kind === "duck") rect = { x0: 0, x1: W, y0: 0, y1: Math.min(H * 0.68, y + rnd(0.08, 0.2 + 0.08 * grow) * H) };
  else if (kind === "wall") {
    fromLeft = x < W / 2 ? true : x > W / 2 ? false : Math.random() < 0.5;
    const edge = fromLeft ? Math.min(W * 0.7, x + rnd(0.06, 0.16 + 0.1 * grow) * W) : Math.max(W * 0.3, x - rnd(0.06, 0.16 + 0.1 * grow) * W);
    rect = fromLeft ? { x0: 0, x1: edge, y0: 0, y1: H } : { x0: edge, x1: W, y0: 0, y1: H };
  } else {
    const R = Math.min(W, H) * (0.13 + 0.06 * grow);
    rect = { x0: x - R, x1: x + R, y0: y - R, y1: y + R };
  }
  const travel = Math.max(1100, 2400 - g.score * 45);
  const impact = Math.max(now + travel, g.lastImpact + Math.max(450, 900 - g.score * 15));
  g.lastImpact = impact;
  g.items.push({ kind, rect, ballY, fromLeft, spawnT: impact - travel, impactT: impact, done: false, ok: null, floor: H });
  g.nextSpawn = now + Math.max(520, 1500 - g.score * 35);
}

// Touch mode: hit if the orb's middle is inside the object's outline.
function judgeTouch(it) {
  const { x, y } = g.ship, m = shipR() * 0.3;
  const r = it.rect;
  if (it.kind === "side") return Math.hypot(x - (r.x0 + r.x1) / 2, y - it.ballY) > (r.x1 - r.x0) / 2 + m;
  return x < r.x0 - m || x > r.x1 + m || y < r.y0 - m || y > r.y1 + m;
}

function drawShip(now) {
  const { x, y } = g.ship, r = shipR();
  ctx.save();
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
  glow.addColorStop(0, "rgba(125,211,252,.55)");
  glow.addColorStop(1, "rgba(125,211,252,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(x - r * 3, y - r * 3, r * 6, r * 6);
  const body = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
  body.addColorStop(0, "#ffffff");
  body.addColorStop(0.5, "#7dd3fc");
  body.addColorStop(1, "#0284c7");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.8)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, r * (1.35 + 0.08 * Math.sin(now / 120)), 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// ---------- Player measurement ----------

// The player = the biggest body in the picture.
function me(now) {
  let best = null;
  for (const b of bodies(now)) {
    const t = torso(b);
    if (t && (!best || t.len > best.t.len)) best = { b, t };
  }
  return best;
}

function sample(p, t) {
  const xs = [11, 12, 23, 24].map((i) => p.b[i]).filter(Boolean).map((q) => q.x);
  const s = { t, hip: p.t.hy, sh: p.t.sy, nose: p.b[0]?.y ?? null, len: p.t.len, cx: p.t.cx, xs };
  g.samples.push(s);
  while (g.samples.length && g.samples[0].t < t - 1500) g.samples.shift();
  learnStanding(s);
}

// Exponential average of the standing pose. Quick while calibrating; while
// playing only from frames that look like normal standing, plus a very slow
// drift so walking closer or farther away is followed.
function learnStanding(s) {
  const st = g.stand;
  if (!st) { g.stand = { hip: s.hip, sh: s.sh, nose: s.nose, len: s.len }; return; }
  let a = 0.004;
  if (g.state === "calibrate") a = 0.2;
  else if (Math.abs(s.hip - st.hip) < 0.12 * st.len && Math.abs(s.sh - st.sh) < 0.12 * st.len) a = 0.05;
  st.hip += (s.hip - st.hip) * a;
  st.sh += (s.sh - st.sh) * a;
  st.len += (s.len - st.len) * a;
  if (s.nose != null) st.nose = st.nose == null ? s.nose : st.nose + (s.nose - st.nose) * a;
}

// ---------- Obstacles ----------

function pickKind() {
  const kinds = Object.keys(KINDS);
  const [a, b] = g.recent.slice(-2);
  const options = a && a === b ? kinds.filter((k) => k !== a) : kinds;
  const k = options[Math.floor(Math.random() * options.length)];
  g.recent.push(k);
  return k;
}

function spawn(now, p) {
  const { W, H } = view;
  const st = g.stand;
  const len = st.len;
  const head = st.nose ?? st.sh - 0.5 * len;
  const floor = Math.min(H, st.hip + 1.7 * len);
  const kind = pickKind();

  let rect;
  if (kind === "jump") rect = { x0: 0, x1: W, y0: st.hip + 1.05 * len, y1: floor };
  else if (kind === "duck") rect = { x0: 0, x1: W, y0: Math.max(0, head - 0.8 * len), y1: st.sh - 0.05 * len };
  else {
    const w = W * 0.3;
    const cx = Math.min(W - w / 2, Math.max(w / 2, p.t.cx));
    rect = { x0: cx - w / 2, x1: cx + w / 2, y0: Math.max(0, head - 0.8 * len), y1: floor };
  }
  const ballY = (st.sh + st.hip) / 2 + 0.3 * len; // the ball flies at chest-belly height

  const travel = Math.max(2000, 3600 - g.score * 60);
  const impact = Math.max(now + travel, g.lastImpact + 1300);
  g.lastImpact = impact;
  g.items.push({ kind, rect, ballY, spawnT: impact - travel, impactT: impact, done: false, ok: null, floor });
  g.nextSpawn = now + Math.max(1400, 2800 - g.score * 50);
}

// Distance from the camera, moving linearly in time from START_D to PLAYER_D.
const depthOf = (it, now) =>
  START_D + ((PLAYER_D - START_D) * (now - it.spawnT)) / (it.impactT - it.spawnT);

function judge(it) {
  const [w0, w1] = WINDOW[it.kind];
  const win = g.samples.filter((s) => s.t >= it.impactT + w0 && s.t <= it.impactT + w1);
  if (!win.length) return false;
  const st = g.stand;
  if (it.kind === "jump") return win.some((s) => st.hip - s.hip >= JUMP_RISE * st.len);
  if (it.kind === "duck") {
    return win.some((s) => s.sh - st.sh >= DUCK_DROP * st.len
      || (s.nose != null && st.nose != null && s.nose - st.nose >= HEAD_DROP * st.len));
  }
  return win.some((s) => s.xs.length && s.xs.every((x) => x < it.rect.x0 || x > it.rect.x1));
}

// Where an object hits, on the screen.
function impactPoint(it, p) {
  const r = it.rect;
  if (it.kind === "side") return { x: (r.x0 + r.x1) / 2, y: it.ballY };
  // Hurdles and beams span the whole width: the hit is where the player is.
  return { x: p ? p.t.cx : (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
}

function resolve(it, now) {
  it.done = true;
  it.ok = input.touch ? judgeTouch(it) : judge(it);
  const hit = input.touch ? { ...g.ship } : impactPoint(it, me(now));
  const color = `rgb(${KINDS[it.kind].rgb.join(",")})`;
  if (it.ok) {
    g.score++;
    sfx.good();
    sfx.whoosh();
    const p = input.touch ? null : me(now);
    let x = p ? p.t.cx : view.W / 2, y = p ? p.t.sy - p.t.len * 0.8 : view.H * 0.3;
    if (input.touch) { x = g.ship.x; y = g.ship.y - shipR() * 2.5; }
    fx.text("+1", x, y, "#4ade80", input.touch ? 0.07 : 0.1);
    fx.ring(x, p ? p.t.sy : input.touch ? g.ship.y : y, "#4ade80", 20, Math.min(view.W, view.H) * (input.touch ? 0.15 : 0.3), 500);
  } else {
    g.lives--;
    fx.shake(20, 450);
    fx.flash("239,68,68", 0.45, 380);
    fx.sparks(hit.x, hit.y, [color, "#fde68a", "#fff"], 26, { speed: 1.1 });
    fx.burst(hit.x, hit.y, color, 14, { speed: 0.6, size: 8 });
    sfx.bang();
    sfx.bad();
    banner(["אאוץ'! 💥", "נפגעת! 💥", "בום! 💥"][Math.floor(Math.random() * 3)], "bad");
    g.msgUntil = now + 900;
  }
  updateHud();
  if (g.lives <= 0) { g.state = "ending"; g.endAt = now + 900; }
}

function updateHud() {
  hud(`⭐ ${g.score}`, "❤️".repeat(Math.max(0, g.lives)) || "—");
}

function finish() {
  g.state = "over";
  const res = scores.submit("dodge", g.score, SCORES);
  g.best = Math.max(g.best, g.score);
  const record = g.score > 0 && scores.isRecord(res);
  if (record) { fx.confetti(); sfx.record(); }
  showOver(record ? "🏆 שיא חדש!" : "המשחק נגמר", `${g.score} התחמקויות`, `השיא: ${g.best}`, scores.overExtra("dodge", res, SCORES), { win: record });
}

// ---------- Drawing ----------

function vp() { return { x: view.W / 2, y: view.H * HORIZON }; }

// Screen position of a point that is at (x, y) at the player's depth, moved to depth d.
function project(x, y, d) {
  const v = vp();
  const s = PLAYER_D / d;
  return { x: v.x + (x - v.x) * s, y: v.y + (y - v.y) * s, s };
}

function poly(pts, fill) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

const floorY = () => (g.stand ? Math.min(view.H, g.stand.hip + 1.7 * g.stand.len) : view.H * 0.95);

// Speed lines flying from the screen edges into the scene, like the objects:
// a sense of motion toward the player. Faster as the game speeds up.
function drawStreaks(now) {
  const { W, H } = view;
  const v = vp();
  const reach = Math.hypot(W, H) * 0.6;
  while (g.streaks.length < 26) {
    g.streaks.push({ a: Math.random() * Math.PI * 2, t0: now - Math.random() * 900, dur: 700 + Math.random() * 500 });
  }
  const speed = 1 + Math.min(1, g.score / 25);
  ctx.save();
  ctx.lineCap = "round";
  for (const st of g.streaks) {
    const k = ((now - st.t0) * speed) / st.dur;
    if (k >= 1) { st.t0 = now; st.a = Math.random() * Math.PI * 2; continue; }
    // From far out (k=0) toward the vanishing point (k=1), shrinking as it goes.
    const r1 = reach * (1 - k) ** 1.6, r0 = reach * (1 - Math.min(1, k + 0.12)) ** 1.6;
    ctx.strokeStyle = `rgba(255,255,255,${0.16 * Math.sin(k * Math.PI)})`;
    ctx.lineWidth = 3 * (1 - k) + 1;
    ctx.beginPath();
    ctx.moveTo(v.x + Math.cos(st.a) * r1, v.y + Math.sin(st.a) * r1);
    ctx.lineTo(v.x + Math.cos(st.a) * r0, v.y + Math.sin(st.a) * r0);
    ctx.stroke();
  }
  ctx.restore();
}

// A still floor grid in perspective, for a sense of depth.
function drawFloor() {
  const { W, H } = view;
  const v = vp();
  const fy = floorY();
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,.16)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = -8; i <= 8; i++) {
    const far = project(v.x + (i * W) / 8, fy, END_D * 2);
    const near = project(v.x + (i * W) / 8, fy, START_D * 0.6);
    ctx.moveTo(far.x, far.y);
    ctx.lineTo(near.x, near.y);
  }
  for (let d = START_D; d <= END_D * 2; d *= 1.25) {
    const y = project(0, fy, d).y;
    if (y < H) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
  }
  ctx.stroke();
  // The player's line on the floor
  ctx.strokeStyle = "rgba(255,255,255,.4)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, fy);
  ctx.lineTo(W, fy);
  ctx.stroke();
  ctx.restore();
}

function itemAlpha(it, now) {
  const d = depthOf(it, now);
  // Still coming: see-through, so the player stays visible behind it.
  if (d <= PLAYER_D) return 0.25 + 0.4 * ((d - START_D) / (PLAYER_D - START_D));
  return Math.max(0, 0.95 * (1 - (d - PLAYER_D) / (END_D - PLAYER_D)));
}

function drawBox(it, d, alpha, c) {
  const r = it.rect;
  const corners = (dd) => [
    project(r.x0, r.y0, dd), project(r.x1, r.y0, dd), project(r.x1, r.y1, dd), project(r.x0, r.y1, dd),
  ];
  // Front face is the one nearer the camera (smaller depth = bigger).
  const f = corners(d - THICK / 2), b = corners(d + THICK / 2);
  poly(b, c(0.35));
  poly([f[0], f[1], b[1], b[0]], c(1.1));  // top
  poly([f[3], f[2], b[2], b[3]], c(0.45)); // bottom
  poly([f[0], f[3], b[3], b[0]], c(0.7));  // left
  poly([f[1], f[2], b[2], b[1]], c(0.7));  // right
  poly(f, c(0.95, 0.85));

  ctx.strokeStyle = `rgba(255,255,255,${Math.min(1, alpha * 1.6)})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  f.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.stroke();

  // Hazard stripes
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = `rgba(0,0,0,${0.25 * alpha})`;
  ctx.lineWidth = 18 * f[0].s;
  const step = 60 * f[0].s, h = f[3].y - f[0].y;
  ctx.beginPath();
  for (let x = f[0].x - h; x < f[1].x; x += step) {
    ctx.moveTo(x, f[3].y);
    ctx.lineTo(x + h, f[0].y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawBall(it, d, alpha) {
  const r = it.rect;
  const [R, G, B] = KINDS.side.rgb;
  const c = project((r.x0 + r.x1) / 2, it.ballY, d);
  const rad = ((r.x1 - r.x0) / 2) * c.s;
  const grad = ctx.createRadialGradient(c.x - rad * 0.35, c.y - rad * 0.35, rad * 0.1, c.x, c.y, rad);
  grad.addColorStop(0, `rgba(255,220,220,${alpha})`);
  grad.addColorStop(0.35, `rgba(${R},${G},${B},${alpha})`);
  grad.addColorStop(1, `rgba(${R * 0.35},${G * 0.35},${B * 0.35},${alpha})`);
  ctx.beginPath();
  ctx.arc(c.x, c.y, rad, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = `rgba(255,255,255,${0.8 * Math.min(1, alpha * 1.6)})`;
  ctx.lineWidth = 3;
  ctx.stroke();
}

// Dashed outline where the object will hit: the object shrinks onto it, and
// the moment it fits the outline is the moment of impact.
function drawTarget(it, d) {
  const r = it.rect;
  const [R, G, B] = KINDS[it.kind].rgb;
  const k = Math.min(1, Math.max(0, (d - START_D) / (PLAYER_D - START_D)));
  ctx.save();
  ctx.setLineDash([14, 10]);
  ctx.lineDashOffset = -d * 40;
  ctx.lineWidth = 4 + 3 * k;
  ctx.strokeStyle = `rgba(${R},${G},${B},${0.45 + 0.5 * k})`;
  ctx.beginPath();
  if (it.kind === "side") {
    ctx.arc((r.x0 + r.x1) / 2, it.ballY, (r.x1 - r.x0) / 2, 0, Math.PI * 2);
  } else {
    ctx.rect(r.x0 + 4, r.y0, r.x1 - r.x0 - 8, r.y1 - r.y0);
  }
  ctx.stroke();
  ctx.restore();
}

function drawItem(it, now) {
  const d = depthOf(it, now);
  const alpha = itemAlpha(it, now);
  if (alpha <= 0) return;
  const [R, G, B] = KINDS[it.kind].rgb;
  const c = (k, a = 1) =>
    `rgba(${Math.min(255, Math.round(R * k))},${Math.min(255, Math.round(G * k))},${Math.min(255, Math.round(B * k))},${a * alpha})`;

  if (!it.done) drawTarget(it, d);
  if (it.kind === "side") drawBall(it, d, alpha);
  else drawBox(it, d, alpha, c);

  // Warning label, kept on screen while the object is still coming.
  if (!it.done) {
    const r = it.rect;
    const cy = it.kind === "side" ? it.ballY : (r.y0 + r.y1) / 2;
    const p = project((r.x0 + r.x1) / 2, cy, d);
    const x = Math.min(view.W * 0.85, Math.max(view.W * 0.15, p.x));
    const y = Math.min(view.H * 0.85, Math.max(view.H * 0.18, p.y));
    bigText(labelOf(it), x, y, 0.075 + 0.01 * Math.sin(now / 80));
  }
}

// ---------- Demo controls: arrows move, Down = duck, Up/Space = jump ----------
const keys = new Set();
const dm = { x: 0.5, jumpAt: -Infinity };
if (DEMO) {
  window.addEventListener("keydown", (e) => {
    keys.add(e.key);
    if ((e.key === "ArrowUp" || e.key === " ") && performance.now() - dm.jumpAt > 600) dm.jumpAt = performance.now();
  });
  window.addEventListener("keyup", (e) => keys.delete(e.key));
}
function demoBodies() {
  if (keys.has("ArrowLeft")) dm.x = Math.max(0.08, dm.x - 0.012);
  if (keys.has("ArrowRight")) dm.x = Math.min(0.92, dm.x + 0.012);
  const b = fakeBody(dm.x * view.W, { crouch: keys.has("ArrowDown") ? 1 : 0 });
  const t = (performance.now() - dm.jumpAt) / 500;
  const lift = t >= 0 && t <= 1 ? Math.sin(t * Math.PI) * view.H * 0.09 : 0;
  return [b.map((p) => p && { x: p.x, y: p.y - lift })];
}

// ---------- Game interface ----------

export const dodgeGame = {
  id: "dodge",
  title: "התחמקות",
  icon: "☄️",
  accent: "#fb923c",
  best: () => { const b = loadBest(); return b ? `🏆 ${b}` : ""; },
  records: () => scores.table("dodge", SCORES),
  touch: {
    players: "שחקן אחד · מגע",
    desc: "גררו את האצבע על המסך כדי להזיז כדור זוהר. חפצים עפים אליו מכל כיוון: צאו מהקו המקווקו לפני שהם מגיעים!",
  },
  players: "שחקן אחד",
  desc: "חפצים עפים אליכם מהמסך. קפצו מעל מחסום נמוך, התכופפו מתחת לקורה, וזוזו הצידה מכדור שמכוון אליכם.",

  start(now) {
    Object.assign(g, {
      state: "calibrate", score: 0, lives: START_LIVES, items: [], samples: [], stand: null,
      lastImpact: 0, flashUntil: 0, msgUntil: 0, recent: [], streaks: [],
    });
    g.best = loadBest();
    g.prevBest = g.best;
    g.ship = { x: view.W / 2, y: view.H * 0.6 };
    pointerDelta();
    demo.bodies = demoBodies;
    gate.reset();
    updateHud();
  },

  update(now) {
    const p = input.touch ? null : me(now);
    const stamp = poseStamp();
    if (input.touch) moveShip();
    else if (p && stamp !== g.lastStamp) {
      g.lastStamp = stamp;
      sample(p, stamp);
    }

    if (g.state === "calibrate") {
      if (gate.update(now, input.touch || !!p)) {
        g.state = "play";
        g.nextSpawn = now + 400;
        sfx.go();
      }
      return;
    }
    if (g.state === "over") return;

    if (g.msgUntil && now > g.msgUntil) { banner(""); g.msgUntil = 0; }

    if (g.state === "play" && now >= g.nextSpawn) {
      if (input.touch) spawnTouch(now);
      else if (g.stand && p) spawn(now, p);
    }

    for (const it of g.items) {
      if (!it.done && now > it.impactT + (input.touch ? 0 : WINDOW[it.kind][1])) resolve(it, now);
    }
    g.items = g.items.filter((it) => depthOf(it, now) < END_D);

    if (g.state === "ending" && now >= g.endAt) finish();
  },

  draw(now) {
    const { W, H } = view;
    if (g.state === "calibrate") {
      const p = me(now);
      if (p) drawSkeleton(p.b, "#7dd3fc", 5);
      if (input.touch) {
        drawShip(now);
        bigText("👆 גררו את האצבע כדי לזוז", view.W / 2, view.H * 0.2, 0.06);
      }
      gate.draw(now);
      return;
    }

    drawStreaks(now);
    drawFloor();
    // Far to near: objects that already flew past the player (behind them),
    // then the player, then objects still on their way (in front of them).
    const sorted = [...g.items].sort((a, b) => depthOf(b, now) - depthOf(a, now));
    for (const it of sorted) if (depthOf(it, now) > PLAYER_D) drawItem(it, now);
    const p = me(now);
    if (p) drawSkeleton(p.b, "#7dd3fc", 5);
    if (input.touch) drawShip(now);
    for (const it of sorted) if (depthOf(it, now) <= PLAYER_D) drawItem(it, now);
  },
};

if (DEMO) window.__dodge = g; // test hook
