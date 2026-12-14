// "צא מהאיקס": square X tiles appear scattered on the screen. When the
// countdown ends, no body point may be inside an X tile.
//
// Touch mode: a finer grid and short rounds. The finger (or where it last
// was) must be on a free tile when time runs out. Fewer free tiles and less
// time every round.

import {
  DEMO, view, ctx, bodies, demo, fakeBody, dot, drawSkeleton, bigText, timeBar, sfx, banner, hud, showOver, shuffle,
  input, pointer, recordKey,
} from "../core.js";
import { createGate } from "./gate.js";
import * as scores from "../scores.js";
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
  best: 0,
};
const SCORES = { legacy: "best", unit: "נקודות" };
const loadBest = () => scores.best("x", SCORES)?.v || 0;

// Touch mode: the finger's point (the middle of the screen before the first touch).
function fingerPoint() {
  return pointer.seen ? { x: pointer.x, y: pointer.y, head: true } : { x: view.W / 2, y: view.H / 2, head: true };
}

// All visible body points of everyone in the picture, inside the screen.
function points(now) {
  if (input.touch) return [fingerPoint()];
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

// From this score on the game turns "extreme": barely possible on purpose.
const EXTREME = 20;
const extreme = () => g.score >= EXTREME;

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
  const lane = g.round <= 5 && !extreme() ? 2 : 1;
  const playerCols = new Set(pts.map(colOf));
  const starts = [...Array(g.cols - lane + 1).keys()];
  // Extreme: the one clear column is as far from the player as the screen allows.
  const gap = (st) => Math.min(...[...playerCols].map((c) => (c < st ? st - c : c >= st + lane ? c - st - lane + 1 : 0)));
  let free = starts.filter((st) => gap(st) > 0);
  if (extreme() && playerCols.size) {
    const far = free.filter((st) => gap(st) >= 2);
    if (far.length) free = far;
  }
  const s = shuffle(free.length ? free : starts)[0];
  const isLane = (c) => c >= s && c < s + lane;

  const candidates = [];
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) if (!isLane(c)) candidates.push(r * g.cols + c);

  const xs = new Set(pts.map(tileOf).filter((t) => !isLane(t % g.cols)));
  const total = g.cols * g.rows;
  const want = extreme()
    ? candidates.length // every tile but the clear column
    : Math.min(candidates.length, Math.round(total * Math.min(0.6, 0.28 + g.round * 0.03)));
  for (const t of shuffle(candidates)) {
    if (xs.size >= want) break;
    xs.add(t);
  }
  return xs;
}

// Touch mode: X everywhere except a few free tiles, never next to the finger.
function touchPattern(p) {
  const total = g.cols * g.rows;
  const free = extreme() ? 1 : Math.max(2, Math.round(total * (0.32 - 0.022 * (g.round - 1))));
  const minDist = extreme() ? 3 : 2;
  const pc = colOf(p), pr = rowOf(p);
  const far = [], near = [];
  for (let t = 0; t < total; t++) {
    if (t < g.cols) continue; // top row: under the score and buttons, never free
    const d = Math.max(Math.abs((t % g.cols) - pc), Math.abs(Math.floor(t / g.cols) - pr));
    (d >= minDist ? far : near).push(t);
  }
  const keep = new Set(shuffle(far.length ? far : near).slice(0, free));
  const xs = new Set();
  for (let t = 0; t < total; t++) if (!keep.has(t)) xs.add(t);
  return xs;
}

