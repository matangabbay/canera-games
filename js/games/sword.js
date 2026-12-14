// "חרב הפירות": a glowing sword comes out of the player's sword hand,
// continuing the line of the forearm. The sword hand is the one that swings:
// it starts in the raised hand and moves to the other hand if that one clearly
// becomes the active one. Fruit is tossed up toward the player; slash through it to cut
// it. A fruit that falls uncut costs a life. Cutting a bomb ends the game.
//
// A cut needs the blade to actually swing: it is tested against the area the
// blade swept between two camera frames, and the blade tip must move fast
// enough. Holding the sword still in the path of a fruit (or bomb) does nothing.
//
// Touch mode: swipe a finger across the screen to cut. Only a quick swipe
// cuts; resting the finger on a fruit (or a bomb) does nothing.

import {
  DEMO, view, ctx, bodies, poseStamp, torso, demo, fakeBody, drawSkeleton, EMOJI_FONT, sfx, banner, hud, showOver,
  input, pointer, recordKey,
} from "../core.js";
import { createGate } from "./gate.js";
import * as scores from "../scores.js";
import { fx } from "../fx.js";

const gate = createGate();

const START_LIVES = 3;
const BLADE = 1.3;         // blade length, in torso lengths (shoulders-to-hips)
const MIN_SPEED = 2.3;     // blade tip speed to cut, torso lengths per second
const TRAIL_MS = 180;
const TOUCH_MIN_SPEED = 1.0; // finger speed to cut, screen heights per second
const TOUCH_TRAIL_MS = 160;
const SWITCH_RATIO = 1.8;  // other hand must move this many times more...
const SWITCH_MIN = 1.5;    // ...and at least this fast (torso lengths / s)...
const SWITCH_MS = 250;     // ...for this long, to take the sword

const FRUITS = [
  { e: "🍉", c: "#ef4444" }, { e: "🍎", c: "#dc2626" }, { e: "🍊", c: "#fb923c" },
  { e: "🍍", c: "#facc15" }, { e: "🍋", c: "#fde047" }, { e: "🥝", c: "#84cc16" },
  { e: "🍑", c: "#fdba74" }, { e: "🍐", c: "#a3e635" }, { e: "🥥", c: "#f5f5f4" },
  { e: "🍓", c: "#e11d48" },
];

const g = {
  state: "calibrate", score: 0, lives: START_LIVES, items: [], pieces: [], drops: [],
  blades: [null, null], trails: [[], []], lastStamp: -1, nextWave: 0, waves: 0,
  hand: null, act: [0, 0], switchSince: null,
  flash: 0, boom: null, endAt: 0, msgUntil: 0, slashes: [], sparkAt: 0,
  best: 0, ftrail: [],
};
const SCORES = { legacy: "best-sword", unit: "פירות" };
const loadBest = () => scores.best("sword", SCORES)?.v || 0;

// ---------- Player & blades ----------

function me(now) {
  let best = null;
  for (const b of bodies(now)) {
    const t = torso(b);
    if (t && (!best || t.len > best.t.len)) best = { b, t };
  }
  return best;
}

// One blade per hand: from the wrist, in the elbow -> wrist direction.
function makeBlades(p, t) {
  return [[15, 13], [16, 14]].map(([wi, ei], k) => {
    const w = p.b[wi], e = p.b[ei];
    if (!w || !e) return null;
    let dx = w.x - e.x, dy = w.y - e.y;
    const n = Math.hypot(dx, dy) || 1;
    dx /= n; dy /= n;
    const prev = g.blades[k];
    if (prev && t - prev.t < 200) {
      // Smooth the direction a little: tracking jitter is amplified by a long blade.
      dx = prev.dx * 0.4 + dx * 0.6; dy = prev.dy * 0.4 + dy * 0.6;
      const m = Math.hypot(dx, dy) || 1;
      dx /= m; dy /= m;
    }
    const L = BLADE * p.t.len;
    return { t, len: p.t.len, dx, dy, a: { x: w.x, y: w.y }, b: { x: w.x + dx * L, y: w.y + dy * L } };
  });
}

function distToSeg(p, a, b) {
  const vx = b.x - a.x, vy = b.y - a.y;
  const l2 = vx * vx + vy * vy || 1;
  const k = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2));
  return Math.hypot(p.x - a.x - k * vx, p.y - a.y - k * vy);
}

