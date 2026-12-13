// "דו-קרב": two players stand sideways, facing each other, hands low.
// After a random wait the screen shouts "שלפו!" and the first player to
// point their "gun" arm up and toward the opponent wins the round.
//
// Every player gets a "draw progress" value per camera frame:
//   0   = hands low / relaxed
//   1   = arm raised to about chest-shoulder height AND reaching toward the opponent
// Small jitter of the tracking barely changes it, so standing still is safe.
// The exact moment a player crosses 1 is interpolated between camera frames,
// which gives hundredth-of-a-second timing.

import {
  DEMO, view, ctx, bodies, rawBodies, poseStamp, torso, demo, fakeBody, drawSkeleton, bigText, sfx, banner, hud, showOver,
} from "../core.js";
import { fx } from "../fx.js";

const WIN_SCORE = 3;
const HOLD_MS = 1000;            // both players ready this long before the wait starts
const MIN_WAIT = 2000, MAX_WAIT = 5000;
const DRAW_TIMEOUT = 4000;       // no one drew: round is replayed
const SECOND_SHOT_MS = 600;      // after the first draw, keep timing the other player
const RESULT_MS = 3200;

// Draw geometry, in torso lengths (shoulders-to-hips distance).
const LIFT_FULL = 0.75;          // wrist height: 0 = hip level, 1 = shoulder level
const REACH_FULL = 0.6;          // wrist distance from the body toward the opponent
const READY_BELOW = 0.45;        // progress under this counts as "hands low"
const FOUL_AT = 0.75;            // progress before the signal that counts as starting to draw
const FOUL_FRAMES = 3;           // ...and it must last this many camera frames in a row
const CONFIRM_AT = 0.85;         // the frame after crossing must still be this high
const MIN_REACTION_MS = 100;     // faster than this is a guess, not a reaction

const PLAYERS = [
  { name: "הכחול", color: "#60a5fa", emoji: "🔵", dir: 1 },   // on the left, faces right
  { name: "הכתום", color: "#fb923c", emoji: "🟠", dir: -1 },  // on the right, faces left
];

const g = {
  state: "setup", scores: [0, 0], since: null, drawAt: 0, t0: 0,
  lastStamp: -1, track: [], times: [null, null], winner: null, firstAt: 0,
  resultUntil: 0, early: [false, false],
};

if (DEMO) window.__duel = g; // test hook

const freshTrack = () => [0, 1].map(() => ({ p: 0, prevP: null, prevT: null, foulRun: 0, pending: null }));

// The two players, left to right on the screen. Timing uses the unsmoothed
// tracking (raw), so no smoothing delay can shift a reaction time.
function players(now, raw = false) {
  const list = (raw ? rawBodies : bodies)(now)
    .map((b) => ({ b, t: torso(b) }))
    .filter((p) => p.t)
    .sort((a, b) => b.t.len - a.t.len)
    .slice(0, 2)
    .sort((a, b) => a.t.cx - b.t.cx);
  return list.length === 2 ? list : null;
}

// Draw progress of one player (see top of file).
function progress(pl, dir) {
  let best = 0;
  for (const i of [15, 16]) {
    const w = pl.b[i];
    if (!w) continue;
    const lift = (pl.t.hy - w.y) / pl.t.len;
    const reach = ((w.x - pl.t.cx) * dir) / pl.t.len;
    best = Math.max(best, Math.min(lift / LIFT_FULL, reach / REACH_FULL));
  }
  return best;
}

// Called once per new camera frame with each player's progress.
function sample(ps, t) {
  ps.forEach((pl, i) => {
    const tr = g.track[i];
    const p = progress(pl, PLAYERS[i].dir);

    if (g.state === "wait") {
      tr.foulRun = p >= FOUL_AT ? tr.foulRun + 1 : 0;
    }

    if (g.state === "draw" && g.times[i] == null) {
      if (tr.pending != null) {
        // Confirm the crossing on the next frame, so one glitchy frame can't win.
        if (p >= CONFIRM_AT) g.times[i] = tr.pending - g.t0;
        tr.pending = null;
      } else if (p >= 1 && tr.prevP != null && tr.prevP < 1) {
        // Interpolate when progress crossed 1 between the previous frame and this one.
        const f = (1 - tr.prevP) / (p - tr.prevP);
        tr.pending = tr.prevT + f * (t - tr.prevT);
      }
    }

    tr.prevP = p;
    tr.prevT = t;
    tr.p = p;
  });
}

