/**
 * orditojs.dev — the inline demo. 480 synthetic posts from the weavers'
 * corner of bluesky, crossfiltered live.
 *
 * Architecture (same as the examples/dashboard demo, PR #62):
 * - STATE + GESTURES come from @orditojs/charts: createCrossfilter holds
 *   the filter record in a signal; attachBrush drives click/brush/double-
 *   click; rangeFilter/membersFilter are the filter values.
 * - RENDER stays hand-rolled with ordito bindings: every bar and dot is a
 *   computed template array, re-bound on filter change. Classic crossfilter
 *   presentation: muted bars for the full counts, accent bars for the live
 *   counts, each chart unfiltered-by-its-own-dimension.
 *
 * All imports go through the page's import map, pinned to ONE core
 * instance (@orditojs/core@0.11.3) — kernel identity is load-bearing.
 */
import { signal, computed, html, mount, keyed, trace } from "./ordito-trace.js";
import {
  EDGE_GRAB_PX,
  attachBrush,
  boxFilter,
  createCrossfilter,
  describeSelection,
  dragBand,
  dragBox,
  hitBand,
  hitBox,
  rangeFilter,
  selectRange,
  svgPart,
} from "@orditojs/charts";
import { WORLD_PATH, projXY, unprojXY } from "./world.js";

/* ---------------------------------------------------------------- data */

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(7);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

// utc = standard UTC offset in hours — the synthetic posts are generated
// against each city's local activity curve, so brushing a UTC hour lights up
// the cities where it's evening (or morning) right now.
const CITIES = [
  { name: "Portland", lat: 45.52, lon: -122.68, w: 5, utc: -8 },
  { name: "New York", lat: 40.71, lon: -74.01, w: 4, utc: -5 },
  { name: "Reykjavík", lat: 64.15, lon: -21.94, w: 2, utc: 0 },
  { name: "Mexico City", lat: 19.43, lon: -99.13, w: 2, utc: -6 },
  { name: "São Paulo", lat: -23.55, lon: -46.63, w: 3, utc: -3 },
  { name: "Buenos Aires", lat: -34.6, lon: -58.38, w: 2, utc: -3 },
  { name: "London", lat: 51.51, lon: -0.13, w: 5, utc: 0 },
  { name: "Berlin", lat: 52.52, lon: 13.41, w: 4, utc: 1 },
  { name: "Vienna", lat: 48.21, lon: 16.37, w: 3, utc: 1 },
  { name: "Zurich", lat: 47.38, lon: 8.54, w: 2, utc: 1 },
  { name: "Lagos", lat: 6.52, lon: 3.38, w: 2, utc: 1 },
  { name: "Nairobi", lat: -1.29, lon: 36.82, w: 2, utc: 3 },
  { name: "Cairo", lat: 30.04, lon: 31.24, w: 1, utc: 2 },
  { name: "Bangalore", lat: 12.97, lon: 77.59, w: 3, utc: 5.5 },
  { name: "Mumbai", lat: 19.08, lon: 72.88, w: 2, utc: 5.5 },
  { name: "Tokyo", lat: 35.68, lon: 139.69, w: 5, utc: 9 },
  { name: "Seoul", lat: 37.57, lon: 126.98, w: 3, utc: 9 },
  { name: "Singapore", lat: 1.35, lon: 103.82, w: 2, utc: 8 },
  { name: "Sydney", lat: -33.87, lon: 151.21, w: 4, utc: 11 },
  { name: "Auckland", lat: -36.85, lon: 174.76, w: 2, utc: 13 },
];

const HANDLES = [
  "@warp.and.weft", "@indigo.shop", "@selvedge.queen", "@four.shaft.friday",
  "@tensionproblems", "@hucklever.lace", "@merino.weather", "@bobbin.head",
  "@drafting.zone", "@loom.speak", "@gsm.not.gsm", "@the.shuttlecock",
  "@ply.then.tell", "@ragrug.samurai", "@card.weaving.carol", "@overshot.and.proud",
  "@tapestry.tuesday", "@fleecement", "@wip.wizard", "@sXD.xD.sX",
];

