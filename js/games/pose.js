// "חיקוי תנוחות": a pose appears as a glowing outline drawn over the player
// (arms like a T, a star, a flamingo on one leg...). Get into it before time
// runs out. The closer and faster, the more points.
//
// Each joint is measured around the player's own body: arms from the middle
// of the shoulders, legs from the middle of the hips, in torso lengths. So
// height and distance from the camera don't matter.

import {
  DEMO, view, ctx, bodies, torso, demo, fakeBody, drawSkeleton, dot, bigText, timeBar, sfx, banner, hud, showOver,
} from "../core.js";
import { createGate } from "./gate.js";
import { fx } from "../fx.js";
import * as scores from "../scores.js";

const gate = createGate();

const START_LIVES = 3;
const MATCH = 0.8;      // match needed...
const HOLD_MS = 450;    // ...for this long
const SCORES = { unit: "נקודות" };

// Target joints, in torso lengths, as seen on the screen (x to the right).
// Arms (13/14 elbows, 15/16 wrists) from the middle of the shoulders; legs
// (25/26 knees, 27/28 ankles) from the middle of the hips. Joints not given
// are not checked (drawn hanging down).
const T_ARMS = { 13: [-0.85, 0.03], 15: [-1.6, 0.03], 14: [0.85, 0.03], 16: [1.6, 0.03] };
const POSES = [
  { label: "✈️ מטוס", j: T_ARMS },
  { label: "🙌 ידיים למעלה", j: { 13: [-0.55, -0.65], 15: [-0.9, -1.35], 14: [0.55, -0.65], 16: [0.9, -1.35] } },
  { label: "💪 שרירים", j: { 13: [-0.85, 0.05], 15: [-0.85, -0.7], 14: [0.85, 0.05], 16: [0.85, -0.7] } },
  { label: "🤷 ידיים על המותניים", j: { 13: [-0.8, 0.5], 15: [-0.42, 1.0], 14: [0.8, 0.5], 16: [0.42, 1.0] } },
  { label: "↗️ אלכסון", j: { 13: [-0.8, 0.45], 15: [-1.35, 1.0], 14: [0.8, -0.45], 16: [1.35, -1.0] } },
  { label: "↖️ אלכסון הפוך", j: { 13: [-0.8, -0.45], 15: [-1.35, -1.0], 14: [0.8, 0.45], 16: [1.35, 1.0] } },
  { label: "🫶 לב מעל הראש", j: { 13: [-0.7, -0.5], 15: [-0.1, -1.05], 14: [0.7, -0.5], 16: [0.1, -1.05] } },
  { label: "👉 מצביעים ימינה", j: { 13: [-0.8, 0.5], 15: [-0.42, 1.0], 14: [0.85, 0.03], 16: [1.6, 0.03] } },
  { label: "👈 מצביעים שמאלה", j: { 13: [-0.85, 0.03], 15: [-1.6, 0.03], 14: [0.8, 0.5], 16: [0.42, 1.0] } },
  { label: "☝️ יד ימין למעלה", j: { 13: [-0.45, 0.6], 15: [-0.5, 1.2], 14: [0.4, -0.75], 16: [0.4, -1.55] } },
  { label: "☝️ יד שמאל למעלה", j: { 13: [-0.4, -0.75], 15: [-0.4, -1.55], 14: [0.45, 0.6], 16: [0.5, 1.2] } },
  {
    label: "⭐ כוכב", level: 2,
    j: {
      13: [-0.75, -0.45], 15: [-1.35, -0.9], 14: [0.75, -0.45], 16: [1.35, -0.9],
      25: [-0.55, 0.9], 27: [-0.95, 1.75], 26: [0.55, 0.9], 28: [0.95, 1.75],
    },
  },
  {
    label: "🦩 פלמינגו (רגל אחת)", level: 2,
    j: { ...T_ARMS, 25: [-0.3, 0.45], 27: [-0.3, 0.95], 26: [0.2, 0.95], 28: [0.2, 1.85] },
  },
  {
    label: "🏋️ סקוואט", level: 2,
    j: {
      13: [-0.45, 0.25], 15: [-0.2, 0.2], 14: [0.45, 0.25], 16: [0.2, 0.2],
      25: [-0.6, 0.5], 27: [-0.6, 1.15], 26: [0.6, 0.5], 28: [0.6, 1.15],
    },
  },
];
// Where joints that are not part of a pose are drawn (hanging, standing).
const REST = {
  13: [-0.45, 0.6], 15: [-0.5, 1.2], 14: [0.45, 0.6], 16: [0.5, 1.2],
  25: [-0.2, 0.95], 27: [-0.2, 1.85], 26: [0.2, 0.95], 28: [0.2, 1.85],
};
const ARM = new Set([13, 14, 15, 16]);
const WEIGHT = { 13: 1, 14: 1, 15: 1.5, 16: 1.5, 25: 1, 26: 1, 27: 1.2, 28: 1.2 };

