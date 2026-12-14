// "שוער": balls are kicked at you from the screen (the camera's side) and
// fly into the scene toward a spot within your reach. A dashed circle shows
// where each ball will arrive: put a hand there when it does. Behind you is
// the goal: a ball that gets past you is a goal.
//
// One player: 3 goals and the game is over; a point per save (records).
// Two players (each in a half of the picture): 10 shots each, in turns; the
// one with more saves wins.

import {
  DEMO, view, ctx, bodies, torso, demo, fakeBody, drawSkeleton, bigText, sfx, banner, hud, showOver,
} from "../core.js";
import { createGate } from "./gate.js";
import { fx } from "../fx.js";
import * as scores from "../scores.js";

const gate = createGate();

const START_LIVES = 3;
const DUO_SHOTS = 10;     // shots per player in a two-player match
const PLAYER_D = 4;       // depth of the player (see the dodge game)
const START_D = 1.15;     // depth where a ball appears
const GOAL_D = 5.6;       // depth of the goal behind the player
const HORIZON = 0.45;
const REACH = 0.42;       // a hand this close (torso lengths) to the ball saves it
const EARLY_MS = 200, LATE_MS = 90; // when a save counts, around the arrival
const HANDS = [15, 16, 17, 18, 19, 20, 21, 22]; // wrists and fingers
const SCORES = { unit: "הצלות" };
const TEAM = [
  { emoji: "🔵", name: "הכחול", color: "#38bdf8" },
  { emoji: "🟠", name: "הכתום", color: "#fb923c" },
];

const g = {
  state: "calibrate", duo: false, saves: [0, 0], shots: [0, 0], lives: START_LIVES, balls: [],
  nextShot: 0, turn: 0, msgUntil: 0, endAt: 0, netShake: 0,
};

const rnd = (a, b) => a + Math.random() * (b - a);

// Players: the biggest bodies (two at most), left to right.
function players(now) {
  return bodies(now)
    .map((b) => ({ b, t: torso(b) }))
    .filter((p) => p.t && p.b[11] && p.b[12])
    .sort((a, b) => b.t.len - a.t.len)
    .slice(0, g.duo ? 2 : 1)
    .sort((a, b) => a.t.cx - b.t.cx);
}

// ---------- 3D ----------

const vp = () => ({ x: view.W / 2, y: view.H * HORIZON });
function project(x, y, d) {
  const v = vp(), s = PLAYER_D / d;
  return { x: v.x + (x - v.x) * s, y: v.y + (y - v.y) * s, s };
}
const depthOf = (b, now) => START_D + ((PLAYER_D - START_D) * (now - b.t0)) / (b.t1 - b.t0);

// ---------- Shots ----------

function shoot(now, list) {
  const who = g.duo ? g.turn : 0;
  const p = list[who] || list[0];
  if (!p) return;
  const L = p.t.len;
  const sh = { x: (p.b[11].x + p.b[12].x) / 2, y: (p.b[11].y + p.b[12].y) / 2 };
  const n = g.shots[0] + g.shots[1];
  const side = Math.random() < 0.5 ? -1 : 1;
  const wide = Math.min(1, n / 15); // later shots go wider and higher/lower
  const x = sh.x + side * rnd(0.3, 0.9 + 0.7 * wide) * L;
  const y = sh.y + rnd(-0.9 - 0.3 * wide, 0.9 + 0.2 * wide) * L;
  const travel = g.duo ? 1700 : Math.max(950, 1900 - n * 35);
  g.balls.push({
    who, x: Math.min(view.W - 20, Math.max(20, x)), y: Math.min(view.H - 20, Math.max(40, y)), r: 0.3 * L, L,
    t0: now, t1: now + travel, done: false, spin: rnd(-8, 8),
  });
  g.shots[who]++;
  sfx.whoosh();
  if (g.duo) g.turn = 1 - g.turn;
  g.nextShot = now + (g.duo ? 2300 : Math.max(1100, 2300 - n * 40));
}

// A hand of the right player near the ball when it arrives?
function saved(b, list) {
  const p = g.duo ? list[b.who] : list[0];
  if (!p) return false;
  return HANDS.some((k) => {
    const q = p.b[k];
    return q && Math.hypot(q.x - b.x, q.y - b.y) <= b.r + REACH * b.L;
  });
}

function save(b, now) {
  b.done = true;
  b.saved = { at: now, vx: (b.x - vp().x) * 2.2 + rnd(-200, 200), vy: -view.H * rnd(0.8, 1.3) };
  g.saves[b.who]++;
  sfx.good();
  sfx.pop();
  fx.burst(b.x, b.y, ["#fff", "#4ade80", "#fde68a"], 20, { speed: 0.6 });
  fx.ring(b.x, b.y, "#4ade80", b.r, b.r * 3.2, 450, 6);
  fx.text(["🧤 הצלה!", "🧱 חומה!", "🙌 איזו עצירה!"][Math.floor(Math.random() * 3)], b.x, b.y - b.r * 2, "#4ade80", 0.07);
  updateHud();
}