const TEXTS = [
  "finished my first 4-shaft scarf today. the selvedge HELD.",
  "hot take: plain weave is the hello world of cloth.",
  "dyed with onion skins. the color gods are smiling on me.",
  "warping the loom for a 3m project. send coffee.",
  "shadowed a master weaver for a day. my tensioning is a war crime.",
  "this is my hundredth pick and i have forgotten how to count.",
  "new loom day! she's called margaret. margaret is scary good.",
  "unraveled 3 hours of work. the fiber gods demand patience.",
  "market hauled: 2kg of merino, one suspiciously beautiful shawl.",
  "learned to quantize. WRONG APP. wrong subreddit. wrong life.",
  "made a little dashboard this weekend — changed one thing, exactly that part updated. no vdom!!",
  "draft day: 40 blocks in and my eyes are squares.",
  "my cat has approved this handspun. the cat is not a fiber artist.",
  "twill tuesdays. every day is twill tuesdays.",
  "counted the warp ends twice so the loom gods don't get confused.",
];

const POST_COUNT = 480;
const weightedCities = CITIES.flatMap((c, i) => Array(c.w).fill(i));
const mod24 = (h) => ((Math.round(h) % 24) + 24) % 24;

const posts = Array.from({ length: POST_COUNT }, () => {
  const city = weightedCities[Math.floor(rnd() * weightedCities.length)];
  // each city posts on its own local curve: evening peak (19–22 local),
  // morning bump (7–10 local), a thin tail of night-owl posts in UTC. The
  // signal is deliberately strong so walking the hour bar sweeps a visible
  // band of local evening around the globe; the tail keeps it organic.
  const { utc } = CITIES[city];
  const roll = rnd();
  let local;
  if (roll < 0.12) local = rnd() * 24; // night owls
  else if (roll < 0.75) local = 19 + Math.floor(rnd() * 4); // evening peak
  else local = 7 + Math.floor(rnd() * 4); // morning bump
  const hour = mod24(local - utc);
  return {
    hour,
    city,
    likes: Math.floor(Math.exp(rnd() * 3.6)), // 1..~36
    handle: pick(HANDLES),
    text: pick(TEXTS),
  };
});

// The table the crossfilter reads: columnar, as @orditojs/charts wants it.
const table = {
  columns: [
    { id: "hour", label: "Hour (UTC)", role: "dimension" },
    { id: "city", label: "City", role: "dimension" },
    { id: "likes", label: "Likes", role: "metric" },
    { id: "geo", label: "Geo", role: "dimension" },
  ],
  rows: posts.map((p) => [
    p.hour,
    p.city,
    p.likes,
    projXY(CITIES[p.city].lon, CITIES[p.city].lat), // [x, y] in map viewBox units
  ]),
};

/* ------------------------------------------- state: the crossfilter itself */

const cf = createCrossfilter(table, [
  { id: "hour" },                                  // range over hours 0..23
  { id: "city", key: (v) => v },                   // membership of city ids
  { id: "geo" },                                   // 2-D box over [x, y] in viewBox units
]);

/* ------------------------------------------------------------- helpers */

const fmt = (n) => n.toLocaleString("en-US");
const hourLabel = (h) => String(h).padStart(2, "0");
const tally = (indices, keyOf, size, label = "crossfilter · tally") => trace.run(label, "computed", "crossfilter", () => {
  const out = new Array(size).fill(0);
  for (const i of indices) out[keyOf(posts[i])]++;
  return out;
});

// One single pass per chart, exclude-self — the classic crossfilter reads.
const hourLive = computed(() => tally(cf.filteredIndices("hour"), (p) => p.hour, 24, "crossfilter · hour tally"), "crossfilter · hour counts");
const cityLive = computed(() => tally(cf.filteredIndices("city"), (p) => p.city, CITIES.length, "crossfilter · city tally"), "crossfilter · city counts");
const shown = computed(() => trace.run("crossfilter · visible count", "computed", "crossfilter", () => cf.filteredIndices().length), "crossfilter · visible rows");
const allIndices = Array.from({ length: POST_COUNT }, (_, i) => i);
const hourFull = tally(allIndices, (p) => p.hour, 24); // full counts
const maxFull = Math.max(...hourFull);

/* ------------------------------------------------------------ histogram */

// HH matches the map panel's aspect (344/680) at equal column width, so the
// two panels' baselines line up and there's no dead space under the axis.
const HW = 480, HH = 243, PX = 6, PW = HW - 12, PH = 211, PY = 6;
const barW = PW / 24;

