// Score tables kept on the phone, with the name of whoever played.
//
// Each game has its own table (and a separate one in touch mode). The
// player's name is remembered and used for the next results; it can be
// changed on the game-over screen, which also renames the result just saved.

import { recordKey } from "./core.js";

const KEEP = 30;  // results kept per table
const SHOWN = 10; // rows shown in a table

export function playerName() {
  return localStorage.getItem("player-name") || "";
}
export function setPlayerName(name) {
  localStorage.setItem("player-name", name.trim().slice(0, 16));
}

const storeKey = (id) => `scores:${recordKey(id)}`;

// Older versions kept only a best number per game; it becomes the first row.
function load(id, legacy) {
  let list;
  try { list = JSON.parse(localStorage.getItem(storeKey(id))); } catch { list = null; }
  if (!Array.isArray(list)) {
    list = [];
    const old = legacy && Number(localStorage.getItem(recordKey(legacy)));
    if (old) list.push({ id: "old", v: old, name: "", date: null });
  }
  return list;
}

const order = (low) => (a, b) => (low ? a.v - b.v : b.v - a.v);

// A game's table, best first. opts: { low: smaller is better, legacy: old key }
export function board(id, opts = {}) {
  return load(id, opts.legacy).sort(order(opts.low));
}

export function best(id, opts = {}) {
  return board(id, opts)[0] || null;
}

// Save a result. Returns { entry, place (1 = best, 0 = not kept), prev (the
// best before this one, or null) }, or null for a score of 0 (not saved).
export function submit(id, value, opts = {}) {
  if (!opts.low && !(value > 0)) return null;
  const list = board(id, opts);
  const prev = list[0] || null;
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    v: value, name: playerName(), date: new Date().toISOString(), ...(opts.extra || {}),
  };
  const next = [...list, entry].sort(order(opts.low)).slice(0, KEEP);
  localStorage.setItem(storeKey(id), JSON.stringify(next));
  return { entry, place: next.indexOf(entry) + 1, prev };
}

export function rename(id, entryId, name) {
  const list = board(id);
  const e = list.find((r) => r.id === entryId);
  if (!e) return;
  e.name = name.trim().slice(0, 16);
  localStorage.setItem(storeKey(id), JSON.stringify(list));
}

// Is this result a new best? (The first result of a table counts too.)
export const isRecord = (res, low = false) =>
  !!res && res.place === 1 && (!res.prev || (low ? res.entry.v < res.prev.v : res.entry.v > res.prev.v));

// A records table. opts: { low, legacy, fmt(v), unit, highlight: entry id, empty }
export function table(id, opts = {}) {
  const list = board(id, opts).slice(0, SHOWN);
  if (!list.length) {
    const p = document.createElement("p");
    p.className = "records-empty";
    p.textContent = opts.empty || "עוד אין תוצאות. שחקו כדי לקבוע שיא ראשון!";
    return p;
  }
  const t = document.createElement("table");
  t.className = "records";
  const head = t.createTHead().insertRow();
  for (const h of ["#", "שם", opts.unit || "תוצאה", "תאריך"]) {
    const th = document.createElement("th");
    th.textContent = h;
    head.appendChild(th);
  }
  const body = t.createTBody();
  list.forEach((r, i) => {
    const tr = body.insertRow();
    if (r.id === opts.highlight) tr.className = "mine";
    const medal = ["🥇", "🥈", "🥉"][i] || String(i + 1);
    const when = r.date ? new Date(r.date).toLocaleDateString("he-IL", { day: "numeric", month: "numeric" }) : "";
    for (const v of [medal, r.name || "—", opts.fmt ? opts.fmt(r.v) : String(r.v), when]) tr.insertCell().textContent = v;
  });
  return t;
}

// Name box for the game-over screen: "👤 [name]". Typing renames the result
// just saved and becomes the name for the next results.
export function nameBox(onRename) {
  const box = document.createElement("label");
  box.className = "name-box";
  const icon = document.createElement("span");
  icon.textContent = "👤 על שם:";
  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 16;
  input.placeholder = "הקלידו שם";
  input.value = playerName();
  input.autocomplete = "off";
  input.enterKeyHint = "done";
  input.addEventListener("input", () => {
    setPlayerName(input.value);
    onRename?.(input.value);
  });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });
  box.append(icon, input);
  return box;
}

// Game-over extras: the name box, then (optionally) the table.
export function overExtra(id, res, opts = {}) {
  if (!res) return null;
  const box = document.createElement("div");
  box.className = "over-extra-box";
  const tbl = () => table(id, { ...opts, highlight: res.entry.id });
  let current = opts.showTable ? tbl() : null;
  box.append(nameBox((name) => {
    rename(id, res.entry.id, name);
    if (current) { const n = tbl(); current.replaceWith(n); current = n; }
  }));
  if (current) box.append(current);
  return box;
}
