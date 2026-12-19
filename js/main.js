// Menu, game selection and the main loop.

import {
  DEMO, $, ctx, view, camera, startCamera, stopCamera, loadModel, errorText, detect, drawCamera, initAudio, banner,
  input, setTouchMode, resetPointer,
} from "./core.js";
import { fx } from "./fx.js";
import { playerName, setPlayerName } from "./scores.js";
import { xGame } from "./games/xgame.js";
import { duelGame } from "./games/duel.js";
import { dodgeGame } from "./games/dodge.js";
import { swordGame } from "./games/sword.js";
import { raceGame } from "./games/race.js";
import { freezeGame } from "./games/freeze.js";
import { poseGame } from "./games/pose.js";
import { keeperGame } from "./games/keeper.js";
import { fitnessGame } from "./games/fitness.js";
import { reflexGame } from "./games/reflex.js";

const GAMES = [xGame, freezeGame, dodgeGame, swordGame, keeperGame, raceGame, poseGame, fitnessGame, duelGame, reflexGame];

// Shown at the bottom of the menu, to see which version is running.
const VERSION = "2026-12-19 · 16";

const ui = {
  records: $("records"), recordsTitle: $("records-title"), recordsBody: $("records-body"),
  recordsTabs: $("records-tabs"), recordsGame: $("records-game"), name: $("btn-name"),
  menu: $("menu"), list: $("game-list"), error: $("error"), hud: $("hud"), over: $("over"),
  again: $("btn-again"), toMenu: $("btn-menu"), flip: $("btn-flip"), exit: $("btn-exit"),
};

let current = null; // the game being played, or null in the menu
let lastGame = null; // the last game played (for "share result")
let loading = false;
let wakeLock = null;

// ---------- Main loop ----------

function frame(now) {
  if (current) {
    if (!input.touch) detect(now);
    current.update(now);
  }
  const shake = fx.offset(now);
  if (shake) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, view.W, view.H);
    ctx.save();
    ctx.translate(shake.x, shake.y);
  }
  drawCamera();
  if (current) current.draw(now);
  fx.draw(now);
  if (shake) ctx.restore();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- Menu ----------

// Can this game be played in the current mode (camera or touch)?
const playable = (game) => (input.touch ? !!game.touch : game.camera !== false);

function renderMenu() {
  // Games of the current mode first; the others (greyed out) at the end.
  const list = [...GAMES.filter(playable), ...GAMES.filter((g) => !playable(g))];
  ui.list.replaceChildren(
    ...list.map((game, i) => {
      const b = document.createElement("button");
      const off = !playable(game);
      b.className = "game-card" + (off ? " unavailable" : "");
      b.style.setProperty("--accent", game.accent || "#f87171");
      b.style.setProperty("--i", i);
      b.innerHTML = `
        <span class="game-icon"></span>
        <span class="game-text">
          <span class="game-title"></span>
          <span class="game-players"></span>
          <span class="game-desc"></span>
        </span>
        <span class="game-best"></span>`;
      b.querySelector(".game-icon").textContent = game.icon;
      b.querySelector(".game-title").textContent = game.title;
      const t = input.touch && game.touch;
      b.querySelector(".game-players").textContent = off
        ? (input.touch ? "📷 רק במצב מצלמה" : "👆 רק במצב מגע")
        : t ? game.touch.players : game.players;
      b.querySelector(".game-desc").textContent = t ? game.touch.desc : game.desc;
      b.querySelector(".game-best").textContent = off ? "" : game.best?.() || "";
      b.addEventListener("click", () => {
        if (off) return;
        if (game.options) showOptions(game, b); else play(game, b);
      });
      return b;
    }),
  );
}

// Games with options (e.g. race distance) ask for them before starting.
function showOptions(game, card) {
  const o = game.options;
  $("options-title").textContent = o.title;
  $("options-list").replaceChildren(
    ...o.choices().map((c, i) => {
      const b = document.createElement("button");
      b.className = "option-btn" + (c.value === o.current() ? " current" : "");
      b.style.setProperty("--i", i);
      const t = document.createElement("b");
      t.textContent = c.label;
      const s = document.createElement("span");
      s.textContent = c.sub || "";
      b.append(t, s);
      b.addEventListener("click", () => {
        o.choose(c.value);
        $("options").hidden = true;
        play(game, card);
      });
      return b;
    }),
  );
  $("options").hidden = false;
}
$("btn-options-back").addEventListener("click", () => { $("options").hidden = true; });