const hourBars = computed(() => {
  const live = hourLive();
  const sel = cf.filters()["hour"] ?? null;
  return trace.run("crossfilter · histogram bars", "computed", "crossfilter", () => hourFull.map((full, i) => {
    const hFull = (full / maxFull) * PH;
    const hLive = (live[i] / maxFull) * PH;
    const x = PX + i * barW;
    const active = sel !== null &&
      sel.kind === "range" && i >= sel.lo && i <= sel.hi;
    return svgPart`<g style="cursor:pointer">
      <rect x=${x} y=${PY + PH - hFull} width=${barW - 1.5} height=${Math.max(hFull, 1)} rx="1" fill="var(--hairline-strong)" opacity="0.75"></rect>
      <rect x=${x} y=${PY + PH - hLive} width=${barW - 1.5} height=${Math.max(hLive, 1)} rx="1" fill="var(--accent)" opacity=${active || sel === null ? 0.95 : 0.45}></rect>
      <title>${hourLabel(i)}:00 — ${fmt(live[i])} posts</title>
    </g>`;
  }));
}, "crossfilter · histogram");

const hourAxis = Array.from({ length: 24 }, (_, i) =>
  i % 3 === 0
    ? svgPart`<text x=${PX + i * barW + barW / 2} y=${PY + PH + 16} text-anchor="middle" font-size="8" fill="var(--muted)" font-family="var(--mono)">${hourLabel(i)}</text>`
    : svgPart`<g></g>`,
);

// The selection area: a translucent band over the active hour range, live
// during drags (onBrush commits at most once per frame while moving).
const hourBand = computed(() => {
  const sel = cf.filters()["hour"] ?? null;
  if (sel === null || sel.kind !== "range") return [];
  const lo = Math.min(sel.lo, sel.hi);
  const hi = Math.max(sel.lo, sel.hi);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  return trace.run("crossfilter · hour band", "computed", "crossfilter", () => [svgPart`<rect x=${PX + lo * barW} y=${PY} width=${(hi - lo + 1) * barW} height=${PH} fill="var(--accent)" fill-opacity="0.16" stroke="var(--accent)" stroke-opacity="0.55" stroke-width="1" pointer-events="none"></rect>`]);
}, "crossfilter · hour selection");

/* ------------------------------------------------------------ world map */

// Projection lives in world.js (Natural Earth 1, equal-area): the base layer,
// the dots and the drag box all go through the same projXY/unprojXY, so
// nothing can drift apart. The viewBox matches the baked base layer.
const MW = 680, MH = 344;

const cityPos = CITIES.map((c) => ({ x: projXY(c.lon, c.lat)[0], y: projXY(c.lon, c.lat)[1] }));

const mapBase = svgPart`<path d=${WORLD_PATH} fill="var(--hairline-strong)" fill-opacity="0.5" stroke="var(--muted)" stroke-width="0.5" stroke-opacity="0.6" stroke-linejoin="round"></path>`;

// The drag box: a plain 2-D rect in viewBox units. The whole gesture runs in
// that space (and so does the stored filter — the geo dimension keys rows by
// their projected [x, y]), so the selection is always an axis-aligned box on
// screen, whatever the projection underneath does. Computed from the
// committed filter, so it tracks every drag frame live.
const geoBand = computed(() => {
  const sel = cf.filters()["geo"] ?? null;
  if (sel === null || sel.kind !== "box") return [];
  const [minA, maxA, minB, maxB] = sel.box; // filter order: [minA, maxA, minB, maxB]
  if (![minA, maxA, minB, maxB].every(Number.isFinite)) return [];
  const x0 = Math.min(minA, maxA);
  const x1 = Math.max(minA, maxA);
  const y0 = Math.min(minB, maxB);
  const y1 = Math.max(minB, maxB);
  return trace.run("crossfilter · map band", "computed", "crossfilter", () => [svgPart`<rect x=${x0} y=${y0} width=${x1 - x0} height=${y1 - y0} fill="var(--accent)" fill-opacity="0.14" stroke="var(--accent)" stroke-opacity="0.55" stroke-width="1" pointer-events="none"></rect>`]);
}, "crossfilter · map selection");