function updateHud() {
  hud(`${PLAYERS[0].emoji} ${g.scores[0]}`, `${PLAYERS[1].emoji} ${g.scores[1]}`);
}

const sec = (ms) => (ms / 1000).toFixed(2);
// Gap between two times, from the rounded times shown, so 0.28 vs 0.36 is always 0.08.
const gap = (a, b) => ((Math.round(b / 10) - Math.round(a / 10)) / 100).toFixed(2);

function toSetup() {
  g.state = "setup";
  g.since = null;
  g.times = [null, null];
  g.winner = null;
  g.early = [false, false];
  g.firstAt = 0;
  g.track = freshTrack();
}

function point(winner, msg, now) {
  if (winner != null) g.scores[winner]++;
  updateHud();
  banner(msg, winner == null ? "" : "good");
  g.state = "result";
  g.resultUntil = now + RESULT_MS;
}

function foul(i, now, why) {
  sfx.bad();
  fx.shake(10, 350);
  fx.flash("244,63,94", 0.35, 350);
  point(1 - i, `${PLAYERS[i].name} ${why}! נקודה ל${PLAYERS[1 - i].name}`, now);
}

function decide(now) {
  const [a, b] = g.times;
  // A reaction faster than humanly possible means the player moved before the signal.
  const early = g.times.map((t) => t != null && t < MIN_REACTION_MS);
  if (early[0] && early[1]) { sfx.bad(); point(null, "שניכם התחלתם לפני האות 🙃 עוד פעם", now); return; }
  if (early[0] || early[1]) { foul(early[0] ? 0 : 1, now, "התחיל לשלוף לפני האות"); return; }

  // Same time to the hundredth of a second: a tie.
  if (a != null && b != null && Math.round(a / 10) === Math.round(b / 10)) { point(null, `תיקו! ${sec(a)} שנ'`, now); return; }
  const w = b == null || (a != null && a < b) ? 0 : 1;
  const loser = g.times[1 - w];
  sfx.good();
  shot(w, now);
  point(
    w,
    loser != null
      ? `${PLAYERS[w].name} ניצח! ${sec(g.times[w])} מול ${sec(loser)} (הפרש ${gap(g.times[w], loser)})`
      : `${PLAYERS[w].name} ניצח! ${sec(g.times[w])} שנ'`,
    now,
  );
}

// Muzzle flash at the winner's drawing hand, and the loser "gets hit".
function shot(w, now) {
  const ps = players(now);
  if (!ps) return;
  const pl = ps[w], dir = PLAYERS[w].dir;
  const hands = [pl.b[15], pl.b[16]].filter(Boolean);
  if (!hands.length) return;
  const hand = hands.reduce((a, h) => ((h.x - a.x) * dir > 0 ? h : a));
  const mx = hand.x + dir * pl.t.len * 0.25, my = hand.y;
  fx.sparks(mx, my, ["#fde68a", "#fb923c", "#fff"], 22, { speed: 1.2, angle: dir > 0 ? 0 : Math.PI, spread: 1.1 });
  fx.ring(mx, my, "#fde68a", 6, pl.t.len * 0.8, 350, 8);
  fx.flash("253,230,138", 0.35, 250);
  const other = ps[1 - w];
  fx.shake(10, 300);
  fx.burst(other.t.cx, other.t.sy, ["#fff", PLAYERS[1 - w].color], 14, { speed: 0.4, size: 5 });
}

