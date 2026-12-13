// "צא מהאיקס": square X tiles appear scattered on the screen. When the
// countdown ends, no body point may be inside an X tile.

import {
  DEMO, view, ctx, bodies, demo, fakeBody, dot, bigText, timeBar, sfx, banner, hud, showOver, shuffle,
  loadGesture, thumbsUp,
} from "../core.js";

// Points checked: nose, shoulders, elbows, wrists, hips, knees, ankles.
const CHECK = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const CALIBRATE_MS = 1500;       // fallback only: if hand detection failed to load
const THUMB_CHECK_MS = 120;      // how often to look for a thumbs-up
const THUMB_HITS = 2;            // thumbs-up must be seen this many checks in a row
const COUNTDOWN_MS = 3000;       // 3-2-1 after the thumbs-up
const RESULT_MS = 1400;
const START_LIVES = 3;

const g = {
  state: "calibrate", score: 0, lives: START_LIVES, round: 0,
  cols: 6, rows: 4, xs: new Set(), duck: false,
  roundStart: 0, roundDur: 5000, lastTick: 0, since: null, resultUntil: 0,
  gesture: "loading", thumbAt: 0, thumbHits: 0, countFrom: 0,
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

function startCountdown(now) {
  g.state = "countdown";
  g.countFrom = now;
  g.lastTick = Math.ceil(COUNTDOWN_MS / 1000);
  banner("👍 מתחילים! הורידו את היד", "good");
  sfx.good();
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

  if (good) { g.score++; sfx.good(); } else { g.lives--; sfx.bad(); }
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
  showOver("המשחק נגמר", `${g.score} נקודות`, `השיא שלך: ${g.best}`);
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
  players: "שחקן אחד או יותר",
  desc: "ריבועים עם איקס מופיעים על המסך. הוציאו את כל הגוף מהם לפני שהזמן נגמר. לפעמים צריך להתכופף!",

  start(now) {
    Object.assign(g, { state: "calibrate", score: 0, lives: START_LIVES, round: 0, xs: new Set(), since: null, thumbHits: 0 });
    demo.bodies = demoBodies;
    demo.thumbsUp = () => keys.has("u");
    if (g.gesture !== "ready") {
      g.gesture = "loading";
      loadGesture().then(
        () => { g.gesture = "ready"; },
        (e) => { console.warn("Thumbs-up detection unavailable", e); g.gesture = "failed"; },
      );
    }
    updateHud();
  },

  update(now) {
    switch (g.state) {
      case "calibrate": {
        if (!points(now).length) {
          g.since = null;
          g.thumbHits = 0;
          banner("עמוד כך שכל הגוף ייראה במסך");
          break;
        }
        if (g.gesture === "loading") { banner("טוען זיהוי יד…"); break; }
        if (g.gesture === "failed") {
          // Without hand detection: start after the body is seen for a moment.
          g.since ??= now;
          banner("רואים אותך! מתחילים…");
          if (now - g.since >= CALIBRATE_MS) startCountdown(now);
          break;
        }
        banner("👍 עשו לייק (אגודל למעלה) כדי להתחיל");
        if (now - g.thumbAt >= THUMB_CHECK_MS) {
          g.thumbAt = now;
          g.thumbHits = thumbsUp(now) ? g.thumbHits + 1 : 0;
          if (g.thumbHits >= THUMB_HITS) startCountdown(now);
        }
        break;
      }
      case "countdown": {
        const left = COUNTDOWN_MS - (now - g.countFrom);
        const sec = Math.ceil(left / 1000);
        if (sec < g.lastTick && sec > 0) { g.lastTick = sec; sfx.tick(); }
        if (left <= 0) startRound(now);
        break;
      }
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
      const gap = Math.min(cw, rh) * 0.06;

      for (const t of g.xs) {
        const c = t % g.cols, r = Math.floor(t / g.cols);
        const x = c * cw + gap, y = r * rh + gap, w = cw - 2 * gap, h = rh - 2 * gap;
        ctx.fillStyle = `rgba(239, 68, 68, ${hot.has(t) ? 0.45 + 0.25 * pulse : 0.38})`;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, gap * 1.5);
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,.35)";
        ctx.lineWidth = 2;
        ctx.stroke();

        const s = Math.min(w, h) * 0.32, cx = x + w / 2, cy = y + h / 2;
        ctx.strokeStyle = "rgba(255,255,255,.9)";
        ctx.lineWidth = Math.max(6, s * 0.22);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(cx - s, cy - s); ctx.lineTo(cx + s, cy + s);
        ctx.moveTo(cx + s, cy - s); ctx.lineTo(cx - s, cy + s);
        ctx.stroke();
      }
    }

    for (const p of pts) {
      const bad = playing && inX(p);
      dot(p, bad ? 11 : 8, bad ? "#ef4444" : "#ffffff");
    }

    if (g.state === "countdown") {
      const left = Math.max(0, COUNTDOWN_MS - (now - g.countFrom));
      bigText(String(Math.ceil(left / 1000) || 1), view.W / 2, view.H * 0.4, 0.35, "#facc15");
    }

    if (g.state === "play") {
      const left = Math.max(0, g.roundDur - (now - g.roundStart));
      timeBar(left / g.roundDur);
      bigText(String(Math.ceil(left / 1000)), view.W / 2, view.H * 0.16, 0.2);
    }
  },
};
