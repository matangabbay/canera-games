// "דו-קרב": two players stand sideways, facing each other, hands down.
// After a random wait the screen shouts "שלפו!" and the first player to
// raise their "gun" hand to shoulder height wins the round. Moving a hand
// before the signal is a foul and gives the round to the other player.

import {
  DEMO, view, ctx, bodies, torso, demo, fakeBody, drawSkeleton, bigText, sfx, banner, hud, showOver,
} from "../core.js";

const WIN_SCORE = 3;
const HOLD_MS = 1500;          // both must stand still, hands down, this long
const MIN_WAIT = 2000, MAX_WAIT = 5000;
const DRAW_TIMEOUT = 4000;     // no one drew: round is replayed
const SECOND_SHOT_MS = 700;    // after the winner, keep timing the loser a moment
const RESULT_MS = 2800;

// Wrist positions in torso lengths below the shoulder line.
const HANDS_DOWN_BELOW = 0.55; // "ready": every visible wrist lower than this
const DRAWN_ABOVE = 0.3;       // "drawn": any wrist higher than this
const FOUL_MOVE = 0.35;        // moving a wrist this far before the signal is a foul

const PLAYERS = [
  { name: "הכחול", color: "#60a5fa", emoji: "🔵" },
  { name: "הכתום", color: "#fb923c", emoji: "🟠" },
];

const g = {
  state: "setup", scores: [0, 0], since: null,
  drawAt: 0, t0: 0, base: [null, null], times: [null, null], winner: null,
  resultUntil: 0, firstAt: 0, msg: "",
};

// The two players, left to right on the screen, each with its torso measure.
function players(now) {
  const list = bodies(now)
    .map((b) => ({ b, t: torso(b) }))
    .filter((p) => p.t)
    .sort((a, b) => b.t.len - a.t.len)
    .slice(0, 2)
    .sort((a, b) => a.t.cx - b.t.cx);
  return list.length === 2 ? list : null;
}

const wrists = (p) => [15, 16].map((i) => ({ i, w: p.b[i] })).filter((x) => x.w);
const level = (p, w) => (w.y - p.t.sy) / p.t.len; // 0 = shoulders, 1 = hips
const handsDown = (p) => { const ws = wrists(p); return ws.length > 0 && ws.every(({ w }) => level(p, w) > HANDS_DOWN_BELOW); };
const hasDrawn = (p) => wrists(p).some(({ w }) => level(p, w) < DRAWN_ABOVE);

// Wrist positions relative to the hips, so swaying the whole body is allowed.
function snapshot(p) {
  const s = {};
  for (const { i, w } of wrists(p)) s[i] = { x: w.x - p.t.hx, y: w.y - p.t.hy };
  return s;
}
function moved(p, base) {
  if (hasDrawn(p)) return true;
  for (const { i, w } of wrists(p)) {
    const b = base?.[i];
    if (!b) continue;
    const d = Math.hypot(w.x - p.t.hx - b.x, w.y - p.t.hy - b.y);
    if (d > FOUL_MOVE * p.t.len) return true;
  }
  return false;
}

function updateHud() {
  hud(`${PLAYERS[0].emoji} ${g.scores[0]}`, `${PLAYERS[1].emoji} ${g.scores[1]}`);
}

const fmt = (ms) => `${(ms / 1000).toFixed(3)} שנ'`;

function toSetup() {
  g.state = "setup";
  g.since = null;
  g.times = [null, null];
  g.winner = null;
}

function point(winner, msg, now) {
  if (winner != null) g.scores[winner]++;
  updateHud();
  g.msg = msg;
  banner(msg, winner == null ? "" : "good");
  g.state = "result";
  g.resultUntil = now + RESULT_MS;
}

function finish() {
  g.state = "over";
  const w = g.scores[0] > g.scores[1] ? 0 : 1;
  sfx.win();
  showOver(`${PLAYERS[w].name} ניצח בדו-קרב! 🏆`, `${g.scores[0]} : ${g.scores[1]}`, "");
}

// ---------- Demo controls: A = left player draws, L = right player draws ----------
const keys = new Set();
if (DEMO) {
  window.addEventListener("keydown", (e) => keys.add(e.key.toLowerCase()));
  window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
}
function demoBodies() {
  const { W } = view;
  return [
    fakeBody(W * 0.3, { gun: keys.has("a") ? 1 : 0 }),
    fakeBody(W * 0.7, { gun: keys.has("l") ? -1 : 0 }),
  ];
}

