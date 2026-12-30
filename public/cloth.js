import { signal, computed, effect, batch, html, mount } from "@orditojs/core";

const seed = Math.random() * 1000;           // a different cloth every load
const LINE_H = 15;
const CLOTH_FRAME_MS = 125;                  // ~8 gentle weave passes/s
const READOUT_INTERVAL_MS = 1000;
const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");

// ---- ordito state ----
const dims = signal({ cols: 0, rows: 0, width: 0, height: 0, dpr: 1 });
const phase = signal(seed + (motionQuery.matches ? 42 : 0));
const reducedMotion = signal(motionQuery.matches);
const demoPaused = signal(false);
const glyphWrites = signal(0);               // live readouts, refreshed at 1 Hz
const rowWrites = signal(0);
const passes = signal(0);

// One canvas carries both ASCII layers. This avoids two full-screen DOM
// compositing layers and, more importantly, avoids thousands of text-node writes.
mount(html`<canvas class="weave" aria-hidden="true"></canvas>`, document.body);
const weaveEl = document.querySelector("canvas.weave");
const ctx = weaveEl.getContext("2d");
let coolColor = "rgba(157,192,202,.30)";
let saffronColor = "rgba(240,163,43,.30)";

function readColors() {
  const styles = getComputedStyle(document.documentElement);
  coolColor = styles.getPropertyValue("--warp-glyph").trim() || coolColor;
  saffronColor = styles.getPropertyValue("--thread-glyph").trim() || saffronColor;
}
readColors();

// ---- measure the monospace grid once ----
function measureCharW() {
  const probe = document.createElement("span");
  probe.style.cssText = "position:fixed;visibility:hidden;font:400 12px 'IBM Plex Mono',monospace;white-space:pre";
  probe.textContent = "─".repeat(40);
  document.body.appendChild(probe);
  const w = probe.getBoundingClientRect().width / 40;
  probe.remove();
  return w || 7.3;
}
let charW = 7.3;
function relayout() {
  charW = measureCharW();
  const width = innerWidth;
  const height = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const cols = Math.min(280, Math.ceil(width / charW) + 2);
  const rows = Math.min(110, Math.ceil(height / LINE_H) + 2);
  weaveEl.width = Math.round(width * dpr);
  weaveEl.height = Math.round(height * dpr);
  weaveEl.style.width = `${width}px`;
  weaveEl.style.height = `${height}px`;
  // A new object deliberately invalidates the computed field when only the
  // canvas backing store or DPR changes.
  batch(() => dims.set({ cols, rows, width, height, dpr }));
}

// ---- the generative field ----
// the cloth is one art, woven twice: the cool weft runs bottom-left →
// top-right, the saffron warp mirrors it, top-left → bottom-right. a mono
// cell is about twice as tall as wide, so 0.5 columns per row is ≈45°
// on screen. both passes sample the same layered-sines density; where
// they cross, plain-weave parity decides which one is on top.
const SLOPE = 0.5;                       // columns per row ≈ visual 45°

function densityAt(c, r, t, sign) {
  // slow, gentle undulation — the stripes flow, they don't break
  const wob =
    Math.sin(r * 0.052 + t * 0.22 + seed) * 3.0 +
    Math.sin(r * 0.021 - t * 0.12 + seed * 1.7) * 2.2 +
    Math.sin(c * 0.033 + t * 0.08) * 1.6;
  const lin = SLOPE * c + sign * r + wob;
  const s = Math.sin(lin * 0.17 + t * 0.05 + seed * 0.3 + (sign < 0 ? 2.1 : 0)) * 0.5 + 0.5;
  const d = s * s * (3 - 2 * s);   // smoothstep: soft band edges
  return d * s;                    // bias: mostly ground, flowing solid stripes
}

function stripeGlyph(d, c, r, t, saffron) {
  const top = (c + r) & 1;         // plain-weave parity
  const h = (Math.imul(c, 2654435761) ^ Math.imul(r, 40503)) >>> 0;
  const dir = saffron ? "╲" : "╱";
  const dir2 = saffron ? "╱" : "╲";
  const lo = saffron ? 0.22 : 0.16;   // saffron bands are narrower: threads, not fields
  if (d < lo) return h % 15 === 0 ? "·" : " ";   // ground: near-white cloth
  if (d < lo + 0.24) return h % 3 === 0 ? (top ? "·" : "◦") : "·";  // soft edge
  if (d < lo + 0.50) return h % 5 === 0 ? "─" : dir;                // solid stripe
  if (d < lo + 0.66) {                                  // twill crown of the stripe
    const tw = Math.sin((c * 0.8 - r * 0.55) * 0.45 + t * 0.2) > 0;
    return ((c + r) % 7 < 3.5) === tw ? dir : dir2;
  }
  return h % 5 === 0 ? "╳" : dir;                        // dense crossings at the core
}

// ---- the cloth: one computed weaves both passes, with the interlace ----
// at a crossing, the thread that is "under" blanks itself so the other
// one reads on top — alternating cell by cell, like a plain weave.
const cloth = computed(() => {
  const { cols, rows } = dims();
  const t = phase();
  const cool = new Array(rows);
  const saff = new Array(rows);
  for (let r = 0; r < rows; r++) {
    let coolLine = "", saffLine = "";
    for (let c = 0; c < cols; c++) {
      const du = densityAt(c, r, t, 1);    // cool weft: bottom-left → top-right
      const dv = densityAt(c, r, t, -1);   // saffron warp: top-left → bottom-right
      const top = (c + r) & 1;
      coolLine += (top && dv >= 0.66) ? " " : stripeGlyph(du, c, r, t, false);
      saffLine += (!top && du >= 0.66) || dv < 0.22 ? " " : stripeGlyph(dv, c, r, t, true);
    }
    cool[r] = coolLine;
    saff[r] = saffLine;
  }
  return { cool, saff, cols, rows };
});

