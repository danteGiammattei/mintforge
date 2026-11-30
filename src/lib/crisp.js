/* ─── crisp ──────────────────────────────────────────────────────────────
 * Pixel art and pixel fonts are only sharp when each of their pixels
 * covers a whole number of the screen's own pixels. A phone with three
 * screen pixels to a CSS pixel draws 12px Silkscreen (an 8-pixel font, so
 * 1.5 CSS pixels to a font pixel) at 4.5 screen pixels a font pixel: its
 * strokes come out four and five wide by turns, and the edges blur.
 *
 * So sizes are snapped to the screen they are on:
 *   --fs-s, --fs-m, --fs-l   Silkscreen at about 12, 16 and 24px, each the
 *                            nearest size whose font pixel is whole
 *   iconPx(size)             an 11-pixel icon's size, likewise
 * The variables are set on the root (applyCrisp, at start and whenever the
 * page moves to a screen of another density). */
export const dpr = () => (typeof window !== "undefined" && window.devicePixelRatio) || 1;

// the nearest CSS size at which a `grid`-pixel design lands on whole screen pixels
// (or, where neither whole size near it is within a fifth of it, as on a
// one-to-one desktop screen for 12px, the size as asked)
export function snap(css, grid, d = dpr()) {
  const raw = (css / grid) * d, lo = Math.max(1, Math.floor(raw)), hi = Math.max(1, Math.ceil(raw));
  const best = Math.abs(lo - raw) < Math.abs(hi - raw) ? lo : hi;          // a tie goes to the larger
  const out = (best / d) * grid;
  return Math.abs(out - css) / css > 0.2 ? css : Math.round(out * 1000) / 1000;
}
export const iconPx = size => snap(size, 11);

export function applyCrisp() {
  if (typeof document === "undefined") return;
  const d = dpr(), root = document.documentElement.style;
  root.setProperty("--fs-s", snap(12, 8, d) + "px");
  root.setProperty("--fs-m", snap(16, 8, d) + "px");
  root.setProperty("--fs-l", snap(24, 8, d) + "px");
  // and again if the page moves to another screen, or the zoom changes
  const mq = window.matchMedia?.(`(resolution: ${d}dppx)`);
  mq?.addEventListener?.("change", applyCrisp, { once: true });
}
