/* ══════════════════════════════════════════════════════════════════════
 *  tomes — books of sigils to copy
 *  ────────────────────────────────────────────────────────────────────
 *  Every scroll is a copy of a page. Each page is a sigil, drawn here as
 *  lines in a 0…1 square, and a tier: the highest rarity a copy of it can
 *  reach (shared/sigil.js rollScroll). Harder pages go higher. Everyone
 *  has the primer; the rest turn up in chests (CHESTS.tomeChance), a
 *  tome no rarer than its chest.
 *
 *  Pages are plain data so the server judges against exactly what the
 *  client shows. Ids are stored once live, so after this rename none;
 *  add to the end.
 * ══════════════════════════════════════════════════════════════════════ */

const TAU = Math.PI * 2;

/* ─── drawing helpers: each returns one stroke, [[x, y], …] ─────────── */
const arc = (cx, cy, r, a0 = 0, a1 = TAU, n = 28, ry = r) =>
  Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cx + Math.cos(a) * r, cy + Math.sin(a) * ry]; });
const ring = (cx, cy, r, n = 32) => arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU, n);
const line = (...pts) => pts;
// a regular polygon, point up; `skip` 2 makes a star of it, drawn in one line
const poly = (cx, cy, r, k, skip = 1, turn = -Math.PI / 2) =>
  Array.from({ length: k + 1 }, (_, i) => { const a = turn + TAU * ((i * skip) % k) / k; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });
const spiral = (cx, cy, r, turns, n = 48) =>
  Array.from({ length: n + 1 }, (_, i) => { const t = i / n, a = -Math.PI / 2 + t * turns * TAU; return [cx + Math.cos(a) * r * t, cy + Math.sin(a) * r * t]; });
const rays = (cx, cy, r0, r1, k, turn = -Math.PI / 2) =>
  Array.from({ length: k }, (_, i) => { const a = turn + TAU * i / k; return [[cx + Math.cos(a) * r0, cy + Math.sin(a) * r0], [cx + Math.cos(a) * r1, cy + Math.sin(a) * r1]]; });

// an arrow's head at (x, y), pointing along angle `a`, as one stroke
const head = (x, y, a, l = 0.12) => [[x - Math.cos(a - 0.6) * l, y - Math.sin(a - 0.6) * l], [x, y], [x - Math.cos(a + 0.6) * l, y - Math.sin(a + 0.6) * l]];

// a smooth curve through control points (quadratic, from `a` to `c`, pulled toward `b`)
const curve = (a, b, c, n = 16) =>
  Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [u * u * a[0] + 2 * u * t * b[0] + t * t * c[0], u * u * a[1] + 2 * u * t * b[1] + t * t * c[1]]; });
// a smooth path through several points, each corner a curve (Chaikin-smoothed)
const smooth = (pts, k = 3) => {
  let p = pts;
  for (let r = 0; r < k; r++) {
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) { const [x0, y0] = p[i], [x1, y1] = p[i + 1]; q.push([x0 * 0.75 + x1 * 0.25, y0 * 0.75 + y1 * 0.25], [x0 * 0.25 + x1 * 0.75, y0 * 0.25 + y1 * 0.75]); }
    q.push(p[p.length - 1]); p = q;
  }
  return p;
};
const wave = (x0, x1, y, amp, waves = 2, n = 32) =>
  Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return [x0 + (x1 - x0) * t, y + Math.sin(t * waves * TAU) * amp]; });

/* ─── the tomes ───────────────────────────────────────────────────────
 * tier: how rare the tome is (the chest tier it first drops from).
 * look: its cover, for the pixel art (lib/tomeArt.js); a painted cover,
 * where there is one, is public/tomes/<id>.png.
 *
 * One road through them, the minter's education in the old art:
 *   the Primer       the elements and the principles: a line or three
 *   the Hedge Book   herb-lore and the hedge-witch's charms: all curves
 *   the Star Chart   the seven planets, each the sign of its metal
 *   the Ember Codex  the furnace's work: what fire does to a metal
 *   the Celestial    the seals of heaven, the end of the work: fine,
 *     Testament      curved, many-stroked
 * Every one is meant to be drawn with a finger. `metal` on a page is the
 * metal its sign stands for, shown under its name. Page ids are only ever
 * stored for a day (the craving) and in the seal log, so this set
 * replaced the old one outright (December 2026). */
