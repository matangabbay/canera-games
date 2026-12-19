// "מרוץ": run in place! Every time a knee comes up (left, right, left...) it
// counts as a step. The faster the steps, the faster the runner on the track.
// One player runs against the clock; two players race each other. Finish
// times go into a records table kept on the phone.
//
// Touch mode: tap the screen as fast as you can; every tap is a step. One
// runner against the clock, with its own records table.

import {
  DEMO, view, ctx, bodies, poseStamp, torso, demo, fakeBody, drawSkeleton, bigText, FONT, EMOJI_FONT, sfx, banner, hud, showOver,
  input, tapsAfter, tapSeq, recordKey,
} from "../core.js";
import { createGate } from "./gate.js";
import { playerName, nameBox } from "../scores.js";
import { fx } from "../fx.js";

const gate = createGate();

// Race lengths (difficulty). The chosen one is remembered on the phone.
const LEVELS = [
  { dist: 25, label: "קל", icon: "🙂" },
  { dist: 50, label: "בינוני", icon: "💪" },
  { dist: 100, label: "קשה", icon: "🔥" },
];
let DIST = Number(localStorage.getItem("race-dist")) || 50; // meters
const STRIDE = 1.5;        // meters per step
const TAP_STRIDE = 0.75;   // touch mode: meters per tap (taps come about twice as fast as steps)
const CADENCE_MS = 1200;   // steps are counted over this window to get the speed
const LIFT = 0.15;         // knee higher than the other by this much (torso lengths) = a step
const MAX_MS = 90000;      // give up after this long
const DONE_MS = 1800;      // pause on the finish before the results
const RECORDS_KEY = () => recordKey("race-records"); // separate table in touch mode
const RECORDS_SHOWN = 10;

const PLAYERS = [
  { name: "הכחול", color: "#60a5fa", emoji: "🔵" },
  { name: "הכתום", color: "#fb923c", emoji: "🟠" },
];

const g = {
  state: "calibrate", runners: [], t0: 0, doneAt: 0, lastStamp: -1, lastFrame: 0,
};

// ---------- Records ----------

// All records are stored together; each one says its distance (older ones
// without a distance were 100 m races).
function allRecords() {
  try { return JSON.parse(localStorage.getItem(RECORDS_KEY())) || []; } catch { return []; }
}
function loadRecords(dist = DIST) {
  return allRecords().filter((r) => (r.dist ?? 100) === dist).sort((a, b) => a.ms - b.ms);
}
function renameRecord(id, name) {
  const all = allRecords();
  const r = all.find((x) => x.id === id);
  if (!r) return;
  r.name = name.trim().slice(0, 16);
  localStorage.setItem(RECORDS_KEY(), JSON.stringify(all));
}
function saveRecord(rec) {
  const keep = LEVELS.flatMap(({ dist }) =>
    (dist === rec.dist ? [...loadRecords(dist), rec].sort((a, b) => a.ms - b.ms) : loadRecords(dist)).slice(0, 50));
  localStorage.setItem(RECORDS_KEY(), JSON.stringify(keep));
  return loadRecords(rec.dist).findIndex((r) => r.id === rec.id) + 1; // place in the table
}

const fmt = (ms) => (ms / 1000).toFixed(2);

function recordsTable(dist = DIST, highlight = []) {
  const list = loadRecords(dist).slice(0, RECORDS_SHOWN);
  if (!list.length) {
    const p = document.createElement("p");
    p.className = "records-empty";
    p.textContent = "עוד אין זמנים. רוצו כדי לקבוע שיא ראשון!";
    return p;
  }
  const table = document.createElement("table");
  table.className = "records";
  const head = table.createTHead().insertRow();
  for (const h of ["#", "שם", "זמן (שנ')", "מרוץ", "תאריך"]) {
    const th = document.createElement("th");
    th.textContent = h;
    head.appendChild(th);
  }
  const body = table.createTBody();
  list.forEach((r, i) => {
    const tr = body.insertRow();
    if (highlight.includes(r.id)) tr.className = "mine";
    const medal = ["🥇", "🥈", "🥉"][i] || String(i + 1);
    const when = new Date(r.date).toLocaleDateString("he-IL", { day: "numeric", month: "numeric" });
    for (const v of [medal, r.name || "—", fmt(r.ms), r.mode === "solo" ? "לבד" : `תחרות ${r.who}`, when]) {
      tr.insertCell().textContent = v;
    }
  });
  return table;
}

