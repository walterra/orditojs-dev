import { computed as coreComputed, effect as coreEffect } from "@orditojs/core";

// Re-export the complete core surface so demos can use this module as a
// drop-in import. The explicit computed/effect wrappers below add named,
// synchronous spans without changing the kernel or creating another instance.
export * from "@orditojs/core";

// Each managed demo owns one epoch. A managed epoch is inert until begin()
// is called at the demo's chosen starting point; reset() arms it again.
// The POC deliberately retains the current epoch so the canvas can fit the
// whole timeframe. Reset is the memory bound for a long-running demo.
const MANAGED_DEMOS = new Set(["form", "crossfilter", "oscillator"]);
const DOM_WRITE_ASSOCIATION_MS = 250;
const DOM_ROOTS = {
  form: "forms-demo",
  crossfilter: "demo",
  oscillator: "oscillograph-demo",
};
const states = new Map();
const listeners = new Set();
let activeSpan = null;
let nextId = 1;
let enabled = true;

const DEMO_BY_FILE = {
  "forms.js": "form",
  "demo.js": "crossfilter",
  "oscillograph.js": "oscillator",
  "cloth.js": "cloth",
};

function notify() {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      // Profiling must never change demo behavior if a renderer fails.
      console.error("ordito flame graph listener failed", error);
    }
  }
}

function stateFor(demo) {
  if (!states.has(demo)) {
    states.set(demo, {
      epoch: 0,
      start: MANAGED_DEMOS.has(demo) ? null : 0,
      spans: [],
      lastWrite: null,
      lastDomEnd: null,
      observer: null,
    });
  }
  return states.get(demo);
}

function sourceFromStack() {
  const stack = new Error().stack?.split("\n") ?? [];
  for (const line of stack) {
    const match = line.match(/([^/\s]+\.js):(\d+):(\d+)/);
    if (!match) continue;
    const file = match[1];
    if (file.includes("ordito-trace") || file.includes("flamegraph")) continue;
    return {
      file,
      line: Number(match[2]),
      source: `${file}:${match[2]}`,
      demo: DEMO_BY_FILE[file] ?? "other",
    };
  }
  return { file: "unknown", line: 0, source: "unknown", demo: "other" };
}

function labelFor(fn, site, label) {
  if (label) return label;
  const name = typeof fn.name === "string" && fn.name ? `${fn.name} · ` : "";
  return `${name}${site.source}`;
}

function begin(demo) {
  const state = stateFor(demo);
  const started = state.start === null;
  if (started) {
    state.epoch += 1;
    state.observer?.takeRecords();
    state.start = performance.now();
    state.spans.length = 0;
    state.lastWrite = null;
    state.lastDomEnd = null;
  }
  ensureDomObservers();
  if (started) notify();
  return state.epoch;
}

function reset(demo) {
  const state = stateFor(demo);
  state.epoch += 1;
  state.start = MANAGED_DEMOS.has(demo) ? null : 0;
  state.spans.length = 0;
  state.lastWrite = null;
  state.lastDomEnd = null;
  state.observer?.takeRecords();
  if (activeSpan?.demo === demo) activeSpan = null;
  notify();
}

// Record one synchronous span in the demo's current epoch. Computed and
// effect bodies are synchronous in Ordito; async work is outside this POC.
function run(label, kind, demo, fn, site = null) {
  if (!enabled) return fn();
  const state = stateFor(demo);
  if (state.start === null) return fn();
  const epoch = state.epoch;
  const start = performance.now();
  const previousActive = activeSpan;
  const activeParent = previousActive?.demo === demo && previousActive.epoch === epoch
    ? previousActive
    : null;
  // Effects scheduled by a write run after that write has returned. Keep the
  // write as a causal parent for computed/effect runs in the same short
  // reactive turn; writes themselves remain roots unless explicitly nested.
  const causalWrite = (kind === "computed" || kind === "effect") && state.lastWrite?.epoch === epoch
    && start - state.lastWrite.end <= DOM_WRITE_ASSOCIATION_MS
    ? state.lastWrite
    : null;
  const parent = activeParent ?? causalWrite;
  const span = {
    id: nextId++,
    label,
    kind,
    demo,
    source: site?.source ?? "manual",
    start,
    end: start,
    depth: parent ? parent.depth + 1 : 0,
    parent,
    epoch,
  };
  activeSpan = span;
  try {
    return fn();
  } finally {
    span.end = performance.now();
    if (activeSpan === span) activeSpan = previousActive;
    // A reset during a span invalidates that span and any stale children.
    if (state.epoch === epoch && state.start !== null) {
      state.spans.push(span);
      if (kind === "write") state.lastWrite = span;
      notify();
    }
  }
}