const UP = -Math.PI / 2, DOWN = Math.PI / 2;
const tri = (cy, up = true, r = 0.44) => poly(0.5, cy, r, 3, 1, up ? UP : DOWN);
export const TOMES = [
  {
    id: "primer", name: "THE PRIMER", tier: 0,
    look: { leather: "#5a3a22", trim: "#b08a4a", emblem: "eye" },
    pages: [
      { id: "fire",    name: "FIRE",    tier: 2, strokes: [tri(0.58)] },
      { id: "water",   name: "WATER",   tier: 2, strokes: [tri(0.42, false)] },
      { id: "air",     name: "AIR",     tier: 2, strokes: [tri(0.58), line([0.2, 0.56], [0.8, 0.56])] },
      { id: "earth",   name: "EARTH",   tier: 2, strokes: [tri(0.42, false), line([0.2, 0.44], [0.8, 0.44])] },
      { id: "salt",    name: "SALT",    tier: 2, strokes: [ring(0.5, 0.5, 0.42), line([0.08, 0.5], [0.92, 0.5])] },
      { id: "sulphur", name: "SULPHUR", tier: 2, strokes: [poly(0.5, 0.36, 0.28, 3), line([0.5, 0.5], [0.5, 0.96]), line([0.3, 0.78], [0.7, 0.78])] },
    ],
  },
  {
    id: "hedge", name: "THE HEDGE BOOK", tier: 1,
    look: { leather: "#2e4a2a", trim: "#8ab060", emblem: "leaf" },
    pages: [
      { id: "leaf",     name: "THE LEAF",     tier: 2, strokes: [[...curve([0.5, 0.04], [0.06, 0.5], [0.5, 0.86]), ...curve([0.5, 0.86], [0.94, 0.5], [0.5, 0.04]).slice(1)], line([0.5, 0.2], [0.5, 0.98])] },
      { id: "vine",     name: "THE VINE",     tier: 3, strokes: [[...spiral(0.56, 0.38, 0.32, 1.75).reverse(), ...curve([0.56, 0.7], [0.5, 0.86], [0.3, 0.96]).slice(1)]] },
      { id: "acorn",    name: "THE ACORN",    tier: 3, strokes: [[[0.2, 0.42], ...arc(0.5, 0.42, 0.3, Math.PI, TAU, 16, 0.22), [0.8, 0.42], [0.2, 0.42]], [[0.26, 0.42], ...arc(0.5, 0.48, 0.24, Math.PI, 0, 18, 0.46).slice(1)], line([0.5, 0.2], [0.56, 0.06])] },
      { id: "moonwort", name: "MOONWORT",     tier: 3, strokes: [curve([0.5, 0.98], [0.46, 0.5], [0.5, 0.06]), arc(0.3, 0.32, 0.16, -0.6, 2.4, 14), arc(0.7, 0.5, 0.16, 0.7, 3.7, 14), arc(0.3, 0.68, 0.16, -0.6, 2.4, 14)] },
      { id: "mandrake", name: "THE MANDRAKE", tier: 3, strokes: [smooth([[0.5, 0.3], [0.62, 0.46], [0.58, 0.66], [0.72, 0.96]]), smooth([[0.5, 0.3], [0.38, 0.46], [0.42, 0.66], [0.28, 0.96]]), smooth([[0.6, 0.5], [0.8, 0.56], [0.94, 0.48]]), smooth([[0.4, 0.5], [0.2, 0.56], [0.06, 0.48]]), curve([0.5, 0.3], [0.3, 0.1], [0.36, 0.02]), curve([0.5, 0.3], [0.7, 0.1], [0.64, 0.02])] },
      { id: "knot",     name: "THE HEDGE KNOT", tier: 3, strokes: [Array.from({ length: 49 }, (_, i) => { const a = TAU * i / 48; return [0.5 + Math.sin(a) * 0.44, 0.5 + Math.sin(a * 2) * 0.24]; }), line([0.5, 0.08], [0.5, 0.92])] },
    ],
  },
  {
    id: "stars", name: "THE STAR CHART", tier: 2,
    look: { leather: "#1e2a4a", trim: "#7aa0e0", emblem: "star" },
    pages: [
      { id: "moon",    name: "THE MOON",  metal: "SILVER",      tier: 3, strokes: [[...arc(0.44, 0.5, 0.4, Math.PI * 0.32, Math.PI * 1.68, 24), ...arc(0.62, 0.5, 0.32, Math.PI * 1.42, Math.PI * 0.58, 20).slice(1)]] },
      { id: "venus",   name: "VENUS",     metal: "COPPER",      tier: 3, strokes: [ring(0.5, 0.32, 0.26, 28), line([0.5, 0.58], [0.5, 0.96]), line([0.3, 0.78], [0.7, 0.78])] },
      { id: "mars",    name: "MARS",      metal: "IRON",        tier: 3, strokes: [ring(0.4, 0.6, 0.3), line([0.61, 0.39], [0.92, 0.08]), head(0.92, 0.08, -Math.PI / 4, 0.22)] },
      { id: "mercury", name: "MERCURY",   metal: "QUICKSILVER", tier: 3, strokes: [arc(0.5, 0.1, 0.18, 0, Math.PI, 16), ring(0.5, 0.48, 0.18, 24), line([0.5, 0.66], [0.5, 0.96]), line([0.34, 0.83], [0.66, 0.83])] },
      { id: "jupiter", name: "JUPITER",   metal: "TIN",         tier: 4, strokes: [[...curve([0.2, 0.3], [0.36, 0.02], [0.56, 0.24]), ...curve([0.56, 0.24], [0.66, 0.46], [0.2, 0.68]).slice(1), [0.86, 0.68]], line([0.68, 0.3], [0.68, 0.96])] },
      { id: "saturn",  name: "SATURN",    metal: "LEAD",        tier: 4, strokes: [line([0.36, 0.04], [0.36, 0.64]), line([0.18, 0.2], [0.56, 0.2]), [[0.36, 0.5], ...curve([0.36, 0.5], [0.8, 0.34], [0.66, 0.7]).slice(1), ...curve([0.66, 0.7], [0.56, 0.86], [0.76, 0.96]).slice(1)]] },
      { id: "sun",     name: "THE SUN",   metal: "GOLD",        tier: 4, strokes: [ring(0.5, 0.5, 0.44), ring(0.5, 0.5, 0.08, 12)] },
    ],
  },
  {
    id: "ember", name: "THE EMBER CODEX", tier: 4,
    look: { leather: "#5a1a14", trim: "#e0703a", emblem: "flame" },
    pages: [
      { id: "calcination",  name: "CALCINATION",  tier: 4, strokes: [tri(0.42, true, 0.38), wave(0.1, 0.9, 0.86, 0.05, 3)] },
      { id: "dissolution",  name: "DISSOLUTION",  tier: 4, strokes: [tri(0.36, false, 0.32), wave(0.1, 0.9, 0.72, 0.05, 2.5), wave(0.1, 0.9, 0.9, 0.05, 2.5)] },
      { id: "distillation", name: "DISTILLATION", tier: 4, strokes: [[...arc(0.34, 0.62, 0.26, -1.25, 2 * Math.PI - 1.9, 30), ...curve([0.43, 0.38], [0.6, 0.06], [0.9, 0.36]).slice(1), [0.94, 0.62]], line([0.86, 0.66], [0.98, 0.66])] },
      { id: "crucible",     name: "THE CRUCIBLE", tier: 4, strokes: [ring(0.5, 0.5, 0.46), poly(0.5, 0.5, 0.46, 4, 1, -Math.PI / 4), poly(0.5, 0.54, 0.28, 3)] },
      { id: "coagulation",  name: "COAGULATION",  tier: 5, strokes: [ring(0.5, 0.5, 0.46), spiral(0.5, 0.5, 0.36, 2.25), line([0.5, 0.04], [0.5, 0.14])] },
      { id: "athanor",      name: "THE ATHANOR",  tier: 5, strokes: [[[0.2, 0.96], [0.2, 0.42], ...arc(0.5, 0.42, 0.3, Math.PI, TAU, 18), [0.8, 0.96], [0.2, 0.96]], [...curve([0.5, 0.86], [0.3, 0.68], [0.5, 0.48]), ...curve([0.5, 0.48], [0.7, 0.68], [0.5, 0.86]).slice(1)], line([0.5, 0.12], [0.5, 0.02])] },
    ],
  },
  {
    id: "grimoire", name: "THE CELESTIAL TESTAMENT", tier: 6,
    look: { leather: "#2a2348", trim: "#f0d070", emblem: "halo" },
    pages: [
      { id: "halo",       name: "THE HALO",          tier: 4, strokes: [ring(0.5, 0.5, 0.24, 28), ...rays(0.5, 0.5, 0.32, 0.46, 12)] },
      { id: "providence", name: "THE ALL-SEEING EYE", tier: 5, strokes: [poly(0.5, 0.56, 0.46, 3), [...arc(0.5, 0.64, 0.2, Math.PI, TAU, 14, 0.1), ...arc(0.5, 0.64, 0.2, 0, Math.PI, 14, 0.1).slice(1)], ring(0.5, 0.64, 0.05, 10), line([0.5, 0.06], [0.5, 0.0]), line([0.4, 0.14], [0.3, 0.06]), line([0.6, 0.14], [0.7, 0.06])] },
      { id: "ouroboros",  name: "THE OUROBOROS",     tier: 5, strokes: [arc(0.5, 0.54, 0.4, -0.95, TAU - 1.75, 40), ring(0.74, 0.2, 0.1, 14), line([0.66, 0.28], [0.58, 0.22])] },
      { id: "seraph",     name: "THE SERAPH",        tier: 5, strokes: [ring(0.5, 0.5, 0.08, 12), curve([0.42, 0.44], [0.14, 0.1], [0.06, 0.4]), curve([0.58, 0.44], [0.86, 0.1], [0.94, 0.4]), curve([0.42, 0.5], [0.04, 0.52], [0.1, 0.72]), curve([0.58, 0.5], [0.96, 0.52], [0.9, 0.72]), curve([0.44, 0.56], [0.3, 0.96], [0.5, 0.98]), curve([0.56, 0.56], [0.7, 0.96], [0.5, 0.98])] },
      { id: "caduceus",   name: "THE CADUCEUS",      tier: 5, strokes: [line([0.5, 0.1], [0.5, 0.98]), ring(0.5, 0.07, 0.05, 8), Array.from({ length: 33 }, (_, i) => { const t = i / 32; return [0.5 + Math.sin(t * 1.5 * TAU) * 0.2, 0.24 + t * 0.66]; }), Array.from({ length: 33 }, (_, i) => { const t = i / 32; return [0.5 - Math.sin(t * 1.5 * TAU) * 0.2, 0.24 + t * 0.66]; }), curve([0.5, 0.2], [0.24, 0.04], [0.06, 0.18]), curve([0.5, 0.2], [0.76, 0.04], [0.94, 0.18])] },
      { id: "stone",      name: "THE STONE",         tier: 5, strokes: [ring(0.5, 0.5, 0.46), poly(0.5, 0.56, 0.44, 3), line([0.32, 0.38], [0.68, 0.38], [0.68, 0.74], [0.32, 0.74], [0.32, 0.38]), ring(0.5, 0.56, 0.16, 20)] },
    ],
  },
  /* An event's tome (shared/events.js): found only in its presents, while
   * it runs, and kept for good. Never in an ordinary chest (tomeFromChest),
   * and not counted among the five. */
  {
    id: "almanac", name: "THE WINTER ALMANAC", tier: 2, event: "longnight26",
    look: { leather: "#5a1418", trim: "#d8b050", emblem: "tree" },
    pages: [
      { id: "snowflake", name: "THE SNOWFLAKE", tier: 3, strokes: [line([0.5, 0.04], [0.5, 0.96]), line([0.1, 0.27], [0.9, 0.73]), line([0.1, 0.73], [0.9, 0.27]), ring(0.5, 0.5, 0.14, 16)] },
      { id: "nightstar", name: "THE STAR",      tier: 3, strokes: [poly(0.5, 0.44, 0.4, 5, 2), line([0.5, 0.8], [0.5, 0.98])] },
      { id: "bell",      name: "THE BELL",      tier: 3, strokes: [[[0.2, 0.78], ...arc(0.5, 0.44, 0.26, Math.PI, TAU, 18), [0.8, 0.78]], line([0.1, 0.78], [0.9, 0.78]), ring(0.5, 0.88, 0.07, 12), ring(0.5, 0.12, 0.06, 10)] },
      { id: "candle",    name: "THE CANDLE",    tier: 3, strokes: [line([0.36, 0.94], [0.36, 0.42], [0.64, 0.42], [0.64, 0.94], [0.36, 0.94]), [[0.59, 0.28], [0.5, 0.06], [0.41, 0.28], ...arc(0.5, 0.28, 0.09, Math.PI, 0, 10)]] },
      { id: "holly",     name: "THE HOLLY",     tier: 3, strokes: [arc(0.3, 0.38, 0.24, 0, TAU, 24, 0.11), arc(0.7, 0.38, 0.24, 0, TAU, 24, 0.11), ring(0.42, 0.66, 0.08, 12), ring(0.58, 0.66, 0.08, 12), ring(0.5, 0.8, 0.08, 12)] },
      { id: "cane",      name: "THE CANE",      tier: 3, strokes: [[...arc(0.5, 0.3, 0.2, 0, -Math.PI, 16), [0.3, 0.96]], line([0.24, 0.52], [0.36, 0.46]), line([0.24, 0.68], [0.36, 0.62]), line([0.24, 0.84], [0.36, 0.78])] },
      { id: "tree",      name: "THE TREE",      tier: 4, strokes: [line([0.5, 0.06], [0.26, 0.36], [0.4, 0.36], [0.18, 0.64], [0.36, 0.64], [0.12, 0.86], [0.88, 0.86], [0.64, 0.64], [0.82, 0.64], [0.6, 0.36], [0.74, 0.36], [0.5, 0.06]), line([0.5, 0.86], [0.5, 0.98])] },
      { id: "present",   name: "THE PRESENT",   tier: 4, strokes: [line([0.16, 0.42], [0.84, 0.42], [0.84, 0.94], [0.16, 0.94], [0.16, 0.42]), line([0.5, 0.42], [0.5, 0.94]), ring(0.38, 0.3, 0.11, 16), ring(0.62, 0.3, 0.11, 16)] },
    ],
  },
  /* The Lantern Days' book (lunar27): signs of the New Year. */
  {
    id: "lantern_book", name: "THE BOOK OF LANTERNS", tier: 2, event: "lunar27",
    look: { leather: "#7a1a14", trim: "#e8c060", emblem: "lantern" },
    pages: [
      { id: "lantern",  name: "THE LANTERN",     tier: 3, strokes: [arc(0.5, 0.5, 0.3, 0, TAU, 28, 0.26), line([0.38, 0.24], [0.62, 0.24]), line([0.38, 0.76], [0.62, 0.76]), line([0.5, 0.04], [0.5, 0.24]), line([0.5, 0.76], [0.5, 0.96])] },
      { id: "cash",     name: "THE CASH COIN",   tier: 3, strokes: [ring(0.5, 0.5, 0.4, 32), line([0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6], [0.4, 0.4])] },
      { id: "cracker",  name: "THE FIRECRACKER", tier: 3, strokes: [line([0.38, 0.32], [0.62, 0.32], [0.62, 0.94], [0.38, 0.94], [0.38, 0.32]), line([0.5, 0.32], [0.56, 0.2], [0.46, 0.12], [0.54, 0.03])] },
      { id: "orange",   name: "THE MANDARIN",    tier: 3, strokes: [ring(0.5, 0.58, 0.34, 28), line([0.5, 0.24], [0.5, 0.12]), [[0.5, 0.16], [0.66, 0.06], [0.78, 0.12], [0.62, 0.2], [0.5, 0.16]]] },
      { id: "moon",     name: "THE NEW MOON",    tier: 3, strokes: [arc(0.5, 0.5, 0.4, -2.2, 2.2, 22), arc(0.66, 0.5, 0.32, -2.05, 2.05, 18)] },
      { id: "plum",     name: "THE PLUM BLOSSOM", tier: 3, strokes: [ring(0.5, 0.5, 0.08, 10), ...[0, 1, 2, 3, 4].map(k => ring(0.5 + Math.cos(k * TAU / 5 - Math.PI / 2) * 0.26, 0.5 + Math.sin(k * TAU / 5 - Math.PI / 2) * 0.26, 0.14, 14))] },
      { id: "knot",     name: "THE KNOT",        tier: 4, strokes: [line([0.5, 0.1], [0.86, 0.46], [0.5, 0.82], [0.14, 0.46], [0.5, 0.1]), line([0.5, 0.26], [0.7, 0.46], [0.5, 0.66], [0.3, 0.46], [0.5, 0.26]), line([0.5, 0.82], [0.5, 0.98]), line([0.5, 0.02], [0.5, 0.1])] },
      { id: "fish",     name: "THE FISH",        tier: 4, strokes: [[[0.14, 0.5], ...arc(0.42, 0.5, 0.3, Math.PI, TAU, 14, 0.2), [0.86, 0.3], [0.86, 0.7], ...arc(0.42, 0.5, 0.3, 0, Math.PI, 14, 0.2)], ring(0.28, 0.46, 0.04, 8)] },
    ],
  },
];

