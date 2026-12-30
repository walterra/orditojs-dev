/**
 * orditojs.dev — the oscillograph.
 *
 * A simulated analog instrument with three independently controlled channels,
 * a time/spectrum display, and four knobs. A single phase signal advances the
 * time traces inside batch() while the section is visible. The spectrum is a
 * deterministic harmonic calculation, so it stays stable and inexpensive.
 * No canvas, no network, and no additional package.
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
    const channelNames = ["ch1", "ch2", "ch3"];
    const channelDefaults = {
      ch1: { frequency: 3, amplitude: 0.8, phase: 0, waveform: "sine" },
      ch2: { frequency: 1.5, amplitude: 0.55, phase: 90, waveform: "square" },
      ch3: { frequency: 4.5, amplitude: 0.35, phase: 180, waveform: "triangle" },
    };
    const channels = Object.fromEntries(channelNames.map((name) => {
      const defaults = channelDefaults[name];
      return [name, {
        frequency: signal(defaults.frequency),
        amplitude: signal(defaults.amplitude),
        phase: signal(defaults.phase),
        waveform: signal(defaults.waveform),
      }];
    }));

    const selectedChannel = signal("ch1");
    const speed = signal(1);
    const phase = signal(0);
    const displayMode = signal("time");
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

    function makeWavePath(channel) {
      const cycles = channel.frequency();
      const gain = channel.amplitude();
      const offset = (channel.phase() * Math.PI) / 180;
      const now = phase();
      const type = channel.waveform();
      let path = "";
      for (let index = 0; index <= SCOPE_SEGMENTS; index += 1) {
        const x = (index / SCOPE_SEGMENTS) * SCOPE_WIDTH;
        const angle = (index / SCOPE_SEGMENTS) * TAU * cycles + now + offset;
        const y = SCOPE_MID - scopeWave(type, angle) * gain * SCOPE_AMPLITUDE;
        path += `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
      }
      return path;
    }

    // Each channel owns its path. Only the visible time traces depend on the
    // animated phase; spectrum mode stops that phase loop altogether.
    const wavePaths = Object.fromEntries(channelNames.map((name) => [
      name,
      computed(() => makeWavePath(channels[name])),
    ]));

    function makeSpectrumPath() {
      // Read each signal once per computed evaluation, not once per sample.
      const definitions = channelNames.map((name) => {
        const channel = channels[name];
        return {
          frequency: channel.frequency(),
          amplitude: channel.amplitude(),
          waveform: channel.waveform(),
        };
      });
      let path = "";
      let peakEnergy = -Infinity;
      let peakIndex = 0;
      for (let index = 0; index <= SCOPE_SEGMENTS; index += 1) {
        const x = (index / SCOPE_SEGMENTS) * SCOPE_WIDTH;
        const position = index / SCOPE_SEGMENTS;
        let energy = 0.018 + 0.012 * (0.5 + 0.5 * Math.sin(index * 12.9898));
        for (const definition of definitions) {
          const fundamental = definition.frequency / 12;
          const oddOnly = definition.waveform === "square" || definition.waveform === "triangle";
          for (let harmonic = 1; harmonic <= 12; harmonic += 1) {
            const center = fundamental * harmonic;
            if (center > 1.04 || (oddOnly && harmonic % 2 === 0)) continue;
            const falloff = definition.waveform === "triangle" ? harmonic * harmonic : harmonic;
            const width = 0.004 + harmonic * 0.0012;
            const distance = (position - center) / width;
            energy += (definition.amplitude * 0.8 * Math.exp(-distance * distance)) / falloff;
          }
        }
        if (energy > peakEnergy) {
          peakEnergy = energy;
          peakIndex = index;
        }
        const y = 318 - Math.min(1, energy) * 270;
        path += `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
      }
      return {
        path,
        x: (peakIndex / SCOPE_SEGMENTS) * SCOPE_WIDTH,
        y: 318 - Math.min(1, peakEnergy) * 270,
      };
    }

    const spectrum = computed(makeSpectrumPath);
    const spectrumPath = computed(() => spectrum().path);
    const spectrumMarkerX = computed(() => spectrum().x);
    const spectrumMarkerY = computed(() => spectrum().y);
    const spectrumMarkerTransform = computed(() => {
      const marker = spectrum();
      return `translate(${marker.x.toFixed(1)} ${marker.y.toFixed(1)})`;
    });
    const spectrumMarkerTextY = computed(() => Math.max(18, spectrum().y - 14));
    const scopeTriggerLabel = computed(() => displayMode() === "spectrum" ? "MKR · PEAK" : "TRIG · AUTO");
    const activeChannel = computed(() => channels[selectedChannel()]);
    const channelPrefix = computed(() => selectedChannel().toUpperCase());
    const frequencyValue = computed(() => activeChannel().frequency());
    const amplitudeValue = computed(() => activeChannel().amplitude());
    const phaseValue = computed(() => activeChannel().phase());
    const waveformValue = computed(() => activeChannel().waveform());

    const frequencyLabel = computed(() => `${frequencyValue().toFixed(1)} cyc`);
    const amplitudeLabel = computed(() => `${(amplitudeValue() * 2).toFixed(1)} Vpp`);
    const phaseLabel = computed(() => `${Math.round(phaseValue())}°`);
    const speedLabel = computed(() => `${speed().toFixed(2).replace(/\.?0+$/, "")}×`);
    const waveformLabel = computed(() => waveformValue().toUpperCase());
    const rmsLabel = computed(() => {
      const type = waveformValue();
      const factor = type === "sine" ? Math.SQRT1_2 : type === "square" ? 1 : Math.sqrt(1 / 3);
      return `${(amplitudeValue() * factor).toFixed(2)} Vrms`;
    });
    const peakLabel = computed(() => `±${amplitudeValue().toFixed(2)} V`);
    const scopeStatus = computed(() => {
      if (!scopeInView()) return "standby";
      if (reducedMotion()) return "static";
      if (!running()) return "hold";
      return "live";
    });
    const scopeRunLabel = computed(() => reducedMotion() ? "static" : "run");
    const runPressed = computed(() => (running() && !reducedMotion()) ? "true" : "false");
    const timePressed = computed(() => displayMode() === "time" ? "true" : "false");
    const spectrumPressed = computed(() => displayMode() === "spectrum" ? "true" : "false");

    function knobStyle(source, min, max) {
      return computed(() => {
        const ratio = (source() - min) / (max - min);
        return `--angle:${(-135 + ratio * 270).toFixed(2)}deg`;
      });
    }

    const frequencyStyle = knobStyle(frequencyValue, 1, 8);
    const amplitudeStyle = knobStyle(amplitudeValue, 0.2, 1);
    const phaseStyle = knobStyle(phaseValue, 0, 360);
    const speedStyle = knobStyle(speed, 0.25, 2);
    const waveformPressed = (type) => computed(() => waveformValue() === type ? "true" : "false");
    const sinePressed = waveformPressed("sine");
    const squarePressed = waveformPressed("square");
    const sawPressed = waveformPressed("saw");
    const trianglePressed = waveformPressed("triangle");
    const channelPressed = (name) => computed(() => selectedChannel() === name ? "true" : "false");
    const ch1Pressed = channelPressed("ch1");
    const ch2Pressed = channelPressed("ch2");
    const ch3Pressed = channelPressed("ch3");

    const scopeView = html`<div class="scope-console">
      <div class="scope-topbar">
        <span class="scope-brand">ordito <b>osc–01</b></span>
        <span class="scope-model">analog signal lab</span>
        <span class="scope-status" data-live=${scopeStatus}><i></i>${scopeStatus}</span>
      </div>
      <div class="scope-main">
        <div class="scope-display">
          <div class="scope-screen" data-active=${scopeInView} data-mode=${displayMode} data-channel=${selectedChannel}>
            <svg class="scope-svg" viewBox="0 0 720 360" preserveAspectRatio="none" role="img" aria-label="multi-channel oscilloscope display">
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
              <g class="scope-time-layer">
                <path class="scope-trace scope-trace-glow scope-trace-ch1" d=${wavePaths.ch1}></path>
                <path class="scope-trace scope-trace-ch1" d=${wavePaths.ch1}></path>
                <path class="scope-trace scope-trace-glow scope-trace-ch2" d=${wavePaths.ch2}></path>
                <path class="scope-trace scope-trace-ch2" d=${wavePaths.ch2}></path>
                <path class="scope-trace scope-trace-glow scope-trace-ch3" d=${wavePaths.ch3}></path>
                <path class="scope-trace scope-trace-ch3" d=${wavePaths.ch3}></path>
              </g>
              <g class="scope-spectrum-layer">
                <path class="scope-trace scope-trace-glow scope-trace-spectrum" d=${spectrumPath}></path>
                <path class="scope-trace scope-trace-spectrum" d=${spectrumPath}></path>
                <line class="scope-marker-line" x1=${spectrumMarkerX} y1=${spectrumMarkerY} x2=${spectrumMarkerX} y2="318"></line>
                <g class="scope-spectrum-marker" transform=${spectrumMarkerTransform}><path d="M0 -7 L5 0 L0 7 L-5 0 Z"></path></g>
                <text class="scope-marker-text" x=${spectrumMarkerX} y=${spectrumMarkerTextY}>MKR</text>
              </g>
            </svg>
            <div class="scope-hud scope-hud-top"><span>${channelPrefix} · ${waveformLabel}</span><span>${scopeTriggerLabel}</span></div>
            <div class="scope-hud scope-hud-bottom"><span>${amplitudeLabel}</span><span>SWEEP · ${frequencyLabel}</span></div>
          </div>
          <div class="scope-display-caption">
            <div class="scope-channel-selector" aria-label="channel select">
              <button type="button" data-channel="ch1" aria-pressed=${ch1Pressed}><i></i>CH1</button>
              <button type="button" data-channel="ch2" aria-pressed=${ch2Pressed}><i></i>CH2</button>
              <button type="button" data-channel="ch3" aria-pressed=${ch3Pressed}><i></i>CH3</button>
            </div>
            <div class="scope-mode-buttons" aria-label="display mode">
              <button type="button" data-mode="time" aria-pressed=${timePressed}>time</button>
              <button type="button" data-mode="spectrum" aria-pressed=${spectrumPressed}>spectrum</button>
            </div>
            <span class="scope-caption-meta">p1 · 720×360</span>
          </div>
        </div>

        <div class="scope-controls">
          <div class="scope-control-head"><span class="label">control deck</span><span>${channelPrefix}</span></div>
          <div class="scope-knobs">
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="frequency" aria-hidden="true"><span class="scope-knob-face" style=${frequencyStyle}></span></div>
              <label for="scope-frequency">${channelPrefix} frequency</label>
              <output for="scope-frequency">${frequencyLabel}</output>
              <input id="scope-frequency" class="scope-knob-input" type="range" min="1" max="8" step="0.1" value="3" aria-valuetext=${frequencyLabel}>
            </div>
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="amplitude" aria-hidden="true"><span class="scope-knob-face" style=${amplitudeStyle}></span></div>
              <label for="scope-amplitude">${channelPrefix} amplitude</label>
              <output for="scope-amplitude">${amplitudeLabel}</output>
              <input id="scope-amplitude" class="scope-knob-input" type="range" min="0.2" max="1" step="0.05" value="0.8" aria-valuetext=${amplitudeLabel}>
            </div>
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="phase" aria-hidden="true"><span class="scope-knob-face" style=${phaseStyle}></span></div>
              <label for="scope-phase">${channelPrefix} phase</label>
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
          <div class="scope-wave-label label">waveform · ${channelPrefix}</div>
          <div class="scope-wave-buttons">
            <button type="button" data-wave="sine" aria-pressed=${sinePressed}><span>∿</span>sine</button>
            <button type="button" data-wave="square" aria-pressed=${squarePressed}><span>⌐</span>square</button>
            <button type="button" data-wave="saw" aria-pressed=${sawPressed}><span>/</span>saw</button>
            <button type="button" data-wave="triangle" aria-pressed=${trianglePressed}><span>△</span>triangle</button>
          </div>
          <div class="scope-measurements"><span>rms <b>${rmsLabel}</b></span><span>peak <b>${peakLabel}</b></span></div>
          <div class="scope-actions">
            <button id="scope-run" class="scope-button scope-button-primary" type="button" aria-pressed=${runPressed} disabled=${reducedMotion}>${scopeRunLabel}</button>
            <button id="scope-reset" class="scope-button" type="button">reset</button>
          </div>
          <p class="scope-note">three channels · one phase signal<br>time + spectrum · no network</p>
        </div>
      </div>
      <div class="scope-footer"><span>dc coupled</span><span>sweep / auto</span><span>ordito kernel · 3 channels</span></div>
    </div>`;

    mount(scopeView, scopeMount);

    const knobInputs = {};
    function knobSource(name) {
      return name === "speed" ? speed : channels[selectedChannel.peek()][name];
    }
    function syncKnobInputs(channel) {
      knobInputs.frequency.value = String(channel.frequency.peek());
      knobInputs.amplitude.value = String(channel.amplitude.peek());
      knobInputs.phase.value = String(channel.phase.peek());
    }

    for (const name of ["frequency", "amplitude", "phase", "speed"]) {
      const input = scopeMount.querySelector(`#scope-${name}`);
      const knob = scopeMount.querySelector(`[data-knob="${name}"]`);
      knobInputs[name] = input;
      input.addEventListener("input", () => {
        batch(() => knobSource(name).set(Number(input.value)));
      });

      // Vertical drag is the knob gesture. The native range remains in the
      // tab order for keyboard and assistive-technology users.
      let drag = null;
      knob.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        input.focus({ preventScroll: true });
        const source = knobSource(name);
        drag = {
          source,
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
        const activeDrag = drag;
        const raw = activeDrag.value + ((activeDrag.y - event.clientY) / 140) * (activeDrag.max - activeDrag.min);
        const stepped = Math.round(raw / activeDrag.step) * activeDrag.step;
        const next = Number(Math.min(activeDrag.max, Math.max(activeDrag.min, stepped)).toFixed(4));
        input.value = String(next);
        batch(() => activeDrag.source.set(next));
      });
      const endDrag = () => { drag = null; };
      knob.addEventListener("pointerup", endDrag);
      knob.addEventListener("pointercancel", endDrag);
      knob.addEventListener("lostpointercapture", endDrag);
    }
    syncKnobInputs(channels.ch1);

    for (const button of scopeMount.querySelectorAll("button[data-channel]")) {
      button.addEventListener("click", () => {
        const next = button.dataset.channel;
        batch(() => selectedChannel.set(next));
        syncKnobInputs(channels[next]);
      });
    }
    for (const button of scopeMount.querySelectorAll("[data-wave]")) {
      button.addEventListener("click", () => {
        batch(() => channels[selectedChannel.peek()].waveform.set(button.dataset.wave));
      });
    }
    for (const button of scopeMount.querySelectorAll("button[data-mode]")) {
      button.addEventListener("click", () => {
        batch(() => displayMode.set(button.dataset.mode));
      });
    }

    const runButton = scopeMount.querySelector("#scope-run");
    runButton.addEventListener("click", () => {
      batch(() => running.update((value) => !value));
    });

    const resetButton = scopeMount.querySelector("#scope-reset");
    resetButton.addEventListener("click", () => {
      batch(() => {
        for (const name of channelNames) {
          const channel = channels[name];
          const defaults = channelDefaults[name];
          channel.frequency.set(defaults.frequency);
          channel.amplitude.set(defaults.amplitude);
          channel.phase.set(defaults.phase);
          channel.waveform.set(defaults.waveform);
        }
        speed.set(1);
        phase.set(0);
        displayMode.set("time");
        selectedChannel.set("ch1");
        running.set(true);
      });
      syncKnobInputs(channels.ch1);
      knobInputs.speed.value = "1";
    });

    // Start and stop the frame loop with visibility, run state, motion
    // preference, and display mode. The effect never tracks phase itself.
    let scopeRaf = null;
    let scopeLastTime = null;

    function scopeFrame(now) {
      scopeRaf = null;
      if (!running.peek() || !scopeInView.peek() || reducedMotion.peek() || displayMode.peek() !== "time") return;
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
      if (running.peek() && scopeInView.peek() && !reducedMotion.peek() && displayMode.peek() === "time") {
        scopeRaf = requestAnimationFrame(scopeFrame);
      }
    }

    effect(() => {
      running();
      scopeInView();
      reducedMotion();
      displayMode();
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
