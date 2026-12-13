// Menu, game selection and the main loop.

import {
  DEMO, $, camera, startCamera, loadModel, errorText, detect, drawCamera, initAudio, banner,
} from "./core.js";
import { xGame } from "./games/xgame.js";
import { duelGame } from "./games/duel.js";

const GAMES = [xGame, duelGame];

const ui = {
  menu: $("menu"), list: $("game-list"), error: $("error"), hud: $("hud"), over: $("over"),
  again: $("btn-again"), toMenu: $("btn-menu"), flip: $("btn-flip"), exit: $("btn-exit"),
};

let current = null; // the game being played, or null in the menu
let loading = false;
let wakeLock = null;

// ---------- Main loop ----------

function frame(now) {
  if (current) {
    detect(now);
    current.update(now);
  }
  drawCamera();
  if (current) current.draw(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- Menu ----------

function renderMenu() {
  ui.list.replaceChildren(
    ...GAMES.map((game) => {
      const b = document.createElement("button");
      b.className = "game-card";
      b.innerHTML = `
        <span class="game-icon"></span>
        <span class="game-text">
          <span class="game-title"></span>
          <span class="game-players"></span>
          <span class="game-desc"></span>
        </span>`;
      b.querySelector(".game-icon").textContent = game.icon;
      b.querySelector(".game-title").textContent = game.title;
      b.querySelector(".game-players").textContent = game.players;
      b.querySelector(".game-desc").textContent = game.desc;
      b.addEventListener("click", () => play(game, b));
      return b;
    }),
  );
}

function setFacing(f) {
  camera.facing = f;
  localStorage.setItem("facing", f);
  document.querySelectorAll(".seg").forEach((b) => b.classList.toggle("active", b.dataset.facing === f));
}
document.querySelectorAll(".seg").forEach((b) => b.addEventListener("click", () => setFacing(b.dataset.facing)));
setFacing(camera.facing);

function showMenu() {
  current = null;
  banner("");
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
    if (!camera.stream) await Promise.all([startCamera(), loadModel()]);
    requestWakeLock();
    ui.menu.hidden = true;
    ui.hud.hidden = false;
    current = game;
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
document.querySelectorAll(".seg").forEach((b) =>
  b.addEventListener("click", () => {
    if (camera.stream) { camera.stream.getTracks().forEach((t) => t.stop()); camera.stream = null; }
  }),
);

ui.again.addEventListener("click", () => {
  ui.over.hidden = true;
  ui.hud.hidden = false;
  current.start(performance.now());
});
ui.toMenu.addEventListener("click", showMenu);
ui.exit.addEventListener("click", showMenu);
ui.flip.addEventListener("click", async () => {
  if (DEMO) return;
  setFacing(camera.facing === "user" ? "environment" : "user");
  try { await startCamera(); } catch (err) { banner(errorText(err), "bad"); }
});

renderMenu();
showMenu();
