// "צא מהאיקס": square X tiles appear scattered on the screen. When the
// countdown ends, no body point may be inside an X tile.

import {
  DEMO, view, ctx, bodies, demo, fakeBody, dot, drawSkeleton, bigText, timeBar, sfx, banner, hud, showOver, shuffle,
} from "../core.js";
import { createGate } from "./gate.js";
import { fx } from "../fx.js";

const gate = createGate();

// Points checked: nose, shoulders, elbows, wrists, hips, knees, ankles.
const CHECK = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const RESULT_MS = 1400;
const START_LIVES = 3;

const g = {
  state: "calibrate", score: 0, lives: START_LIVES, round: 0,
  cols: 6, rows: 4, xs: new Set(), duck: false,
  roundStart: 0, roundDur: 5000, lastTick: 0, resultUntil: 0, order: new Map(), resultAt: 0, good: false,
  best: Number(localStorage.getItem("best")) || 0,
};

// All visible body points of everyone in the picture, inside the screen.
function points(now) {
  const { W, H } = view;
  const pts = [];
  for (const b of bodies(now)) {
    for (const i of CHECK) {
      const p = b[i];
      if (p && p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H) pts.push({ ...p, head: i === 0 });
    }
  }
  return pts;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const colOf = (p) => clamp(Math.floor((p.x / view.W) * g.cols), 0, g.cols - 1);
const rowOf = (p) => clamp(Math.floor((p.y / view.H) * g.rows), 0, g.rows - 1);
const tileOf = (p) => rowOf(p) * g.cols + colOf(p);
const inX = (p) => g.xs.has(tileOf(p));

function updateHud() {
  hud(`⭐ ${g.score}`, "❤️".repeat(Math.max(0, g.lives)) || "—");
}

// A full-width band of X's above the player's head: they must crouch under it.
function duckPattern(pts) {
  const top = pts.find((p) => p.head) || pts.reduce((a, p) => (p.y < a.y ? p : a));
  const headRow = rowOf(top);
  if (headRow > g.rows - 3) return null; // not enough room to crouch below
  const xs = new Set();
  for (let r = 0; r <= headRow; r++) for (let c = 0; c < g.cols; c++) xs.add(r * g.cols + c);
  return xs;
}

// Scattered X tiles, always including the tiles the player stands in, while
// keeping one clear vertical lane somewhere else so the round can be won.
function scatterPattern(pts) {
  const lane = g.round <= 5 ? 2 : 1;
  const playerCols = new Set(pts.map(colOf));
  const starts = [...Array(g.cols - lane + 1).keys()];
  const free = starts.filter((s) => ![...Array(lane).keys()].some((k) => playerCols.has(s + k)));
  const s = shuffle(free.length ? free : starts)[0];
  const isLane = (c) => c >= s && c < s + lane;

  const candidates = [];
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) if (!isLane(c)) candidates.push(r * g.cols + c);

  const xs = new Set(pts.map(tileOf).filter((t) => !isLane(t % g.cols)));
  const total = g.cols * g.rows;
  const want = Math.min(candidates.length, Math.round(total * Math.min(0.6, 0.28 + g.round * 0.03)));
  for (const t of shuffle(candidates)) {
    if (xs.size >= want) break;
    xs.add(t);
  }
  return xs;
}

function startRound(now) {
  g.round++;
  const landscape = view.W >= view.H;
  g.cols = landscape ? 6 : 4;
  g.rows = landscape ? 4 : 6;

  const pts = points(now);
  let xs = null;
  g.duck = false;
  if (g.round >= 4 && pts.length && Math.random() < 0.3) {
    xs = duckPattern(pts);
    g.duck = !!xs;
  }
  g.xs = xs || scatterPattern(pts);
  // Pop-in order of the tiles (a quick ripple across the screen)
  g.order = new Map(shuffle([...g.xs]).map((t, i) => [t, i]));

  g.roundDur = Math.max(2200, 5000 - (g.round - 1) * 150);
  g.roundStart = now;
  g.lastTick = Math.ceil(g.roundDur / 1000);
  g.state = "play";
  banner(g.duck ? "התכופפו! ⬇️" : "");
  sfx.go();
}

