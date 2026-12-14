// "קפאו!": music plays and everyone dances. When the music stops, everyone
// freezes: the camera catches anyone who moves.
//
// Each player is followed from frame to frame. While the music plays, a meter
// over each player shows how much they dance (standing still is not dancing:
// when the music stops, a player who wasn't dancing is out too). After the
// music stops there is a moment to stop moving; then each player's pose is
// photographed and compared, frame by frame, until the freeze is over.
//
// One player: 3 lives, a point for every round survived (records table).
// A group (2-4): whoever is caught steps out; the last one left wins.

import {
  DEMO, view, ctx, bodies, poseStamp, torso, demo, fakeBody, drawSkeleton, bigText, timeBar, sfx, banner, hud,
  showOver, music,
} from "../core.js";
import { createGate } from "./gate.js";
import { fx } from "../fx.js";
import * as scores from "../scores.js";

const gate = createGate();

const START_LIVES = 3;
const CHECK = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const LIMBS = [15, 16, 27, 28, 13, 14]; // wrists, ankles, elbows: for dancing
const DANCE_MIN = 0.45;  // dance meter needed (torso lengths per second)
const CAUGHT_FRAMES = 3; // frames in a row over the limit
const SCORES = { unit: "סיבובים" };
const COLORS = ["#38bdf8", "#f472b6", "#a3e635", "#facc15"];

const g = {
  state: "calibrate", round: 0, score: 0, lives: START_LIVES, group: false,
  tracks: [], phaseAt: 0, danceUntil: 0, freezeAt: 0, holdUntil: 0, lastStamp: -1, msgUntil: 0, nextId: 0,
};

const rnd = (a, b) => a + Math.random() * (b - a);

// ---------- Following players ----------

function centerOf(b, t) {
  return { x: t.cx, y: (t.sy + t.hy) / 2 };
}

// Match the bodies seen now to the players followed so far (nearest middle).
function follow(now) {
  const list = bodies(now).map((b) => ({ b, t: torso(b) })).filter((p) => p.t);
  const pairs = [];
  list.forEach((p, i) => {
    const c = centerOf(p.b, p.t);
    g.tracks.forEach((tr, j) => {
      const d = Math.hypot(c.x - tr.c.x, c.y - tr.c.y) / tr.len;
      if (d < 1.2) pairs.push([d, i, j]);
    });
  });
  pairs.sort((a, b) => a[0] - b[0]);
  const usedB = new Set(), usedT = new Set();
  for (const [, i, j] of pairs) {
    if (usedB.has(i) || usedT.has(j)) continue;
    usedB.add(i); usedT.add(j);
    update(g.tracks[j], list[i], now);
  }
  list.forEach((p, i) => {
    if (usedB.has(i)) return;
    const tr = { id: g.nextId++, energy: 0, out: false, seen: now, c: centerOf(p.b, p.t), len: p.t.len, prev: null, prevT: now };
    tr.color = COLORS[tr.id % COLORS.length];
    g.tracks.push(tr);
    update(tr, p, now);
  });
  // Forget players gone for a while.
  g.tracks = g.tracks.filter((tr) => now - tr.seen < 1500);
}

function update(tr, p, now) {
  const c = centerOf(p.b, p.t);
  const dt = Math.max(0.01, (now - tr.prevT) / 1000);
  // Dance meter: how fast the hands, feet and elbows move (around the body).
  if (tr.prev) {
    let sum = 0, n = 0;
    for (const k of LIMBS) {
      const a = p.b[k], b = tr.prev[k];
      if (!a || !b) continue;
      sum += Math.hypot(a.x - c.x - (b.x - tr.c.x), a.y - c.y - (b.y - tr.c.y));
      n++;
    }
    const move = Math.hypot(c.x - tr.c.x, c.y - tr.c.y);
    const speed = n ? (sum / n + move) / p.t.len / dt : 0;
    const a = 1 - Math.exp(-dt / 0.7);
    tr.energy += (Math.min(6, speed) - tr.energy) * a;
  }
  tr.b = p.b;
  tr.t = p.t;
  tr.c = c;
  tr.len = p.t.len;
  tr.prev = p.b;
  tr.prevT = now;
  tr.seen = now;
}

const active = () => g.tracks.filter((tr) => !tr.out);

// ---------- Rounds ----------