// Records screen: a tab per distance.
function recordsScreen() {
  const box = document.createElement("div");
  const tabs = document.createElement("div");
  tabs.className = "choice";
  const holder = document.createElement("div");
  const show = (dist) => {
    holder.replaceChildren(recordsTable(dist));
    tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("active", Number(b.dataset.dist) === dist));
  };
  for (const lv of LEVELS) {
    const b = document.createElement("button");
    b.className = "seg";
    b.dataset.dist = lv.dist;
    b.textContent = `${lv.dist} מ' · ${lv.label}`;
    b.addEventListener("click", () => show(lv.dist));
    tabs.appendChild(b);
  }
  box.append(tabs, holder);
  show(DIST);
  return box;
}

// ---------- Players & steps ----------

// Bodies with a torso, the biggest first (at most two), then left to right.
function visible(now) {
  return bodies(now)
    .map((b) => ({ b, t: torso(b) }))
    .filter((p) => p.t)
    .sort((a, b) => b.t.len - a.t.len)
    .slice(0, 2)
    .sort((a, b) => a.t.cx - b.t.cx);
}

// Match the bodies seen now to the runners, by position on the screen.
function assign(list) {
  const rs = g.runners;
  if (list.length === rs.length) return list.map((p, i) => [rs[i], p]);
  return list.map((p) => {
    const r = rs.reduce((a, r2) => (Math.abs(r2.cx - p.t.cx) < Math.abs(a.cx - p.t.cx) ? r2 : a));
    return [r, p];
  });
}

// Height difference between the knees (ankles if knees are hidden), in torso lengths.
function kneeDiff(p) {
  const [l, r] = p.b[25] && p.b[26] ? [p.b[25], p.b[26]] : [p.b[27], p.b[28]];
  if (!l || !r) return null;
  return (l.y - r.y) / p.t.len; // negative = left knee higher
}

function step(r, p, t) {
  r.cx = p.t.cx;
  r.body = p.b;
  const d = kneeDiff(p);
  if (d == null) return;
  r.diff = d;
  const side = d < -LIFT ? "L" : d > LIFT ? "R" : null;
  if (side && side !== r.side) {
    r.side = side;
    if (g.state === "race" && r.finish == null) {
      r.steps.push(t);
      const knee = p.b[side === "L" ? 25 : 26] || p.b[side === "L" ? 27 : 28];
      if (knee) fx.ring(knee.x, knee.y, r.color, 6, p.t.len * 0.3, 300, 4);
    }
  }
}

function newRunner(i, p) {
  return { ...PLAYERS[i], cx: p.t.cx, body: p.b, side: null, diff: 0, steps: [], v: 0, dist: 0, finish: null };
}

// ---------- Flow ----------

function startRace(now) {
  const list = input.touch ? [] : visible(now);
  const n = Math.max(1, list.length);
  g.runners = list.length ? list.map((p, i) => newRunner(i, p)) : [newRunner(0, { t: { cx: view.W / 2 }, b: [] })];
  g.solo = n === 1;
  g.t0 = now;
  g.lastFrame = now;
  g.state = "race";
  banner(input.touch ? "👆 הקישו מהר!" : "רוצו! 🏃💨", "good");
  g.lastTap = tapSeq();
  setTimeout(() => { if (g.state === "race") banner(""); }, 1200);
  sfx.bang();
  fx.flash("255,255,255", 0.4, 300);
  updateHud();
}

function updateHud() {
  const best = loadRecords()[0];
  if (g.solo !== false && g.runners.length <= 1) hud(`🏆 ${best ? fmt(best.ms) : "—"}`, `🏃 ${DIST} מ'`);
  else hud(`🔵 נגד 🟠`, `🏃 ${DIST} מ'`);
}