const g = {
  state: "calibrate", round: 0, score: 0, lives: START_LIVES, pose: null, roundStart: 0, roundDur: 6000,
  matchSince: null, match: 0, joints: {}, resultUntil: 0, lastTick: 0, recent: [],
};

const rnd = (a, b) => a + Math.random() * (b - a);

// The player = the biggest body.
function me(now) {
  let best = null;
  for (const b of bodies(now)) {
    const t = torso(b);
    if (t && (!best || t.len > best.t.len)) best = { b, t };
  }
  return best;
}

function anchors(p) {
  const b = p.b, t = p.t;
  const sh = { x: (b[11].x + b[12].x) / 2, y: (b[11].y + b[12].y) / 2 };
  const hp = b[23] && b[24] ? { x: (b[23].x + b[24].x) / 2, y: (b[23].y + b[24].y) / 2 } : { x: t.hx, y: t.hy };
  return { sh, hp, L: t.len };
}

// Screen position of a target joint for this player.
function targetPoint(k, a, j) {
  const [x, y] = j[k] || REST[k];
  const o = ARM.has(k) ? a.sh : a.hp;
  return { x: o.x + x * a.L, y: o.y + y * a.L };
}

// 0..1 for each joint of the pose, and the weighted average.
function measure(p) {
  if (!p.b[11] || !p.b[12]) return { match: 0, joints: {} };
  const a = anchors(p);
  const joints = {};
  let sum = 0, wsum = 0;
  for (const k of Object.keys(g.pose.j).map(Number)) {
    const q = p.b[k];
    const w = WEIGHT[k] || 1;
    wsum += w;
    if (!q) { joints[k] = 0; continue; }
    const tp = targetPoint(k, a, g.pose.j);
    const d = Math.hypot(q.x - tp.x, q.y - tp.y) / a.L;
    const s = Math.max(0, Math.min(1, 1 - (d - 0.18) / 0.55));
    joints[k] = s;
    sum += s * w;
  }
  return { match: wsum ? sum / wsum : 0, joints };
}

function pickPose() {
  const pool = POSES.filter((p) => (p.level || 1) <= (g.round >= 3 ? 2 : 1) && !g.recent.includes(p));
  const pose = pool[Math.floor(Math.random() * pool.length)];
  g.recent.push(pose);
  if (g.recent.length > 4) g.recent.shift();
  return pose;
}

function startRound(now) {
  g.round++;
  g.pose = pickPose();
  g.state = "play";
  g.roundStart = now;
  g.roundDur = Math.max(2800, 7000 - (g.round - 1) * 280);
  g.lastTick = Math.ceil(g.roundDur / 1000);
  g.matchSince = null;
  banner("");
  sfx.go();
}