function limits() {
  const k = Math.min(1, g.round / 12);
  return { limb: 0.36 - 0.12 * k, shift: 0.26 - 0.1 * k };
}

function startDance(now) {
  g.round++;
  g.state = "dance";
  g.phaseAt = now;
  g.danceUntil = now + (g.round === 1 ? rnd(4500, 6500) : rnd(3500, 9000));
  for (const tr of g.tracks) { tr.caught = null; tr.snap = null; tr.over = 0; tr.wobble = 0; }
  music.start();
  banner("💃 רקדו!", "good");
}

function startFreeze(now) {
  g.state = "freeze";
  g.freezeAt = now;
  const grace = Math.max(450, 800 - g.round * 25);
  g.judgeAt = now + grace;
  g.holdUntil = g.judgeAt + Math.min(4500, 2200 + g.round * 200);
  music.stop(true);
  sfx.tick();
  banner("🧊 קפאו!", "bad");
  fx.flash("186,230,253", 0.45, 350);
  // Anyone who was not dancing is out right away.
  for (const tr of active()) {
    if (tr.energy < DANCE_MIN) caught(tr, now, "😴 לא רקדת!");
  }
}

function snapshot(tr) {
  const rel = {};
  for (const k of CHECK) {
    const p = tr.b?.[k];
    if (p) rel[k] = { x: p.x - tr.c.x, y: p.y - tr.c.y };
  }
  tr.snap = { c: { ...tr.c }, len: tr.len, rel };
  tr.over = 0;
}

// How much a frozen player moved since the snapshot, as a fraction of the limit (1 = caught).
function wobble(tr) {
  const s = tr.snap;
  if (!s || !tr.b) return 0;
  const lim = limits();
  const shift = Math.hypot(tr.c.x - s.c.x, tr.c.y - s.c.y) / s.len;
  let limb = 0;
  for (const k of CHECK) {
    const p = tr.b[k], r = s.rel[k];
    if (!p || !r) continue;
    limb = Math.max(limb, Math.hypot(p.x - tr.c.x - r.x, p.y - tr.c.y - r.y) / s.len);
  }
  return Math.max(shift / lim.shift, limb / lim.limb);
}

function caught(tr, now, why = "❌ זזת!") {
  if (tr.caught) return;
  tr.caught = { at: now, why };
  sfx.bad();
  fx.shake(10, 300);
  const x = tr.c.x, y = tr.t ? tr.t.sy - tr.len * 0.9 : tr.c.y;
  fx.burst(x, y, ["#ef4444", "#fff"], 16, { speed: 0.5 });
  if (!g.group) {
    g.lives--;
    fx.flash("239,68,68", 0.4, 350);
    banner(why, "bad");
  }
  updateHud();
}

function endFreeze(now) {
  const players = active();
  const ok = players.filter((tr) => !tr.caught);
  if (!g.group) {
    if (ok.length) {
      g.score++;
      sfx.good();
      fx.text("+1", ok[0].c.x, ok[0].t.sy - ok[0].len, "#4ade80", 0.1);
      banner("✅ מעולה! קפאת", "good");
    }
    updateHud();
    g.state = "result";
    g.resultUntil = now + 1300;
    return;
  }
  // Group: the caught are out; one left = the winner.
  if (players.length && !ok.length) {
    banner("כולם נתפסו! 😅 עוד סיבוב", "bad");
    for (const tr of players) tr.caught = null;
  } else {
    for (const tr of players) if (tr.caught) tr.out = true;
    const out = players.length - ok.length;
    if (ok.length === 1) { // the only one left (the others caught or gone)
      g.winner = ok[0];
      g.state = "ending";
      g.endAt = now + 1800;
      sfx.win();
      fx.confetti();
      banner("🏆 יש מנצח!", "good");
      return;
    }
    banner(out ? `❌ ${out} בחוץ! נשארו ${ok.length}` : "✅ כולם קפאו!", out ? "bad" : "good");
    if (!out) sfx.good();
  }
  g.state = "result";
  g.resultUntil = now + 1600;
  updateHud();
}

function updateHud() {
  if (g.group) hud(`🧊 סיבוב ${g.round}`, `👥 ${active().length} במשחק`);
  else hud(`⭐ ${g.score}`, "❤️".repeat(Math.max(0, g.lives)) || "—");
}