// Records: a tab for each game of the current mode.
let recordsTab = null;
function showRecords(game) {
  const games = GAMES.filter((g) => g.records && playable(g));
  if (!games.length) return;
  recordsTab = games.includes(game) ? game : games.includes(recordsTab) ? recordsTab : games[0];
  ui.recordsTitle.textContent = "🏆 טבלאות שיאים" + (input.touch ? " · 👆 מגע" : "");
  ui.recordsTabs.replaceChildren(
    ...games.map((g) => {
      const b = document.createElement("button");
      b.className = "seg" + (g === recordsTab ? " active" : "");
      b.textContent = g.icon;
      b.title = g.title;
      b.addEventListener("click", () => showRecords(g));
      return b;
    }),
  );
  ui.recordsGame.textContent = `${recordsTab.icon} ${recordsTab.title}`;
  ui.recordsBody.replaceChildren(recordsTab.records());
  ui.records.hidden = false;
}
$("btn-records").addEventListener("click", () => showRecords());
$("btn-records-close").addEventListener("click", () => { ui.records.hidden = true; });

function setFacing(f) {
  camera.facing = f;
  localStorage.setItem("facing", f);
  document.querySelectorAll(".seg[data-facing]").forEach((b) => b.classList.toggle("active", b.dataset.facing === f));
}
document.querySelectorAll(".seg[data-facing]").forEach((b) => b.addEventListener("click", () => setFacing(b.dataset.facing)));
setFacing(camera.facing);

// ---------- Sharing ----------

const SITE = "https://matangabbay.github.io/canera-games/";

async function share(text) {
  const full = `${text}\n${SITE}`;
  try {
    if (navigator.share) { await navigator.share({ text, url: SITE }); return; }
  } catch (e) {
    if (e?.name === "AbortError") return; // closed the share sheet
  }
  // No share sheet (e.g. a computer): WhatsApp in a new tab.
  window.open(`https://wa.me/?text=${encodeURIComponent(full)}`, "_blank", "noopener");
}

$("btn-share").addEventListener("click", () =>
  share("🎮 משחקי מצלמה: משחקי תנועה לטלפון ולטלוויזיה. הגוף שלכם הוא השלט! בואו לשחק 👇"));

$("btn-share-result").addEventListener("click", () => {
  const game = lastGame;
  const big = $("over-big").textContent;
  const text = ui.over.dataset.share || `${game.icon} ${$("over-title").textContent} · ${big} ב"${game.title}". נסו לנצח אותי! 👇`;
  share(text);
});

// ---------- Player name ----------

function renderName() {
  const n = playerName();
  ui.name.textContent = n ? `👤 ${n}` : "👤 מי משחק?";
}
ui.name.addEventListener("click", () => {
  const n = prompt("מה השם שלך? (יופיע בטבלאות השיאים)", playerName());
  if (n != null) { setPlayerName(n); renderName(); }
});

// Camera or touch mode
function setMode(touch) {
  setTouchMode(touch);
  document.body.classList.toggle("touch-mode", touch);
  document.querySelectorAll(".seg[data-mode]").forEach((b) => b.classList.toggle("active", (b.dataset.mode === "touch") === touch));
  if (touch) stopCamera();
  ui.error.hidden = true;
  renderMenu();
}
document.querySelectorAll(".seg[data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode === "touch")));

// How to play, on the waiting screen (the menu cards are short in landscape).
let howtoTimer = 0;
function showHowto(game) {
  const el = $("howto");
  el.textContent = input.touch && game.touch ? game.touch.desc : game.desc;
  el.hidden = false;
  clearTimeout(howtoTimer);
  howtoTimer = setTimeout(hideHowto, 15000);
}
function hideHowto() { $("howto").hidden = true; }
window.addEventListener("game-countdown", hideHowto);
new MutationObserver(() => { if (!ui.over.hidden) hideHowto(); }).observe(ui.over, { attributes: true, attributeFilter: ["hidden"] });

function showMenu() {
  current?.stop?.(); // e.g. the freeze game's music
  current = null;
  hideHowto();
  if (updateReady) { location.reload(); return; }
  banner("");
  fx.reset();
  renderMenu(); // fresh best scores, and the cards animate in again
  renderName();
  ui.hud.hidden = true;
  ui.over.hidden = true;
  ui.menu.hidden = false;
}

async function requestWakeLock() {
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* not supported */ }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && current) requestWakeLock();
});