// How much each hand is moving: smoothed wrist speed, in torso lengths / s.
function trackActivity(cur, t) {
  cur.forEach((bl, k) => {
    const prev = g.blades[k];
    if (!bl || !prev || t - prev.t > 200) return;
    const dt = (t - prev.t) / 1000 || 0.016;
    const v = Math.hypot(bl.a.x - prev.a.x, bl.a.y - prev.a.y) / bl.len / dt;
    g.act[k] += (v - g.act[k]) * 0.15;
  });
}

function pickHand(cur, t) {
  if (g.hand == null) {
    // First: the raised hand (the higher wrist).
    const [a, b] = cur;
    if (a || b) g.hand = !b || (a && a.a.y < b.a.y) ? 0 : 1;
    return;
  }
  const k = g.hand, o = 1 - k;
  const lost = !cur[k] && cur[o];
  const busier = g.act[o] > SWITCH_RATIO * g.act[k] && g.act[o] > SWITCH_MIN;
  if (lost || busier) {
    g.switchSince ??= t;
    if (t - g.switchSince >= SWITCH_MS) {
      g.hand = o;
      g.switchSince = null;
      g.trails[o] = [];
    }
  } else {
    g.switchSince = null;
  }
}

// ---------- Flying things ----------

const GRAVITY = () => view.H * (input.touch ? 1.15 : 1.0) * (1.0 + Math.min(0.6, g.score * 0.02)); // px / s²

function posOf(it, t) {
  const s = (t - it.t0) / 1000;
  return { x: it.x0 + it.vx * s, y: it.y0 + it.vy * s + 0.5 * it.gr * s * s, rot: it.rot0 + it.spin * s };
}

function launch(now, p, bomb, delay) {
  const { W, H } = view;
  const r = Math.min(W, H) * 0.075;
  const cx = p ? p.t.cx : W / 2;
  const len = p ? p.t.len : H * 0.2;
  const reach = input.touch ? W * 0.42 : Math.max(W * 0.22, 2.2 * len);
  // Peak point: within reach of the player's arms (and blade).
  const px = Math.min(W - r, Math.max(r, cx + (Math.random() * 2 - 1) * reach * 0.85));
  const top = p ? p.t.sy - 1.3 * len : H * 0.12;
  const bottom = p ? p.t.hy - 0.2 * len : H * 0.55;
  const py = Math.min(H * 0.7, Math.max(H * 0.08, top + Math.random() * (bottom - top)));
  const x0 = Math.min(W * 0.95, Math.max(W * 0.05, px + (Math.random() * 2 - 1) * W * 0.15));
  const y0 = H + r;
  const gr = GRAVITY();
  const vy = -Math.sqrt(2 * gr * (y0 - py));
  const vx = (px - x0) / (-vy / gr);
  const f = FRUITS[Math.floor(Math.random() * FRUITS.length)];
  g.items.push({
    bomb, e: bomb ? "💣" : f.e, color: f.c, r, x0, y0, vx, vy, gr,
    t0: now + delay, rot0: Math.random() * 6, spin: (Math.random() * 2 - 1) * 4, cut: false,
  });
}

function wave(now, p) {
  g.waves++;
  // A finger is quicker than a body: in touch mode more fruit, sooner.
  const extra = input.touch ? (g.score >= 2 ? 1 : 0) + (g.score >= 18 ? 1 : 0) : 0;
  const count = 1 + extra + (g.score >= 4 ? 1 : 0) + (g.score >= 12 && Math.random() < 0.5 ? 1 : 0) + (g.score >= 25 ? 1 : 0);
  const bombChance = g.waves <= (input.touch ? 2 : 3) ? 0 : Math.min(input.touch ? 0.35 : 0.3, 0.12 + g.score * 0.008);
  let fruits = 0;
  for (let i = 0; i < count; i++) {
    const bomb = Math.random() < bombChance && (fruits > 0 || i < count - 1);
    if (!bomb) fruits++;
    launch(now, p, bomb, i * 260);
  }
  if (!fruits) launch(now, p, false, count * 260);
  g.nextWave = now + (input.touch ? Math.max(750, 1700 - g.score * 30) : Math.max(1100, 2300 - g.score * 40)) + count * 260;
}

// ---------- Cutting ----------

