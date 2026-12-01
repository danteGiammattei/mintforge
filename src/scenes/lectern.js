/* ══════════════════════════════════════════════════════════════════════
 *  the lectern — where the tomes are read
 *  ────────────────────────────────────────────────────────────────────
 *  To the left of the scribe's desk: a ruined temple at night, moss on
 *  broken stone, the sky through the far arches, and in the middle a
 *  weathered marble plinth with the tome you have chosen floating over
 *  it, glowing in its own colour, closed. Its arrows (or a swipe across it) bring up your
 *  other tomes; ones not yet found lie chained. Tap it and it opens: the
 *  cover swings back, pages riffle past, and it settles at a spread, its
 *  name and tier on the left, its sigil on the right. Tap or swipe the
 *  book to turn; the page it is open at is the one copied at the desk.
 *  A swipe to the left anywhere off the book (or the DESK tab) goes back.
 *
 *  bus:
 *    bus.tomes()             every tome (shared/tomes.js TOMES)
 *    bus.owned()             ids of the tomes the player has
 *    bus.chosen()            { tome, page }: the tome id and page index in use
 *    bus.wanted()            { tome, page } ids of the page he wants today, or null
 *    bus.choose(tome, page)  use this page of this tome at the desk
 *    bus.back()              go back to the desk
 *    bus.where(tier)         where a locked tome is found, as words
 *    bus.say(text), bus.feel(kind)
 * ══════════════════════════════════════════════════════════════════════ */
import { W, H, FONT, stage, pointer, ease, lerp } from "./kit.js";
import { tomeCover, pageSigil } from "../lib/tomeArt.js";
import { RARITY } from "../../shared/sigil.js";

export const SURROUND = [7, 8, 12];

/* Dante's painted art, where there is some: the temple (public/scenes/
 * lectern.webp, its plinth's top at PAINT.plinth of its PAINT.h rows) and
 * a tome's cover (public/tomes/<id>.png, 96 × 120: twice the closed
 * book, so it is still fine when it flies up to open). Until
 * they load, and for a tome with no painted cover, the drawn ones stand. */
const PAINT = { w: 816, h: 1456, plinth: 976, cx: 408 };
const ART = { hall: null, covers: {}, asked: new Set() };
const loadImg = (src, done) => { if (typeof Image === "undefined") return; const im = new Image(); im.onload = () => done(im); im.src = src; };
loadImg("/scenes/lectern.webp", im => { ART.hall = im; });
/* the open book, painted (public/tomes/spread-*.png, 186 × 110, its spine
 * on column 93): its parchment, and its leather, grey, tinted per tome */
const SPREAD_ART = { w: 186, h: 110, spine: 93, page: 99, pages: null, cover: null, tinted: {} };
loadImg("/tomes/spread-pages.png", im => { SPREAD_ART.pages = im; });
loadImg("/tomes/spread-cover.png", im => { SPREAD_ART.cover = im; });
function spreadCover(t) {
  const A = SPREAD_ART; if (!A.cover) return null;
  if (!A.tinted[t.id]) {
    const c = document.createElement("canvas"); c.width = A.w; c.height = A.h;
    const g = c.getContext("2d"); g.drawImage(A.cover, 0, 0);
    g.globalCompositeOperation = "source-atop"; g.globalAlpha = 0.6; g.fillStyle = t.look.leather; g.fillRect(0, 0, A.w, A.h);
    A.tinted[t.id] = c;
  }
  return A.tinted[t.id];
}
const PAINTED = new Set(["primer", "hedge", "stars", "ember", "grimoire", "almanac", "lantern_book"]);
// all of them asked for at once, as soon as the game loads, so a tome is
// never first seen in its old drawn cover. Each is trimmed to the book
// (even sides, so it halves exactly to its closed size).
function askCover(id) {
  if (ART.asked.has(id)) return;
  ART.asked.add(id);
  loadImg(`/tomes/${id}.png`, im => {
      const dim = document.createElement("canvas"); dim.width = im.width; dim.height = im.height;   // a locked one, in shadow
      const c = dim.getContext("2d"); c.drawImage(im, 0, 0);
      c.globalCompositeOperation = "source-atop"; c.fillStyle = "rgba(10,12,18,0.62)"; c.fillRect(0, 0, im.width, im.height);
      ART.covers[id] = { lit: im, dim };
  });
}
for (const id of PAINTED) askCover(id);
// a tome's painted cover; "wait" while it is still on its way (draw nothing
// then, rather than flash the old cover); null for a tome with none
function paintedCover(t, own) {
  if (!PAINTED.has(t.id)) return null;
  askCover(t.id);
  const a = ART.covers[t.id];
  return a ? (own ? a.lit : a.dim) : "wait";
}
// the closed book's rectangle: a painted cover at half its size (exactly,
// pixel for pixel), a drawn one at CLOSED
const closedSize = c => c && c.width > 40 ? { w: c.width / 2, h: c.height / 2 } : CLOSED;