export const TOME_BY_ID = Object.fromEntries(TOMES.map(t => [t.id, t]));
export const STARTER = "primer";

/* the page a seal names, if the player has that tome */
export function pageOf(tomeId, pageId, owned) {
  if (!owned.includes(tomeId)) return null;
  return TOME_BY_ID[tomeId]?.pages.find(p => p.id === pageId) || null;
}

/* What he wants today: one page of one of the player's own tomes, the
 * same all day (`day` a day number, economy.localDay) and different for
 * each player, so a new tome is new pages he may ask for. */
export function cravedPage(day, pid, owned) {
  const pages = TOMES.filter(t => owned.includes(t.id)).flatMap(t => t.pages.map(p => ({ tome: t.id, page: p.id })));
  if (!pages.length) return null;
  let h = Math.imul((day | 0) ^ 0x5bd1e995, 0x9e3779b1) >>> 0;
  for (const ch of String(pid)) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13;
  return pages[(h >>> 0) % pages.length];
}

/* Today's craving, kept: cravedPage reckons it from the tomes owned, so a
 * tome found mid-day would move it. Once reckoned for a day it is kept in
 * the player's stats ({ d, t, p }) and stands until the day turns, unless
 * its tome is somehow no longer theirs. Returns the page, and `keep`: the
 * value to store when it was reckoned afresh (else null). */