function finishRace() {
  g.state = "over";
  const date = new Date().toISOString();
  const ids = [];
  const places = g.runners.map((r) => {
    if (r.finish == null) return null;
    const rec = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ms: r.finish, dist: DIST, date,
      mode: g.solo ? "solo" : "duel", who: r.emoji, name: g.solo ? playerName() : "",
    };
    ids.push(rec.id);
    return saveRecord(rec);
  });
  let table = recordsTable(DIST, ids);

  if (g.solo) {
    const r = g.runners[0];
    if (r.finish != null) {
      // Name box above the table; typing renames this run.
      const box = document.createElement("div");
      box.className = "over-extra-box";
      box.append(nameBox((name) => {
        renameRecord(ids[0], name);
        const t = recordsTable(DIST, ids);
        table.replaceWith(t);
        table = t;
      }), table);
      const place = places[0];
      if (place === 1) { fx.confetti(); sfx.record(); }
      showOver(place === 1 ? "🏆 שיא חדש!" : "🏁 סיימת!", `${fmt(r.finish)} שנ'`, `${DIST} מ' · מקום ${place} בטבלת השיאים`, box, {
        win: place === 1,
        share: `רצתי ${DIST} מטר ב-${fmt(r.finish)} שניות במרוץ 🏃 נסו לנצח אותי!`,
      });
      return;
    }
    showOver("הזמן נגמר ⏱", `${Math.floor(r.dist)} מ'`, "נסו לרוץ מהר יותר כדי להגיע לסיום", table);
    return;
  }
  const done = g.runners.filter((r) => r.finish != null).sort((a, b) => a.finish - b.finish);
  const gap = (Math.round(done[1]?.finish / 10) - Math.round(done[0]?.finish / 10)) * 10; // from the shown (rounded) times
  const tie = done.length === 2 && gap === 0;
  const title = tie ? "תיקו! 🤝" : done.length ? `${done[0].name} ניצח! 🏆` : "אף אחד לא סיים ⏱";
  const big = g.runners.map((r) => `${r.emoji} ${r.finish != null ? fmt(r.finish) : `${Math.floor(r.dist)} מ'`}`).join("   ");
  const sub = `${DIST} מ'` + (done.length === 2 ? ` · הפרש: ${fmt(gap)} שנ'` : "");
  if (done.length) fx.confetti(110);
  showOver(title, big, sub, table, { win: done.length > 0 });
}

// ---------- Drawing ----------

function trackBox() {
  const { W, H } = view;
  const n = Math.max(1, g.runners.length || 1);
  // Touch mode: no camera picture to keep clear, so a big track in the middle.
  const laneH = input.touch ? Math.min(H * 0.24, 130) : Math.min(H * 0.14, 84);
  const top = input.touch ? H * 0.3 : 70, left = W * 0.05, right = W * 0.95;
  return { top, left, right, laneH, n, start: left + 60, finish: right - 50, bottom: top + laneH * n };
}

function drawTrack(now) {
  const tb = trackBox();
  const { top, left, right, laneH, start, finish, bottom } = tb;
  ctx.save();
  const panel = ctx.createLinearGradient(0, top - 10, 0, bottom + 10);
  panel.addColorStop(0, "rgba(28, 33, 56, .82)");
  panel.addColorStop(1, "rgba(10, 13, 26, .86)");
  ctx.fillStyle = panel;
  ctx.beginPath();
  ctx.roundRect(left, top - 10, right - left, bottom - top + 20, 18);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.1)";
  ctx.lineWidth = 1;
  ctx.stroke();
  // Running track surface
  ctx.fillStyle = "rgba(190, 70, 50, .28)";
  ctx.fillRect(start, top, finish - start, bottom - top);

  // Lanes and distance marks
  ctx.strokeStyle = "rgba(255,255,255,.2)";
  ctx.lineWidth = 2;
  for (let i = 1; i < tb.n; i++) {
    ctx.beginPath();
    ctx.moveTo(start, top + i * laneH);
    ctx.lineTo(finish, top + i * laneH);
    ctx.stroke();
  }
  ctx.font = `600 13px ${FONT}`;
  ctx.fillStyle = "rgba(255,255,255,.55)";
  ctx.textAlign = "center";
  const every = DIST <= 50 ? DIST / 5 : DIST / 4; // 5, 10 or 25 m
  for (let m = 0; m < DIST; m += every) {
    const x = start + ((finish - start) * m) / DIST;
    ctx.fillRect(x - 1, top, 2, bottom - top);
    if (m) ctx.fillText(`${m}`, x + 12, top + 10);
  }
  // Checkered finish line
  const sq = 8;
  for (let y = top, row = 0; y < bottom; y += sq, row++) {
    for (let c = 0; c < 2; c++) {
      ctx.fillStyle = (row + c) % 2 ? "#fff" : "#111";
      ctx.fillRect(finish + c * sq, y, sq, Math.min(sq, bottom - y));
    }
  }
  ctx.restore();

  // Runners
  const runners = g.runners.length ? g.runners : [{ ...PLAYERS[0], dist: 0, v: 0, finish: null }];
  runners.forEach((r, i) => {
    const cy = top + laneH * (i + 0.5);
    const x = start + (finish - start) * Math.min(1, r.dist / DIST);
    const bob = r.v > 0.5 && r.finish == null ? Math.sin(r.dist * 3) * laneH * 0.08 : 0;
    // Lane color strip, brightest right behind the runner
    const strip = ctx.createLinearGradient(start, 0, Math.max(start + 1, x), 0);
    strip.addColorStop(0, "rgba(255,255,255,0)");
    strip.addColorStop(1, r.color);
    ctx.fillStyle = strip;
    ctx.globalAlpha = 0.4;
    ctx.fillRect(start, cy - laneH / 2 + 5, x - start, laneH - 10);
    ctx.globalAlpha = 1;
    // Speed lines behind a fast runner
    if (r.v > 2.5 && r.finish == null) {
      ctx.strokeStyle = "rgba(255,255,255,.5)";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      for (const j of [0, 2]) {
        const ly = cy + (j - 1) * laneH * 0.36;
        const len = laneH * (0.3 + 0.25 * ((j + Math.floor(now / 60)) % 3)) * Math.min(1, r.v / 6);
        ctx.beginPath();
        ctx.moveTo(x - laneH * 0.45, ly);
        ctx.lineTo(x - laneH * 0.45 - len, ly);
        ctx.stroke();
      }
    }
    // Glow under the runner
    const glow = ctx.createRadialGradient(x, cy, 2, x, cy, laneH * 0.6);
    glow.addColorStop(0, r.color);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = glow;
    ctx.fillRect(x - laneH * 0.6, cy - laneH * 0.6, laneH * 1.2, laneH * 1.2);
    ctx.globalAlpha = 1;
    // Runner emoji, flipped to run left-to-right
    ctx.save();
    ctx.translate(x, cy + bob);
    ctx.scale(-1, 1);
    ctx.font = `${laneH * 0.72}px ${EMOJI_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("🏃", 0, 0);
    ctx.restore();
    // Label: player color, distance / speed / time
    ctx.font = `700 ${Math.round(laneH * 0.26)}px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = r.color;
    ctx.textAlign = "left";
    ctx.fillText(r.emoji || "", left + 12, cy);
    const label = r.finish != null ? `🏁 ${fmt(r.finish)}` : `${Math.floor(r.dist)} מ' · ${Math.round(r.v * 3.6)} קמ"ש`;
    const lx = Math.min(x + laneH * 0.5, finish - 10);
    ctx.textAlign = x > (start + finish) / 2 ? "right" : "left";
    ctx.fillStyle = "#fff";
    ctx.fillText(label, x > (start + finish) / 2 ? x - laneH * 0.5 : lx, cy);
  });
  return tb;
}