function finish() {
  g.state = "over";
  music.stop();
  if (g.group) {
    const name = g.winner ? `השחקן ${["הכחול", "הוורוד", "הירוק", "הצהוב"][g.winner.id % 4]}` : "";
    showOver("🏆 יש מנצח!", `${g.round} סיבובים`, `${name} הכי קפוא מכולם!`, null, { win: true });
    return;
  }
  const res = scores.submit("freeze", g.score, SCORES);
  const record = scores.isRecord(res);
  if (record) { fx.confetti(); sfx.record(); }
  const b = scores.best("freeze", SCORES)?.v || 0;
  showOver(record ? "🏆 שיא חדש!" : "המשחק נגמר", `${g.score} סיבובים`, `השיא: ${b}`, scores.overExtra("freeze", res, SCORES), {
    win: record,
    share: `🧊 שרדתי ${g.score} סיבובים במשחק "קפאו!" בלי לזוז. נסו אתם 👇`,
  });
}

// ---------- Demo controls: D = dance, 2 = two players, arrows = wobble ----------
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
  const xs = dm.two ? [0.32, 0.68] : [0.5];
  return xs.map((x, i) => {
    const dance = keys.has("d") || (i === 1 && keys.has("f"));
    const wob = keys.has("w") && i === 0;
    const b = fakeBody(view.W * x + (dance ? Math.sin(t * 6 + i) * 20 : 0));
    if (dance) {
      for (const k of [13, 15]) { b[k] = { x: b[k].x - 20 + Math.sin(t * 8 + i) * 30, y: b[k].y - 60 + Math.cos(t * 8) * 40 }; }
      for (const k of [14, 16]) { b[k] = { x: b[k].x + 20 + Math.cos(t * 8 + i) * 30, y: b[k].y - 60 + Math.sin(t * 8) * 40 }; }
    }
    if (wob) b[15] = { x: b[15].x - 70, y: b[15].y - 80 };
    return b;
  });
}

// ---------- Drawing ----------