function endRound(now) {
  const pts = points(now);
  let msg, good = false;
  if (!pts.length) msg = "לא רואים אותך! 👀";
  else if (pts.some(inX)) msg = "נתפסת באיקס! ❌";
  else { good = true; msg = ["יופי! ✅", "מעולה! 🔥", "בדיוק בזמן! ⚡"][Math.floor(Math.random() * 3)]; }

  if (good) {
    g.score++;
    sfx.good();
    const head = pts.find((p) => p.head) || pts[0];
    fx.text("+1", head.x, head.y - 50, "#4ade80", 0.1);
    fx.ring(head.x, head.y, "#4ade80", 10, Math.min(view.W, view.H) * 0.25, 550);
    for (const p of pts.filter((_, i) => i % 3 === 0)) fx.burst(p.x, p.y, ["#4ade80", "#bbf7d0"], 5, { speed: 0.3, size: 4 });
  } else {
    g.lives--;
    sfx.bad();
    fx.shake(16);
    fx.flash("244,63,94", 0.35, 400);
    for (const p of pts.filter(inX)) fx.sparks(p.x, p.y, "#fca5a5", 8);
  }
  g.good = good;
  g.resultAt = now;
  updateHud();
  banner(msg, good ? "good" : "bad");
  g.state = "result";
  g.resultUntil = now + RESULT_MS;
}

function finish() {
  g.state = "over";
  if (g.score > g.best) {
    g.best = g.score;
    localStorage.setItem("best", String(g.best));
  }
  const record = g.score > 0 && g.score === g.best && g.score > g.prevBest;
  if (record) { fx.confetti(); sfx.record(); }
  showOver(record ? "🏆 שיא חדש!" : "המשחק נגמר", `${g.score} נקודות`, `השיא שלך: ${g.best}`, null, { win: record });
}

// ---------- Demo controls ----------
const keys = new Set();
const dm = { x: 0.5, crouch: 0 };
if (DEMO) {
  window.addEventListener("keydown", (e) => keys.add(e.key));
  window.addEventListener("keyup", (e) => keys.delete(e.key));
  window.addEventListener("pointermove", (e) => { dm.x = e.clientX / view.W; });
}
function demoBodies() {
  if (keys.has("ArrowLeft")) dm.x = Math.max(0.05, dm.x - 0.012);
  if (keys.has("ArrowRight")) dm.x = Math.min(0.95, dm.x + 0.012);
  dm.crouch = keys.has("ArrowDown") ? 1 : 0;
  return [fakeBody(dm.x * view.W, { crouch: dm.crouch })];
}

// ---------- Game interface ----------

