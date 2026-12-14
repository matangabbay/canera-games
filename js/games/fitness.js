// "אתגר כושר": as many repetitions as you can in 30 seconds; the camera
// counts them. Pick the exercise:
//
//   סקוואטים       the knees come up toward the hips (against the player's own
//                  standing height, learned during the countdown). Half a
//                  squat is enough.
//   קפיצות פיסוק   only the hands count: above the head, then down again.
//   הרמות ברכיים   one knee up, then the other (like running in place, slower).
//   קפיצות במקום   the hips rise a little above their standing height.
//   שכיבות סמיכה   the phone lies on the floor at the player's side. The
//                  shoulders come down toward the hands, measured against the
//                  player's own highest point (so each body calibrates itself).
//                  The 30 seconds start once the player is in a plank.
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
  squat: { label: "סקוואטים", icon: "🏋️", unit: "סקוואטים", hint: "חצי ירידה מספיקה" },
  jacks: { label: "קפיצות פיסוק", icon: "⭐", unit: "קפיצות", hint: "רק הידיים נספרות: למעלה ולמטה" },
  knees: { label: "הרמות ברכיים", icon: "🦵", unit: "הרמות", hint: "ברך ימין, ברך שמאל, וחוזר" },
  jumps: { label: "קפיצות במקום", icon: "🐸", unit: "קפיצות", hint: "קפיצה קטנה מספיקה" },
  pushup: { label: "שכיבות סמיכה", icon: "💪", unit: "שכיבות", hint: "הטלפון על הרצפה, בצד שלכם" },
};
let EX = localStorage.getItem("fit-ex") in EXERCISES ? localStorage.getItem("fit-ex") : "squat";
const scoreId = (ex = EX) => `fit-${ex}`;
const SCORES = () => ({ unit: EXERCISES[EX].unit });

const SQUAT_DROP = 0.28;   // knees this much closer to the hips (of the standing height) = a squat
const JACKS_TOP = 1.35;    // lower hand this many torso lengths above the hips = hands up
const KNEE_LIFT = 0.28;    // one knee higher than the other by this much (torso lengths)
const JUMP_RISE = 0.12;    // hips this many torso lengths above standing = a jump
const PUSH_DROP = 0.4;     // shoulders this much closer to the hands (of the top height) = a push-up

const TEAM = [
  { emoji: "🔵", name: "הכחול", color: "#38bdf8" },
  { emoji: "🟠", name: "הכתום", color: "#fb923c" },
];

const g = { state: "calibrate", duo: false, t0: 0, players: [], lastSec: 0, endAt: 0, plankSince: 0 };

// A body lying down (push-ups): shoulders and hips side by side. Gives the
// same fields as torso() so the meter and counter can be placed the same way.
function flat(b) {
  const sh = [b[11], b[12]].filter(Boolean), hp = [b[23], b[24]].filter(Boolean);
  if (!sh.length || !hp.length) return null;
  const avg = (arr, k) => arr.reduce((s, p) => s + p[k], 0) / arr.length;
  const sx = avg(sh, "x"), sy = avg(sh, "y"), hx = avg(hp, "x"), hy = avg(hp, "y");
  const len = Math.hypot(hx - sx, hy - sy);
  if (len < 20) return null;
  return { sy: Math.min(sy, hy), hy: Math.max(sy, hy), len, cx: (sx + hx) / 2, shY: sy, horiz: Math.abs(hy - sy) < Math.abs(hx - sx) * 0.85 };
}

const lying = () => EX === "pushup" && g.state !== "calibrate";