function drawLights(now) {
  const { W, H } = view;
  const beat = (now / (60000 / 124)) % 1;
  const pulse = Math.pow(1 - beat, 3);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const spots = [
    { x: W * (0.5 + 0.4 * Math.sin(now / 900)), c: "244,114,182" },
    { x: W * (0.5 + 0.4 * Math.sin(now / 700 + 2)), c: "56,189,248" },
    { x: W * (0.5 + 0.4 * Math.sin(now / 1100 + 4)), c: "163,230,53" },
  ];
  for (const s of spots) {
    const gr = ctx.createRadialGradient(s.x, H * 0.15, 0, s.x, H * 0.5, H * 0.8);
    gr.addColorStop(0, `rgba(${s.c},${0.16 + 0.14 * pulse})`);
    gr.addColorStop(1, `rgba(${s.c},0)`);
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
  // Music notes floating up now and then
  if (Math.random() < 0.04) fx.text(["🎵", "🎶", "✨"][Math.floor(Math.random() * 3)], rnd(W * 0.1, W * 0.9), H * 0.85, "#fff", 0.06, 1400);
}

function drawFrost(now) {
  const { W, H } = view;
  const k = Math.min(1, (now - g.freezeAt) / 250);
  ctx.save();
  ctx.fillStyle = `rgba(125,211,252,${0.12 * k})`;
  ctx.fillRect(0, 0, W, H);
  const gr = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
  gr.addColorStop(0, "rgba(224,242,254,0)");
  gr.addColorStop(1, `rgba(224,242,254,${0.45 * k})`);
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

// A small meter over a player's head.
function meter(tr, frac, color, label) {
  const w = Math.max(70, tr.len * 0.9), h = 10;
  const x = tr.c.x - w / 2, y = Math.max(40, tr.t.sy - tr.len * 1.25);
  ctx.save();
  ctx.fillStyle = "rgba(4,6,14,.6)";
  ctx.beginPath();
  ctx.roundRect(x - 3, y - 3, w + 6, h + 6, 8);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w * Math.max(0.03, Math.min(1, frac)), h, 5);
  ctx.fill();
  ctx.restore();
  if (label) bigText(label, tr.c.x, y - 22, 0.045);
}

export const freezeGame = {
  id: "freeze",
  title: "קפאו!",
  icon: "🧊",
  accent: "#38bdf8",
  players: "שחקן אחד או קבוצה",
  desc: "כשהמוזיקה מתנגנת רוקדים. כשהיא נעצרת קופאים! המצלמה תופסת מי שזז, וגם מי שלא רקד.",
  best: () => { const b = scores.best("freeze", SCORES); return b ? `🏆 ${b.v}` : ""; },
  records: () => scores.table("freeze", SCORES),

  start(now) {
    music.stop();
    Object.assign(g, {
      state: "calibrate", round: 0, score: 0, lives: START_LIVES, group: false, tracks: [], winner: null, msgUntil: 0,
    });
    demo.bodies = demoBodies;
    gate.reset();
    updateHud();
  },

  update(now) {
    const stamp = poseStamp();
    if (stamp !== g.lastStamp) { g.lastStamp = stamp; follow(now); }

    switch (g.state) {
      case "calibrate":
        if (gate.update(now, g.tracks.length > 0)) {
          g.group = g.tracks.length >= 2;
          startDance(now);
          updateHud();
        }
        break;
      case "dance":
        if (now >= g.danceUntil) startFreeze(now);
        break;
      case "freeze":
        if (now >= g.judgeAt) {
          for (const tr of active()) {
            if (tr.caught) continue;
            if (!tr.snap) { snapshot(tr); continue; }
            if (tr.lastJudged === stamp) continue;
            tr.lastJudged = stamp;
            tr.wobble = wobble(tr);
            tr.over = tr.wobble > 1 ? tr.over + 1 : 0;
            if (tr.over >= CAUGHT_FRAMES) caught(tr, now);
          }
        }
        if (now >= g.holdUntil) endFreeze(now);
        break;
      case "result":
        if (now >= g.resultUntil) {
          if (!g.group && g.lives <= 0) finish();
          else startDance(now);
        }
        break;
      case "ending":
        if (now >= g.endAt) finish();
        break;
    }
  },

  draw(now) {
    if (g.state === "dance") drawLights(now);
    if (g.state === "freeze") drawFrost(now);

    const hue = (now / 8) % 360;
    for (const tr of g.tracks) {
      if (!tr.b || now - tr.seen > 300) continue;
      let color = "rgba(255,255,255,.6)";
      if (tr.out) color = "rgba(148,163,184,.35)";
      else if (g.state === "dance") color = `hsla(${(hue + tr.id * 90) % 360}, 90%, 65%, .9)`;
      else if (tr.caught) color = "rgba(239,68,68,.9)";
      else if (g.state === "freeze") color = "rgba(186,230,253,.95)";
      drawSkeleton(tr.b, color, tr.out ? 3 : 6);
      if (!tr.t) continue;

      if (tr.out) { bigText("👋 בחוץ", tr.c.x, Math.max(40, tr.t.sy - tr.len), 0.045, "#94a3b8"); continue; }
      if (g.state === "dance") {
        const ok = tr.energy >= DANCE_MIN;
        meter(tr, tr.energy / (DANCE_MIN * 2.2), ok ? "#4ade80" : "#facc15", ok ? "💃" : "זוזו!");
      } else if (g.state === "freeze" || g.state === "result" || g.state === "ending") {
        if (tr.caught) bigText(tr.caught.why, tr.c.x, Math.max(40, tr.t.sy - tr.len * 1.2), 0.06, "#fca5a5");
        else if (g.winner === tr) bigText("👑", tr.c.x, Math.max(40, tr.t.sy - tr.len * 1.3), 0.12);
        else if (g.state === "freeze" && now >= g.judgeAt) {
          const w = Math.min(1, tr.wobble || 0);
          meter(tr, w, w > 0.7 ? "#f87171" : w > 0.4 ? "#facc15" : "#7dd3fc", "🧊");
        } else if (g.state !== "freeze") bigText("✅", tr.c.x, Math.max(40, tr.t.sy - tr.len * 1.2), 0.07);
      }
    }

    if (g.state === "freeze") {
      if (now < g.judgeAt) bigText("🧊 קפאו!", view.W / 2, view.H * 0.22, 0.14 * (1 + 0.15 * Math.max(0, 1 - (now - g.freezeAt) / 200)), "#e0f2fe");
      else timeBar((g.holdUntil - now) / (g.holdUntil - g.judgeAt));
    }
    if (g.state === "calibrate") gate.draw(now);
  },

  stop() { music.stop(); },
};

if (DEMO) window.__freeze = g; // test hook
