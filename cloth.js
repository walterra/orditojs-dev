import { signal, computed, effect, batch, html, mount } from "@orditojs/core";

const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const seed = Math.random() * 1000;           // a different cloth every load
const LINE_H = 15;

// ---- ordito state ----
const dims = signal({ cols: 0, rows: 0 });   // grid size (recomputed on resize)
const phase = signal(seed);                  // animation time
const glyphWrites = signal(0);               // live readouts (bound below)
const rowWrites = signal(0);
const passes = signal(0);
const formsInView = signal(false);

// ---- structure mounted through ordito's html runtime ----
mount(html`<div class="weave" aria-hidden="true"></div>`, document.body);
mount(html`<div class="weave-warp" aria-hidden="true"></div>`, document.body);
const weaveEl = document.querySelector(".weave");
const warpEl = document.querySelector(".weave-warp");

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
  const cols = Math.min(280, Math.ceil(innerWidth / charW) + 2);
  const rows = Math.min(110, Math.ceil(innerHeight / LINE_H) + 2);
  batch(() => dims.set({ cols, rows }));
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
  return { cool, saff };
});

const weave = computed(() => cloth().cool);
const warp = computed(() => cloth().saff);

// ---- paint: one effect per layer, diffed to the glyph ----
function makePainter(weaveEl, field) {
  let rowNodes = [];
  let prev = [];
  let builtFor = -1;
  function buildRows(n) {
    weaveEl.textContent = "";
    rowNodes = new Array(n);
    for (let i = 0; i < n; i++) {
      const el = document.createElement("div");
      el.className = weaveEl.classList.contains("weave-warp") ? "weave-warp-row" : "weave-row";
      el.appendChild(document.createTextNode(""));
      weaveEl.appendChild(el);
      rowNodes[i] = el.firstChild;
    }
    prev = new Array(n).fill("");
    builtFor = n;
  }
  return () => {
    const rows = field();                       // tracks dims + phase
    const n = rows.length;
    if (builtFor !== n) { buildRows(n); }
    let glyphs = 0, touched = 0;
    for (let i = 0; i < n; i++) {
      const next = rows[i], old = prev[i];
      if (next === old) continue;                // untouched row: zero writes
      touched++;
      for (let j = 0; j < next.length; j++) {
        if (next.charCodeAt(j) !== old.charCodeAt(j)) glyphs++;
      }
      prev[i] = next;
      rowNodes[i].data = next;                   // only changed rows are written
    }
    batch(() => {
      glyphWrites.set(glyphWrites() + glyphs);
      rowWrites.set(rowWrites() + touched);
      passes.update(v => v + 1);
    });
  };
}

effect(makePainter(weaveEl, weave));
effect(makePainter(warpEl, warp));

// ---- the live readout, bound with ordito templates ----
mount(html`<div class="weave-chip" hidden=${formsInView}>the cloth behind this page is <b>ordito</b> itself — one signal, one computed weaving two threads, one effect, batched per frame. last pass: <b>${glyphWrites}</b> glyphs changed · <b>${rowWrites}</b> rows written · pass <b>${passes}</b>${reduce ? " · frozen: prefers-reduced-motion" : ""}</div>`, document.body);

// The fixed readout would cover the form controls while they are in view.
const clothFormsSection = document.getElementById("forms");
if (clothFormsSection && "IntersectionObserver" in window) {
  const clothFormsObserver = new IntersectionObserver((entries) => {
    formsInView.set(entries.some((entry) => entry.isIntersecting));
  }, { threshold: 0.01 });
  clothFormsObserver.observe(clothFormsSection);
}

// ---- drive: rAF advances phase inside batch() → one flush per frame ----
if (reduce) {
  phase.set(seed + 42);                        // one static weave
} else {
  let last = 0;
  const frame = (now) => {
    if (now - last > 66) {                     // ~15 weave passes/s
      last = now;
      batch(() => phase.set(seed + now / 1000));
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

relayout();
document.fonts?.ready?.then(relayout);
let rt;
addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(relayout, 250); });