function visible(now) {
  const shape = lying() ? flat : torso;
  return bodies(now)
    .map((b) => ({ b, t: shape(b) }))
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

// How high the hands are: 0 = by the hips, 1 = about head height.
function armsUp(p) {
  const w = [p.b[15], p.b[16]];
  if (!w[0] || !w[1]) return null;
  const low = Math.max(w[0].y, w[1].y); // the lower hand counts
  return Math.max(0, Math.min(1.2, (p.t.hy - low) / (p.t.len * JACKS_TOP)));
}

// Height difference between the knees, in torso lengths (negative = left knee higher).
function kneeDiff(p) {
  const l = p.b[25], r = p.b[26];
  if (!l || !r) return 0;
  return (l.y - r.y) / p.t.len;
}

// Push-ups: how far the hands are below the shoulders, in torso lengths.
function pushHeight(p) {
  const w = [p.b[15], p.b[16]].filter(Boolean);
  if (!w.length) return null;
  const wy = w.reduce((s, q) => s + q.y, 0) / w.length;
  return (wy - p.t.shY) / p.t.len;
}

// What each exercise measures, learned during the countdown (or, for
// push-ups, while getting into the plank) and drifting slowly afterwards.
function baseline(p) {
  if (EX === "squat") return kneeRise(p);
  if (EX === "jumps") return p.t.hy / p.t.len; // hip height, in torso lengths from the top
  if (EX === "pushup") return pushHeight(p);
  return null;
}

const clamp = (v) => Math.max(0, Math.min(1.2, v));

// 0..1: how far into the move the player is (1 = counts as the "down" half).
function depth(pl, p) {
  switch (EX) {
    case "squat": {
      const r = kneeRise(p);
      return r == null || !pl.stand ? 0 : clamp((pl.stand - r) / (pl.stand * SQUAT_DROP));
    }
    case "jacks": return armsUp(p) ?? 0;
    case "knees": return clamp(Math.abs(kneeDiff(p)) / KNEE_LIFT);
    case "jumps": return pl.stand == null ? 0 : clamp((pl.stand - p.t.hy / p.t.len) / JUMP_RISE);
    case "pushup": {
      const e = pushHeight(p);
      return e == null || !pl.stand || !p.t.horiz ? 0 : clamp((pl.stand - e) / (pl.stand * PUSH_DROP));
    }
  }
  return 0;
}

// Counts the repetitions of one player for one frame.
function track(pl, p, now) {
  const d = depth(pl, p);
  pl.depth = d;
  if (EX === "knees") {
    // Each knee in turn: left, right, left... (the same knee twice counts once).
    const kd = kneeDiff(p);
    const side = kd < -KNEE_LIFT ? "L" : kd > KNEE_LIFT ? "R" : null;
    if (side && side !== pl.side) { pl.side = side; rep(pl, p, now); }
    return;
  }
  if (EX === "pushup" && !p.t.horiz) { pl.down = false; return; } // stood up: nothing counts
  if (!pl.down && d >= 1) { pl.down = true; pl.downAt = now; }
  else if (pl.down && d <= 0.35) { pl.down = false; rep(pl, p, now); }
  // The baseline drifts slowly (stepping closer or farther away). For
  // push-ups the top is the highest point seen, so it only drifts down while up.
  const v = baseline(p);
  if (v == null || pl.stand == null) { if (v != null) pl.stand = v; return; }
  if (EX === "pushup") {
    // A single jumpy frame must not set the top too high, and a top that
    // was set too high comes down again (stuck "down" for 2 s = too high).
    if (v > pl.stand) pl.stand += (v - pl.stand) * 0.3;
    else if (!pl.down) pl.stand += (v - pl.stand) * 0.0015;
    else if (now - pl.downAt > 2000) pl.stand += (v - pl.stand) * 0.01;
  }
  else if (d < 0.2) pl.stand += (v - pl.stand) * 0.02;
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
    if (EX === "knees" && keys.has("a")) {
      const sn = Math.sin(t * Math.PI * (i ? 2 : 2.6));
      const kneeUp = (b[25].y - b[23].y) * 0.75 * Math.abs(sn);
      const j = sn > 0 ? 25 : 26; // alternate knees
      b[j] = { x: b[j].x, y: b[j].y - kneeUp };
      b[j + 2] = { x: b[j + 2].x, y: b[j + 2].y - kneeUp };
    }
    if (EX === "jumps" && k) {
      const up = (b[23].y - b[11].y) * 0.3 * k;
      for (let j = 0; j < b.length; j++) if (b[j]) b[j] = { x: b[j].x, y: b[j].y - up };
    }
    if (EX === "pushup" && g.state !== "calibrate") return plankBody(view.W * x, k);
    if (EX === "jacks" && k) {
      const top = b[0].y - (b[23].y - b[11].y) * 0.5;
      b[15] = { x: b[15].x - 30 * k, y: b[15].y + (top - b[15].y) * k };
      b[16] = { x: b[16].x + 30 * k, y: b[16].y + (top - b[16].y) * k };
    }
    return b;
  });
}