async function play(game, card) {
  if (loading) return;
  loading = true;
  ui.error.hidden = true;
  card.classList.add("loading");
  try {
    initAudio();
    if (!input.touch && !camera.stream) await Promise.all([startCamera(), loadModel()]);
    resetPointer();
    ui.flip.hidden = input.touch;
    requestWakeLock();
    ui.menu.hidden = true;
    ui.hud.hidden = false;
    current = lastGame = game;
    fx.reset();
    showHowto(game);
    game.start(performance.now());
  } catch (err) {
    console.error(err);
    ui.error.textContent = errorText(err);
    ui.error.hidden = false;
  } finally {
    card.classList.remove("loading");
    loading = false;
  }
}

// Camera choice changed in the menu: restart the camera next time a game starts.
document.querySelectorAll(".seg[data-facing]").forEach((b) =>
  b.addEventListener("click", () => {
    if (camera.stream) { camera.stream.getTracks().forEach((t) => t.stop()); camera.stream = null; }
  }),
);

ui.again.addEventListener("click", () => {
  ui.over.hidden = true;
  ui.hud.hidden = false;
  fx.reset();
  resetPointer();
  current.start(performance.now());
  showHowto(current);
});
ui.toMenu.addEventListener("click", showMenu);
// In touch mode the ✕ is easy to hit by accident in the middle of a game
// (fast tapping, a target near it): the first tap only asks, the second exits.
let exitAskedAt = 0, exitTimer = 0;
ui.exit.addEventListener("click", () => {
  const playing = current && ui.over.hidden;
  if (input.touch && playing && performance.now() - exitAskedAt > 2500) {
    exitAskedAt = performance.now();
    ui.exit.classList.add("ask");
    clearTimeout(exitTimer);
    exitTimer = setTimeout(() => ui.exit.classList.remove("ask"), 2500);
    return;
  }
  exitAskedAt = 0;
  ui.exit.classList.remove("ask");
  showMenu();
});
ui.flip.addEventListener("click", async () => {
  if (DEMO) return;
  setFacing(camera.facing === "user" ? "environment" : "user");
  try { await startCamera(); } catch (err) { banner(errorText(err), "bad"); }
});

// ---------- Keep the page from shifting (iPhone) ----------
// On iOS, if the page scrolls or zooms even a little (e.g. after rotating),
// taps land on the wrong button. The page never needs to scroll, so snap it
// back whenever it moves.
// (Not while typing a name: the keyboard may move the page to show the box.)
const unshift = () => {
  if (document.activeElement?.tagName === "INPUT") return;
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
};
document.addEventListener("focusout", () => setTimeout(unshift, 100));
window.addEventListener("scroll", unshift, { passive: true });
window.addEventListener("resize", () => setTimeout(unshift, 50));
window.addEventListener("orientationchange", () => setTimeout(unshift, 300));
document.addEventListener("gesturestart", (e) => e.preventDefault()); // no pinch zoom (iOS)

// ---------- Always up to date ----------
// The home-screen app keeps old files and often resumes without reloading.
// The service worker fetches fresh files; on top of that, when the app comes
// back to the front we check whether any of its files changed and reload
// (right away in the menu, or when returning to the menu after a game).

let updateReady = false;
let signature = null;

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch((e) => console.warn("SW", e));
}

function appFiles() {
  const here = location.origin + location.pathname.replace(/[^/]*$/, "");
  const files = new Set([here]);
  for (const e of performance.getEntriesByType("resource")) {
    const url = e.name.split("?")[0];
    if (url.startsWith(here) && /\.(js|css)$/.test(url)) files.add(url);
  }
  return [...files].sort();
}

async function readSignature() {
  const texts = await Promise.all(
    appFiles().map((u) => fetch(`${u}?check=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.text() : ""))),
  );
  return texts.join("\n\u0000\n");
}

async function checkForUpdate() {
  try {
    const now = await readSignature();
    if (signature == null) { signature = now; return; }
    if (now !== signature) {
      updateReady = true;
      if (!current) location.reload();
    }
  } catch { /* offline: try again later */ }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") checkForUpdate();
});
window.addEventListener("pageshow", (e) => { if (e.persisted) checkForUpdate(); });
setInterval(() => { if (!current && document.visibilityState === "visible") checkForUpdate(); }, 60000);
window.addEventListener("load", () => setTimeout(checkForUpdate, 1000));

$("version").textContent = `גרסה ${VERSION}`;

// Canvas text uses the same font as the menus once it has loaded.
document.fonts?.load?.("800 20px Rubik").catch(() => {});

setMode(input.touch);
showMenu();
