// "אתגר כושר": as many repetitions as you can in 30 seconds; the camera
// counts them. Pick the exercise: squats or jumping jacks.
//
// Squats: the knees come up toward the hips (measured as the hip-to-knee
// height against the player's own standing height, learned during the
// countdown). Jumping jacks: both hands above the head, then down again.
// One player, or two side by side (each counted separately).

import {
  DEMO, view, ctx, bodies, torso, demo, fakeBody, drawSkeleton, bigText, timeBar, sfx, banner, hud, showOver,
} from "../core.js";
import { createGate } from "./gate.js";
import { fx } from "../fx.js";
import * as scores from "../scores.js";

const gate = createGate();

const DURATION = 30000;
const EXERCISES = {
  squat: { label: "סקוואטים", icon: "🏋️", unit: "סקוואטים", hint: "רדו למטה ועלו חזרה" },
  jacks: { label: "קפיצות פיסוק", icon: "⭐", unit: "קפיצות", hint: "ידיים מעל הראש ולמטה" },
};
let EX = localStorage.getItem("fit-ex") in EXERCISES ? localStorage.getItem("fit-ex") : "squat";
const scoreId = (ex = EX) => `fit-${ex}`;
const SCORES = () => ({ unit: EXERCISES[EX].unit });

const TEAM = [
  { emoji: "🔵", name: "הכחול", color: "#38bdf8" },
  { emoji: "🟠", name: "הכתום", color: "#fb923c" },
];

const g = { state: "calibrate", duo: false, t0: 0, players: [], lastSec: 0, endAt: 0 };

function visible(now) {
  return bodies(now)
    .map((b) => ({ b, t: torso(b) }))
    .filter((p) => p.t)
    .sort((a, b) => b.t.len - a.t.len)
    .slice(0, g.duo ? 2 : 1)
    .sort((a, b) => a.t.cx - b.t.cx);
}

// Hip-to-knee height, in torso lengths (shrinks in a squat).
function kneeRise(p) {
  const k = [p.b[25], p.b[26]].filter(Boolean);
  if (!k.length) return null;
  const ky = k.reduce((s, q) => s + q.y, 0) / k.length;
  return (ky - p.t.hy) / p.t.len;
}

// How high the hands are: 0 = by the hips, 1 = above the head.
function armsUp(p) {
  const w = [p.b[15], p.b[16]];
  if (!w[0] || !w[1]) return null;
  const low = Math.max(w[0].y, w[1].y); // the lower hand counts
  return Math.max(0, Math.min(1.2, (p.t.hy - low) / (p.t.len * 1.6)));
}

// 0..1: how far into the move the player is (1 = the bottom of a squat / hands up).
function depth(pl, p) {
  if (EX === "squat") {
    const r = kneeRise(p);
    if (r == null || !pl.stand) return 0;
    return Math.max(0, Math.min(1.2, (pl.stand - r) / (pl.stand * 0.4)));
  }
  return armsUp(p) ?? 0;
}

function rep(pl, p, now) {
  pl.count++;
  pl.repAt = now;
  sfx.pop();
  const x = p.t.cx, y = p.t.sy - p.t.len * 1.3;
  fx.ring(x, p.t.sy, g.duo ? TEAM[pl.i].color : "#4ade80", 10, p.t.len * 1.6, 420, 5);
  if (pl.count % 10 === 0) {
    sfx.good();
    fx.text(`🔥 ${pl.count}!`, x, y - 40, "#fde68a", 0.08);
  }
  updateHud();
}

function updateHud() {
  const left = g.state === "play" ? Math.max(0, Math.ceil((DURATION - (performance.now() - g.t0)) / 1000)) : 30;
  const ex = EXERCISES[EX];
  if (g.duo) hud(`🔵 ${g.players[0]?.count || 0} : ${g.players[1]?.count || 0} 🟠`, `⏱ ${left}`);
  else hud(`${ex.icon} ${g.players[0]?.count || 0}`, `⏱ ${left}`);
}