// A body in a push-up seen from the side. k: 0 = arms straight, 1 = down.
function plankBody(cx, k) {
  const { H } = view;
  const S = H * 0.26, floor = H * 0.92;
  const P = (x, y) => ({ x, y });
  const shY = floor - S * (0.95 - 0.55 * k);
  const b = Array(33).fill(null);
  const shX = cx - S * 0.8, hipX = cx + S * 0.4, footX = cx + S * 1.9;
  const hipY = shY + (floor - 0.08 * S - shY) * 0.45;
  b[0] = P(shX - S * 0.35, shY - S * 0.1);
  b[11] = P(shX, shY); b[12] = P(shX + 4, shY + 2);
  b[13] = P(shX - S * 0.25 * k, (shY + floor) / 2); b[14] = P(shX - S * 0.25 * k + 4, (shY + floor) / 2);
  b[15] = P(shX, floor); b[16] = P(shX + 4, floor);
  b[23] = P(hipX, hipY); b[24] = P(hipX + 4, hipY + 2);
  b[25] = P((hipX + footX) / 2, (hipY + floor) / 2); b[26] = P((hipX + footX) / 2 + 4, (hipY + floor) / 2);
  b[27] = P(footX, floor - 0.08 * S); b[28] = P(footX + 4, floor - 0.08 * S);
  return b;
}

// ---------- Drawing ----------

function drawMeter(pl, p) {
  const L = p.t.len;
  // Standing: beside the body. Lying (push-ups): above the hips.
  const h = Math.min(L * (lying() ? 0.8 : 1.6), view.H * 0.45), w = 14;
  const x0 = lying() ? p.t.cx + L * 0.6 : p.t.cx + L * (pl.i === 0 && g.duo ? -1.1 : 1.1);
  const x = Math.max(12, Math.min(view.W - w - 12, x0 - w / 2));
  const y = Math.max(12, Math.min(view.H - h - 12, lying() ? p.t.sy - L * 1.3 : p.t.sy - L * 0.2));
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

function go(now, sound) {
  g.state = "play";
  g.t0 = now;
  g.lastSec = 30;
  if (sound) sfx.go();
  banner(`${EXERCISES[EX].icon} ${EXERCISES[EX].label}! קדימה!`, "good");
  setTimeout(() => { if (g.state === "play") banner(""); }, 1500);
}

export const fitnessGame = {
  id: "fitness",
  title: "אתגר כושר",
  icon: "🏋️",
  accent: "#f59e0b",
  players: "שחקן אחד או שניים",
  desc: "כמה סקוואטים, קפיצות, הרמות ברכיים או שכיבות סמיכה אפשר לעשות ב-30 שניות? המצלמה סופרת לבד. לבד לשיא, או תחרות של שניים.",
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
    Object.assign(g, { state: "calibrate", duo: false, players: [], plankSince: 0 });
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
        const pl = (g.players[i] ??= { i, count: 0, down: false, stand: null, depth: 0, repAt: 0, side: null });
        const v = EX === "pushup" ? null : baseline(p);
        if (gate.counting && v != null) pl.stand = pl.stand == null ? v : pl.stand + (v - pl.stand) * 0.15;
      });
      if (gate.update(now, n > 0)) {
        g.players = g.players.slice(0, g.duo ? 2 : 1);
        if (EX === "pushup") {
          // The clock waits until everyone is down in a plank.
          g.state = "ready";
          g.plankSince = 0;
          banner("💪 רדו לשכיבת סמיכה! הזמן יתחיל כשתהיו למטה", "good");
          return;
        }
        go(now);
      }
      return;
    }
    if (g.state === "ready") {
      const list = visible(now);
      const ok = list.length >= g.players.length && list.every((p) => p.t.horiz && pushHeight(p) != null);
      list.forEach((p, i) => {
        const pl = g.players[i];
        const v = pushHeight(p);
        if (pl && p.t.horiz && v != null) pl.stand = pl.stand == null ? v : pl.stand + (v - pl.stand) * 0.15;
      });
      if (!ok) g.plankSince = 0;
      else if (!g.plankSince) g.plankSince = now;
      else if (now - g.plankSince > 500) go(now, true);
      return;
    }
    if (g.state !== "play") { if (g.state === "ending" && now >= g.endAt) finish(); return; }

    const list = visible(now);
    list.forEach((p, i) => {
      const pl = g.players[i];
      if (pl) track(pl, p, now);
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
      if (!pl || g.state === "calibrate" || g.state === "ready") return;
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