// ---------- Game interface ----------

export const duelGame = {
  id: "duel",
  title: "דו-קרב",
  icon: "🤠",
  players: "2 שחקנים",
  desc: "עומדים בצד, אחד מול השני, ידיים למטה. כשמופיע \"שלפו!\" מרימים את האקדח (אצבעות או אקדח צעצוע). מי שזז לפני הזמן מפסיד!",

  start(now) {
    g.scores = [0, 0];
    demo.bodies = demoBodies;
    updateHud();
    toSetup();
  },

  update(now) {
    const ps = players(now);
    switch (g.state) {
      case "setup": {
        if (!ps) { g.since = null; banner("צריך שני שחקנים במסך: עמדו בצד, אחד מול השני"); break; }
        if (!ps.every(handsDown)) { g.since = null; banner("ידיים למטה, ליד הגוף ✋⬇️"); break; }
        g.since ??= now;
        banner("מוכנים…");
        if (now - g.since >= HOLD_MS) {
          g.state = "wait";
          g.base = ps.map(snapshot);
          g.drawAt = now + MIN_WAIT + Math.random() * (MAX_WAIT - MIN_WAIT);
          banner("");
          sfx.tick();
        }
        break;
      }
      case "wait": {
        if (ps) {
          const fouls = ps.map((p, i) => moved(p, g.base[i]));
          if (fouls[0] && fouls[1]) { sfx.bad(); point(null, "שניכם זזתם מוקדם מדי! 🙃 עוד פעם", now); break; }
          const f = fouls.indexOf(true);
          if (f >= 0) {
            sfx.bad();
            point(1 - f, `${PLAYERS[f].name} זז מוקדם מדי! נקודה ל${PLAYERS[1 - f].name}`, now);
            break;
          }
        }
        if (now >= g.drawAt) {
          g.state = "draw";
          g.t0 = now;
          g.times = [null, null];
          g.winner = null;
          sfx.bang();
        }
        break;
      }
      case "draw": {
        if (ps) {
          ps.forEach((p, i) => { if (g.times[i] == null && hasDrawn(p)) g.times[i] = now - g.t0; });
        }
        const [a, b] = g.times;
        if (g.winner == null && (a != null || b != null)) {
          g.firstAt = now;
          g.winner = a != null && b != null && a === b ? "tie" : a != null && (b == null || a < b) ? 0 : 1;
        }
        const both = a != null && b != null;
        if (g.winner != null && (both || now - g.firstAt > SECOND_SHOT_MS)) {
          if (g.winner === "tie") { point(null, `תיקו! ${fmt(a)}`, now); break; }
          const w = g.winner;
          sfx.good();
          const loser = g.times[1 - w];
          point(w, `${PLAYERS[w].name} מהיר יותר! ${fmt(g.times[w])}` + (loser != null ? ` מול ${fmt(loser)}` : ""), now);
        } else if (g.winner == null && now - g.t0 > DRAW_TIMEOUT) {
          point(null, "אף אחד לא שלף… עוד פעם", now);
        }
        break;
      }
      case "result":
        if (now >= g.resultUntil) {
          banner("");
          if (Math.max(...g.scores) >= WIN_SCORE) finish();
          else toSetup();
        }
        break;
    }
  },

  draw(now) {
    const { W, H } = view;
    const ps = players(now);

    if (ps) {
      ps.forEach((p, i) => {
        drawSkeleton(p.b, PLAYERS[i].color, 7);
        const head = p.b[0] || { x: p.t.cx, y: p.t.sy - p.t.len * 0.5 };
        const y = Math.max(40, head.y - p.t.len * 0.55);
        if (g.times[i] != null && (g.state === "draw" || g.state === "result")) {
          bigText(fmt(g.times[i]), head.x, y, 0.06, PLAYERS[i].color);
        } else {
          bigText(PLAYERS[i].emoji, head.x, y, 0.07);
        }
      });
    } else {
      for (const b of bodies(now)) drawSkeleton(b, "rgba(255,255,255,.6)", 5);
    }

    if (g.state === "wait") {
      bigText("חכו…", W / 2, H * 0.2, 0.14);
    } else if (g.state === "draw" && g.winner == null) {
      ctx.fillStyle = "rgba(250, 204, 21, .18)";
      ctx.fillRect(0, 0, W, H);
      bigText("שלפו!", W / 2, H * 0.2, 0.22, "#facc15");
    }
  },
};