function goal(b, now) {
  b.done = true;
  b.goal = now;
  g.netShake = now;
  sfx.bad();
  fx.flash("239,68,68", 0.35, 300);
  fx.shake(10, 300);
  banner(g.duo ? `⚽ גול על ${TEAM[b.who].name}!` : "⚽ גול!", "bad");
  g.msgUntil = now + 900;
  if (!g.duo) g.lives--;
  updateHud();
}

function updateHud() {
  if (g.duo) hud(`🔵 ${g.saves[0]} : ${g.saves[1]} 🟠`, `⚽ ${g.shots[0] + g.shots[1]}/${DUO_SHOTS * 2}`);
  else hud(`🧤 ${g.saves[0]}`, "❤️".repeat(Math.max(0, g.lives)) || "—");
}

function finish() {
  g.state = "over";
  if (g.duo) {
    const [a, b] = g.saves;
    const tie = a === b;
    const w = a > b ? 0 : 1;
    if (!tie) { fx.confetti(); sfx.win(); }
    showOver(tie ? "תיקו! 🤝" : `${TEAM[w].emoji} ${TEAM[w].name} ניצח! 🏆`, `🔵 ${a} : ${b} 🟠`, `הצלות מתוך ${DUO_SHOTS} בעיטות לכל שוער`, null, {
      win: !tie,
      share: `🥅 קרב שוערים: ${a} מול ${b} הצלות! מי ינצח אתכם? 👇`,
    });
    return;
  }
  const s = g.saves[0];
  const res = scores.submit("keeper", s, SCORES);
  const record = scores.isRecord(res);
  if (record) { fx.confetti(); sfx.record(); }
  const best = scores.best("keeper", SCORES)?.v || 0;
  showOver(record ? "🏆 שיא חדש!" : "המשחק נגמר", `${s} הצלות`, `השיא: ${best}`, scores.overExtra("keeper", res, SCORES), {
    win: record,
    share: `🥅 עצרתי ${s} כדורים בשוער! נסו לעבור אותי 👇`,
  });
}

// ---------- Ball picture (drawn once) ----------
let ballImg = null;
function ballSprite() {
  if (ballImg) return ballImg;
  const S = 128, c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d"), m = S / 2, R = S * 0.47;
  const gr = x.createRadialGradient(m - R * 0.35, m - R * 0.4, R * 0.1, m, m, R);
  gr.addColorStop(0, "#ffffff");
  gr.addColorStop(0.7, "#e5e7eb");
  gr.addColorStop(1, "#9ca3af");
  x.fillStyle = gr;
  x.beginPath(); x.arc(m, m, R, 0, Math.PI * 2); x.fill();
  x.save();
  x.beginPath(); x.arc(m, m, R, 0, Math.PI * 2); x.clip();
  const pent = (cx, cy, r, rot) => {
    x.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = rot + (i * 2 * Math.PI) / 5;
      x.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    x.closePath();
    x.fillStyle = "#111827";
    x.fill();
  };
  pent(m, m, R * 0.3, -Math.PI / 2);
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5 + Math.PI / 5;
    pent(m + Math.cos(a) * R * 0.85, m + Math.sin(a) * R * 0.85, R * 0.26, a);
  }
  x.restore();
  x.strokeStyle = "rgba(0,0,0,.5)";
  x.lineWidth = 3;
  x.beginPath(); x.arc(m, m, R, 0, Math.PI * 2); x.stroke();
  ballImg = c;
  return c;
}

function drawBall(x, y, r, rot, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.drawImage(ballSprite(), -r, -r, r * 2, r * 2);
  ctx.restore();
}

// The goal behind the players: posts, crossbar and a net.
function drawGoal(now) {
  const { W, H } = view;
  const shake = Math.max(0, 1 - (now - g.netShake) / 500);
  const wob = shake * Math.sin(now / 25) * 6;
  const c = (x, y) => project(x, y, GOAL_D);
  const x0 = W * 0.02, x1 = W * 0.98, y0 = H * 0.02, y1 = H * 1.05;
  const a = c(x0, y0), b = c(x1, y0), d = c(x0, y1), e = c(x1, y1);
  ctx.save();
  // Net
  ctx.strokeStyle = `rgba(255,255,255,${0.13 + 0.25 * shake})`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i <= 16; i++) {
    const x = a.x + ((b.x - a.x) * i) / 16 + wob * Math.sin(i);
    ctx.moveTo(x, a.y); ctx.lineTo(x, d.y);
  }
  for (let i = 0; i <= 10; i++) {
    const y = a.y + ((d.y - a.y) * i) / 10 + wob * Math.cos(i);
    ctx.moveTo(a.x, y); ctx.lineTo(b.x, y);
  }
  ctx.stroke();
  // Frame
  ctx.strokeStyle = "rgba(255,255,255,.85)";
  ctx.lineWidth = 8;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(d.x, d.y); ctx.lineTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(e.x, e.y);
  ctx.stroke();
  ctx.restore();
}