// Small knee meter next to each player: how high each knee is lifted.
function drawKneeMeter(r) {
  const b = r.body;
  if (!b) return;
  const t = torso(b);
  if (!t) return;
  const x = t.cx, y = t.hy + t.len * 2.0;
  const w = t.len * 0.9;
  ctx.fillStyle = "rgba(4,6,14,.6)";
  ctx.beginPath();
  ctx.roundRect(x - w, y, w * 2, 10, 5);
  ctx.fill();
  const k = Math.max(-1, Math.min(1, r.diff / (LIFT * 2)));
  ctx.fillStyle = Math.abs(r.diff) > LIFT ? "#4ade80" : "#facc15";
  ctx.beginPath();
  ctx.roundRect(Math.min(x, x + w * k), y, Math.abs(w * k), 10, 5);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.fillRect(x - w * 0.5 - 1, y - 3, 2, 16);
  ctx.fillRect(x + w * 0.5 - 1, y - 3, 2, 16);
}

// ---------- Demo controls ----------
// One player: A / S alternately. Second player: K / L. ?players=1 for one body.
const keys = new Map();
const demoCount = Number(new URLSearchParams(location.search).get("players")) || 2;
if (DEMO) window.addEventListener("keydown", (e) => keys.set(e.key.toLowerCase(), performance.now()));
function demoBodies() {
  const now = performance.now();
  const up = (k) => now - (keys.get(k) ?? -1e9) < 160;
  const make = (cx, lk, rk) => {
    const b = fakeBody(cx);
    const len = b[23].y - b[11].y;
    const lift = (i) => { b[i] = { x: b[i].x, y: b[i].y - len * 0.5 }; };
    if (up(lk)) { lift(25); lift(27); }
    if (up(rk)) { lift(26); lift(28); }
    return b;
  };
  return demoCount === 1
    ? [make(view.W * 0.5, "a", "s")]
    : [make(view.W * 0.3, "a", "s"), make(view.W * 0.7, "k", "l")];
}

// ---------- Game interface ----------