export function cravingFor(stats, day, pid, owned) {
  const c = stats?.crave;
  if (c && c.d === day && owned.includes(c.t) && pageOf(c.t, c.p, owned)) return { want: { tome: c.t, page: c.p }, keep: null };
  const want = cravedPage(day, pid, owned);
  return { want, keep: want ? { d: day, t: want.tome, p: want.page } : null };
}
export const keepCravingStmt = (db, pid, keep) =>
  db.prepare(`UPDATE player_state SET stats = json_set(COALESCE(stats, '{}'), '$.crave', json(?2)) WHERE player_id = ?1`).bind(pid, JSON.stringify(keep));

/* Which tome a chest of `tier` holds, if any: one the player lacks, no
 * rarer than the chest, the chest's own rarity likelier. */
export function tomeFromChest(tier, owned, chance, rand) {
  if (rand() >= (chance[tier] || 0)) return null;
  const can = TOMES.filter(t => t.tier <= tier && t.tier > 0 && !t.event && !owned.includes(t.id));
  if (!can.length) return null;
  const w = can.map(t => 1 + t.tier * 2), tot = w.reduce((a, b) => a + b, 0);
  let r = rand() * tot;
  for (let i = 0; i < can.length; i++) { r -= w[i]; if (r <= 0) return can[i].id; }
  return can[can.length - 1].id;
}