// ---- one canvas effect paints both layers ----
// Keep the diff counters for the readout, but do not write them to ordito on
// every pass: the visible readout is refreshed at most once per second.
let previous = { cols: -1, rows: -1, cool: [], saff: [] };
let pendingGlyphs = 0;
let pendingRows = 0;
let pendingPasses = 0;
let lastReadout = 0;

function flushReadout(force = false) {
  const now = performance.now();
  if (!force && (now - lastReadout < READOUT_INTERVAL_MS || pendingPasses === 0)) return;
  if (pendingPasses === 0 && !force) return;
  const glyphs = pendingGlyphs;
  const rows = pendingRows;
  const count = pendingPasses;
  pendingGlyphs = 0;
  pendingRows = 0;
  pendingPasses = 0;
  lastReadout = now;
  batch(() => {
    glyphWrites.set(glyphWrites.peek() + glyphs);
    rowWrites.set(rowWrites.peek() + rows);
    passes.set(passes.peek() + count);
  });
}

function changedGlyphs(next, old) {
  let changed = 0;
  for (let i = 0; i < next.length; i++) {
    if (next[i] !== old[i]) changed++;
  }
  return changed;
}

function paintCloth(field) {
  const { cool, saff, cols, rows, } = field;
  const { width, height, dpr } = dims.peek();
  if (!width || !height || !rows || !cols) return;

  let glyphs = 0;
  let touched = 0;
  if (previous.cols !== cols || previous.rows !== rows) {
    previous = { cols, rows, cool: new Array(rows).fill(""), saff: new Array(rows).fill("") };
  }
  for (let r = 0; r < rows; r++) {
    const coolChanged = cool[r] !== previous.cool[r];
    const saffChanged = saff[r] !== previous.saff[r];
    if (coolChanged || saffChanged) touched++;
    if (coolChanged) glyphs += changedGlyphs(cool[r], previous.cool[r]);
    if (saffChanged) glyphs += changedGlyphs(saff[r], previous.saff[r]);
    previous.cool[r] = cool[r];
    previous.saff[r] = saff[r];
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.font = '400 12px "IBM Plex Mono", ui-monospace, monospace';
  ctx.textBaseline = "top";
  ctx.fillStyle = coolColor;
  for (let r = 0; r < rows; r++) ctx.fillText(cool[r], 0, r * LINE_H);
  ctx.fillStyle = saffronColor;
  for (let r = 0; r < rows; r++) ctx.fillText(saff[r], 0, r * LINE_H);

  pendingGlyphs += glyphs;
  pendingRows += touched;
  pendingPasses += 1;
  flushReadout();
}

effect(() => paintCloth(cloth()));

// ---- the live readout, bound with ordito templates ----
// Keep this in normal flow after the quickstart section; it must never cover
// the demos or form controls like the old fixed overlay did.
const readoutNote = computed(() => reducedMotion()
  ? " · frozen: prefers-reduced-motion"
  : demoPaused() ? " · paused: demo in view" : "");
const clothReadout = document.getElementById("cloth-readout");
if (clothReadout) {
  mount(html`<div class="weave-chip">the cloth behind this page is <b>ordito</b> itself — one signal, one computed weaving two threads, one canvas effect. last pass: <b>${glyphWrites}</b> glyphs changed · <b>${rowWrites}</b> rows changed · pass <b>${passes}</b>${readoutNote}</div>`, clothReadout);
}

// ---- drive: rAF advances phase inside batch(), with demo-aware pausing ----
let clothRaf = null;
let lastFrame = 0;
const visibleDemos = new Set();

function shouldAnimate() {
  return !reducedMotion.peek() && !demoPaused.peek() && !document.hidden;
}

function syncAnimation() {
  if (clothRaf !== null) cancelAnimationFrame(clothRaf);
  clothRaf = null;
  lastFrame = 0;
  flushReadout(true);
  if (shouldAnimate()) clothRaf = requestAnimationFrame(frame);
}

function frame(now) {
  clothRaf = null;
  if (!shouldAnimate()) return;
  if (now - lastFrame >= CLOTH_FRAME_MS) {
    lastFrame = now;
    batch(() => phase.set(seed + now / 1000));
  }
  clothRaf = requestAnimationFrame(frame);
}

if ("IntersectionObserver" in window) {
  const demoObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) visibleDemos.add(entry.target.id);
      else visibleDemos.delete(entry.target.id);
    }
    const paused = visibleDemos.size > 0;
    if (demoPaused.peek() !== paused) demoPaused.set(paused);
    syncAnimation();
  }, { threshold: 0.02 });
  for (const id of ["live", "oscillograph", "forms"]) {
    const section = document.getElementById(id);
    if (section) demoObserver.observe(section);
  }
}

document.addEventListener("visibilitychange", syncAnimation);
if (typeof motionQuery.addEventListener === "function") {
  motionQuery.addEventListener("change", (event) => {
    reducedMotion.set(event.matches);
    if (event.matches) batch(() => phase.set(seed + 42));
    syncAnimation();
  });
} else if (typeof motionQuery.addListener === "function") {
  motionQuery.addListener((event) => {
    reducedMotion.set(event.matches);
    if (event.matches) batch(() => phase.set(seed + 42));
    syncAnimation();
  });
}

const themeObserver = new MutationObserver(() => {
  readColors();
  if (dims.peek().cols) batch(() => dims.set({ ...dims.peek() }));
});
themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

relayout();
document.fonts?.ready?.then(relayout);
syncAnimation();
let rt;
addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(relayout, 250); });
