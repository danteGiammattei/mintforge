#!/usr/bin/env node
/* ══════════════════════════════════════════════════════════════════════
 *  copy-sim — how well copies of each tome's pages grade
 *  ────────────────────────────────────────────────────────────────────
 *    node tools/copy-sim.mjs
 *
 *  Every page is copied many times by three made-up hands (careful,
 *  normal, rough: point jitter plus a slow wobble) with a natural tilt
 *  of a few degrees, and judged by the real likeness (shared/sigil.js).
 *  Prints, per tome and hand, the share of copies at each grade: poor
 *  (nothing), fair (uncommon floor), close (rare), true (epic). The
 *  hands are stand-ins until there are real stroke logs to replay.
 * ══════════════════════════════════════════════════════════════════════ */
import { TOMES } from "../shared/tomes.js";
import { likeness } from "../shared/sigil.js";
import { SIGIL } from "../shared/tuning.js";

let seed = 12345;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => { let u = 0, v = 0; while (!u) u = rand(); while (!v) v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const HANDS = { careful: 0.012, normal: 0.024, rough: 0.04 };
const TILT = 5 * Math.PI / 180;                    // sd of the tilt of a finger's copy

function copyOf(page, jit) {
  const a = gauss() * TILT, c = Math.cos(a), s = Math.sin(a), ph = rand() * 6, ph2 = rand() * 6;
  return page.strokes.map(st => st.map(([x, y], i) => {
    const wx = Math.sin(i * 0.3 + ph) * jit * 0.8, wy = Math.cos(i * 0.27 + ph2) * jit * 0.8;      // the slow wobble
    const px = x - 0.5 + wx + gauss() * jit * 0.5, py = y - 0.5 + wy + gauss() * jit * 0.5;
    return { x: 200 + (px * c - py * s) * 300, y: 200 + (px * s + py * c) * 300, t: i * 16 };
  }));
}
const grade = l => l >= SIGIL.copy.true ? 3 : l >= SIGIL.copy.close ? 2 : l >= SIGIL.copy.fair ? 1 : 0;
const N = 60, pct = v => String(Math.round(v * 100)).padStart(3) + "%";
console.log("tome".padEnd(26), "hand".padEnd(8), " poor  fair close  true   mean");
const all = {};
for (const t of TOMES) for (const [h, jit] of Object.entries(HANDS)) {
  const g = [0, 0, 0, 0]; let sum = 0, n = 0;
  for (const p of t.pages) for (let i = 0; i < N; i++) { const l = likeness(copyOf(p, jit), p); g[grade(l)]++; sum += l; n++; }
  console.log(t.name.padEnd(26), h.padEnd(8), g.map(v => pct(v / n)).join("  "), "  " + (sum / n).toFixed(2));
  (all[h] ||= []).push(sum / n);
}