function endRound(now, ok) {
  g.state = "result";
  g.resultUntil = now + 1300;
  const p = me(now);
  const x = p ? p.t.cx : view.W / 2, y = p ? p.t.sy - p.t.len * 1.1 : view.H * 0.3;
  if (ok) {
    const left = Math.max(0, 1 - (now - g.roundStart) / g.roundDur);
    const perfect = g.match >= 0.93;
    const pts = 100 + Math.round(100 * left) + (perfect ? 50 : 0);
    g.score += pts;
    sfx.good();
    fx.text(`+${pts}`, x, y, "#4ade80", 0.1);
    fx.ring(x, p ? p.t.sy : y, "#4ade80", 20, Math.min(view.W, view.H) * 0.35, 550);
    if (perfect) fx.burst(x, y, ["#fde68a", "#fff", "#4ade80"], 24, { speed: 0.6 });
    banner(perfect ? "✨ מושלם!" : ["יופי! ✅", "בול! 🎯", "מעולה! 🔥"][Math.floor(Math.random() * 3)], "good");
  } else {
    g.lives--;
    sfx.bad();
    fx.shake(12, 350);
    fx.flash("239,68,68", 0.35, 300);
    banner("⏱ נגמר הזמן!", "bad");
  }
  updateHud();
}

function updateHud() {
  hud(`⭐ ${g.score}`, "❤️".repeat(Math.max(0, g.lives)) || "—");
}

function finish() {
  g.state = "over";
  const res = scores.submit("pose", g.score, SCORES);
  const record = scores.isRecord(res);
  if (record) { fx.confetti(); sfx.record(); }
  const b = scores.best("pose", SCORES)?.v || 0;
  showOver(record ? "🏆 שיא חדש!" : "המשחק נגמר", `${g.score} נקודות`, `${g.round - 1} תנוחות · השיא: ${b}`,
    scores.overExtra("pose", res, SCORES), {
      win: record,
      share: `🪞 עשיתי ${g.score} נקודות בחיקוי תנוחות! נסו לעבור אותי 👇`,
    });
}

// ---------- Demo: M = strike the pose ----------
const keys = new Set();
if (DEMO) {
  window.addEventListener("keydown", (e) => keys.add(e.key.toLowerCase()));
  window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
}
function demoBodies() {
  const b = fakeBody(view.W * 0.5);
  if (keys.has("m") && g.pose && g.state === "play") {
    const t = torso(b);
    const a = anchors({ b, t });
    for (const k of Object.keys(g.pose.j).map(Number)) b[k] = targetPoint(k, a, g.pose.j);
  }
  return [b];
}

// ---------- Drawing ----------