function finish() {
  g.state = "over";
  const ex = EXERCISES[EX];
  if (g.duo) {
    const [a, b] = g.players.map((p) => p.count);
    const tie = a === b, w = a > b ? 0 : 1;
    if (!tie) { fx.confetti(); sfx.win(); }
    showOver(tie ? "תיקו! 🤝" : `${TEAM[w].emoji} ${TEAM[w].name} ניצח! 🏆`, `🔵 ${a} : ${b} 🟠`, `${ex.label} ב-30 שניות`, null, {
      win: !tie,
      share: `${ex.icon} קרב ${ex.label}: ${a} מול ${b} ב-30 שניות! מי מכם חזק יותר? 👇`,
    });
    return;
  }
  const n = g.players[0]?.count || 0;
  const res = scores.submit(scoreId(), n, SCORES());
  const record = scores.isRecord(res);
  if (record) { fx.confetti(); sfx.record(); } else sfx.win();
  const best = scores.best(scoreId(), SCORES())?.v || 0;
  showOver(record ? "🏆 שיא חדש!" : "⏱ הזמן נגמר!", `${n} ${ex.unit}`, `ב-30 שניות · השיא: ${best}`, scores.overExtra(scoreId(), res, SCORES()), {
    win: record,
    share: `${ex.icon} עשיתי ${n} ${ex.unit} ב-30 שניות! נסו לעבור אותי 👇`,
  });
}

// ---------- Demo: A = exercise automatically ----------
const keys = new Set();
const dm = { two: false };
if (DEMO) {
  window.addEventListener("keydown", (e) => {
    keys.add(e.key.toLowerCase());
    if (e.key === "2") dm.two = !dm.two;
  });
  window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
}
function demoBodies() {
  const t = performance.now() / 1000;
  const xs = dm.two ? [0.3, 0.7] : [0.5];
  return xs.map((x, i) => {
    const b = fakeBody(view.W * x);
    const k = keys.has("a") ? Math.max(0, Math.sin(t * Math.PI * (i ? 2 : 2.6))) : 0; // 0..1
    if (EX === "squat" && k) {
      const drop = (b[25].y - b[23].y) * 0.6 * k;
      for (const j of [0, 11, 12, 13, 14, 15, 16, 23, 24]) b[j] = { x: b[j].x, y: b[j].y + drop };
    }
    if (EX === "jacks" && k) {
      const top = b[0].y - (b[23].y - b[11].y) * 0.5;
      b[15] = { x: b[15].x - 30 * k, y: b[15].y + (top - b[15].y) * k };
      b[16] = { x: b[16].x + 30 * k, y: b[16].y + (top - b[16].y) * k };
    }
    return b;
  });
}

// ---------- Drawing ----------

function drawMeter(pl, p) {
  const L = p.t.len;
  const h = L * 1.6, w = 14;
  const x = p.t.cx + L * (pl.i === 0 && g.duo ? -1.1 : 1.1) - w / 2;
  const y = p.t.sy - L * 0.2;
  const d = Math.min(1, pl.depth || 0);
  ctx.save();
  ctx.fillStyle = "rgba(4,6,14,.6)";
  ctx.beginPath();
  ctx.roundRect(x - 3, y - 3, w + 6, h + 6, 9);
  ctx.fill();
  ctx.fillStyle = d >= 1 ? "#4ade80" : "#facc15";
  ctx.beginPath();
  ctx.roundRect(x, y + h * (1 - d), w, Math.max(4, h * d), 6);
  ctx.fill();
  ctx.restore();
}

