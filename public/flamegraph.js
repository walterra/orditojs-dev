import { trace } from "./ordito-trace.js";

const FRAME_MS = 100;
const ROW_H = 22;
const COLORS = {
  form: "#F0A32B",
  crossfilter: "#63d6a0",
  oscillator: "#8FB4C7",
  cloth: "#B5F58A",
  other: "#7E99A4",
};

const WAITING = {
  form: "waiting for replay",
  crossfilter: "waiting for first interaction",
  oscillator: "waiting for first view",
};

const panels = [...document.querySelectorAll("[data-flame-panel]")].map((root) => {
  const canvas = root.querySelector("canvas");
  return {
    root,
    canvas,
    ctx: canvas?.getContext("2d") ?? null,
    status: root.querySelector(".flame-status"),
    demo: root.dataset.flamePanel,
    visible: false,
    width: 0,
    height: 0,
    dpr: 1,
  };
}).filter((panel) => panel.ctx);

function formatDuration(ms) {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

if (panels.length > 0) {
  const visiblePanels = new Set();
  const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
  let raf = null;
  let lastFrame = 0;
  let staticQueued = false;

  function setStatus(panel, text) {
    if (panel.status && panel.status.textContent !== text) panel.status.textContent = text;
  }

  function waitingText(panel) {
    return WAITING[panel.demo] ?? "waiting for activity";
  }

  function render(panel, now) {
    const { ctx, width, height, dpr } = panel;
    if (!width || !height) return { count: 0, start: null, duration: 0 };
    const start = trace.start(panel.demo);
    const spans = trace.snapshot(panel.demo);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#07150d";
    ctx.fillRect(0, 0, width, height);
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textBaseline = "top";

    if (start === null) {
      ctx.fillStyle = "#7E99A4";
      ctx.fillText(waitingText(panel), 10, 10);
      return { count: 0, start: null, duration: 0 };
    }

    // The epoch, not a sliding window, defines the x-axis: left is the
    // beginning of this run and right is now. As the run grows, every span
    // is re-scaled into the same canvas instead of scrolling off the left.
    const duration = Math.max(1, now - start);
    const visible = spans.filter((span) =>
      span.end >= start && span.start <= now && span.end > span.start,
    );
    visible.sort((a, b) => a.start - b.start || a.depth - b.depth);

    ctx.strokeStyle = "rgba(181,245,138,.10)";
    ctx.lineWidth = 1;
    for (let fraction = 0; fraction <= 1; fraction += 0.25) {
      const x = fraction * width;
      ctx.beginPath();
      ctx.moveTo(x, 20);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    ctx.fillStyle = "#7E99A4";
    ctx.fillText("start", 4, 4);
    ctx.fillText(formatDuration(duration / 2), Math.max(30, width / 2 - 20), 4);
    ctx.fillText("now", Math.max(0, width - 28), 4);

    const maxDepth = Math.max(0, Math.floor((height - 30) / ROW_H) - 1);
    for (const span of visible) {
      const depth = Math.min(span.depth, maxDepth);
      const y = 24 + depth * ROW_H;
      if (y + ROW_H - 2 > height) continue;
      const x = Math.max(0, Math.min(width - 1, ((span.start - start) / duration) * width));
      const right = Math.max(x + 1, Math.min(width, ((span.end - start) / duration) * width));
      const spanWidth = Math.max(1, right - x);
      ctx.globalAlpha = span.kind === "effect" || span.kind === "write" ? 0.95 : 0.72;
      ctx.fillStyle = COLORS[span.demo] ?? COLORS.other;
      ctx.fillRect(x, y, spanWidth, ROW_H - 2);
      if (spanWidth > 42) {
        const maxChars = Math.max(4, Math.floor((spanWidth - 8) / 6));
        const label = span.label.length > maxChars ? `${span.label.slice(0, maxChars - 1)}…` : span.label;
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#07150d";
        ctx.fillText(label, x + 4, y + 5);
      }
    }
    ctx.globalAlpha = 1;
    return { count: visible.length, start, duration };
  }

  function updateStatus(panel, result = null) {
    if (document.hidden) {
      setStatus(panel, "paused · hidden");
      return;
    }
    if (!panel.visible) {
      setStatus(panel, "paused · offscreen");
      return;
    }
    const start = trace.start(panel.demo);
    if (start === null) {
      setStatus(panel, waitingText(panel));
      return;
    }
    const duration = result?.duration ?? Math.max(0, performance.now() - start);
    const count = result?.count;
    const countText = count === undefined ? "…" : `${count} spans`;
    setStatus(panel, motionQuery.matches
      ? `static · ${countText} · ${formatDuration(duration)}`
      : `live · ${countText} · ${formatDuration(duration)}`);
  }

  function resize(panel) {
    const rect = panel.canvas.getBoundingClientRect();
    panel.width = rect.width;
    panel.height = rect.height;
    panel.dpr = Math.min(devicePixelRatio || 1, 2);
    panel.canvas.width = Math.max(1, Math.round(rect.width * panel.dpr));
    panel.canvas.height = Math.max(1, Math.round(rect.height * panel.dpr));
    const result = render(panel, performance.now());
    updateStatus(panel, result);
  }

  function shouldAnimate() {
    return visiblePanels.size > 0 && !motionQuery.matches && !document.hidden;
  }

  function frame(now) {
    raf = null;
    if (!shouldAnimate()) return;
    if (now - lastFrame >= FRAME_MS) {
      lastFrame = now;
      for (const panel of visiblePanels) {
        const result = render(panel, now);
        updateStatus(panel, result);
      }
    }
    raf = requestAnimationFrame(frame);
  }

  function sync() {
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    trace.setEnabled(!document.hidden);
    for (const panel of panels) updateStatus(panel);
    if (shouldAnimate()) {
      raf = requestAnimationFrame(frame);
      return;
    }
    const now = performance.now();
    for (const panel of panels) {
      if (panel.visible) {
        const result = render(panel, now);
        updateStatus(panel, result);
      }
    }
  }

  function renderStaticPanels() {
    staticQueued = false;
    if (!motionQuery.matches || visiblePanels.size === 0 || document.hidden) return;
    const now = performance.now();
    for (const panel of visiblePanels) {
      const result = render(panel, now);
      updateStatus(panel, result);
    }
  }

  function scheduleStaticRender() {
    if (staticQueued || !motionQuery.matches || visiblePanels.size === 0 || document.hidden) return;
    staticQueued = true;
    queueMicrotask(renderStaticPanels);
  }

  trace.subscribe(scheduleStaticRender);

  const panelByRoot = new Map(panels.map((panel) => [panel.root, panel]));
  for (const panel of panels) {
    panel.root.querySelector("[data-flame-reset]")?.addEventListener("click", () => {
      trace.reset(panel.demo);
      // Form and oscillator can restart immediately while their section is
      // visible. Crossfilter deliberately waits for its next interaction.
      if (panel.demo !== "crossfilter" && panel.visible) trace.begin(panel.demo);
      sync();
    });
  }

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const panel = panelByRoot.get(entry.target);
        if (!panel) continue;
        panel.visible = entry.isIntersecting;
        if (panel.visible) visiblePanels.add(panel);
        else visiblePanels.delete(panel);
      }
      sync();
    }, { threshold: 0.05 });
    for (const panel of panels) observer.observe(panel.root);
  } else {
    for (const panel of panels) {
      panel.visible = true;
      visiblePanels.add(panel);
    }
  }

  if ("ResizeObserver" in window) {
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const panel = panelByRoot.get(entry.target.parentElement);
        if (panel) resize(panel);
      }
    });
    for (const panel of panels) resizeObserver.observe(panel.canvas);
  } else {
    addEventListener("resize", () => panels.forEach(resize));
  }

  document.addEventListener("visibilitychange", sync);
  if (typeof motionQuery.addEventListener === "function") {
    motionQuery.addEventListener("change", sync);
  } else if (typeof motionQuery.addListener === "function") {
    motionQuery.addListener(sync);
  }

  for (const panel of panels) resize(panel);
  sync();
}
