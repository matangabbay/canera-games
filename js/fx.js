// Visual effects shared by all games: particle bursts, confetti, floating
// score text, expanding rings, screen shake and flashes. Games fire them
// (fx.burst(...)), and the main loop draws them on top of the game.

import { view, ctx, bigText } from "./core.js";

const parts = [];
const texts = [];
const rings = [];
let shake = { amp: 0, at: 0, ms: 1 };
let flash = null;

const CONFETTI = ["#f87171", "#fbbf24", "#4ade80", "#60a5fa", "#c084fc", "#f472b6", "#ffffff"];
const rand = (a, b) => a + Math.random() * (b - a);
const clock = () => performance.now();

export const fx = {
  reset() {
    parts.length = texts.length = rings.length = 0;
    shake.amp = 0;
    flash = null;
  },

  // Particles flying out of (x, y). speed: fraction of the screen height per second.
  burst(x, y, color, n = 18, { speed = 0.55, size = 6, gravity = 1.1, life = 650, shape = "dot", spread = Math.PI * 2, angle = 0 } = {}) {
    const H = view.H, t = clock();
    for (let i = 0; i < n; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const v = H * speed * rand(0.35, 1);
      parts.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: H * gravity, t0: t, life: life * rand(0.7, 1.15),
        size: size * rand(0.6, 1.3), color: Array.isArray(color) ? color[i % color.length] : color, shape,
        rot: rand(0, 6), spin: rand(-10, 10),
      });
    }
  },

  // Bright streaks (explosions, gunshots, impacts).
  sparks(x, y, color = "#fde68a", n = 16, opts = {}) {
    fx.burst(x, y, color, n, { speed: 0.9, size: 3, gravity: 0.6, life: 420, shape: "line", ...opts });
  },

  // Confetti raining over the whole screen.
  confetti(n = 150) {
    const { W, H } = view, t = clock();
    for (let i = 0; i < n; i++) {
      parts.push({
        x: rand(0, W), y: rand(-H * 0.6, -10), vx: rand(-0.12, 0.12) * H, vy: rand(0.05, 0.3) * H,
        g: H * 0.35, t0: t + rand(0, 700), life: 3200, size: rand(6, 12), color: CONFETTI[i % CONFETTI.length],
        shape: "confetti", rot: rand(0, 6), spin: rand(-8, 8), wob: rand(0, 6),
      });
    }
  },

  // Text that pops in and floats up ("+1", "קומבו!").
  text(str, x, y, color = "#fff", size = 0.075, life = 900) {
    texts.push({ str, x, y, color, size, t0: clock(), life });
  },

  // An expanding ring (a hit, a dodge, a shot).
  ring(x, y, color, r0, r1, life = 500, width = 6) {
    rings.push({ x, y, color, r0, r1, life, width, t0: clock() });
  },

  shake(amp = 12, ms = 380) {
    if (amp >= shake.amp * (1 - (clock() - shake.at) / shake.ms)) shake = { amp, at: clock(), ms };
  },

  flash(rgb = "255,255,255", alpha = 0.5, ms = 260) {
    flash = { rgb, alpha, ms, t0: clock() };
  },

  // Screen offset for the shake, applied by the main loop to the whole picture.
  offset(now) {
    const k = 1 - (now - shake.at) / shake.ms;
    if (k <= 0 || !shake.amp) return null;
    const a = shake.amp * k * k;
    return { x: Math.sin(now * 0.09) * a, y: Math.cos(now * 0.113) * a * 0.7 };
  },

  draw(now) {
    const { W, H } = view;

    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      const k = (now - r.t0) / r.life;
      if (k >= 1) { rings.splice(i, 1); continue; }
      if (k < 0) continue;
      const e = 1 - Math.pow(1 - k, 3);
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.width * (1 - k * 0.6);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * e, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      const age = now - p.t0;
      if (age > p.life || (p.shape === "confetti" && p.y + p.vy * (age / 1000) > H + 40 && age > 400)) {
        parts.splice(i, 1);
        continue;
      }
      if (age < 0) continue;
      const s = age / 1000;
      let x = p.x + p.vx * s, y = p.y + p.vy * s + 0.5 * p.g * s * s;
      const fade = Math.min(1, (1 - age / p.life) * 2.5);
      ctx.save();
      ctx.globalAlpha = Math.max(0, fade);
      ctx.fillStyle = ctx.strokeStyle = p.color;
      if (p.shape === "line") {
        const vx = p.vx, vy = p.vy + p.g * s;
        const n = Math.hypot(vx, vy) || 1;
        const L = Math.min(40, n * 0.03) * (1 - age / p.life);
        ctx.lineWidth = p.size;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - (vx / n) * L, y - (vy / n) * L);
        ctx.stroke();
      } else if (p.shape === "confetti") {
        x += Math.sin(s * 3 + p.wob) * 18;
        ctx.translate(x, y);
        ctx.rotate(p.rot + p.spin * s);
        ctx.scale(1, Math.cos(s * 6 + p.wob));
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, p.size * (0.4 + 0.6 * fade), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    for (let i = texts.length - 1; i >= 0; i--) {
      const t = texts[i];
      const age = now - t.t0;
      if (age > t.life) { texts.splice(i, 1); continue; }
      if (age < 0) continue;
      const k = age / t.life;
      // Pops in bigger than its size, then settles.
      const pop = age < 160 ? 0.6 + 0.6 * (age / 160) : 1.2 - Math.min(0.2, (age - 160) / 500);
      ctx.save();
      ctx.globalAlpha = k > 0.65 ? Math.max(0, (1 - k) / 0.35) : 1;
      bigText(t.str, t.x, t.y - k * H * 0.08, t.size * pop, t.color);
      ctx.restore();
    }

    if (flash) {
      const k = (now - flash.t0) / flash.ms;
      if (k >= 1) flash = null;
      else if (k >= 0) {
        ctx.fillStyle = `rgba(${flash.rgb},${flash.alpha * (1 - k)})`;
        ctx.fillRect(-40, -40, W + 80, H + 80);
      }
    }
  },
};