const mapDots = computed(() => {
  const live = cityLive();
  const maxLive = Math.max(...live, 1);
  const sel = cf.filters()["city"] ?? null;
  const selected = new Set(sel !== null && sel.kind === "members" ? sel.values : []);
  return trace.run("crossfilter · map dots", "computed", "crossfilter", () => CITIES.map((city, i) => {
    const isSel = selected.has(i);
    const r = 3 + Math.sqrt(live[i] / maxLive) * 9;
    return svgPart`<g style="cursor:pointer" data-city=${i}>
      <circle cx=${cityPos[i].x} cy=${cityPos[i].y} r=${r} fill="var(--accent)" opacity=${selected.size === 0 || isSel ? 0.8 : 0.3}></circle>
      ${isSel || live[i] >= 8
        ? svgPart`<text x=${cityPos[i].x} y=${cityPos[i].y - r - 4} text-anchor="middle" font-size="9" fill=${isSel ? "var(--accent)" : "var(--muted)"} font-family="var(--mono)">${city.name}</text>`
        : svgPart`<g></g>`}
      <title>${city.name} — ${fmt(live[i])} posts</title>
    </g>`;
  }));
}, "crossfilter · map dots");

/* --------------------------------------------------------------- table */

// Keyed rows: stable identity (the post's index) means a row that survives a
// filter change keeps its exact DOM node — the reconcile-by-key pattern.
// The list mounts into the tbody directly: keyed() reconciles from an anchor
// text node, so the list must NOT be interpolated inside a table-context
// template (a bare sentinel there gets foster-parented out by the parser).
const topRows = computed(() => trace.run("crossfilter · row selection", "computed", "crossfilter", () => {
  const indices = cf.filteredIndices();
  if (indices.length === 0) return [{ id: -1, empty: true }];
  const live = indices.map((i) => ({ post: posts[i], id: i }));
  live.sort((a, b) => b.post.likes - a.post.likes);
  return live.slice(0, 8);
}), "crossfilter · table rows");

const tableRow = (row) => row.empty === true
  ? html`<tr><td class="t-empty" colspan="5">no posts match these filters — drag the map box off, or click the chip to clear</td></tr>`
  : html`<tr>
  <td class="t-handle">${row.post.handle}</td>
  <td class="t-city">${CITIES[row.post.city].name}</td>
  <td class="t-hour">${hourLabel(row.post.hour)}:00</td>
  <td class="t-likes">♥ ${fmt(row.post.likes)}</td>
  <td class="t-text">${row.post.text}</td>
</tr>`;

/* ------------------------------------------------------------ readouts */