function slash(k, cur, t) {
  const prev = g.blades[k];
  if (!prev || !cur || t - prev.t > 200) return;
  const dt = (t - prev.t) / 1000 || 0.016;
  const speed = Math.hypot(cur.b.x - prev.b.x, cur.b.y - prev.b.y) / cur.len / dt;
  if (speed < MIN_SPEED) return;

  let combo = 0;
  for (const it of g.items) {
    if (it.cut || t < it.t0) continue;
    const pos = posOf(it, t);
    let hit = false;
    for (let s = 0; s <= 4 && !hit; s++) {
      const f = s / 4;
      const a = { x: prev.a.x + (cur.a.x - prev.a.x) * f, y: prev.a.y + (cur.a.y - prev.a.y) * f };
      const b = { x: prev.b.x + (cur.b.x - prev.b.x) * f, y: prev.b.y + (cur.b.y - prev.b.y) * f };
      hit = distToSeg(pos, a, b) < it.r;
    }
    if (!hit) continue;
    it.cut = true;
    if (it.bomb) { explode(it, pos, t); return; }
    combo++;
    g.score++;
    cutFruit(it, pos, Math.atan2(cur.b.y - prev.b.y, cur.b.x - prev.b.x), t);
  }
  afterCuts(combo, cur.b);
}

// Touch mode: the finger moved from a to b ({x, y, t}).
function touchSlash(a, b) {
  const dt = (b.t - a.t) / 1000 || 0.016;
  if (Math.hypot(b.x - a.x, b.y - a.y) / view.H / dt < TOUCH_MIN_SPEED) return;
  let combo = 0;
  for (const it of g.items) {
    if (it.cut || b.t < it.t0) continue;
    const pos = posOf(it, b.t);
    if (distToSeg(pos, a, b) >= it.r * 1.1) continue;
    it.cut = true;
    if (it.bomb) { explode(it, pos, b.t); return; }
    combo++;
    g.score++;
    cutFruit(it, pos, Math.atan2(b.y - a.y, b.x - a.x), b.t);
  }
  afterCuts(combo, b);
}

function afterCuts(combo, tip) {
  if (combo) {
    sfx.slice();
    sfx.good();
    if (combo >= 2) {
      g.score += combo - 1; // bonus
      banner(`קומבו ×${combo}! +${combo - 1} 🔥`, "good");
      g.msgUntil = performance.now() + 900;
      fx.text(`×${combo}`, tip.x, tip.y - 40, "#facc15", 0.13, 1100);
      fx.shake(6, 200);
    }
    updateHud();
  }
}

function cutFruit(it, pos, angle, t) {
  g.slashes.push({ x: pos.x, y: pos.y, angle, r: it.r, t0: performance.now() });
  fx.text("+1", pos.x, pos.y - it.r * 1.2, "#fff", 0.07, 700);
  fx.burst(pos.x, pos.y, [it.color, it.color, "#fff"], 12, { speed: 0.5, size: 5, gravity: 1.4 });
  for (const side of [-1, 1]) {
    g.pieces.push({
      e: it.e, r: it.r, t0: t, x0: pos.x, y0: pos.y, rot: pos.rot, angle, side,
      vx: Math.cos(angle + (side * Math.PI) / 2) * view.H * 0.25 + it.vx * 0.3,
      vy: Math.sin(angle + (side * Math.PI) / 2) * view.H * 0.25 - view.H * 0.15,
      spin: side * 3, gr: it.gr,
    });
  }
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2, v = view.H * (0.2 + Math.random() * 0.5);
    g.drops.push({ t0: t, x0: pos.x, y0: pos.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, c: it.color, r: 3 + Math.random() * 5 });
  }
}

function explode(it, pos, t) {
  g.boom = { x: pos.x, y: pos.y, t0: t };
  fx.shake(30, 700);
  fx.flash("255,255,255", 0.8, 450);
  fx.sparks(pos.x, pos.y, ["#fde68a", "#fb923c", "#fff"], 40, { speed: 1.4, life: 600 });
  fx.burst(pos.x, pos.y, ["#1f2937", "#4b5563", "#fb923c"], 24, { speed: 0.7, size: 10, gravity: 0.6, life: 1000 });
  fx.ring(pos.x, pos.y, "#fb923c", it.r, Math.max(view.W, view.H) * 0.6, 700, 14);
  g.flash = t;
  sfx.bang();
  sfx.bad();
  banner("בום! 💣 חתכת פצצה", "bad");
  g.state = "ending";
  g.endAt = t + 1500;
}

