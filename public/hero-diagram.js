import { signal, computed, effect, batch, html, mount } from "@orditojs/core";

/*
 * The hero's explanatory graph is a small Ordito app, not a CSS animation.
 * query -> rows -> rowText is the live data path. The effect counts actual
 * flushes; html bindings render the graph and its readout. The pulse is an
 * illustrative update cycle, while the values and flush count are real.
 */
const root = document.getElementById("hero-kernel");
if (root) {
  // Famous pop-culture AI characters used as synthetic search results.
  const AI_CHARACTERS = ["HAL", "Data", "Marvin", "GLaDOS"];
  const QUERIES = ["h", "ha", "hal", ""];
  const STAGE_SECONDS = 1.5;
  const FRAME_MS = 33;
  const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");

  const query = signal("h");
  const phase = signal(motionQuery.matches ? STAGE_SECONDS * 2.35 : 0);
  const stage = signal(motionQuery.matches ? 2 : 0);
  const reducedMotion = signal(motionQuery.matches);
  const status = signal("live");
  const flushCount = signal(0);

  const rows = computed(() => {
    const needle = query().toLowerCase();
    return AI_CHARACTERS.filter((name) => name.toLowerCase().includes(needle));
  });
  const rowText = computed(() => rows().join(" · ") || "no matches");
  const rowLines = computed(() => {
    const names = rows();
    if (names.length === 0) return ["no matches", ""];
    if (names.length <= 2) return [names.join(" · "), ""];
    const split = Math.ceil(names.length / 2);
    return [
      names.slice(0, split).join(" · "),
      names.slice(split).join(" · "),
    ];
  });
  const rowLine1 = computed(() => rowLines()[0]);
  const rowLine2 = computed(() => rowLines()[1]);
  const signalValue = computed(() => `search = ${JSON.stringify(query())}`);

  // This effect observes the same computed row summary as the view. It runs
  // only when the derived text actually changes, including when two queries
  // produce the same rows and the computed therefore stays quiet.
  let previousRowText = null;
  effect(() => {
    const next = rowText();
    if (next !== previousRowText) {
      previousRowText = next;
      flushCount.set(flushCount.peek() + 1);
    }
  });

  const STAGES = [
    { edge: 0, text: "signal.set(…)", note: "one value changes · computed pulls" },
    { edge: 1, text: "computed re-evaluates", note: "only dependent bindings wake" },
    { edge: 2, text: "html writes the binding", note: "text · attribute · input" },
    { edge: 3, text: "effect joins the queue", note: "writes coalesce per tick" },
    { edge: 4, text: "one flush, no diff", note: "the DOM sees the change" },
  ];
  const ACTIVE_NODES = [
    ["signal", "computed"],
    ["computed", "html"],
    ["html", "dom"],
    ["computed", "effect"],
    ["effect", "dom"],
  ];
  const active = computed(() => ACTIVE_NODES[stage()]);
  const activeEdge = computed(() => STAGES[stage()].edge);
  const stageText = computed(() => stage() === 0
    ? `signal.set(${JSON.stringify(query())})`
    : STAGES[stage()].text);
  const stageNote = computed(() => STAGES[stage()].note);

  // Mirror the SVG path commands exactly: C edges use both cubic control
  // points, while L edges use linear interpolation. All coordinates are
  // finite from the first render.
  const EDGES = [
    { from: [164, 112], control1: [184, 112], control2: [187, 80], to: [209, 80] },
    { from: [359, 80], control1: [381, 80], control2: [384, 112], to: [396, 112] },
    { from: [467, 168], to: [467, 238] },
    { from: [284, 118], to: [284, 238] },
    { from: [359, 276], to: [396, 276] },
  ];
  const scene = computed(() => {
    const edge = EDGES[STAGES[stage()].edge];
    const local = (phase() % STAGE_SECONDS) / STAGE_SECONDS;
    const travel = Math.min(1, local / 0.72);
    const eased = travel * travel * (3 - 2 * travel);
    const u = 1 - eased;
    const x = edge.control1
      ? u * u * u * edge.from[0]
        + 3 * u * u * eased * edge.control1[0]
        + 3 * u * eased * eased * edge.control2[0]
        + eased * eased * eased * edge.to[0]
      : u * edge.from[0] + eased * edge.to[0];
    const y = edge.control1
      ? u * u * u * edge.from[1]
        + 3 * u * u * eased * edge.control1[1]
        + 3 * u * eased * eased * edge.control2[1]
        + eased * eased * eased * edge.to[1]
      : u * edge.from[1] + eased * edge.to[1];
    const opacity = local < 0.82 ? 1 : Math.max(0, (1 - local) / 0.18);
    return { x, y, opacity: String(opacity) };
  });

  const nodeActive = Object.fromEntries(
    ["signal", "computed", "html", "effect", "dom"].map((name) => [
      name,
      computed(() => active().includes(name)),
    ]),
  );
  const edgeActive = Array.from({ length: STAGES.length }, (_, index) =>
    computed(() => activeEdge() === index),
  );
  const pulseX = computed(() => scene().x);
  const pulseY = computed(() => scene().y);
  const pulseOpacity = computed(() => scene().opacity);

  const view = html`<div class="kernel-panel">
    <div class="kernel-head">
      <span class="kernel-dot" aria-hidden="true"></span>
      <span>kernel.ts</span>
      <span class="kernel-status" data-status=${status}>${status}</span>
    </div>
    <div class="kernel-body">
      <svg viewBox="0 0 560 330" role="img" aria-labelledby="kernel-title kernel-desc">
        <title id="kernel-title">How Ordito turns a signal into a DOM update</title>
        <desc id="kernel-desc">A signal feeds a computed value. The computed invalidates html bindings and schedules an effect; the effect flushes the DOM without a virtual tree.</desc>
        <g class="kernel-edges" aria-hidden="true">
          <path class="kernel-edge" data-active=${edgeActive[0]} d="M164 112 C184 112 187 80 209 80"></path>
          <path class="kernel-edge" data-active=${edgeActive[1]} d="M359 80 C381 80 384 112 396 112"></path>
          <path class="kernel-edge" data-active=${edgeActive[2]} d="M467 168 L467 238"></path>
          <path class="kernel-edge" data-active=${edgeActive[3]} d="M284 118 L284 238"></path>
          <path class="kernel-edge" data-active=${edgeActive[4]} d="M359 276 L396 276"></path>
        </g>
        <g class="kernel-edge-labels" aria-hidden="true">
          <text x="177" y="91">set</text>
          <text x="378" y="91">wake</text>
          <text x="478" y="204">bind</text>
          <text x="294" y="184">schedule</text>
          <text x="378" y="263" text-anchor="middle">flush</text>
        </g>
        <circle class="kernel-pulse" cx=${pulseX} cy=${pulseY} r="4" opacity=${pulseOpacity} aria-hidden="true"></circle>

        <g class="kernel-node" data-active=${nodeActive.signal}>
          <rect x="22" y="92" width="142" height="76" rx="5"></rect>
          <text class="kernel-node-kicker" x="36" y="113">01 · STATE</text>
          <text class="kernel-node-title" x="36" y="137">signal</text>
          <text class="kernel-node-value" x="36" y="156">${signalValue}</text>
        </g>
        <g class="kernel-node" data-active=${nodeActive.computed}>
          <rect x="209" y="42" width="150" height="76" rx="5"></rect>
          <text class="kernel-node-kicker" x="223" y="63">02 · DERIVE</text>
          <text class="kernel-node-title" x="223" y="87">computed</text>
          <text class="kernel-node-value" x="223" y="106">rows = map(...)</text>
        </g>
        <g class="kernel-node" data-active=${nodeActive.html}>
          <rect x="396" y="92" width="142" height="76" rx="5"></rect>
          <text class="kernel-node-kicker" x="410" y="113">03 · BIND</text>
          <text class="kernel-node-title" x="410" y="137">html</text>
          <text class="kernel-node-value" x="410" y="156">text / attr / input</text>
        </g>
        <g class="kernel-node" data-active=${nodeActive.effect}>
          <rect x="209" y="238" width="150" height="76" rx="5"></rect>
          <text class="kernel-node-kicker" x="223" y="259">05 · SCHEDULE</text>
          <text class="kernel-node-title" x="223" y="283">effect</text>
          <text class="kernel-node-value" x="223" y="302">batch · flush</text>
        </g>
        <g class="kernel-node" data-active=${nodeActive.dom}>
          <rect x="396" y="238" width="142" height="76" rx="5"></rect>
          <text class="kernel-node-kicker" x="410" y="259">04 · COMMIT</text>
          <text class="kernel-node-title" x="410" y="283">dom</text>
          <text class="kernel-node-value" x="410" y="296">
            <tspan x="410">${rowLine1}</tspan>
            <tspan x="410" dy="13">${rowLine2}</tspan>
          </text>
        </g>
      </svg>
    </div>
    <div class="kernel-caption" aria-live="off">
      <div class="kernel-caption-kicker">${stageText}</div>
      <div class="kernel-caption-note">${stageNote}</div>
    </div>
    <div class="kernel-readout">
      <span class="kernel-readout-label">live ordito state</span>
      <span class="kernel-readout-rows">${rowText}</span>
      <span class="kernel-flushes">effect flushes <b>${flushCount}</b></span>
    </div>
    <div class="kernel-foot">illustrative update cycle · no vdom · no diffing</div>
  </div>`;

  root.replaceChildren();
  mount(view, root);

  let visible = false;
  let raf = null;
  let lastNow = null;
  let lastPaint = 0;
  let elapsed = motionQuery.matches ? STAGE_SECONDS * 2.35 : 0;
  let queryIndex = 0;

  function shouldAnimate() {
    return visible && !reducedMotion.peek() && !document.hidden;
  }

  function sync() {
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    lastNow = null;
    lastPaint = 0;
    const nextStatus = document.hidden ? "hidden"
      : !visible ? "offscreen"
      : reducedMotion.peek() ? "static" : "live";
    if (status.peek() !== nextStatus) status.set(nextStatus);
    if (shouldAnimate()) raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = null;
    if (!shouldAnimate()) return;
    if (lastNow === null) {
      lastNow = now;
      lastPaint = now;
    }
    elapsed += Math.min(100, now - lastNow) / 1000;
    lastNow = now;
    if (now - lastPaint < FRAME_MS) {
      raf = requestAnimationFrame(frame);
      return;
    }
    lastPaint = now;
    const nextStage = Math.floor(elapsed / STAGE_SECONDS) % STAGES.length;
    batch(() => {
      if (nextStage !== stage.peek()) {
        if (nextStage === 0) {
          queryIndex = (queryIndex + 1) % QUERIES.length;
          query.set(QUERIES[queryIndex]);
        }
        stage.set(nextStage);
      }
      phase.set(elapsed);
    });
    raf = requestAnimationFrame(frame);
  }

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      sync();
    }, { threshold: 0.05 });
    observer.observe(root);
  } else {
    visible = true;
  }

  document.addEventListener("visibilitychange", sync);
  if (typeof motionQuery.addEventListener === "function") {
    motionQuery.addEventListener("change", (event) => {
      reducedMotion.set(event.matches);
      sync();
    });
  }
  sync();
}
