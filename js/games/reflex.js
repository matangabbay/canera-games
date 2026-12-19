// "זריזות" (touch only): targets pop up one at a time at random places; tap
// each as fast as you can. The score is the average reaction time, in
// hundredths of a second (lower is better). Tapping too early, missing the
// target or tapping a bomb adds a penalty.

import { DEMO, view, ctx, bigText, sfx, banner, hud, showOver, tapsAfter, tapSeq, underHud } from "../core.js";
import { createGate } from "./gate.js";
import { fx } from "../fx.js";
import * as scores from "../scores.js";

const gate = createGate();

const TARGETS = 20;
const MAX_MS = 1500;       // a target not tapped by then counts as this
const PENALTY_MS = 150;    // tapping too early or off the target
const BOMB_PENALTY = 500;  // tapping a bomb
const BOMB_MS = 900;       // a bomb stays this long
const HIT_PAD = 1.5;       // a tap this many radii from the center still hits
const HIT_MIN = 34;        // ...and never less than this many pixels (fingers are wide)
const SCORES = { low: true, unit: "ממוצע (שנ')", fmt: (v) => (v / 1000).toFixed(2) };

const g = {
  state: "calibrate", n: 0, times: [], penalty: 0, misses: 0, target: null, nextAt: 0, seen: 0, msgUntil: 0,
};

const fmt = (ms) => (ms / 1000).toFixed(2);
const rnd = (a, b) => a + Math.random() * (b - a);

function radius() {
  // Shrinks a little as the round goes on.
  return Math.min(view.W, view.H) * (0.085 - 0.03 * (g.n / TARGETS));
}

function place(r) {
  const { W, H } = view;
  const pad = r + 10, top = 16 + r;
  // Far from the last target, and never under the score or the ✕ button
  // (the ring around the target reaches r + 8, a finger a bit more).
  const near = (x, y) => g.last && Math.hypot(x - g.last.x, y - g.last.y) < Math.min(W, H) * 0.35;
  let x, y, tries = 0;
  do {
    x = rnd(pad, W - pad);
    y = rnd(top, H - pad);
    tries++;
  } while ((underHud(x, y, r + 10, 14) || (tries < 25 && near(x, y))) && tries < 60);
  if (underHud(x, y, r + 10, 14)) { x = W / 2; y = H * 0.6; }
  g.last = { x, y };
  return { x, y };
}

function schedule(now, first = false) {
  g.target = null;
  g.nextAt = now + (first ? 700 : rnd(350, 1100));
}

function show(now) {
  const r = radius();
  const bomb = g.n >= 5 && Math.random() < 0.2 && !g.target?.bomb;
  // t0: frame time (for drawing); shown: the clock taps are stamped with.
  g.target = { ...place(r), r, t0: now, shown: performance.now(), bomb };
}

function avg() {
  return g.times.length ? (g.times.reduce((a, b) => a + b, 0) + g.penalty) / g.times.length : 0;
}

function updateHud() {
  hud(`🎯 ${g.n}/${TARGETS}`, g.times.length ? `⏱ ${fmt(avg())}` : "⏱ —");
}

function say(text, kind, now) {
  banner(text, kind);
  g.msgUntil = now + 650;
}

function hit(now, tapT) {
  const t = g.target;
  const ms = Math.max(0, tapT - t.shown);
  g.times.push(ms);
  g.n++;
  sfx.pop();
  fx.burst(t.x, t.y, ["#fb7185", "#fff", "#fde68a"], 18, { speed: 0.5, size: 6 });
  fx.ring(t.x, t.y, ms < 400 ? "#4ade80" : "#facc15", t.r, t.r * 2.6, 400, 5);
  fx.text(fmt(ms), t.x, t.y - t.r * 1.6, ms < 350 ? "#4ade80" : ms < 550 ? "#fde68a" : "#fb923c", 0.07);
  updateHud();
  if (g.n >= TARGETS) { finish(); return; }
  schedule(now);
}

function finish() {
  g.state = "over";
  g.target = null;
  const a = Math.round(avg());
  const fastest = Math.min(...g.times);
  const res = scores.submit("reflex", a, SCORES);
  const record = scores.isRecord(res, true);
  if (record) { fx.confetti(); sfx.record(); } else sfx.win();
  const extras = [`הכי מהיר: ${fmt(fastest)}`];
  if (g.misses) extras.push(`פספוסים: ${g.misses}`);
  showOver(record ? "🏆 שיא חדש!" : "🎯 סיימת!", `${fmt(a)} שנ'`, `ממוצע תגובה · ${extras.join(" · ")}`,
    scores.overExtra("reflex", res, SCORES), {
      win: record,
      share: `🎯 זמן התגובה הממוצע שלי במשחק הזריזות: ${fmt(a)} שניות. אתם יותר מהירים? 👇`,
    });
}