function updateHud() {
  hud(`⭐ ${g.score}`, "❤️".repeat(Math.max(0, g.lives)) || "—");
}

function finish() {
  g.state = "over";
  const res = scores.submit("sword", g.score, SCORES);
  g.best = Math.max(g.best, g.score);
  const record = g.score > 0 && scores.isRecord(res);
  if (record) { fx.confetti(); sfx.record(); }
  showOver(
    record ? (g.boom ? "💣 בום! אבל שיא חדש 🏆" : "🏆 שיא חדש!") : g.boom ? "בום! חתכת פצצה 💣" : "המשחק נגמר",
    `${g.score} פירות`, `השיא: ${g.best}`, scores.overExtra("sword", res, SCORES), { win: record },
  );
}

// ---------- Drawing ----------

// Each fruit is drawn once, upright, into a small image, and the image is
// what gets rotated. Some iPhones skip color emoji drawn on a rotated
// canvas (the fruit's glow showed with no fruit), and an upright drawing
// avoids that. If the emoji still comes out blank, a plain painted fruit
// takes its place.
const SPRITE = 160;
const sprites = new Map();
if (DEMO) window.__spriteOf = (e) => spriteOf(e);

function paintedFruit(c, e) {
  const color = e === "💣" ? "#1f2937" : (FRUITS.find((f) => f.e === e)?.c || "#ef4444");
  const m = SPRITE / 2, R = SPRITE * 0.38;
  const body = c.createRadialGradient(m - R * 0.35, m - R * 0.35, R * 0.1, m, m, R);
  body.addColorStop(0, "#ffffff");
  body.addColorStop(0.25, color);
  body.addColorStop(1, "#00000066");
  c.fillStyle = color;
  c.beginPath(); c.arc(m, m + 4, R, 0, Math.PI * 2); c.fill();
  c.fillStyle = body;
  c.beginPath(); c.arc(m, m + 4, R, 0, Math.PI * 2); c.fill();
  if (e === "💣") {
    c.strokeStyle = "#a16207"; c.lineWidth = 8;
    c.beginPath(); c.moveTo(m + R * 0.4, m - R * 0.75); c.quadraticCurveTo(m + R * 0.8, m - R * 1.2, m + R * 1.0, m - R * 0.95); c.stroke();
  } else {
    c.fillStyle = "#16a34a";
    c.beginPath(); c.ellipse(m + R * 0.3, m - R * 0.95, R * 0.35, R * 0.15, -0.5, 0, Math.PI * 2); c.fill();
  }
}