// night stone, darkest to lit; moss; the sky; the plinth's old marble
const ST = ["#07080c", "#0e1117", "#161b23", "#1f2630", "#2b3440", "#3c4654", "#55606e"];
const MOSS = ["#14261a", "#1f3a24", "#2f5634", "#4a7a44"];
const SKY = ["#0a1024", "#111a36", "#1a2448"];
const MARBLE = ["#c8c5bc", "#a9a69e", "#8a877f", "#67655f", "#46443f"];
const INK_ON = "#b6c5bc", INK_SOFT = "#8f98a6";        // kit.js INK.coldHi and INK.cold: they read on the dark
const PARCH = ["#8a7652", "#a89068", "#c4ab80", "#d8c49a"], PAGE_INK = "#2a2014";

const PLINTH_Y = 252;                              // the plinth's top
const BOOK_Y = 228;                                // the floating book's foot (a locked one rests on the plinth)
const CLOSED = { w: 48, h: 60 };                    // the closed book, small on its plinth (a drawn cover at 2×)
const SPREAD = { x: 12, w: 171, h: 100 };           // the open book
const SPINE = SPREAD.x + Math.floor(SPREAD.w / 2);
const ARROWS = { back: [8, 168, 24, 30], on: [W - 32, 168, 24, 30] };
const DESK_TAB = [W - 52, 398, 46, 18];