function finish() {
  g.state = "over";
  const w = g.scores[0] > g.scores[1] ? 0 : 1;
  sfx.record();
  fx.confetti(120);
  showOver(`${PLAYERS[w].name} ניצח בדו-קרב! 🏆`, `${g.scores[0]} : ${g.scores[1]}`, "", null, { win: true });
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

// ---------- Drawing helpers ----------

// Vertical meter next to a player showing how far into a draw they are.
function meter(pl, i) {
  const p = Math.min(1.2, g.track[i]?.p || 0);
  const h = pl.t.len * 1.6, w = 12;
  const x = pl.t.cx - PLAYERS[i].dir * pl.t.len * 0.9 - w / 2;
  const y = pl.t.sy - pl.t.len * 0.2;
  ctx.fillStyle = "rgba(0,0,0,.5)";
  ctx.fillRect(x, y, w, h);
  const fill = Math.min(1, p / 1.2);
  ctx.fillStyle = p < READY_BELOW ? "#4ade80" : p < FOUL_AT ? "#facc15" : "#ef4444";
  ctx.fillRect(x, y + h * (1 - fill), w, h * fill);
  // line where a draw counts
  ctx.fillStyle = "#fff";
  ctx.fillRect(x - 4, y + h * (1 - 1 / 1.2), w + 8, 3);
}

// ---------- Game interface ----------

export const duelGame = {
  id: "duel",
  title: "דו-קרב",
  icon: "🤠",
  accent: "#facc15",
  players: "2 שחקנים",
  desc: "עומדים בצד, אחד מול השני, ידיים למטה. ב\"שלפו!\" מכוונים את היד ליריב, באצבעות או באקדח צעצוע. מי ששולף לפני הזמן מפסיד!",

  start(now) {
    g.scores = [0, 0];
    demo.bodies = demoBodies;
    updateHud();
    toSetup();
  },

  update(now) {
    const ps = players(now, true);
    const stamp = poseStamp();
    if (ps && stamp !== g.lastStamp) {
      g.lastStamp = stamp;
      sample(ps, stamp);
    }

    switch (g.state) {
      case "setup": {
        if (!ps) { g.since = null; banner("צריך שני שחקנים במסך: עמדו בצד, אחד מול השני"); break; }
        if (g.track.some((tr) => tr.p >= READY_BELOW)) { g.since = null; banner("ידיים למטה ✋⬇️"); break; }
        g.since ??= now;
        banner("מוכנים…");
        if (now - g.since >= HOLD_MS) {
          g.state = "wait";
          g.track.forEach((tr) => { tr.foulRun = 0; });
          g.drawAt = now + MIN_WAIT + Math.random() * (MAX_WAIT - MIN_WAIT);
          banner("");
          sfx.tick();
        }
        break;
      }
      case "wait": {
        const fouls = g.track.map((tr) => tr.foulRun >= FOUL_FRAMES);
        if (fouls[0] && fouls[1]) { sfx.bad(); point(null, "שניכם שלפתם מוקדם מדי 🙃 עוד פעם", now); break; }
        if (fouls[0] || fouls[1]) { foul(fouls[0] ? 0 : 1, now, "שלף מוקדם מדי"); break; }
        if (now >= g.drawAt) {
          g.state = "draw";
          g.t0 = now;
          g.times = [null, null];
          g.winner = null;
          g.track.forEach((tr) => { tr.pending = null; });
          sfx.bang();
          fx.flash("250,204,21", 0.4, 250);
        }
        break;
      }
      case "draw": {
        const got = g.times.filter((t) => t != null).length;
        if (got && !g.firstAt) g.firstAt = now;
        if (got === 2 || (got === 1 && now - g.firstAt > SECOND_SHOT_MS)) {
          g.firstAt = 0;
          decide(now);
        } else if (!got && now - g.t0 > DRAW_TIMEOUT) {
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
      ps.forEach((pl, i) => {
        drawSkeleton(pl.b, PLAYERS[i].color, 7);
        if (g.state !== "result") meter(pl, i);
        const head = pl.b[0] || { x: pl.t.cx, y: pl.t.sy - pl.t.len * 0.5 };
        const y = Math.max(40, head.y - pl.t.len * 0.55);
        if (g.times[i] != null && (g.state === "draw" || g.state === "result")) {
          bigText(sec(g.times[i]), head.x, y, 0.08, PLAYERS[i].color);
        } else {
          bigText(PLAYERS[i].emoji, head.x, y, 0.07);
        }
      });
    } else {
      for (const b of bodies(now)) drawSkeleton(b, "rgba(255,255,255,.6)", 5);
    }

    if (g.state === "wait") {
      // Tension: the picture darkens and "wait" breathes slowly.
      ctx.fillStyle = "rgba(4,6,14,.3)";
      ctx.fillRect(0, 0, W, H);
      bigText("חכו…", W / 2, H * 0.2, 0.14 * (1 + 0.05 * Math.sin(now / 180)));
    } else if (g.state === "draw" && !g.times.some((t) => t != null)) {
      ctx.fillStyle = "rgba(250, 204, 21, .18)";
      ctx.fillRect(0, 0, W, H);
      const k = Math.min(1, (now - g.t0) / 140);
      bigText("שלפו!", W / 2, H * 0.2, 0.22 * (1.5 - 0.5 * k), "#facc15");
    }
  },
};