export const raceGame = {
  id: "race",
  title: "מרוץ",
  icon: "🏃",
  accent: "#4ade80",
  best: () => { const b = loadRecords()[0]; return b ? `🏆 ${fmt(b.ms)}` : ""; },
  touch: {
    players: "שחקן אחד · מגע",
    desc: "הקישו על המסך הכי מהר שאפשר: כל הקשה היא צעד. 25, 50 או 100 מטר נגד השעון, עם טבלת שיאים נפרדת.",
  },
  players: "שחקן אחד או שניים",
  desc: "רצים במקום! ככל שמרימים ברכיים מהר יותר, הרץ על המסלול מהיר יותר. 25, 50 או 100 מטר, לבד נגד השעון או תחרות של שניים.",
  records: recordsScreen,
  options: {
    title: "🏃 בחרו מרחק",
    choices: () => LEVELS.map((lv) => ({
      value: lv.dist,
      label: `${lv.icon} ${lv.dist} מטר · ${lv.label}`,
      sub: (() => { const b = loadRecords(lv.dist)[0]; return b ? `השיא: ${fmt(b.ms)} שנ'` : "עוד אין שיא"; })(),
    })),
    current: () => DIST,
    choose: (v) => { DIST = v; localStorage.setItem("race-dist", String(v)); },
  },

  start(now) {
    Object.assign(g, { state: "calibrate", runners: [], solo: undefined });
    demo.bodies = demoBodies;
    gate.reset();
    updateHud();
  },

  update(now) {
    const list = visible(now);
    const stamp = poseStamp();
    if (stamp !== g.lastStamp && list.length) {
      g.lastStamp = stamp;
      if (g.state !== "calibrate") for (const [r, p] of assign(list)) step(r, p, stamp);
    }

    if (g.state === "calibrate") {
      if (gate.update(now, list.length > 0)) startRace(now);
      return;
    }
    if (g.state === "over") return;

    if (input.touch && g.state === "race") {
      const r = g.runners[0];
      for (const tap of tapsAfter(g.lastTap)) {
        g.lastTap = tap.seq;
        if (r.finish != null) break;
        r.steps.push(tap.t);
        fx.ring(tap.x, tap.y, "#60a5fa", 8, Math.min(view.W, view.H) * 0.09, 300, 5);
      }
    }
    const dt = Math.min(0.1, (now - g.lastFrame) / 1000);
    g.lastFrame = now;
    for (const r of g.runners) {
      r.steps = r.steps.filter((t) => now - t < CADENCE_MS);
      const target = r.finish == null ? (r.steps.length / (CADENCE_MS / 1000)) * (input.touch ? TAP_STRIDE : STRIDE) : 0;
      r.v += (target - r.v) * Math.min(1, dt * 4);
      if (r.finish != null || g.state !== "race") continue;
      r.dist += r.v * dt;
      if (r.dist >= DIST) {
        r.dist = DIST;
        r.finish = now - g.t0;
        sfx.good();
        const tb = trackBox();
        const i = g.runners.indexOf(r);
        const y = tb.top + tb.laneH * (i + 0.5);
        fx.burst(tb.finish, y, [r.color, "#fff", "#facc15"], 26, { speed: 0.5, size: 6 });
      }
    }

    if (g.state === "race") {
      const all = g.runners.every((r) => r.finish != null);
      if (all || now - g.t0 > MAX_MS) {
        g.state = "done";
        g.doneAt = now;
        if (all) sfx.win();
        banner(all ? "🏁 סיום!" : "⏱ הזמן נגמר", all ? "good" : "bad");
      }
    } else if (g.state === "done" && now - g.doneAt > DONE_MS) {
      finishRace();
    }
  },

  draw(now) {
    const { W } = view;
    if (g.state === "calibrate") {
      const list = visible(now);
      list.forEach((p, i) => drawSkeleton(p.b, PLAYERS[list.length > 1 ? i : 0].color, 5));
      const n = list.length;
      bigText(n === 2 ? "2 רצים: תחרות! 🔵 נגד 🟠" : n === 1 ? "רץ אחד: נגד השעון ⏱" : "", W / 2, 110, 0.06);
      gate.draw(now);
      return;
    }

    for (const r of g.runners) {
      if (r.body && r.body.length) {
        drawSkeleton(r.body, r.color, 6);
        drawKneeMeter(r);
      }
    }
    const tb = drawTrack(now);
    const ms = g.state === "race" ? now - g.t0 : Math.max(0, ...g.runners.map((r) => r.finish ?? now - g.t0));
    bigText(fmt(Math.min(ms, MAX_MS)), W / 2, tb.bottom + 50, 0.09, "#facc15");
    if (input.touch && g.state === "race") {
      const r = g.runners[0];
      const k = 1 + 0.06 * Math.sin(now / 90);
      bigText("👆 הקישו מהר!", W / 2, Math.min(view.H - 30, tb.bottom + 50 + view.H * 0.13), 0.07 * k, r.v > 3 ? "#4ade80" : "#fff");
    }
  },
};

if (DEMO) window.__race = g; // test hook