export function mount(cv, bus) {
  const { ctx, view, stop } = stage(cv, { step: frame, bleed: true });
  const plot = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x | 0, y | 0, w | 0, h | 0); };
  const tomes = bus.tomes();
  const start = bus.chosen();
  const S = {
    t: 0,
    at: Math.max(0, tomes.findIndex(t => t.id === start.tome)),   // which tome lies on the lectern
    page: start.page,
    phase: "closed",          // closed | opening | open | turning | closing
    pt: 0, dir: 1, next: 0,
  };
  const tome = () => tomes[S.at];
  const has = () => bus.owned().includes(tome().id);

  /* ─── the ruined temple, drawn once ─────────────────────────────── */
  const VX = W / 2, VY = 196;                       // where the corridor's lines meet
  const hall = document.createElement("canvas"); hall.width = W; hall.height = H;
  {
    const c = hall.getContext("2d"), p = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
    const rng = (() => { let n = 7; return () => ((n = (n * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); })();
    p(0, 0, W, H, ST[1]);
    // the sky through the broken roof and far arches, with its stars
    for (let y = 0; y < 230; y++) p(44, y, W - 88, 1, y < 70 ? SKY[0] : y < 150 ? SKY[1] : SKY[2]);
    for (let i = 0; i < 46; i++) { const x = 46 + Math.floor(rng() * (W - 92)), y = Math.floor(rng() * 210); p(x, y, 1, 1, rng() < 0.2 ? "#e8eeff" : "#7f8cb4"); }
    // the far arches, one inside the next, each a little darker; the
    // innermost broken open to the sky
    const arch = (x0, x1, top, base, thick, col, lit) => {
      const cx = (x0 + x1) / 2, r = (x1 - x0) / 2, spring = top + r;
      for (let y = top; y < base; y++) for (let x = x0; x < x1; x++) {
        const inR = y < spring ? Math.hypot(x - cx, y - spring) : Math.abs(x - cx);
        const outer = r, inner = r - thick;
        if (inR <= outer && inR > inner) p(x, y, 1, 1, (x < cx ? lit : col));
        else if (inR > outer) p(x, y, 1, 1, ST[1]);
      }
    };
    arch(44, 151, 36, 330, 12, ST[3], ST[4]);
    arch(60, 135, 92, 300, 9, ST[2], ST[3]);
    arch(72, 123, 136, 280, 7, ST[2], ST[3]);
    // a break in the innermost arch's crown, sky showing through
    for (let y = 136; y < 146; y++) for (let x = 90; x < 104; x++) if ((x * 7 + y * 3) % 5) p(x, y, 1, 1, SKY[2]);
    // beyond: a far ruined wall and fallen blocks, against the sky
    for (let x = 80; x < 115; x++) { const h = 30 + ((x * 13) % 7) * 3 + (x > 96 && x < 104 ? -14 : 0); p(x, 280 - h, 1, h, ST[2]); }
    // the side walls, running away to the far arch, in courses of stone
    for (const side of [0, 1]) {
      for (let y = 0; y < H; y++) {
        const edge = y < VY ? 44 : 44 - (y - VY) * 0.2;        // the wall's inner edge, flaring toward us below
        for (let x = 0; x < edge; x++) {
          const xx = side ? W - 1 - x : x, course = Math.floor((y + x * 0.35) / 11), joint = (y + x * 0.35) % 11 < 1;
          const brick = (Math.floor((x + course * 9) / 15) + course) % 3;
          p(xx, y, 1, 1, joint ? ST[0] : [ST[2], ST[3], ST[2]][brick]);
        }
      }
      // a column at the wall's edge, broken off near the top
      const x0 = side ? W - 40 : 26, top = side ? 24 : 40;
      for (let x = 0; x < 14; x++) {
        const f = x % 4, lit = side ? x > 9 : x < 4;
        p(x0 + x, top, 1, 330 - top, f === 0 ? ST[1] : lit ? ST[5] : f === 2 ? ST[4] : ST[3]);
      }
      for (let x = -2; x < 16; x++) if ((x * 5) % 7 > 2) p(x0 + x, top - 2 - ((x * 3) % 4), 1, 3 + ((x * 3) % 4), ST[3]);   // the break
      p(x0 - 3, 318, 20, 4, ST[4]); p(x0 - 4, 322, 22, 8, ST[3]);
      // a carved panel on the wall, worn almost away
      const px = side ? W - 24 : 6;
      for (let y = 150; y < 250; y++) for (let x = 0; x < 16; x++) if (x === 0 || x === 15 || y === 150 || y === 249) p(px + x, y, 1, 1, ST[1]);
      for (const [fx, fy, fw, fh] of [[5, 165, 6, 6], [4, 172, 8, 22], [3, 194, 4, 30], [9, 194, 4, 30]]) p(px + fx, fy, fw, fh, ST[2]);
    }
    // moss and hanging vines along the arches and walls
    for (let i = 0; i < 70; i++) {
      const x = Math.floor(rng() * W), y = Math.floor(rng() * 300);
      p(x, y, 2 + Math.floor(rng() * 3), 1, MOSS[Math.floor(rng() * 3)]);
    }
    // the floor: cracked flags running away from us, wet in places
    for (let y = 330; y < H; y++) {
      const d = (y - VY) / (H - VY);
      for (let x = 0; x < W; x++) {
        const across = (x - VX) / d, row = Math.floor(Math.log(y - VY) * 7), col = Math.floor(across / 26 + 100);
        const seam = Math.abs(across % 26) < 1.2 / d * 0.6 || Math.abs(Math.log(y - VY) * 7 % 1) < 0.08;
        p(x, y, 1, 1, seam ? ST[0] : (row + col) % 2 ? ST[2] : ST[3]);
      }
    }
    for (let i = 0; i < 26; i++) {                                     // cracks, and rubble at the sides
      let x = Math.floor(rng() * W), y = 336 + Math.floor(rng() * 80);
      for (let k = 0; k < 6; k++) { p(x, y, 1, 1, ST[0]); x += Math.round(rng() * 2 - 1); y += 1; }
    }
    for (const [x, y, w, h] of [[2, 350, 22, 12], [10, 340, 14, 10], [W - 26, 356, 24, 14], [W - 18, 344, 12, 12], [30, 392, 16, 9], [W - 44, 404, 18, 8]]) {
      p(x, y, w, h, ST[3]); p(x, y, w, 1, ST[5]); p(x, y + h - 1, w, 1, ST[0]); p(x + 2, y, Math.floor(w / 2), 1, MOSS[2]);
    }
    // the plinth: a weathered marble block, its top lit, moss in its cracks.
    // Below the horizon, so its tops are seen, running back toward the
    // floor's vanishing point: each top face narrows as it goes back.
    const px0 = 66, pw = 63;
    const top = (x0, x1, front, depth, fill, back) => {
      for (let y = front - depth; y < front; y++) {
        const f = (y - VY) / (front - VY), a = VX + (x0 - VX) * f, b = VX + (x1 - VX) * f;
        p(Math.round(a), y, Math.round(b) - Math.round(a), 1, y === front - depth ? back : fill);
      }
    };
    top(px0 - 6, px0 + pw + 6, 352, 4, MARBLE[1], MARBLE[3]);
    p(px0 - 6, 352, pw + 12, 6, MARBLE[3]); p(px0 - 6, 357, pw + 12, 1, MARBLE[4]);
    top(px0 - 3, px0 + pw + 3, 345, 4, MARBLE[0], MARBLE[2]);
    p(px0 - 3, 345, pw + 6, 7, MARBLE[2]);
    for (let y = PLINTH_Y + 8; y < 341; y++) for (let x = px0; x < px0 + pw; x++) {
      const lit = x < px0 + 22, panel = x > px0 + 8 && x < px0 + pw - 8 && y > PLINTH_Y + 18 && y < 332;
      p(x, y, 1, 1, panel ? (lit ? MARBLE[2] : MARBLE[3]) : lit ? MARBLE[1] : MARBLE[2]);
    }
    for (let y = PLINTH_Y + 18; y < 332; y++) { p(px0 + 8, y, 1, 1, MARBLE[4]); p(px0 + pw - 9, y, 1, 1, MARBLE[0]); }
    // the slab on top: its top face, then its front edge
    top(px0 - 4, px0 + pw + 4, PLINTH_Y, 11, MARBLE[0], MARBLE[2]);
    p(px0 - 4, PLINTH_Y, pw + 8, 8, MARBLE[1]); p(px0 - 4, PLINTH_Y, pw + 8, 1, MARBLE[0]); p(px0 - 4, PLINTH_Y + 7, pw + 8, 1, MARBLE[4]);
    for (let i = 0; i < 9; i++) p(px0 + 2 + Math.floor(rng() * (pw - 4)), PLINTH_Y - 1 - Math.floor(rng() * 9), 2, 1, MOSS[1]);
    for (let i = 0; i < 40; i++) {                                     // age: moss, stains, cracks
      const x = px0 + Math.floor(rng() * pw), y = PLINTH_Y + 8 + Math.floor(rng() * 80);
      p(x, y, 1, 1 + Math.floor(rng() * 4), rng() < 0.6 ? MOSS[1] : MARBLE[4]);
    }
    p(px0 - 4, PLINTH_Y + 2, 12, 2, MOSS[2]); p(px0 + pw - 10, PLINTH_Y + 1, 9, 2, MOSS[1]);
    p(px0 - 3, PLINTH_Y - 1, 6, 1, MOSS[2]);
  }

  // the hall reaches the screen's edges: past its own 195 x 422 the walls
  // and floor carry on, mirrored out from its edges (made again only when
  // the screen's shape changes)
  let wide = null, wideKey = "";
  function wideHall() {
    const key = `${view.L},${view.T},${view.FW},${view.FH},${!!ART.hall}`;
    if (wide && key === wideKey) return wide;
    wideKey = key; wide = document.createElement("canvas"); wide.width = view.FW; wide.height = view.FH;
    const c = wide.getContext("2d"), ox = -view.L, oy = -view.T;
    if (ART.hall) {
      // the painting, big enough to cover the screen, its plinth's top on PLINTH_Y and centred
      const top = PLINTH_Y - view.T, below = view.FH - top;
      const s = Math.max(view.FW / PAINT.w, view.FH / PAINT.h, below / (PAINT.h - PAINT.plinth), top / PAINT.plinth);
      c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high";
      c.drawImage(ART.hall, Math.round(ox + W / 2 - PAINT.cx * s), Math.round(top - PAINT.plinth * s), Math.round(PAINT.w * s), Math.round(PAINT.h * s));
      return wide;
    }
    // the row of the hall, mirrored out to either side, then that whole band mirrored up and down
    const band = document.createElement("canvas"); band.width = view.FW; band.height = H;
    const b = band.getContext("2d"), E = 40;
    b.drawImage(hall, ox, 0);
    for (let x = ox, k = 0; x > 0; x -= E, k++) {               // leftwards: the wall's first E columns, flipped every other time
      b.save(); b.translate(x, 0); if (k % 2 === 0) { b.scale(-1, 1); b.drawImage(hall, 0, 0, E, H, 0, 0, E, H); } else b.drawImage(hall, 0, 0, E, H, -E, 0, E, H); b.restore();
    }
    for (let x = ox + W, k = 0; x < view.FW; x += E, k++) {     // rightwards: its last E columns
      b.save(); b.translate(x, 0); if (k % 2 === 0) { b.scale(-1, 1); b.drawImage(hall, W - E, 0, E, H, -E, 0, E, H); } else b.drawImage(hall, W - E, 0, E, H, 0, 0, E, H); b.restore();
    }
    c.drawImage(band, 0, oy);
    for (let y = oy; y > 0; y -= E) { c.save(); c.translate(0, y); c.scale(1, -1); c.drawImage(band, 0, 0, view.FW, E, 0, 0, view.FW, E); c.restore(); }
    for (let y = oy + H; y < view.FH; y += E) { c.save(); c.translate(0, y + E); c.scale(1, -1); c.drawImage(band, 0, H - E, view.FW, E, 0, 0, view.FW, E); c.restore(); }
    // and the edges of the screen fall away into the dark
    const g = c.createRadialGradient(view.FW / 2, view.FH / 2, Math.min(view.FW, view.FH) * 0.35, view.FW / 2, view.FH / 2, Math.max(view.FW, view.FH) * 0.7);
    g.addColorStop(0, "rgba(7,8,12,0)"); g.addColorStop(1, "rgba(7,8,12,0.75)");
    c.fillStyle = g; c.fillRect(0, 0, view.FW, view.FH);
    return wide;
  }
  // the DESK tab sits in the screen's lower right corner, however wide the screen
  const deskTab = () => [view.L + view.FW - 52, Math.min(view.T + view.FH, H + 40) - 24, DESK_TAB[2], DESK_TAB[3]];

  // a soft glow round a rectangle, in stepped rings, kept per size and colour
  const halos = new Map();
  function halo(w, h, col, R = 10) {
    const key = `${w}x${h}:${col}:${R}`;
    if (halos.has(key)) return halos.get(key);
    const cv2 = document.createElement("canvas"); cv2.width = w + R * 2; cv2.height = h + R * 2;
    const c = cv2.getContext("2d"); c.fillStyle = col;
    for (let y = 0; y < cv2.height; y++) for (let x = 0; x < cv2.width; x++) {
      const dx = Math.max(0, R - x, x - (R + w - 1)), dy = Math.max(0, R - y, y - (R + h - 1)), d = Math.hypot(dx, dy);
      if (d === 0 || d > R) continue;
      c.globalAlpha = Math.round((1 - d / R) * 4) / 4 * 0.42;       // stepped, not smooth
      c.fillRect(x, y, 1, 1);
    }
    halos.set(key, cv2);
    return cv2;
  }

  /* ─── the book ────────────────────────────────────────────────────── */
  function drawClosed() {
    const t = tome(), own = has(), p = paintedCover(t, own), cover = p === "wait" ? null : p || tomeCover(t, own);
    const { w: cw, h: ch } = closedSize(cover);
    const x = Math.round(W / 2 - cw / 2), y = own ? BOOK_Y - ch + bob() : PLINTH_Y - ch - 4;
    if (cover) {
      if (own) ctx.drawImage(halo(cw, ch, t.look.trim, 12), x - 12, y - 12);
      drawCover(cover, x, y, cw, ch);
    }
    if (cover && !own) {                                                   // chained shut
      for (let i = 0; i < cw + 10; i += 4) {
        const a = [x - 5 + i, y + 12 + i * 0.6], b = [x - 5 + i, y + ch - 12 - i * 0.6];
        for (const [cx, cy] of [a, b]) { plot(cx, cy, 3, 2, (i / 4) % 2 ? "#5e5a52" : "#8e8a80"); plot(cx, cy + 2, 3, 1, "#2a2722"); }
      }
    }
    ctx.font = FONT; ctx.textAlign = "center"; ctx.fillStyle = INK_ON;
    ctx.fillText(own ? t.name : "NOT YET FOUND", W / 2, 96);
    ctx.fillStyle = INK_SOFT;
    ctx.fillText(own ? `${t.pages.length} PAGES` : bus.where(t.tier), W / 2, 107);
    // arrows to the other tomes
    if (tomes.length > 1) { arrow(ARROWS.back, "<", S.at > 0); arrow(ARROWS.on, ">", S.at < tomes.length - 1); }
    ctx.fillStyle = INK_SOFT; ctx.fillText(own ? "TAP THE BOOK TO OPEN IT" : "", W / 2, 118);
  }
  // a cover at any size: a painted one smoothly, a drawn one pixel for pixel
  function drawCover(cover, x, y, w, h) {
    if (!cover) return;
    // a painted one exactly halved is drawn pixel for pixel (crisp, solid
    // edges); at any other size, while it flies, smoothly
    const painted = cover.width > 40, exact = Math.abs(cover.width - 2 * Math.round(w)) < 1 && Math.abs(cover.height - 2 * Math.round(h)) < 1;
    ctx.imageSmoothingEnabled = painted && !exact; if (painted) ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cover, Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
    ctx.imageSmoothingEnabled = false;
  }
  // the closed book flying between its place over the plinth (k 0) and the
  // front, where it opens as the right half of the spread (k 1)
  const HALF = SPREAD.w - (SPINE - SPREAD.x);
  function flyRect(k, cover) {
    const c = closedSize(cover);
    const x0 = W / 2 - c.w / 2, y0 = BOOK_Y - c.h, x1 = SPINE + 1, y1 = BOOK_Y - SPREAD.h;
    const lift = Math.sin(k * Math.PI) * 14;                 // up and toward you, in an arc
    return { x: lerp(x0, x1, k), y: lerp(y0, y1, k) - lift, w: lerp(c.w, HALF, k), h: lerp(c.h, SPREAD.h, k) };
  }
  function arrow([x, y, w, h], label, on) {
    plot(x, y, w, h, on ? ST[3] : ST[2]); plot(x, y, w, 1, on ? ST[5] : ST[3]); plot(x, y + h - 1, w, 1, ST[0]);
    ctx.font = FONT; ctx.textAlign = "center"; ctx.fillStyle = on ? INK_ON : ST[4];
    ctx.fillText(label, x + w / 2, y + h / 2 + 3);
  }

  /* Where the writing goes: on the flat of each page, clear of the gutter
   * where the paper bends into the spine (measured off the painted spread:
   * flat from 82 to 15 pixels left of the spine, and 14 to 80 right of it). */
  const LEFT = { x: SPINE - 79, w: 62 }, RIGHT = { x: SPINE + 14, w: 66 };
  // words into rows no wider than w, by the font's own measure
  function rows(text, w) {
    ctx.font = FONT;
    const out = []; let line = "";
    for (const word of String(text).split(" ")) {
      const next = line ? line + " " + word : word;
      if (line && ctx.measureText(next).width > w) { out.push(line); line = word; } else line = next;
    }
    if (line) out.push(line);
    return out;
  }
  function drawLeftPage(t, page, i, y) {
    ctx.font = FONT; ctx.textAlign = "left"; ctx.fillStyle = PAGE_INK;
    let at = y + 16;
    for (const l of rows(page.name, LEFT.w).slice(0, page.metal ? 2 : 3)) { ctx.fillText(l, LEFT.x, at); at += 9; }
    // a planet's page: the metal its sign stands for
    if (page.metal) { ctx.fillStyle = "#6a5434"; ctx.fillText(page.metal, LEFT.x, at); }
    for (let k = 1; k <= 5; k++) plot(LEFT.x + (k - 1) * 9, y + 44, 7, 7, k <= page.tier ? RARITY[k].c : PARCH[1]);
    ctx.fillStyle = "#6a5638";
    rows(`UP TO ${RARITY[page.tier].n}`, LEFT.w).forEach((l, k) => ctx.fillText(l, LEFT.x, y + 62 + k * 9));
    if (isWanted(t, page)) { ctx.fillStyle = "#7a2418"; ctx.fillText("HE WANTS IT", LEFT.x, y + 82); ctx.fillStyle = "#6a5638"; }
    ctx.fillText(`${i + 1} / ${t.pages.length}`, LEFT.x, y + SPREAD.h - 8);
  }
  function drawRightPage(page, y) {
    const sz = 60, sg = pageSigil(page, sz, PAGE_INK, true);
    ctx.drawImage(sg, Math.round(RIGHT.x + (RIGHT.w - sz) / 2), Math.round(y - 1 + (99 - sz) / 2));
  }

  // the spread, open at page i, with `left`/`right` hidden while a page turns
  function drawSpread(i, show = { left: true, right: true }) {
    const t = tome(), page = t.pages[i], y = BOOK_Y - SPREAD.h, half = SPINE - SPREAD.x;
    ctx.drawImage(halo(SPREAD.w + 4, SPREAD.h + 4, t.look.trim, 12), SPREAD.x - 14, y - 14);
    const A = SPREAD_ART, cov = A.pages && spreadCover(t);
    if (cov) {                                                     // the painted book
      const bx = SPINE - A.spine, by = y - 1;
      ctx.drawImage(cov, bx, by); ctx.drawImage(A.pages, bx, by);
    } else {
    plot(SPREAD.x - 2, y - 2, SPREAD.w + 4, SPREAD.h + 4, "#0a0806");
    plot(SPREAD.x - 1, y - 1, SPREAD.w + 2, SPREAD.h + 2, t.look.leather);
    for (const [px, pw] of [[SPREAD.x + 2, half - 3], [SPINE + 2, half - 3]]) {
      plot(px, y + 2, pw, SPREAD.h - 4, PARCH[2]);
      plot(px, y + 2, pw, 1, PARCH[3]);
      plot(px, y + SPREAD.h - 3, pw, 1, PARCH[0]);
      for (let k = 1; k < 3; k++) plot(px + (px < SPINE ? -k : pw + k - 1), y + 2 + k, 1, SPREAD.h - 4 - 2 * k, PARCH[1]);   // page edges
    }
    plot(SPINE - 1, y, 3, SPREAD.h, "#3a2c1c");
    }
    if (show.left) drawLeftPage(t, page, i, y);
    if (show.right) drawRightPage(page, y);
  }
  // a single leaf in the air, v 0 → 1 carrying it from the right page to
  // the left (or back), lifting as it passes the spine; blank but for a
  // few lines of writing too small to read
  function drawLeaf(v, seed) {
    const y = BOOK_Y - SPREAD.h, half = SPINE - SPREAD.x - 3, lift = Math.sin(v * Math.PI) * 10;
    const edge = SPINE + Math.cos(v * Math.PI) * half, x0 = Math.min(SPINE, edge), w = Math.abs(edge - SPINE);
    if (w < 1) { plot(SPINE - 1, y - lift, 3, SPREAD.h, PARCH[3]); return; }
    const A = SPREAD_ART;
    if (A.pages) {                                                 // the painted leaf: a page's own half, narrowing as it turns
      const left = edge < SPINE, sx = left ? 6 : A.spine + 1, sw = A.spine - 7;
      ctx.drawImage(A.pages, sx, 0, sw, A.page, Math.round(x0), Math.round(y - 1 - lift), Math.max(1, Math.round(w)), A.page);
      ctx.globalAlpha = 0.35; plot(left ? x0 : x0 + w - 1, y - lift, 1, A.page - 2, PARCH[0]); ctx.globalAlpha = 1;
      return;
    }
    plot(x0, y + 2 - lift, w, SPREAD.h - 4, v < 0.5 ? PARCH[3] : PARCH[2]);
    plot(edge < SPINE ? x0 : x0 + w - 1, y + 2 - lift, 1, SPREAD.h - 4, PARCH[0]);
    for (let k = 0; k < 6; k++) {
      const ly = y + 14 + k * 12 - lift, lw = Math.max(0, w * (0.45 + ((seed * 7 + k * 13) % 5) / 12) - 6);
      if (lw > 2) plot(x0 + 3, ly, lw, 1, "#b49a70");
    }
  }

  /* ─── the tome's light: a pool on the plinth, motes rising round it ─ */
  const bob = () => (view.calm ? 0 : Math.round(Math.sin(S.t * 0.045) * 2));
  function drawLight() {
    if (!has()) return;
    const col = tome().look.trim;
    // a pool of its light on the plinth's top face, brightest under it
    const pulse = view.calm ? 0 : 0.06 * Math.sin(S.t * 0.045);
    const wide0 = 40;
    // (the painted temple has its own light on its plinth: only the motes then)
    if (!ART.hall) for (let y = PLINTH_Y - 10; y < PLINTH_Y; y++) {
      const f = (y - VY) / (PLINTH_Y - VY), half = wide0 * f;
      ctx.globalAlpha = 0.16 + pulse; plot(W / 2 - half, y, half * 2, 1, col);
      ctx.globalAlpha = 0.14 + pulse; plot(W / 2 - half * 0.5, y, half, 1, col);
    }
    if (!ART.hall) { ctx.globalAlpha = 0.12; plot(62, PLINTH_Y, 71, 1, col); }
    ctx.globalAlpha = 1;
    if (view.calm) return;
    for (let i = 0; i < 12; i++) {
      const life = 120 + (i * 37) % 90, u = ((S.t + i * 53) % life) / life;
      const x = W / 2 + Math.sin(i * 2.1 + u * 4) * (30 + (i % 4) * 9), y = PLINTH_Y - u * 140;
      ctx.globalAlpha = Math.sin(u * Math.PI) * 0.9; plot(x, y, 1, 1, i % 3 ? col : "#ffffff");
    }
    ctx.globalAlpha = 1;
  }

  function drawTab() {
    const [x, y, w, h] = deskTab();
    plot(x, y, w, h, ST[3]); plot(x, y, w, 1, ST[5]); plot(x, y + h - 1, w, 1, ST[0]);
    ctx.font = FONT; ctx.textAlign = "center"; ctx.fillStyle = INK_ON; ctx.fillText("DESK >", x + w / 2, y + 12);
  }

  /* ─── each frame ─────────────────────────────────────────────────── */
  // opening: it flies up to you (FLY), its cover swings back (SWING), the
  // leaves riffle over; closing is the first two the other way
  const FLY = 16, SWING = 12, OPEN_T = FLY + SWING + 30, TURN_T = 14, CLOSE_T = SWING + FLY;
  function frame() {
    S.t++;
    ctx.drawImage(wideHall(), view.L, view.T);
    drawLight();
    const quick = view.calm;
    // an open book floats as the closed one does
    ctx.save(); if (S.phase !== "closed") ctx.translate(0, bob());
    if (S.phase === "closed") drawClosed();
    else if (S.phase === "opening") {
      S.pt++;
      const T = quick ? 1 : OPEN_T;
      const pc = paintedCover(tome(), true), cover = pc === "wait" ? null : pc || tomeCover(tome(), true);
      if (S.pt < FLY && !quick) {
        // it lifts off its place and flies to the front, growing
        const r = flyRect(ease(S.pt / FLY), cover);
        ctx.globalAlpha = 0.5; ctx.drawImage(halo(Math.round(r.w), Math.round(r.h), tome().look.trim, 12), Math.round(r.x) - 12, Math.round(r.y) - 12); ctx.globalAlpha = 1;
        drawCover(cover, r.x, r.y, r.w, r.h);
      } else if (S.pt < FLY + SWING && !quick) {
        // the cover swings back off the spine
        const u = ease((S.pt - FLY) / SWING);
        drawSpread(S.page, { left: false, right: false });
        drawCover(cover, SPINE + 1, BOOK_Y - SPREAD.h, HALF * (1 - u), SPREAD.h);
      } else if (S.pt < T) {
        // the riffle: leaves flicking over, quick then slowing
        drawSpread(S.page, { left: false, right: false });
        const v = (S.pt - FLY - SWING) / (T - FLY - SWING), n = 7, at = ease(v) * n, k = Math.floor(at);
        if (k < n) drawLeaf(at - k, k);
        if (k !== S.leaf && k < n) { S.leaf = k; bus.feel("leaf"); }
      } else { S.phase = "open"; drawSpread(S.page); }
    } else if (S.phase === "open") drawSpread(S.page);
    else if (S.phase === "turning") {
      S.pt++;
      const v = Math.min(1, S.pt / (quick ? 1 : TURN_T)), fwd = S.dir > 0;
      // underneath: the page coming (on the side the leaf uncovers) and going
      drawSpread(S.page, { left: false, right: false });
      if (fwd) { drawSpreadHalf(S.next, "right"); if (v > 0.5) drawSpreadHalf(S.next, "left"); else drawSpreadHalf(S.page, "left"); }
      else { drawSpreadHalf(S.next, "left"); if (v > 0.5) drawSpreadHalf(S.next, "right"); else drawSpreadHalf(S.page, "right"); }
      drawLeaf(fwd ? v : 1 - v, S.next);
      if (v >= 1) { S.page = S.next; S.phase = "open"; bus.choose(tome().id, S.page); }
    } else if (S.phase === "closing") {
      S.pt++;
      const pc = paintedCover(tome(), true), cover = pc === "wait" ? null : pc || tomeCover(tome(), true);
      if (quick || S.pt >= CLOSE_T) S.phase = "closed";
      else if (S.pt < SWING) {
        // the cover swings shut over the spread
        const u = ease(S.pt / SWING);
        drawSpread(S.page, { left: false, right: false });
        drawCover(cover, SPINE + 1, BOOK_Y - SPREAD.h, HALF * u, SPREAD.h);
      } else {
        // and it flies back to its place over the plinth
        const r = flyRect(1 - ease((S.pt - SWING) / FLY), cover);
        drawCover(cover, r.x, r.y, r.w, r.h);
      }
    }
    ctx.restore();
    if (S.phase === "open") {
      ctx.font = FONT; ctx.textAlign = "center"; ctx.fillStyle = INK_ON;
      ctx.fillText(tome().name, W / 2, 96);
      ctx.fillStyle = INK_SOFT;
      ctx.fillText("TAP OR SWIPE IT TO TURN", W / 2, 107);
      ctx.fillText("TAP HERE TO CLOSE IT", W / 2, 118);
    }
    drawTab();
  }
  // one side of the spread's content, for a page mid-turn
  function drawSpreadHalf(i, side) {
    const t = tome(), page = t.pages[i], y = BOOK_Y - SPREAD.h, half = SPINE - SPREAD.x;
    const A = SPREAD_ART, paint = (sx, sw) => ctx.drawImage(A.pages, sx, 0, sw, A.page, SPINE - A.spine + sx, y - 1, sw, A.page);
    if (side === "right") {
      if (A.pages) paint(A.spine, A.w - A.spine - 6); else
      plot(SPINE + 2, y + 2, half - 3, SPREAD.h - 4, PARCH[2]);
      drawRightPage(page, y);
    } else {
      if (A.pages) paint(6, A.spine - 6); else
      plot(SPREAD.x + 2, y + 2, half - 3, SPREAD.h - 4, PARCH[2]);
      drawLeftPage(t, page, i, y);
    }
  }

  // the page he wants today (bus.wanted: { tome, page } ids)
  function isWanted(t, page) { const w = bus.wanted?.(); return !!w && w.tome === t.id && w.page === page.id; }

  /* ─── what the player does ───────────────────────────────────────── */
  const hit = (p, [x, y, w, h]) => p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h;
  const onBook = p => {
    if (S.phase === "closed") return hit(p, [W / 2 - CLOSED.w / 2 - 6, BOOK_Y - CLOSED.h - 6, CLOSED.w + 12, CLOSED.h + 12]);
    return hit(p, [SPREAD.x, BOOK_Y - SPREAD.h, SPREAD.w, SPREAD.h]);
  };
  function cycle(d) {
    const at = Math.max(0, Math.min(tomes.length - 1, S.at + d));
    if (at === S.at) return;
    S.at = at; bus.feel("tap");
    const t = tome();
    bus.say(bus.owned().includes(t.id) ? `${t.name}, ${t.pages.length} PAGES.` : `A TOME NOT YET FOUND. ${bus.where(t.tier)}.`);
  }
  function open() {
    if (!has()) { bus.feel("error"); bus.say(`IT IS CHAINED SHUT. ${bus.where(tome().tier)}.`); return; }
    const c = bus.chosen();
    S.page = c.tome === tome().id ? Math.min(c.page, tome().pages.length - 1) : 0;
    S.phase = "opening"; S.pt = 0; S.leaf = -1;
    bus.choose(tome().id, S.page);
    bus.feel("open");
    bus.say(`${tome().name}, OPEN AT ${tome().pages[S.page].name}.`);
  }
  function turn(d) {
    const next = S.page + d;
    if (next < 0 || next >= tome().pages.length) { bus.feel("error"); return; }
    S.dir = d; S.next = next; S.phase = "turning"; S.pt = 0; bus.feel("tap");
    bus.say(`${tome().pages[next].name}. ${next + 1} OF ${tome().pages.length}.`);
  }
  function close() { S.phase = "closing"; S.pt = 0; bus.feel("tap"); }

  let down = null;
  const onDown = e => { down = { ...pointer(cv, e), t: performance.now() }; };
  const onUp = e => {
    if (!down) return;
    const p = pointer(cv, e), dx = p.x - down.x, dy = p.y - down.y, startOnBook = onBook(down);
    const swipe = Math.abs(dx) > 24 && Math.abs(dx) > Math.abs(dy) * 1.2;
    const from = down; down = null;
    if (hit(from, deskTab()) && !swipe) return bus.back();
    if (swipe && !startOnBook) { if (dx < 0) return bus.back(); return; }
    if (S.phase === "closed") {
      if (swipe) return cycle(dx < 0 ? 1 : -1);
      if (hit(from, ARROWS.back)) return cycle(-1);
      if (hit(from, ARROWS.on)) return cycle(1);
      if (onBook(from)) return open();
    } else if (S.phase === "open") {
      if (swipe) return turn(dx < 0 ? 1 : -1);
      if (onBook(from)) return turn(from.x < SPINE ? -1 : 1);
      if (from.y < BOOK_Y - SPREAD.h) return close();
    }
  };
  const onCancel = () => { down = null; };
  cv.addEventListener("pointerdown", onDown);
  cv.addEventListener("pointerup", onUp);
  cv.addEventListener("pointercancel", onCancel);

  const teardown = () => {
    stop();
    cv.removeEventListener("pointerdown", onDown);
    cv.removeEventListener("pointerup", onUp);
    cv.removeEventListener("pointercancel", onCancel);
  };
  // for controls outside the canvas (keyboard, screen readers)
  teardown.cycle = cycle; teardown.turn = turn;
  teardown.open = () => (S.phase === "closed" ? open() : null);
  teardown.close = () => (S.phase === "open" ? close() : null);
  teardown.isOpen = () => S.phase !== "closed";
  return teardown;
}
