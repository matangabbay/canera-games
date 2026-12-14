// Shared game start: wait until the player is seen, then for a start sign,
// then count down 3-2-1. Used by the single-player games and the race.
//
// Touch mode: a tap on the screen starts the countdown.
//
// Two start signs work: a thumbs-up 👍, or both hands raised above the head 🙌.
// Raised hands are found by the body tracking, so they work from any
// distance and even before the hand model has loaded.

import {
  DEMO, view, ctx, demo, bodies, torso, loadGesture, thumbsUp, banner, sfx, bigText, input, tapsSince,
} from "../core.js";
import { fx } from "../fx.js";

const THUMB_CHECK_MS = 120;  // how often to look for a thumbs-up
const THUMB_HITS = 2;        // thumbs-up must be seen this many checks in a row
const HANDS_UP_MS = 600;     // both hands up this long
const COUNTDOWN_MS = 3000;   // 3-2-1 after the start sign
const COLORS = ["#4ade80", "#facc15", "#fb923c"]; // 1, 2, 3

// Demo mode: the U key stands for a thumbs-up.
const keys = new Set();
if (DEMO) {
  window.addEventListener("keydown", (e) => keys.add(e.key.toLowerCase()));
  window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
}

let gesture = "loading"; // loading | ready | failed (shared by all games)

// A body with both wrists clearly above the shoulders (around the head or higher).
function handsUp(now) {
  for (const b of bodies(now)) {
    const t = torso(b);
    if (!t || !b[15] || !b[16]) continue;
    const line = t.sy - 0.35 * t.len;
    if (b[15].y < line && b[16].y < line) return { x: t.cx, y: Math.min(b[15].y, b[16].y), len: t.len };
  }
  return null;
}

export function createGate() {
  const s = { state: "body", thumbAt: 0, hits: 0, countFrom: 0, lastTick: 0, upSince: null, up: null, resetAt: 0 };

  function startCountdown(now) {
    s.state = "countdown";
    s.countFrom = now;
    window.dispatchEvent(new Event("game-countdown"));
    s.lastTick = Math.ceil(COUNTDOWN_MS / 1000);
    banner(input.touch ? "מתחילים! 🚀" : "מתחילים! הורידו ידיים ✋", "good");
    sfx.good();
    fx.ring(view.W / 2, view.H * 0.42, "#facc15", 20, Math.min(view.W, view.H) * 0.4, 600, 8);
  }

  return {
    get counting() { return s.state === "countdown"; },

    reset() {
      Object.assign(s, { state: "body", hits: 0, upSince: null, up: null, resetAt: performance.now() });
      demo.thumbsUp = () => keys.has("u");
      if (gesture !== "ready" && !input.touch) {
        gesture = "loading";
        loadGesture().then(
          () => { gesture = "ready"; },
          (e) => { console.warn("Thumbs-up detection unavailable", e); gesture = "failed"; },
        );
      }
    },

    // Returns true once, at the moment the countdown ends.
    update(now, bodySeen) {
      if (s.state === "countdown") {
        const left = COUNTDOWN_MS - (now - s.countFrom);
        const sec = Math.ceil(left / 1000);
        if (sec < s.lastTick && sec > 0) { s.lastTick = sec; sfx.tick(); }
        if (left <= 0) {
          s.state = "done";
          banner("");
          fx.flash("255,255,255", 0.35, 300);
          return true;
        }
        return false;
      }
      if (s.state === "done") return false;

      if (input.touch) {
        banner("👆 געו במסך כדי להתחיל");
        if (tapsSince(s.resetAt).length) startCountdown(now);
        return false;
      }

      if (!bodySeen) {
        s.hits = 0;
        s.upSince = null;
        banner("עמדו כך שכל הגוף ייראה במסך 🧍");
        return false;
      }

      // Both hands up
      s.up = handsUp(now);
      if (s.up) {
        s.upSince ??= now;
        if (now - s.upSince >= HANDS_UP_MS) { startCountdown(now); return false; }
      } else {
        s.upSince = null;
      }

      // Thumbs-up
      banner(gesture === "ready" ? "👍 לייק או 🙌 שתי ידיים למעלה כדי להתחיל" : "🙌 הרימו שתי ידיים כדי להתחיל");
      if (gesture === "ready" || DEMO) {
        if (now - s.thumbAt >= THUMB_CHECK_MS) {
          s.thumbAt = now;
          s.hits = thumbsUp(now) ? s.hits + 1 : 0;
          if (s.hits >= THUMB_HITS) startCountdown(now);
        }
      }
      return false;
    },

    draw(now) {
      const { W, H } = view;
      if (s.state === "body" && s.up && s.upSince != null) {
        // Progress ring above the raised hands
        const k = Math.min(1, (now - s.upSince) / HANDS_UP_MS);
        const r = Math.max(26, s.up.len * 0.35);
        const y = Math.max(r + 10, s.up.y - r * 1.4);
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineWidth = 8;
        ctx.strokeStyle = "rgba(0,0,0,.45)";
        ctx.beginPath();
        ctx.arc(s.up.x, y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = "#4ade80";
        ctx.beginPath();
        ctx.arc(s.up.x, y, r, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        bigText("🙌", s.up.x, y, 0.06);
      }
      if (s.state !== "countdown") return;

      // 3-2-1: each number pops in, with a ring that empties over its second.
      const t = now - s.countFrom;
      const left = Math.max(0, COUNTDOWN_MS - t);
      const n = Math.max(1, Math.ceil(left / 1000));
      const phase = (t % 1000) / 1000;
      const pop = phase < 0.18 ? 0.55 + 0.65 * (phase / 0.18) : 1.2 - 0.2 * Math.min(1, (phase - 0.18) / 0.25);
      const color = COLORS[n - 1] || "#fff";
      const cx = W / 2, cy = H * 0.42, R = Math.min(W, H) * 0.2;
      ctx.save();
      ctx.fillStyle = "rgba(4, 6, 14, .45)";
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(255,255,255,.15)";
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + (1 - phase) * Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = phase > 0.8 ? 1 - (phase - 0.8) / 0.2 : 1;
      bigText(String(n), cx, cy + R * 0.04, 0.26 * pop, color);
      ctx.restore();
    },
  };
}