function spriteOf(e) {
  let cv = sprites.get(e);
  if (cv) return cv;
  cv = document.createElement("canvas");
  cv.width = cv.height = SPRITE;
  const c = cv.getContext("2d", { willReadFrequently: true });
  c.font = `${SPRITE * 0.72}px ${EMOJI_FONT}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(e, SPRITE / 2, SPRITE / 2 + SPRITE * 0.04);
  // Blank, or a one-color box ("tofu"), means the emoji did not draw.
  let drawn = 0;
  try {
    const px = c.getImageData(0, 0, SPRITE, SPRITE).data;
    const seen = new Set();
    for (let i = 3; i < px.length; i += 4 * 7) {
      if (px[i] > 40) { drawn++; seen.add((px[i - 3] >> 5) * 64 + (px[i - 2] >> 5) * 8 + (px[i - 1] >> 5)); }
    }
    if (seen.size < 4) drawn = 0;
  } catch { drawn = 1; }
  if (!drawn) { c.clearRect(0, 0, SPRITE, SPRITE); paintedFruit(c, e); }
  sprites.set(e, cv);
  return cv;
}

function emoji(e, x, y, r, rot) {
  const size = r * 2.6;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.drawImage(spriteOf(e), -size / 2, -size / 2, size, size);
  ctx.restore();
}

function drawBlade(k, now) {
  const bl = g.blades[k];
  const trail = g.trails[k].filter((p) => now - p.t < TRAIL_MS);
  g.trails[k] = trail;
  // Slash trail: the whole area the blade swept, fading out behind it.
  if (trail.length > 1) {
    ctx.save();
    for (let i = 1; i < trail.length; i++) {
      const p0 = trail[i - 1], p1 = trail[i];
      const a = 1 - (now - p1.t) / TRAIL_MS;
      ctx.fillStyle = `rgba(125, 211, 252, ${0.32 * a})`;
      ctx.beginPath();
      ctx.moveTo(p0.ax + (p0.x - p0.ax) * 0.35, p0.ay + (p0.y - p0.ay) * 0.35);
      ctx.lineTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p1.ax + (p1.x - p1.ax) * 0.35, p1.ay + (p1.y - p1.ay) * 0.35);
      ctx.closePath();
      ctx.fill();
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 1; i < trail.length; i++) {
      const a = 1 - (now - trail[i].t) / TRAIL_MS;
      ctx.strokeStyle = `rgba(224, 242, 254, ${0.8 * a})`;
      ctx.lineWidth = 10 * a + 1;
      ctx.beginPath();
      ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
      ctx.lineTo(trail[i].x, trail[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (!bl || now - bl.t > 400) return;

  const w = Math.max(6, bl.len * 0.07);
  ctx.save();
  ctx.lineCap = "round";
  // Outer glow
  ctx.strokeStyle = "rgba(56, 189, 248, .25)";
  ctx.lineWidth = w * 3.2;
  ctx.beginPath();
  ctx.moveTo(bl.a.x, bl.a.y);
  ctx.lineTo(bl.b.x, bl.b.y);
  ctx.stroke();
  // Blade: bright at the hilt, cooler toward the tip
  const grad = ctx.createLinearGradient(bl.a.x, bl.a.y, bl.b.x, bl.b.y);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(0.6, "#bae6fd");
  grad.addColorStop(1, "#38bdf8");
  ctx.shadowColor = "#38bdf8";
  ctx.shadowBlur = 20;
  ctx.strokeStyle = grad;
  ctx.lineWidth = w;
  ctx.stroke();
  ctx.shadowBlur = 0;
  // Hilt: a gold cross-guard and a short grip
  const hx = -bl.dy * bl.len * 0.18, hy = bl.dx * bl.len * 0.18;
  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = Math.max(6, bl.len * 0.065);
  ctx.beginPath();
  ctx.moveTo(bl.a.x - hx, bl.a.y - hy);
  ctx.lineTo(bl.a.x + hx, bl.a.y + hy);
  ctx.stroke();
  ctx.strokeStyle = "#92400e";
  ctx.lineWidth = Math.max(5, bl.len * 0.055);
  ctx.beginPath();
  ctx.moveTo(bl.a.x, bl.a.y);
  ctx.lineTo(bl.a.x - bl.dx * bl.len * 0.16, bl.a.y - bl.dy * bl.len * 0.16);
  ctx.stroke();
  ctx.fillStyle = "#fde68a";
  ctx.beginPath();
  ctx.arc(bl.a.x, bl.a.y, w * 0.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Touch mode: a glowing blade-like streak behind the finger, thin at its tail.
function drawFingerTrail(now) {
  const tr = g.ftrail;
  if (tr.length < 2) return;
  ctx.save();
  ctx.lineCap = "round";
  for (const [color, wide] of [["rgba(56,189,248,.35)", 3], ["#e0f2fe", 1]]) {
    for (let i = 1; i < tr.length; i++) {
      if (!tr[i - 1].down) continue;
      const k = 1 - (now - tr[i].t) / TOUCH_TRAIL_MS;
      if (k <= 0) continue;
      ctx.strokeStyle = color;
      ctx.lineWidth = (3 + 11 * k) * wide;
      ctx.beginPath();
      ctx.moveTo(tr[i - 1].x, tr[i - 1].y);
      ctx.lineTo(tr[i].x, tr[i].y);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// A bright flash along the cut line, for a moment after a fruit is cut.
function drawSlashes(now) {
  g.slashes = g.slashes.filter((sl) => now - sl.t0 < 220);
  ctx.save();
  ctx.lineCap = "round";
  for (const sl of g.slashes) {
    const k = Math.max(0, (now - sl.t0) / 220);
    const L = sl.r * (1.6 + k * 1.2);
    const dx = Math.cos(sl.angle) * L, dy = Math.sin(sl.angle) * L;
    ctx.strokeStyle = `rgba(255,255,255,${1 - k})`;
    ctx.lineWidth = 7 * (1 - k) + 1;
    ctx.beginPath();
    ctx.moveTo(sl.x - dx, sl.y - dy);
    ctx.lineTo(sl.x + dx, sl.y + dy);
    ctx.stroke();
  }
  ctx.restore();
}

// ---------- Demo controls: the mouse is the right hand ----------
const dm = { x: 0.7, y: 0.4 };
if (DEMO) window.addEventListener("pointermove", (e) => { dm.x = e.clientX / view.W; dm.y = e.clientY / view.H; });
function demoBodies() {
  const b = fakeBody(view.W * 0.5);
  const sh = b[12];
  const w = { x: dm.x * view.W, y: dm.y * view.H };
  b[14] = { x: sh.x + (w.x - sh.x) * 0.5, y: sh.y + (w.y - sh.y) * 0.5 };
  b[16] = w;
  return [b];
}

// ---------- Game interface ----------

export const swordGame = {
  id: "sword",
  title: "חרב הפירות",
  icon: "🗡️",
  accent: "#38bdf8",
  best: () => { const b = loadBest(); return b ? `🏆 ${b}` : ""; },
  records: () => scores.table("sword", SCORES),
  touch: {
    players: "שחקן אחד · מגע",
    desc: "החליקו את האצבע מהר על המסך כדי לחתוך פירות. רק החלקה מהירה חותכת. פרי שנופל מוריד חיים, ופצצה אסור לחתוך!",
  },
  players: "שחקן אחד",
  desc: "חרב זוהרת ביד שמניפים. פירות נזרקים אליכם: הניפו את החרב וחתכו אותם. פרי שנופל שלם מוריד חיים, ופצצה אסור לחתוך!",

  start(now) {
    for (const f of FRUITS) spriteOf(f.e); // draw the fruit images up front
    spriteOf("💣");
    Object.assign(g, {
      state: "calibrate", score: 0, lives: START_LIVES, items: [], pieces: [], drops: [],
      blades: [null, null], trails: [[], []], waves: 0, flash: 0, boom: null, msgUntil: 0,
      hand: null, act: [0, 0], switchSince: null, slashes: [], ftrail: [],
    });
    g.best = loadBest();
    g.prevBest = g.best;
    demo.bodies = demoBodies;
    gate.reset();
    updateHud();
  },

  update(now) {
    const p = input.touch ? null : me(now);
    const stamp = poseStamp();
    if (input.touch) {
      // Finger trail; each move is checked as a slash.
      if (pointer.down) {
        const last = g.ftrail[g.ftrail.length - 1];
        const cur = { x: pointer.x, y: pointer.y, t: now };
        if (last && last.down && now - last.t < 120 && g.state === "play") touchSlash(last, cur);
        cur.down = true;
        g.ftrail.push(cur);
      } else if (g.ftrail.length && g.ftrail[g.ftrail.length - 1].down) {
        g.ftrail.push({ ...g.ftrail[g.ftrail.length - 1], down: false, t: now });
      }
      g.ftrail = g.ftrail.filter((q) => now - q.t < TOUCH_TRAIL_MS);
    } else if (p && stamp !== g.lastStamp) {
      g.lastStamp = stamp;
      const cur = makeBlades(p, stamp);
      trackActivity(cur, stamp);
      pickHand(cur, stamp);
      const k = g.hand;
      if (k != null) {
        if (g.state === "play") slash(k, cur[k], stamp);
        if (cur[k]) g.trails[k].push({ ax: cur[k].a.x, ay: cur[k].a.y, x: cur[k].b.x, y: cur[k].b.y, t: stamp });
      }
      cur.forEach((bl, i) => { g.blades[i] = bl || g.blades[i]; });
    }

    if (g.state === "calibrate") {
      if (gate.update(now, input.touch || !!p)) {
        g.state = "play";
        g.nextWave = now + 500;
        sfx.go();
      }
      return;
    }
    if (g.state === "over") return;
    if (g.msgUntil && now > g.msgUntil) { banner(""); g.msgUntil = 0; }

    if (g.state === "play") {
      if (now >= g.nextWave) wave(now, p);
      // Fruit that fell back down uncut costs a life.
      for (const it of g.items) {
        if (it.cut || it.gone || now < it.t0) continue;
        const pos = posOf(it, now);
        const falling = (now - it.t0) / 1000 > -it.vy / it.gr;
        if (falling && pos.y > view.H + it.r) {
          it.gone = true;
          if (!it.bomb) {
            g.lives--;
            sfx.bad();
            fx.shake(8, 300);
            fx.flash("244,63,94", 0.3, 300);
            fx.burst(Math.min(view.W - 20, Math.max(20, pos.x)), view.H - 10, "#fb7185", 10, { speed: 0.5, angle: -Math.PI / 2, spread: 1.4 });
            banner("פרי נפל! 💔", "bad");
            g.msgUntil = now + 800;
            updateHud();
            if (g.lives <= 0) { g.state = "ending"; g.endAt = now + 900; }
          }
        }
      }
    }
    g.items = g.items.filter((it) => !it.cut && !it.gone);
    g.pieces = g.pieces.filter((pc) => now - pc.t0 < 1500);
    g.drops = g.drops.filter((d) => now - d.t0 < 700);

    if (g.state === "ending" && now >= g.endAt) finish();
  },

  draw(now) {
    const { W, H } = view;

    for (const d of g.drops) {
      const s = (now - d.t0) / 1000;
      ctx.globalAlpha = Math.max(0, 1 - s / 0.7);
      ctx.fillStyle = d.c;
      ctx.beginPath();
      ctx.arc(d.x0 + d.vx * s, d.y0 + d.vy * s + 0.5 * H * 1.2 * s * s, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (const pc of g.pieces) {
      const s = (now - pc.t0) / 1000;
      const x = pc.x0 + pc.vx * s, y = pc.y0 + pc.vy * s + 0.5 * pc.gr * s * s;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(pc.angle + pc.spin * s);
      ctx.beginPath();
      ctx.rect(-pc.r * 1.2, pc.side < 0 ? -pc.r * 1.2 : 0, pc.r * 2.4, pc.r * 1.2);
      ctx.clip();
      ctx.rotate(-pc.angle);
      emoji(pc.e, 0, 0, pc.r, pc.rot);
      ctx.restore();
    }

    for (const it of g.items) {
      if (now < it.t0) continue;
      const pos = posOf(it, now);
      if (it.bomb) {
        // Pulsing red warning ring and a sparking fuse
        const pulse = Math.sin(now / 70);
        ctx.save();
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, it.r * (1.25 + 0.1 * pulse), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(239, 68, 68, ${0.12 + 0.08 * pulse})`;
        ctx.fill();
        ctx.strokeStyle = "rgba(239, 68, 68, .95)";
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.restore();
        if (now - (it.sparkAt || 0) > 45) {
          it.sparkAt = now;
          const fx0 = it.r * 0.55, fy0 = -it.r * 0.75, c = Math.cos(pos.rot), sn = Math.sin(pos.rot);
          fx.sparks(pos.x + fx0 * c - fy0 * sn, pos.y + fx0 * sn + fy0 * c, ["#fde68a", "#fb923c"], 2, { speed: 0.25, life: 260 });
        }
      } else {
        const glow = ctx.createRadialGradient(pos.x, pos.y, it.r * 0.3, pos.x, pos.y, it.r * 1.5);
        glow.addColorStop(0, `${it.color}55`);
        glow.addColorStop(1, `${it.color}00`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, it.r * 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
      emoji(it.e, pos.x, pos.y, it.r, pos.rot);
    }

    drawSlashes(now);
    if (input.touch) drawFingerTrail(now);
    else if (g.state !== "calibrate" && g.hand != null) drawBlade(g.hand, now);

    if (g.boom) {
      const s = (now - g.boom.t0) / 1000;
      const R = Math.min(W, H) * (0.15 + s * 1.2);
      const grad = ctx.createRadialGradient(g.boom.x, g.boom.y, 0, g.boom.x, g.boom.y, R);
      grad.addColorStop(0, `rgba(255,255,255,${Math.max(0, 1 - s)})`);
      grad.addColorStop(0.4, `rgba(251,146,60,${Math.max(0, 0.9 - s)})`);
      grad.addColorStop(1, "rgba(239,68,68,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }

    if (g.state === "calibrate") {
      const p = me(now);
      if (p) drawSkeleton(p.b, "rgba(125, 211, 252, .55)", 4);
      if (g.hand != null) drawBlade(g.hand, now);
      gate.draw(now);
    }
  },
};

if (DEMO) { window.__sword = g; window.__swordPos = posOf; } // test hooks