export const xGame = {
  id: "x",
  title: "צא מהאיקס",
  icon: "❌",
  accent: "#fb7185",
  best: () => (g.best ? `🏆 ${g.best}` : ""),
  players: "שחקן אחד או יותר",
  desc: "ריבועים עם איקס מופיעים על המסך. הוציאו את כל הגוף מהם לפני שהזמן נגמר. לפעמים צריך להתכופף!",

  start(now) {
    Object.assign(g, { state: "calibrate", score: 0, lives: START_LIVES, round: 0, xs: new Set(), prevBest: g.best });
    demo.bodies = demoBodies;
    gate.reset();
    updateHud();
  },

  update(now) {
    switch (g.state) {
      case "calibrate":
        if (gate.update(now, points(now).length > 0)) startRound(now);
        break;
      case "play": {
        const left = g.roundDur - (now - g.roundStart);
        const sec = Math.ceil(left / 1000);
        if (sec < g.lastTick && sec > 0) { g.lastTick = sec; sfx.tick(); }
        if (left <= 0) endRound(now);
        break;
      }
      case "result":
        if (now >= g.resultUntil) {
          if (g.lives <= 0) finish();
          else startRound(now);
        }
        break;
    }
  },

  draw(now) {
    const pts = points(now);
    const playing = g.state === "play" || g.state === "result";

    if (playing) {
      const { W, H } = view;
      const cw = W / g.cols, rh = H / g.rows;
      const hot = new Set(pts.filter(inX).map(tileOf));
      const pulse = 0.5 + 0.5 * Math.sin(now / 90);
      const gap = Math.min(cw, rh) * 0.07;
      // After a round won, the tiles fly away.
      const out = g.state === "result" && g.good ? Math.min(1, (now - g.resultAt) / 350) : 0;

      for (const t of g.xs) {
        const c = t % g.cols, r = Math.floor(t / g.cols);
        const age = now - g.roundStart - (g.order.get(t) || 0) * 28;
        if (age < 0) continue;
        const k = Math.min(1, age / 260);
        // ease-out-back: a little overshoot
        const grow = 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
        const sc = Math.max(0.01, grow * (1 - out));
        const x0 = c * cw + gap, y0 = r * rh + gap, w0 = cw - 2 * gap, h0 = rh - 2 * gap;
        const w = w0 * sc, h = h0 * sc, x = x0 + (w0 - w) / 2, y = y0 + (h0 - h) / 2;
        const isHot = hot.has(t) && g.state === "play";

        ctx.save();
        ctx.globalAlpha = Math.min(1, k * 2) * (1 - out);
        // Glow
        ctx.fillStyle = `rgba(244, 63, 94, ${isHot ? 0.35 + 0.3 * pulse : 0.18})`;
        ctx.beginPath();
        ctx.roundRect(x - 6, y - 6, w + 12, h + 12, gap * 2.4);
        ctx.fill();
        // Tile
        const grad = ctx.createLinearGradient(x, y, x, y + h);
        grad.addColorStop(0, `rgba(251, 113, 133, ${isHot ? 0.7 : 0.5})`);
        grad.addColorStop(1, `rgba(190, 18, 60, ${isHot ? 0.72 : 0.5})`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, gap * 1.6);
        ctx.fill();
        ctx.strokeStyle = isHot ? "#fff" : "rgba(255, 228, 230, .55)";
        ctx.lineWidth = isHot ? 3 : 2;
        ctx.stroke();

        const s2 = Math.min(w, h) * 0.26, cx = x + w / 2, cy = y + h / 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(cx - s2, cy - s2); ctx.lineTo(cx + s2, cy + s2);
        ctx.moveTo(cx + s2, cy - s2); ctx.lineTo(cx - s2, cy + s2);
        ctx.strokeStyle = "rgba(255,255,255,.3)";
        ctx.lineWidth = Math.max(10, s2 * 0.45);
        ctx.stroke();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = Math.max(5, s2 * 0.22);
        ctx.stroke();
        ctx.restore();
      }
    }

    for (const b of bodies(now)) drawSkeleton(b, "rgba(255,255,255,.55)", 4);
    for (const p of pts) {
      const bad = playing && inX(p);
      dot(p, bad ? 11 : 8, bad ? "#ef4444" : "#ffffff");
    }

    if (g.state === "calibrate") gate.draw(now);

    if (g.state === "play") {
      const left = Math.max(0, g.roundDur - (now - g.roundStart));
      timeBar(left / g.roundDur);
      // Each second pops in; the last two are red.
      const sec = Math.ceil(left / 1000);
      const ph = 1 - ((left / 1000) % 1 || 1);
      const pop = ph < 0.15 ? 0.7 + 0.5 * (ph / 0.15) : 1.2 - 0.2 * Math.min(1, (ph - 0.15) / 0.3);
      bigText(String(sec), view.W / 2, view.H * 0.16, 0.18 * pop, sec <= 2 ? "#fb7185" : "#fff");
    }
  },
};