// ---------- Demo: K = the keeper catches everything ----------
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
  const xs = dm.two ? [0.3, 0.7] : [0.5];
  const list = xs.map((x) => fakeBody(view.W * x));
  if (keys.has("k")) {
    const now = performance.now();
    for (const b of g.balls) {
      if (b.done || b.t1 - now > 150) continue;
      const body = list[g.duo ? b.who : 0];
      if (body) body[b.x < body[0].x ? 15 : 16] = { x: b.x, y: b.y };
    }
  }
  return list;
}

export const keeperGame = {
  id: "keeper",
  title: "שוער",
  icon: "🥅",
  accent: "#a3e635",
  players: "שחקן אחד או שניים",
  desc: "כדורים נבעטים אליכם מהמסך. עיגול מקווקו מראה לאן הכדור יגיע: שימו שם יד בזמן! לבד: 3 גולים ונגמר. שניים: 10 בעיטות לכל שוער.",
  best: () => { const b = scores.best("keeper", SCORES); return b ? `🏆 ${b.v}` : ""; },
  records: () => scores.table("keeper", SCORES),

  start(now) {
    Object.assign(g, {
      state: "calibrate", duo: false, saves: [0, 0], shots: [0, 0], lives: START_LIVES, balls: [], turn: 0, msgUntil: 0,
    });
    demo.bodies = demoBodies;
    gate.reset();
    updateHud();
  },

  update(now) {
    if (g.state === "calibrate") {
      const n = bodies(now).filter((b) => torso(b)).length;
      if (gate.update(now, n > 0)) {
        g.duo = n >= 2;
        g.state = "play";
        g.nextShot = now + 600;
        updateHud();
      }
      return;
    }
    if (g.state === "over") return;
    if (g.msgUntil && now > g.msgUntil) { banner(""); g.msgUntil = 0; }
    const list = players(now);

    for (const b of g.balls) {
      if (b.done) continue;
      if (now >= b.t1 - EARLY_MS && saved(b, list)) save(b, now);
      else if (now > b.t1 + LATE_MS) goal(b, now);
    }
    g.balls = g.balls.filter((b) => !b.done || now - (b.saved?.at ?? b.goal) < 1200);

    if (g.state === "play") {
      const doneAll = g.duo && g.shots[0] >= DUO_SHOTS && g.shots[1] >= DUO_SHOTS;
      if ((!g.duo && g.lives <= 0) || (doneAll && g.balls.every((b) => b.done))) {
        g.state = "ending";
        g.endAt = now + 1000;
      } else if (!doneAll && now >= g.nextShot && list.length) shoot(now, list);
    }
    if (g.state === "ending" && now >= g.endAt) finish();
  },

  draw(now) {
    drawGoal(now);
    const list = players(now);
    list.forEach((p, i) => drawSkeleton(p.b, g.duo ? TEAM[i].color : "rgba(255,255,255,.7)", 6));
    // Gloves on the wrists
    for (const p of list) for (const k of [15, 16]) if (p.b[k]) bigText("🧤", p.b[k].x, p.b[k].y, 0.05);

    // Balls that went in (behind the player) first, then the rest.
    const sorted = [...g.balls].sort((a, b) => (b.goal ? 1 : 0) - (a.goal ? 1 : 0));
    for (const b of sorted) {
      if (b.saved) {
        const s = (now - b.saved.at) / 1000;
        const x = b.x + b.saved.vx * s, y = b.y + b.saved.vy * s + 0.5 * view.H * 2.2 * s * s;
        drawBall(x, y, b.r * (1 + s * 1.5), b.spin * (now - b.t0) / 1000, Math.max(0, 1 - s / 1.1));
        continue;
      }
      const d = b.goal ? PLAYER_D + ((GOAL_D - PLAYER_D) * Math.min(1, (now - b.goal) / 250)) : depthOf(b, now);
      const c = project(b.x, b.y, d);
      if (!b.done) {
        // Where it will arrive
        const k = Math.min(1, Math.max(0, (d - START_D) / (PLAYER_D - START_D)));
        ctx.save();
        ctx.setLineDash([12, 9]);
        ctx.lineDashOffset = -now / 25;
        ctx.lineWidth = 3 + 3 * k;
        ctx.strokeStyle = g.duo ? TEAM[b.who].color : `rgba(163,230,53,${0.5 + 0.5 * k})`;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + REACH * b.L * 0.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      // Shadow-ish glow so the ball reads well over the camera picture
      const near = d < PLAYER_D;
      drawBall(c.x, c.y, b.r * c.s, (b.spin * (now - b.t0)) / 1000, near ? 0.55 + 0.4 * ((d - START_D) / (PLAYER_D - START_D)) : 0.9);
    }
    if (g.state === "calibrate") gate.draw(now);
  },
};

if (DEMO) window.__keeper = g; // test hook