// The pose to strike: a thick glowing outline over the player (or in the
// middle of the screen while nobody is seen).
function drawGhost(now, p) {
  let a, b;
  if (p && p.b[11] && p.b[12]) { a = anchors(p); b = p.b; }
  else {
    const L = view.H * 0.17;
    a = { sh: { x: view.W / 2, y: view.H * 0.36 }, hp: { x: view.W / 2, y: view.H * 0.36 + L }, L };
  }
  const j = g.pose.j;
  const sw = a.L * 0.37; // half the shoulders, if not seen
  const P = (k) => {
    if (k === 11) return b?.[11] || { x: a.sh.x - sw, y: a.sh.y };
    if (k === 12) return b?.[12] || { x: a.sh.x + sw, y: a.sh.y };
    if (k === 23) return b?.[23] || { x: a.hp.x - sw * 0.6, y: a.hp.y };
    if (k === 24) return b?.[24] || { x: a.hp.x + sw * 0.6, y: a.hp.y };
    return targetPoint(k, a, j);
  };
  const lines = [[11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28], [11, 12], [23, 24], [11, 23], [12, 24]];
  const pulse = 0.5 + 0.5 * Math.sin(now / 160);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const [w, c] of [[a.L * 0.42, `rgba(56,189,248,${0.18 + 0.1 * pulse})`], [a.L * 0.2, "rgba(224,242,254,.55)"]]) {
    ctx.strokeStyle = c;
    ctx.lineWidth = w;
    ctx.beginPath();
    for (const [u, v] of lines) {
      const s = P(u), e = P(v);
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(e.x, e.y);
    }
    ctx.stroke();
  }
  // Head
  ctx.fillStyle = "rgba(224,242,254,.35)";
  ctx.beginPath();
  ctx.arc(a.sh.x, a.sh.y - a.L * 0.5, a.L * 0.24, 0, Math.PI * 2);
  ctx.fill();
  // Target joints: rings to put the hands and feet in
  for (const k of Object.keys(j).map(Number)) {
    if (k !== 15 && k !== 16 && k !== 27 && k !== 28) continue;
    const q = P(k);
    const ok = (g.joints[k] || 0) > 0.7;
    ctx.strokeStyle = ok ? "#4ade80" : "rgba(255,255,255,.9)";
    ctx.lineWidth = 4;
    ctx.setLineDash(ok ? [] : [8, 6]);
    ctx.lineDashOffset = -now / 30;
    ctx.beginPath();
    ctx.arc(q.x, q.y, a.L * 0.2, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawMatch(now) {
  const { W, H } = view;
  const w = Math.min(W * 0.5, 360), h = 16, x = (W - w) / 2, y = H - 46;
  const m = g.match;
  ctx.save();
  ctx.fillStyle = "rgba(4,6,14,.65)";
  ctx.beginPath();
  ctx.roundRect(x - 4, y - 4, w + 8, h + 8, 12);
  ctx.fill();
  ctx.fillStyle = m >= MATCH ? "#4ade80" : m > 0.55 ? "#facc15" : "#f87171";
  ctx.beginPath();
  ctx.roundRect(x, y, Math.max(h, w * m), h, 8);
  ctx.fill();
  // The line to reach
  ctx.fillStyle = "#fff";
  ctx.fillRect(x + w * MATCH - 1, y - 6, 3, h + 12);
  ctx.restore();
  bigText(`התאמה ${Math.round(m * 100)}%`, W / 2, y - 22, 0.045);
}

export const poseGame = {
  id: "pose",
  title: "חיקוי תנוחות",
  icon: "🪞",
  accent: "#22d3ee",
  players: "שחקן אחד",
  desc: "תנוחה מופיעה כצללית זוהרת עליכם. היכנסו אליה לפני שהזמן נגמר: ככל שמהר ומדויק יותר, יותר נקודות.",
  best: () => { const b = scores.best("pose", SCORES); return b ? `🏆 ${b.v}` : ""; },
  records: () => scores.table("pose", SCORES),

  start(now) {
    Object.assign(g, { state: "calibrate", round: 0, score: 0, lives: START_LIVES, pose: null, match: 0, joints: {}, recent: [] });
    demo.bodies = demoBodies;
    gate.reset();
    updateHud();
  },

  update(now) {
    const p = me(now);
    switch (g.state) {
      case "calibrate":
        if (gate.update(now, !!p)) startRound(now);
        break;
      case "play": {
        const m = p ? measure(p) : { match: 0, joints: {} };
        g.match = m.match;
        g.joints = m.joints;
        if (m.match >= MATCH) {
          g.matchSince ??= now;
          if (now - g.matchSince >= HOLD_MS) { endRound(now, true); break; }
        } else g.matchSince = null;
        const left = g.roundDur - (now - g.roundStart);
        const sec = Math.ceil(left / 1000);
        if (sec < g.lastTick && sec > 0) { g.lastTick = sec; if (sec <= 3) sfx.tick(); }
        if (left <= 0) endRound(now, false);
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
    const p = me(now);
    if (g.state === "play") drawGhost(now, p);
    if (p) {
      drawSkeleton(p.b, "rgba(255,255,255,.7)", 5);
      if (g.state === "play") {
        for (const [k, s] of Object.entries(g.joints)) {
          const q = p.b[k];
          if (q) dot(q, 10, s > 0.7 ? "#4ade80" : s > 0.4 ? "#facc15" : "#f87171");
        }
      }
    }
    if (g.state === "calibrate") gate.draw(now);
    if (g.state === "play") {
      const left = Math.max(0, g.roundDur - (now - g.roundStart));
      timeBar(left / g.roundDur);
      drawMatch(now);
      // The pose's name, popping in at the start of the round
      const k = Math.min(1, (now - g.roundStart) / 250);
      bigText(g.pose.label, view.W / 2, view.H * 0.2, 0.085 * (0.7 + 0.3 * k));
      if (g.matchSince != null) {
        const k = Math.min(1, (now - g.matchSince) / HOLD_MS);
        bigText("✋ החזיקו!", view.W / 2, view.H * 0.33, 0.07 * (1 + 0.1 * k), "#4ade80");
      }
    }
  },
};

if (DEMO) window.__pose = g; // test hook
