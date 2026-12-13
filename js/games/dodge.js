// "התחמקות": objects fly toward the player in 3D. Each kind needs a different
// move when it arrives: jump over a low hurdle, duck under a high beam, or step
// aside from a tall block aimed at where the player is standing.
//
// Jump and duck are measured against the player's normal standing pose, which
// is learned during the countdown and slowly re-learned while playing.

import {
  DEMO, view, ctx, bodies, poseStamp, torso, demo, fakeBody, drawSkeleton, bigText, sfx, banner, hud, showOver,
} from "../core.js";
import { createGate } from "./gate.js";

const gate = createGate();

const START_LIVES = 3;
const FAR_Z = 12;          // where objects appear (depth units)
const DEPTH = 1.6;         // thickness of each object
const PERSPECTIVE = 0.35;  // how fast things shrink with distance
const HORIZON = 0.3;       // vanishing point height (fraction of the screen)

// Body movement needed, in torso lengths (shoulders-to-hips distance).
const JUMP_RISE = 0.18;    // hips higher than standing by this much
const DUCK_DROP = 0.4;     // shoulders lower than standing by this much
const HEAD_DROP = 0.5;     // ...or the head lower by this much

// When the move is checked, relative to the moment of impact (ms).
const WINDOW = { jump: [-300, 160], duck: [-160, 160], side: [-140, 140] };

const KINDS = {
  jump: { rgb: [251, 146, 60], label: "⬆ קפצו!" },
  duck: { rgb: [168, 85, 247], label: "⬇ התכופפו!" },
  side: { rgb: [239, 68, 68], label: "⬅ זוזו ➡" },
};

const g = {
  state: "calibrate", score: 0, lives: START_LIVES, items: [], samples: [], stand: null,
  nextSpawn: 0, lastImpact: 0, lastStamp: -1, flashUntil: 0, msgUntil: 0, endAt: 0,
  recent: [], best: Number(localStorage.getItem("best-dodge")) || 0,
};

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
    const w = W * 0.36;
    const cx = Math.min(W - w / 2, Math.max(w / 2, p.t.cx));
    rect = { x0: cx - w / 2, x1: cx + w / 2, y0: Math.max(0, head - 0.8 * len), y1: floor };
  }

  const travel = Math.max(1300, 2600 - g.score * 50);
  const impact = Math.max(now + travel, g.lastImpact + 900);
  g.lastImpact = impact;
  g.items.push({ kind, rect, spawnT: impact - travel, impactT: impact, done: false, ok: null, floor });
  g.nextSpawn = now + Math.max(1000, 2400 - g.score * 50);
}

const zOf = (it, now) => (FAR_Z * (it.impactT - now)) / (it.impactT - it.spawnT);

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