// MutationObserver delivers batches asynchronously. These spans measure the
// delivery latency from the latest tracked write (or previous DOM batch), not
// the exact duration of an individual DOM assignment. Keeping that distinction
// explicit avoids presenting observer latency as a CPU-profile measurement.
function recordDom(demo, records) {
  if (!enabled || records.length === 0) return;
  const state = stateFor(demo);
  if (state.start === null) return;
  const now = performance.now();
  const parent = state.lastWrite?.epoch === state.epoch && now - state.lastWrite.end <= DOM_WRITE_ASSOCIATION_MS
    ? state.lastWrite
    : null;
  const start = parent ? parent.end : (state.lastDomEnd ?? state.start);
  const end = Math.max(now, start + 0.001);
  state.spans.push({
    id: nextId++,
    label: `${demo} · DOM updates (${records.length})`,
    kind: "dom",
    demo,
    source: "mutation-observer",
    start,
    end,
    depth: parent ? parent.depth + 1 : 0,
    parent,
    epoch: state.epoch,
    mutationCount: records.length,
  });
  state.lastDomEnd = end;
  // Keep the write available for scheduled effects that run after the
  // MutationObserver delivery. The age check above bounds stale attribution.
  notify();
}

function demoForElement(element) {
  if (typeof document === "undefined" || !element) return null;
  const root = element.closest("#forms-demo, #demo, #oscillograph-demo");
  if (!root) return null;
  return root.id === "forms-demo" ? "form" : root.id === "demo" ? "crossfilter" : "oscillator";
}

function recordPropertyWrite(demo, property, start, end) {
  const state = stateFor(demo);
  if (state.start === null) return;
  const parent = state.lastWrite?.epoch === state.epoch && start - state.lastWrite.end <= DOM_WRITE_ASSOCIATION_MS
    ? state.lastWrite
    : null;
  const spanStart = parent ? Math.max(parent.start, Math.min(parent.end, start)) : start;
  const spanEnd = Math.max(end, spanStart + 0.001);
  state.spans.push({
    id: nextId++,
    label: `${demo} · DOM ${property} write`,
    kind: "dom",
    demo,
    source: "property-setter",
    start: spanStart,
    end: spanEnd,
    depth: parent ? parent.depth + 1 : 0,
    parent,
    epoch: state.epoch,
    mutationCount: 1,
    property,
  });
  state.lastDomEnd = spanEnd;
  notify();
}

function patchDomProperty(prototype, property) {
  if (!prototype) return;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
  if (!descriptor?.get || !descriptor?.set || descriptor.set.__orditoTrace) return;
  const originalSet = descriptor.set;
  function tracedSet(value) {
    const demo = demoForElement(this);
    if (!demo) return originalSet.call(this, value);
    const state = stateFor(demo);
    if (!enabled || state.start === null) return originalSet.call(this, value);
    const start = performance.now();
    let succeeded = false;
    try {
      const result = originalSet.call(this, value);
      succeeded = true;
      return result;
    } finally {
      if (succeeded) recordPropertyWrite(demo, property, start, performance.now());
    }
  }
  tracedSet.__orditoTrace = true;
  try {
    Object.defineProperty(prototype, property, { ...descriptor, set: tracedSet });
  } catch {
    // A host with non-configurable DOM descriptors keeps the original setter.
  }
}

function patchDomProperties() {
  if (typeof HTMLInputElement === "undefined") return;
  patchDomProperty(HTMLInputElement.prototype, "value");
  patchDomProperty(HTMLInputElement.prototype, "checked");
  if (typeof HTMLTextAreaElement !== "undefined") {
    patchDomProperty(HTMLTextAreaElement.prototype, "value");
  }
}

function ensureDomObservers() {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
  for (const [demo, id] of Object.entries(DOM_ROOTS)) {
    const state = stateFor(demo);
    if (state.observer) continue;
    const root = document.getElementById(id);
    if (!root) continue;
    const observer = new MutationObserver((records) => recordDom(demo, records));
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    state.observer = observer;
  }
}

export const trace = {
  run,
  begin,
  reset,
  start(demo) {
    return stateFor(demo).start;
  },
  snapshot(demo) {
    return demo ? stateFor(demo).spans.slice() : [...states.values()].flatMap((state) => state.spans);
  },
  setEnabled(value) {
    const next = Boolean(value);
    if (enabled === next) return;
    enabled = next;
    if (!enabled) {
      for (const state of states.values()) state.observer?.takeRecords();
    }
    notify();
  },
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  get enabled() {
    return enabled;
  },
};

function siteAndLabel(fn, label) {
  const site = sourceFromStack();
  return { site, label: labelFor(fn, site, label) };
}

export function computed(fn, label) {
  const { site, label: name } = siteAndLabel(fn, label);
  return coreComputed(() => run(name, "computed", site.demo, fn, site));
}

export function effect(fn, label) {
  const { site, label: name } = siteAndLabel(fn, label);
  return coreEffect((onCleanup) =>
    run(name, "effect", site.demo, () => fn(onCleanup), site),
  );
}

ensureDomObservers();
patchDomProperties();