export const reflexGame = {
  id: "reflex",
  title: "זריזות",
  icon: "🎯",
  accent: "#f43f5e",
  camera: false, // touch only
  players: "שחקן אחד · מגע",
  desc: "מטרות קופצות על המסך: געו בכל אחת הכי מהר שאפשר. 20 מטרות, ציון לפי זמן התגובה הממוצע. אל תיגעו בפצצות!",
  touch: {
    players: "שחקן אחד · מגע",
    desc: "מטרות קופצות על המסך: געו בכל אחת הכי מהר שאפשר. 20 מטרות, ציון לפי זמן התגובה הממוצע. אל תיגעו בפצצות!",
  },
  best: () => { const b = scores.best("reflex", SCORES); return b ? `🏆 ${fmt(b.v)}` : ""; },
  records: () => scores.table("reflex", SCORES),

  start(now) {
    Object.assign(g, { state: "calibrate", n: 0, times: [], penalty: 0, misses: 0, target: null, last: null, msgUntil: 0 });
    gate.reset();
    updateHud();
  },

  update(now) {
    if (g.state === "calibrate") {
      if (gate.update(now, true)) {
        g.state = "play";
        g.seen = tapSeq();
        schedule(now, true);
      }
      return;
    }
    if (g.state !== "play") return;
    if (g.msgUntil && now > g.msgUntil) { banner(""); g.msgUntil = 0; }

    for (const tap of tapsAfter(g.seen)) {
      g.seen = tap.seq;
      const t = g.target;
      if (!t) {
        g.penalty += PENALTY_MS;
        sfx.bad();
        fx.text(`+${fmt(PENALTY_MS)}`, tap.x, tap.y, "#fb7185", 0.06);
        say("מוקדם מדי! ✋", "bad", now);
        continue;
      }
      const d = Math.hypot(tap.x - t.x, tap.y - t.y);
      const reach = Math.max(t.r * HIT_PAD, HIT_MIN);
      if (t.bomb) {
        if (d <= reach) {
          g.penalty += BOMB_PENALTY;
          g.target = null;
          sfx.bang();
          fx.shake(14, 350);
          fx.flash("239,68,68", 0.4, 300);
          fx.sparks(t.x, t.y, ["#fde68a", "#fb923c", "#fff"], 24);
          say(`💣 בום! +${fmt(BOMB_PENALTY)}`, "bad", now);
          schedule(now);
        }
        continue;
      }
      if (d <= reach) { hit(now, tap.t); if (g.state !== "play") return; }
      else {
        g.penalty += PENALTY_MS;
        sfx.tick();
        fx.text(`+${fmt(PENALTY_MS)}`, tap.x, tap.y, "#fb7185", 0.05);
      }
    }

    const t = g.target;
    if (!t && now >= g.nextAt) show(now);
    else if (t && t.bomb && now - t.t0 > BOMB_MS) {
      fx.text("👍", t.x, t.y, "#4ade80", 0.06);
      schedule(now);
    } else if (t && !t.bomb && now - t.t0 > MAX_MS) {
      g.times.push(MAX_MS);
      g.misses++;
      g.n++;
      sfx.bad();
      say("איטי מדי 🐢", "bad", now);
      updateHud();
      if (g.n >= TARGETS) finish();
      else schedule(now);
    }
  },

  draw(now) {
    if (g.state === "calibrate") { gate.draw(now); return; }
    const t = g.target;
    if (!t) return;
    const age = now - t.t0;
    const k = Math.min(1, age / 110);
    const r = t.r * (0.4 + 0.6 * k + 0.08 * Math.sin(Math.min(1, age / 220) * Math.PI));
    ctx.save();
    if (t.bomb) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 60);
      ctx.fillStyle = `rgba(239,68,68,${0.15 + 0.15 * pulse})`;
      ctx.beginPath();
      ctx.arc(t.x, t.y, r * 1.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 4;
      ctx.stroke();
      bigText("💣", t.x, t.y, (r * 1.5) / Math.min(view.W, view.H));
      ctx.restore();
      return;
    }
    // Glow
    const glow = ctx.createRadialGradient(t.x, t.y, r * 0.5, t.x, t.y, r * 2);
    glow.addColorStop(0, "rgba(244,63,94,.45)");
    glow.addColorStop(1, "rgba(244,63,94,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(t.x, t.y, r * 2, 0, Math.PI * 2);
    ctx.fill();
    // Bullseye
    const rings = ["#f43f5e", "#ffffff", "#f43f5e", "#ffffff", "#f43f5e"];
    rings.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(t.x, t.y, r * (1 - i * 0.2), 0, Math.PI * 2);
      ctx.fill();
    });
    // Time left, as a ring around the target
    const left = Math.max(0, 1 - age / MAX_MS);
    ctx.strokeStyle = left > 0.4 ? "rgba(255,255,255,.85)" : "#fb923c";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(t.x, t.y, r + 8, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  },
};

if (DEMO) window.__reflex = g; // test hook