export const fitnessGame = {
  id: "fitness",
  title: "אתגר כושר",
  icon: "🏋️",
  accent: "#f59e0b",
  players: "שחקן אחד או שניים",
  desc: "כמה סקוואטים או קפיצות פיסוק אפשר לעשות ב-30 שניות? המצלמה סופרת לבד. לבד לשיא, או תחרות של שניים.",
  best: () => {
    const b = scores.best(scoreId(), SCORES());
    return b ? `🏆 ${b.v} ${EXERCISES[EX].icon}` : "";
  },
  records: () => {
    const box = document.createElement("div");
    const tabs = document.createElement("div");
    tabs.className = "choice";
    const holder = document.createElement("div");
    const show = (ex) => {
      holder.replaceChildren(scores.table(scoreId(ex), { unit: EXERCISES[ex].unit }));
      tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.ex === ex));
    };
    for (const [id, ex] of Object.entries(EXERCISES)) {
      const b = document.createElement("button");
      b.className = "seg";
      b.dataset.ex = id;
      b.textContent = `${ex.icon} ${ex.label}`;
      b.addEventListener("click", () => show(id));
      tabs.appendChild(b);
    }
    box.append(tabs, holder);
    show(EX);
    return box;
  },
  options: {
    title: "🏋️ בחרו תרגיל",
    choices: () => Object.entries(EXERCISES).map(([id, ex]) => ({
      value: id,
      label: `${ex.icon} ${ex.label}`,
      sub: (() => { const b = scores.best(scoreId(id), { unit: ex.unit }); return `${ex.hint} · ${b ? `השיא: ${b.v}` : "עוד אין שיא"}`; })(),
    })),
    current: () => EX,
    choose: (v) => { EX = v; localStorage.setItem("fit-ex", v); },
  },

  start(now) {
    Object.assign(g, { state: "calibrate", duo: false, players: [] });
    demo.bodies = demoBodies;
    gate.reset();
    updateHud();
  },

  update(now) {
    if (g.state === "calibrate") {
      const n = bodies(now).filter((b) => torso(b)).length;
      g.duo = n >= 2;
      const list = visible(now);
      // Learn the standing pose during the countdown.
      list.forEach((p, i) => {
        const pl = (g.players[i] ??= { i, count: 0, down: false, stand: null, depth: 0, repAt: 0 });
        const r = kneeRise(p);
        if (gate.counting && r != null) pl.stand = pl.stand == null ? r : pl.stand + (r - pl.stand) * 0.15;
      });
      if (gate.update(now, n > 0)) {
        g.players = g.players.slice(0, g.duo ? 2 : 1);
        g.state = "play";
        g.t0 = now;
        g.lastSec = 30;
        banner(`${EXERCISES[EX].icon} ${EXERCISES[EX].label}! קדימה!`, "good");
        setTimeout(() => { if (g.state === "play") banner(""); }, 1500);
      }
      return;
    }
    if (g.state !== "play") { if (g.state === "ending" && now >= g.endAt) finish(); return; }

    const list = visible(now);
    list.forEach((p, i) => {
      const pl = g.players[i];
      if (!pl) return;
      if (pl.stand == null && EX === "squat") { const r = kneeRise(p); if (r != null) pl.stand = r; }
      const d = depth(pl, p);
      pl.depth = d;
      if (!pl.down && d >= 1) pl.down = true;
      else if (pl.down && d <= 0.35) { pl.down = false; rep(pl, p, now); }
      // Standing height drifts slowly (stepping closer or farther away).
      if (EX === "squat" && d < 0.2) { const r = kneeRise(p); if (r != null) pl.stand += (r - pl.stand) * 0.02; }
    });

    const left = DURATION - (now - g.t0);
    const sec = Math.ceil(left / 1000);
    if (sec < g.lastSec) {
      g.lastSec = sec;
      if (sec <= 5 && sec > 0) sfx.tick();
      updateHud();
    }
    if (left <= 0) {
      g.state = "ending";
      g.endAt = now + 900;
      sfx.go();
      banner("⏱ הזמן נגמר!", "bad");
    }
  },

  draw(now) {
    const list = visible(now);
    list.forEach((p, i) => {
      const pl = g.players[i];
      drawSkeleton(p.b, g.duo ? TEAM[i].color : "rgba(255,255,255,.75)", 6);
      if (!pl || g.state === "calibrate") return;
      drawMeter(pl, p);
      const pop = Math.max(0, 1 - (now - pl.repAt) / 250);
      bigText(String(pl.count), p.t.cx, Math.max(50, p.t.sy - p.t.len * 1.2), 0.13 * (1 + 0.35 * pop), pop > 0 ? "#4ade80" : "#fff");
    });
    if (g.state === "calibrate") gate.draw(now);
    if (g.state === "play") {
      const left = Math.max(0, DURATION - (now - g.t0));
      timeBar(left / DURATION);
    }
  },
};

if (DEMO) window.__fit = g; // test hook
