// Shared game start: wait until the player is seen, then for a thumbs-up,
// then count down 3-2-1. Used by the single-player games.

import { DEMO, view, demo, loadGesture, thumbsUp, banner, sfx, bigText } from "../core.js";

const CALIBRATE_MS = 1500;   // fallback only: if hand detection failed to load
const THUMB_CHECK_MS = 120;  // how often to look for a thumbs-up
const THUMB_HITS = 2;        // thumbs-up must be seen this many checks in a row
const COUNTDOWN_MS = 3000;   // 3-2-1 after the thumbs-up

// Demo mode: the U key stands for a thumbs-up.
const keys = new Set();
if (DEMO) {
  window.addEventListener("keydown", (e) => keys.add(e.key.toLowerCase()));
  window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
}

let gesture = "loading"; // loading | ready | failed (shared by all games)

export function createGate() {
  const s = { state: "body", since: null, thumbAt: 0, hits: 0, countFrom: 0, lastTick: 0 };

  function startCountdown(now) {
    s.state = "countdown";
    s.countFrom = now;
    s.lastTick = Math.ceil(COUNTDOWN_MS / 1000);
    banner("👍 מתחילים! הורידו את היד", "good");
    sfx.good();
  }

  return {
    get counting() { return s.state === "countdown"; },

    reset() {
      Object.assign(s, { state: "body", since: null, hits: 0 });
      demo.thumbsUp = () => keys.has("u");
      if (gesture !== "ready") {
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
        if (left <= 0) { s.state = "done"; banner(""); return true; }
        return false;
      }
      if (s.state === "done") return false;

      if (!bodySeen) {
        s.since = null;
        s.hits = 0;
        banner("עמוד כך שכל הגוף ייראה במסך");
        return false;
      }
      if (gesture === "loading") { banner("טוען זיהוי יד…"); return false; }
      if (gesture === "failed") {
        // Without hand detection: start after the body is seen for a moment.
        s.since ??= now;
        banner("רואים אותך! מתחילים…");
        if (now - s.since >= CALIBRATE_MS) startCountdown(now);
        return false;
      }
      banner("👍 עשו לייק (אגודל למעלה) כדי להתחיל");
      if (now - s.thumbAt >= THUMB_CHECK_MS) {
        s.thumbAt = now;
        s.hits = thumbsUp(now) ? s.hits + 1 : 0;
        if (s.hits >= THUMB_HITS) startCountdown(now);
      }
      return false;
    },

    draw(now) {
      if (s.state !== "countdown") return;
      const left = Math.max(0, COUNTDOWN_MS - (now - s.countFrom));
      bigText(String(Math.ceil(left / 1000) || 1), view.W / 2, view.H * 0.4, 0.35, "#facc15");
    },
  };
}