function resolve(it, now) {
  it.done = true;
  it.ok = judge(it);
  if (it.ok) {
    g.score++;
    sfx.good();
  } else {
    g.lives--;
    g.flashUntil = now + 350;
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
  if (g.score > g.best) {
    g.best = g.score;
    localStorage.setItem("best-dodge", String(g.best));
  }
  showOver("המשחק נגמר", `${g.score} התחמקויות`, `השיא שלך: ${g.best}`);
}

// ---------- Drawing ----------

function vp() { return { x: view.W / 2, y: view.H * HORIZON }; }

function project(x, y, z) {
  const v = vp();
  const s = 1 / (1 + PERSPECTIVE * Math.max(z, -1.2));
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

function drawFloor(now) {
  const { W, H } = view;
  const v = vp();
  const floorY = g.stand ? Math.min(H, g.stand.hip + 1.7 * g.stand.len) : H * 0.95;
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,.18)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = -6; i <= 6; i++) {
    const x = v.x + (i * W) / 6;
    const t = (H - v.y) / (floorY - v.y);
    ctx.moveTo(v.x, v.y);
    ctx.lineTo(v.x + (x - v.x) * t, H);
  }
  // Cross lines rushing toward the player.
  const speed = 0.004;
  const phase = (now * speed) % 1.5;
  for (let k = 0; k < 10; k++) {
    const z = k * 1.5 - phase;
    if (z < 0) continue;
    const y = project(0, floorY, z).y;
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawItem(it, now) {
  const z = zOf(it, now);
  const { rect: r } = it;
  const [R, G, B] = KINDS[it.kind].rgb;
  const alpha = z < 0 ? Math.max(0, 1 + z / 1.2) : Math.min(1, (FAR_Z - z) / 2 + 0.3);
  if (alpha <= 0) return;
  const c = (k, a = 1) => `rgba(${Math.round(R * k)},${Math.round(G * k)},${Math.round(B * k)},${a * alpha})`;

  const corners = (zz) => [
    project(r.x0, r.y0, zz), project(r.x1, r.y0, zz), project(r.x1, r.y1, zz), project(r.x0, r.y1, zz),
  ];
  const f = corners(z), b = corners(z + DEPTH);

  poly(b, c(0.35));
  poly([f[0], f[1], b[1], b[0]], c(1.1));  // top
  poly([f[3], f[2], b[2], b[3]], c(0.45)); // bottom
  poly([f[0], f[3], b[3], b[0]], c(0.7));  // left
  poly([f[1], f[2], b[2], b[1]], c(0.7));  // right
  poly(f, c(0.95, it.done && !it.ok ? 0.9 : 0.8));

  ctx.strokeStyle = `rgba(255,255,255,${0.7 * alpha})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  f.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.stroke();

  // Hazard stripes on the hurdle and the beam
  if (it.kind !== "side") {
    ctx.save();
    ctx.beginPath();
    f.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.clip();
    ctx.strokeStyle = `rgba(0,0,0,${0.25 * alpha})`;
    ctx.lineWidth = 18 * f[0].s;
    const step = 60 * f[0].s;
    ctx.beginPath();
    for (let x = f[0].x - (f[3].y - f[0].y); x < f[1].x; x += step) {
      ctx.moveTo(x, f[3].y);
      ctx.lineTo(x + (f[3].y - f[0].y), f[0].y);
    }
    ctx.stroke();
    ctx.restore();
  }

  if (z > 0 && !it.done) {
    const cx = (f[0].x + f[1].x) / 2, cy = (f[0].y + f[2].y) / 2;
    bigText(KINDS[it.kind].label, cx, cy, Math.max(0.035, 0.1 * f[0].s));
  }
  if (it.done && it.ok && z > -1) {
    bigText("+1", view.W / 2, view.H * 0.45 - (1 + z) * 60, 0.09, "#4ade80");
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
  players: "שחקן אחד",
  desc: "חפצים עפים אליכם מהמרחק. קפצו מעל מחסום נמוך, התכופפו מתחת לקורה, וזוזו הצידה מבלוק שמכוון אליכם.",

  start(now) {
    Object.assign(g, {
      state: "calibrate", score: 0, lives: START_LIVES, items: [], samples: [], stand: null,
      lastImpact: 0, flashUntil: 0, msgUntil: 0, recent: [],
    });
    demo.bodies = demoBodies;
    gate.reset();
    updateHud();
  },

  update(now) {
    const p = me(now);
    const stamp = poseStamp();
    if (p && stamp !== g.lastStamp) {
      g.lastStamp = stamp;
      sample(p, stamp);
    }

    if (g.state === "calibrate") {
      if (gate.update(now, !!p)) {
        g.state = "play";
        g.nextSpawn = now + 400;
        sfx.go();
      }
      return;
    }
    if (g.state === "over") return;

    if (g.msgUntil && now > g.msgUntil) { banner(""); g.msgUntil = 0; }

    if (g.state === "play" && now >= g.nextSpawn && g.stand && p) spawn(now, p);

    for (const it of g.items) {
      if (!it.done && now > it.impactT + WINDOW[it.kind][1]) resolve(it, now);
    }
    g.items = g.items.filter((it) => zOf(it, now) > -1.3);

    if (g.state === "ending" && now >= g.endAt) finish();
  },

  draw(now) {
    const { W, H } = view;
    if (g.state === "calibrate") {
      const p = me(now);
      if (p) drawSkeleton(p.b, "rgba(255,255,255,.7)", 5);
      gate.draw(now);
      return;
    }

    drawFloor(now);
    const sorted = [...g.items].sort((a, b) => zOf(b, now) - zOf(a, now));
    // Objects still in front of the player are drawn first, then the player,
    // then objects that already flew past (so they cover the player).
    for (const it of sorted) if (zOf(it, now) > 0) drawItem(it, now);
    const p = me(now);
    if (p) drawSkeleton(p.b, "rgba(255,255,255,.75)", 5);
    for (const it of sorted) if (zOf(it, now) <= 0) drawItem(it, now);

    if (now < g.flashUntil) {
      ctx.fillStyle = `rgba(239,68,68,${0.45 * ((g.flashUntil - now) / 350)})`;
      ctx.fillRect(0, 0, W, H);
    }
  },
};

if (DEMO) window.__dodge = g; // test hook