// A bare computed interpolated into a template binds as text (nested
// TemplateResults are not interpolated), so the chip is a text binding plus
// a class binding; the "✕ clear" affordance rides the title attribute.
const chipText = computed(() => {
  const state = cf.filters();
  const bits = [];
  const hourTxt = describeSelection(state["hour"] ?? null);
  if (hourTxt !== null) bits.push(`hour ${hourTxt}`);
  const citySel = state["city"] ?? null;
  if (citySel !== null && citySel.kind === "members") {
    const names = citySel.values.map((i) => CITIES[i].name);
    bits.push(names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} +${names.length - 3} more`);
  }
  const geoSel = state["geo"] ?? null;
  if (geoSel !== null && geoSel.kind === "box") {
    // the box lives in viewBox units; print human lon/lat extents from its
    // top-left and bottom-right corners (inverse-projected)
    const [x0, x1, y0, y1] = geoSel.box; // filter order: [minA, maxA, minB, maxB]
    const [lonA, latN] = unprojXY(x0, y0);
    const [lonB, latS] = unprojXY(x1, y1);
    const lonLo = Math.round(Math.min(lonA, lonB));
    const lonHi = Math.round(Math.max(lonA, lonB));
    const latLo = Math.round(Math.min(latN, latS));
    const latHi = Math.round(Math.max(latN, latS));
    bits.push(`lon ${lonLo}..${lonHi} · lat ${latLo}..${latHi}`);
  }
  return bits.length === 0
    ? "no filters — click a bar, drag the map, or click a city dot"
    : `${bits.join(" · ")}  ✕ clear`;
}, "crossfilter · selection label");
const chipClass = computed(() =>
  Object.values(cf.filters()).some((v) => v !== null && v !== undefined)
    ? "chip"
    : "chip chip-off",
  "crossfilter · selection style",
);

/* ------------------------------------------------------ gestures wiring */

function cfWrite(label, fn) {
  trace.begin("crossfilter");
  return trace.run(label, "write", "crossfilter", fn);
}

function wireGestures(root) {
  // Histogram: click a bar = toggle that hour; drag = brush a range;
  // double-click clears. The gesture math is @orditojs/charts'.
  const hourSvg = root.querySelector("#demo-hour-svg");
  if (hourSvg !== null) {
    // viewBox x under the pointer (continuous, for the band hit test).
    const xInViewBox = (e) => {
      const rect = hourSvg.getBoundingClientRect();
      if (!Number.isFinite(rect.left) || !Number.isFinite(rect.width) || rect.width <= 0) return null;
      const x = ((e.clientX - rect.left) / rect.width) * HW;
      return Number.isFinite(x) ? x : null;
    };
    attachBrush(hourSvg, {
      // Clamped, not null: a drag that leaves the plot keeps tracking the
      // nearest bin instead of dropping the gesture.
      posFromEvent: (e) => {
        const x = xInViewBox(e);
        if (x === null) return null;
        const bin = Math.floor((x - PX) / barW);
        return Number.isFinite(bin) ? Math.max(0, Math.min(23, bin)) : null;
      },
      select: (a, b) => {
        const [lo, hi] = selectRange(a, b);
        return rangeFilter(lo, hi);
      },
      preview: () => {},
      onBrush: (range) => cfWrite("crossfilter · hour brush", () => cf.set("hour", range)),
      // Existing selections are manipulable, same discipline as the 200k
      // reference: press inside the band MOVES it, press within ~6px of an
      // edge RESIZES that edge; drags outside keep the create-new behavior.
      hitTest: (e) => {
        const sel = cf.filters()["hour"] ?? null;
        if (sel === null || sel.kind !== "range" || ![sel.lo, sel.hi].every(Number.isFinite)) return null;
        const x = xInViewBox(e);
        const rect = hourSvg.getBoundingClientRect();
        if (x === null || !Number.isFinite(rect.width) || rect.width <= 0) return null;
        const tol = EDGE_GRAB_PX * (HW / rect.width); // client px → viewBox units
        return hitBand(x, [sel.lo, sel.hi], barW, PX, tol);
      },
      dragHit: (hit, startPos, pos) => {
        const [lo, hi] = dragBand(hit, startPos, pos, 24);
        return rangeFilter(lo, hi);
      },
      onClick: (bin) => {
        const cur = cf.filters()["hour"] ?? null;
        // A click inside the active selection clears it in one click.
        if (cur !== null && cur.kind === "range" && bin >= cur.lo && bin <= cur.hi) {
          cfWrite("crossfilter · hour clear", () => cf.clear("hour"));
          return;
        }
        cfWrite("crossfilter · hour select", () => cf.set("hour", rangeFilter(bin, bin)));
      },
      onClear: () => cfWrite("crossfilter · hour clear", () => cf.clear("hour")),
    });
  }
  // Map: drag = box-select a region; click a dot toggles that city's
  // membership (multi-select); double-click clears the region.
  // The gesture runs in plain viewBox 2-D (the same space the geo
  // dimension keys rows in), so the selection is always an axis-aligned
  // box on screen — no projection math in the drag path at all.
  const mapSvg = root.querySelector("#demo-map-svg");
  let lastBrushMove = 0; // the native click after a drag must not toggle a dot
  if (mapSvg !== null) {
    // client px → viewBox units, clamped to the map
    const posInViewBox = (e) => {
      const rect = mapSvg.getBoundingClientRect();
      if (![rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)
        || rect.width <= 0 || rect.height <= 0) return null;
      const x = ((e.clientX - rect.left) / rect.width) * MW;
      const y = ((e.clientY - rect.top) / rect.height) * MH;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return {
        x: Math.max(0, Math.min(MW, x)),
        y: Math.max(0, Math.min(MH, y)),
      };
    };
    attachBrush(mapSvg, {
      posFromEvent: posInViewBox,
      select: (a, b) =>
        boxFilter([
          Math.min(a.x, b.x), Math.max(a.x, b.x),
          Math.min(a.y, b.y), Math.max(a.y, b.y),
        ]),
      preview: () => {},
      onBrush: (box) => { lastBrushMove = performance.now(); cfWrite("crossfilter · map brush", () => cf.set("geo", box)); },
      hitTest: (e, pos) => {
        const sel = cf.filters()["geo"] ?? null;
        if (sel === null || sel.kind !== "box") return null;
        const rect = mapSvg.getBoundingClientRect();
        if (![rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) return null;
        const tol = EDGE_GRAB_PX * (MW / rect.width); // client px → viewBox units
        const [x0, x1, y0, y1] = sel.box; // filter order: [minA, maxA, minB, maxB]
        if (![x0, x1, y0, y1].every(Number.isFinite)) return null;
        return hitBox(pos, [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)], tol);
      },
      dragHit: (hit, start, pos) => {
        const [x0, y0, x1, y1] = dragBox(hit, start, pos, [0, 0, MW, MH]);
        return boxFilter([x0, x1, y0, y1]);
      },
      onClick: () => {}, // clicks land on the dot handler below
      onClear: () => cfWrite("crossfilter · map clear", () => cf.clear("geo")),
    });
  }
  // Dot clicks: the brush captures the pointer, so the click lands on the
  // svg, not the circle — find the dot under the press point instead.
  mapSvg?.addEventListener("click", (e) => {
    if (performance.now() - lastBrushMove < 200) return; // end of a drag, not a click
    const rect = mapSvg.getBoundingClientRect();
    if (![rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)
      || rect.width <= 0 || rect.height <= 0) return;
    const x = ((e.clientX - rect.left) / rect.width) * MW;
    const y = ((e.clientY - rect.top) / rect.height) * MH;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    let best = -1, bestD = 12; // viewBox units
    for (let i = 0; i < cityPos.length; i++) {
      const d = Math.hypot(cityPos[i].x - x, cityPos[i].y - y);
      if (d < bestD) { best = i; bestD = d; }
    }
    if (best >= 0) cfWrite("crossfilter · city toggle", () => cf.toggle("city", best));
  });
  // Chips: click clears everything.
  root.querySelector("#demo-chips")?.addEventListener("click", () => cfWrite("crossfilter · clear all", () => cf.clear()));
}

/* ---------------------------------------------------------------- mount */

const mountPoint = document.getElementById("demo");
const view = html`<div class="demo">
  <div class="demo-head">
    <div class="label">${shown} / ${POST_COUNT} posts · weavers on bluesky, synthetic</div>
    <span id="demo-chips" class=${chipClass} title="click to clear all">${chipText}</span>
  </div>
  <div class="demo-grid">
    <div class="panel demo-panel">
      <div class="label">when — posts by hour (utc)</div>
      <svg id="demo-hour-svg" viewBox="0 0 480 243" role="img" aria-label="histogram of posts by hour">
        ${hourBars}${hourBand}${hourAxis}
      </svg>
    </div>
    <div class="panel demo-panel">
      <div class="label">where — where they post from</div>
      <svg id="demo-map-svg" viewBox="0 0 680 344" role="img" aria-label="world map of posting cities">
        ${mapBase}${geoBand}${mapDots}
      </svg>
    </div>
  </div>
  <div class="panel">
    <table class="demo-table">
      <colgroup>
        <col style="width:14%"><col style="width:11%"><col style="width:7%"><col style="width:8%"><col>
      </colgroup>
      <thead><tr><th>handle</th><th>city</th><th>hour</th><th>likes</th><th></th></tr></thead>
      <tbody data-demo-rows></tbody>
    </table>
  </div>
  <p class="demo-note">this block is one reactive graph: the filter state is a
  signal inside <a href="https://github.com/walterra/ordito/pull/62">@orditojs/charts</a>'
  crossfilter, every bar and dot is a computed template array, and the brush
  gestures are the package's <code>attachBrush</code> (drag a band to move it,
  grab an edge to resize, drag the map to box-select). each chart excludes its
  own filter — classic crossfilter semantics. land outlines: <a href="https://naturalatlas.com">natural earth</a>
  (public domain), drawn in the natural earth 1 equal-area projection.</p>
</div>`;
const dispose = mount(view, mountPoint);
mount(
  keyed(topRows, { key: (row) => row.id }, tableRow),
  mountPoint.querySelector("[data-demo-rows]"),
);
wireGestures(mountPoint);