function startRound(now) {
  g.round++;
  const landscape = view.W >= view.H;
  const ex = extreme();
  g.extreme = ex;
  if (input.touch) {
    // Extreme: smaller tiles, one free tile far from the finger, ~0.6 s.
    g.cols = landscape ? (ex ? 10 : 8) : ex ? 6 : 5;
    g.rows = landscape ? (ex ? 6 : 5) : ex ? 10 : 8;
    g.xs = touchPattern(fingerPoint());
    g.duck = false;
    g.order = new Map(shuffle([...g.xs]).map((t, i) => [t, i]));
    g.roundDur = ex
      ? Math.max(600, 820 - (g.score - EXTREME) * 15)
      : Math.max(900, 2600 - (g.round - 1) * 110);
    g.roundStart = now;
    g.lastTick = Math.ceil(g.roundDur / 1000);
    g.state = "play";
    banner("");
    sfx.go();
    return;
  }
  g.cols = landscape ? 6 : 4;
  g.rows = landscape ? 4 : 6;

  const pts = points(now);
  let xs = null;
  g.duck = false;
  if (g.round >= 4 && pts.length && Math.random() < (ex ? 0.4 : 0.3)) {
    xs = duckPattern(pts);
    g.duck = !!xs;
  }
  g.xs = xs || scatterPattern(pts);
  // Pop-in order of the tiles (a quick ripple across the screen)
  g.order = new Map(shuffle([...g.xs]).map((t, i) => [t, i]));

  // Extreme: one clear column, everything else X, ~1.4 s to get there.
  g.roundDur = ex
    ? Math.max(1400, 1900 - (g.score - EXTREME) * 40)
    : Math.max(2200, 5000 - (g.round - 1) * 150);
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
  else if (pts.some(inX)) msg = input.touch ? "על איקס! ❌" : "נתפסת באיקס! ❌";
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
  // Reaching the extreme score: announce it in the pause, not over the tiles.
  if (good && g.score === EXTREME) {
    msg = "🔥 מצב אקסטרים!";
    fx.shake(10, 300);
  }
  banner(msg, good ? "good" : "bad");
  g.state = "result";
  g.resultUntil = now + (good && g.score === EXTREME ? 1600 : input.touch ? 850 : RESULT_MS);
}

function finish() {
  g.state = "over";
  const res = scores.submit("x", g.score, SCORES);
  g.best = Math.max(g.best, g.score);
  const record = g.score > 0 && scores.isRecord(res);
  if (record) { fx.confetti(); sfx.record(); }
  showOver(record ? "🏆 שיא חדש!" : "המשחק נגמר", `${g.score} נקודות`, `השיא: ${g.best}`, scores.overExtra("x", res, SCORES), { win: record });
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
  best: () => { const b = loadBest(); return b ? `🏆 ${b}` : ""; },
  records: () => scores.table("x", SCORES),
  touch: {
    players: "שחקן אחד · מגע",
    desc: "ריבועי איקס ממלאים את המסך. הזיזו את האצבע לריבוע פנוי לפני שהזמן נגמר. בכל סיבוב פחות ריבועים פנויים ופחות זמן!",
  },
  players: "שחקן אחד או יותר",
  desc: "ריבועים עם איקס מופיעים על המסך. הוציאו את כל הגוף מהם לפני שהזמן נגמר. לפעמים צריך להתכופף!",

  start(now) {
    g.best = loadBest();
    Object.assign(g, { state: "calibrate", score: 0, lives: START_LIVES, round: 0, xs: new Set(), prevBest: g.best, extreme: false });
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
        const age = now - g.roundStart - (g.order.get(t) || 0) * (g.extreme ? 0 : input.touch ? 6 : 28);
        if (age < 0) continue;
        const k = Math.min(1, age / (g.extreme ? 90 : 260));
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

    if (input.touch) {
      // The finger's marker: a glowing ring, red over an X.
      const p = pts[0];
      const bad = playing && inX(p);
      const c = bad ? "#fb7185" : "#4ade80";
      const r = Math.min(view.W, view.H) * 0.045;
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 1.7, 0, Math.PI * 2);
      ctx.fillStyle = bad ? "rgba(251,113,133,.25)" : "rgba(74,222,128,.22)";
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = c;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      dot(p, r * 0.35, c);
    } else {
      for (const b of bodies(now)) drawSkeleton(b, "rgba(255,255,255,.55)", 4);
      for (const p of pts) {
        const bad = playing && inX(p);
        dot(p, bad ? 11 : 8, bad ? "#ef4444" : "#ffffff");
      }
    }

    if (g.state === "calibrate") gate.draw(now);

    if (g.state === "play") {
      const left = Math.max(0, g.roundDur - (now - g.roundStart));
      timeBar(left / g.roundDur);
      // Each second pops in; the last two are red.
      const sec = Math.ceil(left / 1000);
      if (input.touch) {
        // Short rounds: tenths of a second, small, out of the way.
        bigText((left / 1000).toFixed(1), view.W / 2, view.H * 0.1, 0.09, left < 1000 ? "#fb7185" : "#fff");
      } else {
        const ph = 1 - ((left / 1000) % 1 || 1);
        const pop = ph < 0.15 ? 0.7 + 0.5 * (ph / 0.15) : 1.2 - 0.2 * Math.min(1, (ph - 0.15) / 0.3);
        bigText(String(sec), view.W / 2, view.H * 0.16, 0.18 * pop, sec <= 2 ? "#fb7185" : "#fff");
      }
    }
  },
};

if (DEMO) window.__x = g; // test hook
