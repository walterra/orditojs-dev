/**
 * orditojs.dev — the oscillograph.
 *
 * A simulated analog instrument: four knobs and a waveform selector feed one
 * computed SVG path. A single phase signal advances inside batch() while the
 * section is visible; reduced motion leaves a static trace. No canvas, no
 * network, and no additional package.
 */
import { signal, computed, effect, batch, html, mount } from "@orditojs/core";

// Keep this block scoped: the widget build concatenates the page modules.
{
  const scopeMount = document.getElementById("oscillograph-demo");

  if (scopeMount) {
    const TAU = Math.PI * 2;
    const SCOPE_WIDTH = 720;
    const SCOPE_HEIGHT = 360;
    const SCOPE_MID = SCOPE_HEIGHT / 2;
    const SCOPE_AMPLITUDE = 126;
    const SCOPE_SEGMENTS = 240;

    const frequency = signal(3);
    const amplitude = signal(0.8);
    const phaseOffset = signal(0);
    const speed = signal(1);
    const waveform = signal("sine");
    const phase = signal(0);
    const running = signal(true);
    const scopeInView = signal(false);
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reducedMotion = signal(motionQuery.matches);

    function scopeWave(type, angle) {
      if (type === "square") return Math.sin(angle) >= 0 ? 1 : -1;
      if (type === "saw") {
        const cycle = ((angle / TAU) % 1 + 1) % 1;
        return cycle * 2 - 1;
      }
      if (type === "triangle") return (2 / Math.PI) * Math.asin(Math.sin(angle));
      return Math.sin(angle);
    }

    // The path is the only per-frame DOM payload. The grid, bezel and knobs
    // are static; ordito updates just the two trace path attributes.
    const wavePath = computed(() => {
      const cycles = frequency();
      const gain = amplitude();
      const offset = (phaseOffset() * Math.PI) / 180;
      const now = phase();
      const type = waveform();
      let path = "";
      for (let index = 0; index <= SCOPE_SEGMENTS; index += 1) {
        const x = (index / SCOPE_SEGMENTS) * SCOPE_WIDTH;
        const angle = (index / SCOPE_SEGMENTS) * TAU * cycles + now + offset;
        const y = SCOPE_MID - scopeWave(type, angle) * gain * SCOPE_AMPLITUDE;
        path += `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
      }
      return path;
    });

    const frequencyLabel = computed(() => `${frequency().toFixed(1)} cyc`);
    const amplitudeLabel = computed(() => `${(amplitude() * 2).toFixed(1)} Vpp`);
    const phaseLabel = computed(() => `${Math.round(phaseOffset())}°`);
    const speedLabel = computed(() => `${speed().toFixed(2).replace(/\.?0+$/, "")}×`);
    const waveformLabel = computed(() => waveform().toUpperCase());
    const scopeStatus = computed(() => {
      if (!scopeInView()) return "standby";
      if (!running()) return "hold";
      if (reducedMotion()) return "static";
      return "live";
    });
    const scopeRunLabel = computed(() => reducedMotion() ? "static" : running() ? "hold" : "run");

    function knobStyle(source, min, max) {
      return computed(() => {
        const ratio = (source() - min) / (max - min);
        return `--angle:${(-135 + ratio * 270).toFixed(2)}deg`;
      });
    }

    const frequencyStyle = knobStyle(frequency, 1, 8);
    const amplitudeStyle = knobStyle(amplitude, 0.2, 1);
    const phaseStyle = knobStyle(phaseOffset, 0, 360);
    const speedStyle = knobStyle(speed, 0.25, 2);
    const waveformPressed = (type) => computed(() => waveform() === type ? "true" : "false");
    const sinePressed = waveformPressed("sine");
    const squarePressed = waveformPressed("square");
    const sawPressed = waveformPressed("saw");
    const trianglePressed = waveformPressed("triangle");

    const scopeView = html`<div class="scope-console">
      <div class="scope-topbar">
        <span class="scope-brand">ordito <b>osc–01</b></span>
        <span class="scope-model">analog signal lab</span>
        <span class="scope-status" data-live=${scopeStatus}><i></i>${scopeStatus}</span>
      </div>
      <div class="scope-main">
        <div class="scope-display">
          <div class="scope-screen" data-active=${scopeInView}>
            <svg class="scope-svg" viewBox="0 0 720 360" preserveAspectRatio="none" role="img" aria-label="live oscilloscope waveform">
              <defs>
                <pattern id="scope-minor-grid" width="36" height="36" patternUnits="userSpaceOnUse">
                  <path d="M 36 0 L 0 0 0 36" fill="none" stroke="currentColor" stroke-width="1" opacity=".12"></path>
                </pattern>
                <pattern id="scope-major-grid" width="180" height="180" patternUnits="userSpaceOnUse">
                  <rect width="180" height="180" fill="url(#scope-minor-grid)"></rect>
                  <path d="M 180 0 L 0 0 0 180" fill="none" stroke="currentColor" stroke-width="1" opacity=".25"></path>
                </pattern>
              </defs>
              <rect width="720" height="360" fill="#07150d"></rect>
              <rect width="720" height="360" fill="url(#scope-major-grid)"></rect>
              <line x1="0" y1="180" x2="720" y2="180" stroke="currentColor" stroke-width="1" opacity=".32"></line>
              <line x1="360" y1="0" x2="360" y2="360" stroke="currentColor" stroke-width="1" opacity=".32"></line>
              <path class="scope-trace scope-trace-glow" d=${wavePath}></path>
              <path class="scope-trace" d=${wavePath}></path>
            </svg>
            <div class="scope-hud scope-hud-top"><span>CH1 · ${waveformLabel}</span><span>TRIG · AUTO</span></div>
            <div class="scope-hud scope-hud-bottom"><span>${amplitudeLabel}</span><span>SWEEP · ${frequencyLabel}</span></div>
          </div>
          <div class="scope-display-caption"><span>phosphor / p1</span><span>720 × 360 svg</span></div>
        </div>

        <div class="scope-controls">
          <div class="scope-control-head"><span class="label">control deck</span><span>ch1</span></div>
          <div class="scope-knobs">
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="frequency" aria-hidden="true"><span class="scope-knob-face" style=${frequencyStyle}></span></div>
              <label for="scope-frequency">frequency</label>
              <output for="scope-frequency">${frequencyLabel}</output>
              <input id="scope-frequency" class="scope-knob-input" type="range" min="1" max="8" step="0.1" value="3" aria-valuetext=${frequencyLabel}>
            </div>
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="amplitude" aria-hidden="true"><span class="scope-knob-face" style=${amplitudeStyle}></span></div>
              <label for="scope-amplitude">amplitude</label>
              <output for="scope-amplitude">${amplitudeLabel}</output>
              <input id="scope-amplitude" class="scope-knob-input" type="range" min="0.2" max="1" step="0.05" value="0.8" aria-valuetext=${amplitudeLabel}>
            </div>
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="phase" aria-hidden="true"><span class="scope-knob-face" style=${phaseStyle}></span></div>
              <label for="scope-phase">phase</label>
              <output for="scope-phase">${phaseLabel}</output>
              <input id="scope-phase" class="scope-knob-input" type="range" min="0" max="360" step="1" value="0" aria-valuetext=${phaseLabel}>
            </div>
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="speed" aria-hidden="true"><span class="scope-knob-face" style=${speedStyle}></span></div>
              <label for="scope-speed">speed</label>
              <output for="scope-speed">${speedLabel}</output>
              <input id="scope-speed" class="scope-knob-input" type="range" min="0.25" max="2" step="0.05" value="1" aria-valuetext=${speedLabel}>
            </div>
          </div>
          <div class="scope-wave-label label">waveform</div>
          <div class="scope-wave-buttons">
            <button type="button" data-wave="sine" aria-pressed=${sinePressed}><span>∿</span>sine</button>
            <button type="button" data-wave="square" aria-pressed=${squarePressed}><span>⌐</span>square</button>
            <button type="button" data-wave="saw" aria-pressed=${sawPressed}><span>/</span>saw</button>
            <button type="button" data-wave="triangle" aria-pressed=${trianglePressed}><span>△</span>triangle</button>
          </div>
          <div class="scope-actions">
            <button id="scope-run" class="scope-button scope-button-primary" type="button" disabled=${reducedMotion}>${scopeRunLabel}</button>
            <button id="scope-reset" class="scope-button" type="button">reset</button>
          </div>
          <p class="scope-note">one phase signal · one computed trace<br>no network · no extra package</p>
        </div>
      </div>
      <div class="scope-footer"><span>dc coupled</span><span>sweep / auto</span><span>ordito kernel · 240 segments</span></div>
    </div>`;

    mount(scopeView, scopeMount);

    const knobBindings = [
      ["frequency", frequency],
      ["amplitude", amplitude],
      ["phase", phaseOffset],
      ["speed", speed],
    ];
    const knobInputs = {};
    for (const [name, source] of knobBindings) {
      const input = scopeMount.querySelector(`#scope-${name}`);
      const knob = scopeMount.querySelector(`[data-knob="${name}"]`);
      knobInputs[name] = input;
      input.addEventListener("input", () => {
        batch(() => source.set(Number(input.value)));
      });

      // Vertical drag is the knob gesture. The native range remains in the
      // tab order for keyboard and assistive-technology users.
      let drag = null;
      knob.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        input.focus({ preventScroll: true });
        drag = {
          y: event.clientY,
          value: source.peek(),
          min: Number(input.min),
          max: Number(input.max),
          step: Number(input.step),
        };
        knob.setPointerCapture(event.pointerId);
      });
      knob.addEventListener("pointermove", (event) => {
        if (!drag) return;
        const raw = drag.value + ((drag.y - event.clientY) / 140) * (drag.max - drag.min);
        const stepped = Math.round(raw / drag.step) * drag.step;
        const next = Number(Math.min(drag.max, Math.max(drag.min, stepped)).toFixed(4));
        input.value = String(next);
        batch(() => source.set(next));
      });
      const endDrag = () => { drag = null; };
      knob.addEventListener("pointerup", endDrag);
      knob.addEventListener("pointercancel", endDrag);
      knob.addEventListener("lostpointercapture", endDrag);
    }

    for (const button of scopeMount.querySelectorAll("[data-wave]")) {
      button.addEventListener("click", () => {
        batch(() => waveform.set(button.dataset.wave));
      });
    }

    const runButton = scopeMount.querySelector("#scope-run");
    runButton.addEventListener("click", () => {
      batch(() => running.update((value) => !value));
    });

    const resetButton = scopeMount.querySelector("#scope-reset");
    resetButton.addEventListener("click", () => {
      batch(() => {
        frequency.set(3);
        amplitude.set(0.8);
        phaseOffset.set(0);
        speed.set(1);
        waveform.set("sine");
        phase.set(0);
        running.set(true);
      });
      knobInputs.frequency.value = "3";
      knobInputs.amplitude.value = "0.8";
      knobInputs.phase.value = "0";
      knobInputs.speed.value = "1";
    });

    // Start and stop the frame loop with visibility, run state and motion
    // preference. The effect only tracks those three signals, never phase.
    let scopeRaf = null;
    let scopeLastTime = null;

    function scopeFrame(now) {
      scopeRaf = null;
      if (!running.peek() || !scopeInView.peek() || reducedMotion.peek()) return;
      if (scopeLastTime !== null) {
        const dt = Math.min((now - scopeLastTime) / 1000, 0.05);
        batch(() => phase.update((value) => (value + dt * speed.peek() * 1.8) % TAU));
      }
      scopeLastTime = now;
      scopeRaf = requestAnimationFrame(scopeFrame);
    }

    function syncScopeAnimation() {
      if (scopeRaf !== null) cancelAnimationFrame(scopeRaf);
      scopeRaf = null;
      scopeLastTime = null;
      if (running.peek() && scopeInView.peek() && !reducedMotion.peek()) {
        scopeRaf = requestAnimationFrame(scopeFrame);
      }
    }

    effect(() => {
      running();
      scopeInView();
      reducedMotion();
      syncScopeAnimation();
    });

    const scopeSection = document.getElementById("oscillograph");
    if (scopeSection && "IntersectionObserver" in window) {
      const observer = new IntersectionObserver((entries) => {
        scopeInView.set(entries.some((entry) => entry.isIntersecting));
      }, { threshold: 0.08 });
      observer.observe(scopeSection);
    } else {
      scopeInView.set(true);
    }

    if (typeof motionQuery.addEventListener === "function") {
      motionQuery.addEventListener("change", (event) => reducedMotion.set(event.matches));
    } else if (typeof motionQuery.addListener === "function") {
      motionQuery.addListener((event) => reducedMotion.set(event.matches));
    }
  }
}
