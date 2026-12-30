/**
 * orditojs.dev — the oscillograph.
 *
 * A simulated benchtop digital-phosphor instrument. Three channels each own a
 * stack of harmonic layers; the selected layer can be retuned independently.
 * A single phase signal advances the time and math traces inside batch() while
 * the section is visible. The deterministic spectrum stays visible alongside
 * them, and a single-sweep mode holds after one cycle. Numeric samples are
 * painted to canvas with a cached spectrum; no network or additional package.
 */
import { signal, computed, effect, batch, html, mount, trace } from "./ordito-trace.js";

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
    const SPECTRUM_SEGMENTS = 180;
    const SCOPE_FRAME_MS = 1000 / 30;
    const WAVE_TABLE_SIZE = 4096;
    const INV_TAU = 1 / TAU;
    const sineTable = new Float32Array(WAVE_TABLE_SIZE + 1);
    const triangleTable = new Float32Array(WAVE_TABLE_SIZE + 1);
    for (let index = 0; index <= WAVE_TABLE_SIZE; index += 1) {
      const angle = (index / WAVE_TABLE_SIZE) * TAU;
      sineTable[index] = Math.sin(angle);
      triangleTable[index] = (2 / Math.PI) * Math.asin(Math.sin(angle));
    }
    const spectrumNoise = new Float32Array(SPECTRUM_SEGMENTS + 1);
    for (let index = 0; index <= SPECTRUM_SEGMENTS; index += 1) {
      spectrumNoise[index] = Math.sin(index * 12.9898);
    }
    const channelNames = ["ch1", "ch2", "ch3"];
    const channelDefaults = {
      ch1: {
        frequency: 2, amplitude: 0.72, phase: 0, weave: 0.72,
        layers: [
          { ratio: 1, amplitude: 0.72, phase: 0, waveform: "sine", enabled: true },
          { ratio: 2, amplitude: 0.38, phase: 90, waveform: "sine", enabled: true },
          { ratio: 3, amplitude: 0.22, phase: 180, waveform: "triangle", enabled: true },
          { ratio: 5, amplitude: 0.12, phase: 270, waveform: "sine", enabled: true },
        ],
      },
      ch2: {
        frequency: 1.25, amplitude: 0.52, phase: 90, weave: 0.58,
        layers: [
          { ratio: 1, amplitude: 0.62, phase: 0, waveform: "square", enabled: true },
          { ratio: 3, amplitude: 0.28, phase: 45, waveform: "triangle", enabled: true },
          { ratio: 5, amplitude: 0.16, phase: 135, waveform: "sine", enabled: true },
          { ratio: 7, amplitude: 0.08, phase: 225, waveform: "sine", enabled: true },
        ],
      },
      ch3: {
        frequency: 4, amplitude: 0.34, phase: 180, weave: 0.82,
        layers: [
          { ratio: 1, amplitude: 0.58, phase: 0, waveform: "triangle", enabled: true },
          { ratio: 2, amplitude: 0.32, phase: 60, waveform: "saw", enabled: true },
          { ratio: 4, amplitude: 0.18, phase: 120, waveform: "sine", enabled: true },
          { ratio: 6, amplitude: 0.1, phase: 240, waveform: "square", enabled: true },
        ],
      },
    };

    const channels = Object.fromEntries(channelNames.map((name) => {
      const defaults = channelDefaults[name];
      return [name, {
        frequency: signal(defaults.frequency),
        amplitude: signal(defaults.amplitude),
        phase: signal(defaults.phase),
        weave: signal(defaults.weave),
        layers: defaults.layers.map((layer) => ({
          ratio: signal(layer.ratio),
          amplitude: signal(layer.amplitude),
          phase: signal(layer.phase),
          waveform: signal(layer.waveform),
          enabled: signal(layer.enabled),
        })),
      }];
    }));

    const selectedChannel = signal("ch1");
    const selectedLayers = Object.fromEntries(channelNames.map((name) => [name, signal(0)]));
    const speed = signal(1);
    const phase = signal(0);
    const running = signal(true);
    const sweepMode = signal("auto");
    const mathGain = signal(0.55);
    const scopeInView = signal(false);
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reducedMotion = signal(motionQuery.matches);

    function tableWave(table, angle) {
      const cycle = angle * INV_TAU;
      const index = (cycle - Math.floor(cycle)) * WAVE_TABLE_SIZE;
      const i = Math.min(WAVE_TABLE_SIZE - 1, index | 0);
      const fraction = index - i;
      return table[i] + (table[i + 1] - table[i]) * fraction;
    }

    function fastSin(angle) {
      return tableWave(sineTable, angle);
    }

    function scopeWave(type, angle) {
      if (type === "square") return fastSin(angle) >= 0 ? 1 : -1;
      if (type === "saw") {
        const cycle = ((angle * INV_TAU) % 1 + 1) % 1;
        return cycle * 2 - 1;
      }
      if (type === "triangle") return tableWave(triangleTable, angle);
      return fastSin(angle);
    }

    function readLayer(layer) {
      return {
        ratio: layer.ratio(),
        amplitude: layer.amplitude(),
        phase: layer.phase(),
        waveform: layer.waveform(),
        enabled: layer.enabled(),
      };
    }

    function readChannel(channel) {
      const layers = channel.layers.map(readLayer);
      const definition = {
        frequency: channel.frequency(),
        amplitude: channel.amplitude(),
        phase: channel.phase(),
        weave: channel.weave(),
        layers,
      };
      // These values are constant for a computed evaluation. Prepare them once
      // instead of recalculating them for every sample and harmonic layer.
      definition.phaseRad = (definition.phase * Math.PI) / 180;
      let totalAmplitude = 0;
      layers.forEach((layer, index) => {
        layer.phaseRad = (layer.phase * Math.PI) / 180;
        layer.direction = index % 2 === 0 ? 1 : -1;
        layer.weavePhase = definition.weave * layer.direction * (0.18 + index * 0.08);
        if (layer.enabled) totalAmplitude += layer.amplitude;
      });
      definition.normalizer = Math.max(1, totalAmplitude);
      return definition;
    }

    // A layer is a harmonic component of one channel. Weave adds alternating
    // phase and gain modulation, so the stack interweaves instead of merely
    // drawing four unrelated sine waves.
    function sampleChannel(definition, positionAngle, now) {
      let value = 0;
      const baseAngle = positionAngle + definition.phaseRad;
      const layers = definition.layers;
      for (let index = 0; index < layers.length; index += 1) {
        const layer = layers[index];
        if (!layer.enabled) continue;
        const direction = layer.direction;
        const modulation = definition.weave * 0.12 * fastSin(positionAngle * (index + 1) * 0.5 + now * direction);
        const layerAngle = baseAngle * layer.ratio + now * layer.ratio + layer.phaseRad + layer.weavePhase + modulation;
        const weaveGain = 1 + definition.weave * 0.16 * fastSin(positionAngle * (index + 1) + now * direction);
        value += scopeWave(layer.waveform, layerAngle) * layer.amplitude * weaveGain;
      }
      return value / definition.normalizer;
    }

    function makeWaveData(channel) {
      const definition = readChannel(channel);
      const now = phase();
      const values = new Float32Array(SCOPE_SEGMENTS + 1);
      let sumSquares = 0;
      let peak = 0;
      for (let index = 0; index <= SCOPE_SEGMENTS; index += 1) {
        const position = index / SCOPE_SEGMENTS;
        const positionAngle = position * TAU * definition.frequency;
        const value = sampleChannel(definition, positionAngle, now);
        values[index] = value;
        sumSquares += value * value;
        peak = Math.max(peak, Math.abs(value));
      }
      const samples = SCOPE_SEGMENTS + 1;
      return {
        values,
        amplitude: definition.amplitude,
        rms: Math.sqrt(sumSquares / samples) * definition.amplitude,
        peak: peak * definition.amplitude,
      };
    }

    const waveData = Object.fromEntries(channelNames.map((name) => [
      name,
      computed(() => trace.run(`oscillator · ${name} harmonic sampling`, "computed", "oscillator", () => makeWaveData(channels[name])),
        `oscillator · ${name} samples`),
    ]));
    const mathData = computed(() => {
      // Reuse the channel samples instead of evaluating every harmonic twice.
      const channelValues = channelNames.map((name) => waveData[name]().values);
      const gain = mathGain();
      const values = new Float32Array(SCOPE_SEGMENTS + 1);
      let sumSquares = 0;
      let peak = 0;
      for (let index = 0; index <= SCOPE_SEGMENTS; index += 1) {
        let value = 0;
        for (const samples of channelValues) value += samples[index];
        value *= gain;
        values[index] = value;
        sumSquares += value * value;
        peak = Math.max(peak, Math.abs(value));
      }
      const samples = SCOPE_SEGMENTS + 1;
      return { values, rms: Math.sqrt(sumSquares / samples), peak };
    }, "oscillator · math samples");

    function makeSpectrumData() {
      // Read each signal once per computed evaluation, not once per sample.
      const definitions = channelNames.map((name) => readChannel(channels[name]));
      const points = new Float32Array((SPECTRUM_SEGMENTS + 1) * 2);
      let peakEnergy = -Infinity;
      let peakIndex = 0;
      for (let index = 0; index <= SPECTRUM_SEGMENTS; index += 1) {
        const x = (index / SPECTRUM_SEGMENTS) * SCOPE_WIDTH;
        const position = index / SPECTRUM_SEGMENTS;
        let energy = 0.018 + 0.012 * (0.5 + 0.5 * spectrumNoise[index]);
        for (const definition of definitions) {
          const fundamental = definition.frequency / 12;
          for (let layerIndex = 0; layerIndex < definition.layers.length; layerIndex += 1) {
            const layer = definition.layers[layerIndex];
            if (!layer.enabled) continue;
            const center = fundamental * layer.ratio;
            if (center > 1.04) continue;
            const width = 0.004 + layer.ratio * 0.0012;
            const distance = (position - center) / width;
            const falloff = layer.waveform === "triangle" ? layer.ratio * layer.ratio : layer.ratio;
            const sideband = definition.weave * 0.018 * (layerIndex + 1);
            const strength = (definition.amplitude * layer.amplitude * 0.8) / falloff;
            energy += strength * Math.exp(-distance * distance);
            // Deterministic intermodulation sidebands make the weave visible
            // in spectrum mode without adding random noise or animation.
            for (let directionIndex = 0; directionIndex < 2; directionIndex += 1) {
              const direction = directionIndex === 0 ? -1 : 1;
              const sideDistance = (position - center - direction * sideband) / (width * 1.4);
              energy += strength * 0.22 * Math.exp(-sideDistance * sideDistance);
            }
          }
        }
        if (energy > peakEnergy) {
          peakEnergy = energy;
          peakIndex = index;
        }
        points[index * 2] = x;
        points[index * 2 + 1] = 318 - Math.min(1, energy) * 270;
      }
      return {
        points,
        x: (peakIndex / SPECTRUM_SEGMENTS) * SCOPE_WIDTH,
        y: 318 - Math.min(1, peakEnergy) * 270,
      };
    }

    const spectrum = computed(() =>
      trace.run("oscillator · spectrum bins", "computed", "oscillator", makeSpectrumData), "oscillator · spectrum");
    const scopeTriggerLabel = computed(() => sweepMode() === "single" ? "TRIG · SINGLE" : "TRIG · AUTO");
    const sweepModeLabel = computed(() => sweepMode() === "single" ? "single" : "auto");
    const sweepModePressed = computed(() => sweepMode() === "single" ? "true" : "false");
    const activeChannel = computed(() => channels[selectedChannel()]);
    const activeLayer = computed(() => activeChannel().layers[selectedLayers[selectedChannel()]()]);
    const channelPrefix = computed(() => selectedChannel().toUpperCase());
    const layerPrefix = computed(() => `L${selectedLayers[selectedChannel()]() + 1}`);
    const frequencyValue = computed(() => activeChannel().frequency());
    const amplitudeValue = computed(() => activeChannel().amplitude());
    const phaseValue = computed(() => activeChannel().phase());
    const weaveValue = computed(() => activeChannel().weave());
    const layerRatioValue = computed(() => activeLayer().ratio());
    const layerAmplitudeValue = computed(() => activeLayer().amplitude());
    const layerPhaseValue = computed(() => activeLayer().phase());
    const layerWaveformValue = computed(() => activeLayer().waveform());
    const layerEnabledValue = computed(() => activeLayer().enabled());

    const frequencyLabel = computed(() => `${frequencyValue().toFixed(2)} cyc`);
    const amplitudeLabel = computed(() => `${(amplitudeValue() * 2).toFixed(2)} Vpp`);
    const phaseLabel = computed(() => `${Math.round(phaseValue())}°`);
    const weaveLabel = computed(() => `${Math.round(weaveValue() * 100)}%`);
    const speedLabel = computed(() => `${speed().toFixed(2).replace(/\.?0+$/, "")}×`);
    const mathGainLabel = computed(() => `${Math.round(mathGain() * 100)}%`);
    const layerRatioLabel = computed(() => `${layerRatioValue().toFixed(1)}×`);
    const layerAmplitudeLabel = computed(() => `${Math.round(layerAmplitudeValue() * 100)}%`);
    const layerPhaseLabel = computed(() => `${Math.round(layerPhaseValue())}°`);
    const rmsLabel = computed(() => {
      const data = waveData[selectedChannel()]();
      return `${data.rms.toFixed(3)} Vrms`;
    });
    const peakLabel = computed(() => `±${waveData[selectedChannel()]().peak.toFixed(3)} V`);
    const mathRmsLabel = computed(() => `${mathData().rms.toFixed(3)} Vrms`);
    const scopeStatus = computed(() => {
      if (!scopeInView()) return "standby";
      if (reducedMotion()) return "static";
      if (!running()) return "hold";
      return "live";
    });
    const scopeRunLabel = computed(() => reducedMotion() ? "static" : "run");
    const runPressed = computed(() => (running() && !reducedMotion()) ? "true" : "false");
    const layerEnabledPressed = computed(() => layerEnabledValue() ? "true" : "false");
    const layerEnabledLabel = computed(() => layerEnabledValue() ? "on" : "off");
    const addLayerDisabled = computed(() => activeChannel().layers.every((layer) => layer.enabled()));
    const removeLayerDisabled = computed(() => activeChannel().layers.filter((layer) => layer.enabled()).length <= 1);

    function knobStyle(source, min, max) {
      return computed(() => {
        const ratio = (source() - min) / (max - min);
        return `--angle:${(-135 + ratio * 270).toFixed(2)}deg`;
      });
    }

    const frequencyStyle = knobStyle(frequencyValue, 0.5, 8);
    const amplitudeStyle = knobStyle(amplitudeValue, 0.1, 1);
    const phaseStyle = knobStyle(phaseValue, 0, 360);
    const weaveStyle = knobStyle(weaveValue, 0, 1);
    const speedStyle = knobStyle(speed, 0.25, 2);
    const mathGainStyle = knobStyle(mathGain, 0, 1);
    const layerRatioStyle = knobStyle(layerRatioValue, 1, 12);
    const layerAmplitudeStyle = knobStyle(layerAmplitudeValue, 0, 1);
    const layerPhaseStyle = knobStyle(layerPhaseValue, 0, 360);
    const waveformPressed = (type) => computed(() => layerWaveformValue() === type ? "true" : "false");
    const sinePressed = waveformPressed("sine");
    const squarePressed = waveformPressed("square");
    const sawPressed = waveformPressed("saw");
    const trianglePressed = waveformPressed("triangle");
    const channelPressed = (name) => computed(() => selectedChannel() === name ? "true" : "false");
    const ch1Pressed = channelPressed("ch1");
    const ch2Pressed = channelPressed("ch2");
    const ch3Pressed = channelPressed("ch3");
    const layerPressed = (index) => computed(() => selectedLayers[selectedChannel()]() === index ? "true" : "false");
    const layerEnabled = (index) => computed(() => activeChannel().layers[index].enabled() ? "true" : "false");
    const l1Pressed = layerPressed(0);
    const l2Pressed = layerPressed(1);
    const l3Pressed = layerPressed(2);
    const l4Pressed = layerPressed(3);
    const l1Enabled = layerEnabled(0);
    const l2Enabled = layerEnabled(1);
    const l3Enabled = layerEnabled(2);
    const l4Enabled = layerEnabled(3);

    const scopeView = html`<div class="scope-console">
      <div class="scope-handle" aria-hidden="true"><span></span></div>
      <i class="scope-screw scope-screw-tl" aria-hidden="true"></i><i class="scope-screw scope-screw-tr" aria-hidden="true"></i>
      <div class="scope-topbar">
        <span class="scope-brand">ordito <b>DSO–04</b></span>
        <span class="scope-model">digital phosphor oscilloscope · 4 ch</span>
        <span class="scope-status" data-live=${scopeStatus}><i></i>${scopeStatus}</span>
      </div>
      <div class="scope-main">
        <div class="scope-display-bay">
          <div class="scope-screen-bezel">
            <i class="scope-bezel-screw scope-bezel-screw-tl" aria-hidden="true"></i><i class="scope-bezel-screw scope-bezel-screw-tr" aria-hidden="true"></i>
            <div class="scope-screen" data-active=${scopeInView} data-channel=${selectedChannel}>
              <canvas class="scope-canvas" width="720" height="360" role="img" aria-label="layered complex-wave oscilloscope display"></canvas>
              <div class="scope-hud scope-hud-top"><span>${channelPrefix} · COMPLEX · ${layerPrefix}</span><span>${scopeTriggerLabel}</span></div>
              <div class="scope-hud scope-hud-bottom"><span>${amplitudeLabel}</span><span>SWEEP · ${frequencyLabel}</span></div>
              <div class="scope-spectrum-label">spectrum · log</div>
            </div>
            <div class="scope-bezel-label"><span>ORDITO / DSO–04</span><span>1 GS/s · 4 CH · 500 MHz</span></div>
          </div>
          <div class="scope-display-caption">
            <div class="scope-channel-selector" aria-label="channel select">
              <button type="button" data-channel="ch1" aria-pressed=${ch1Pressed}><i></i>CH1</button>
              <button type="button" data-channel="ch2" aria-pressed=${ch2Pressed}><i></i>CH2</button>
              <button type="button" data-channel="ch3" aria-pressed=${ch3Pressed}><i></i>CH3</button>
            </div>
            <div class="scope-readout-legend" aria-label="simultaneous readouts"><span>time + math</span><span>spectrum</span></div>
            <span class="scope-caption-meta">p1 · 720×360</span>
          </div>
          <div class="scope-horizontal-deck">
            <div class="scope-deck-label label"><span>horizontal / trigger</span><span>${sweepModeLabel} · dc</span></div>
            <div class="scope-horizontal-knobs">
              <div class="scope-knob-unit">
                <div class="scope-knob" data-knob="speed" aria-hidden="true"><span class="scope-knob-face" style=${speedStyle}></span></div>
                <label for="scope-speed">sweep</label><output for="scope-speed">${speedLabel}</output>
                <input id="scope-speed" class="scope-knob-input" type="range" min="0.25" max="2" step="0.05" value="1" aria-valuetext=${speedLabel}>
              </div>
              <div class="scope-knob-unit">
                <div class="scope-knob" data-knob="mathGain" aria-hidden="true"><span class="scope-knob-face" style=${mathGainStyle}></span></div>
                <label for="scope-math-gain">math gain</label><output for="scope-math-gain">${mathGainLabel}</output>
                <input id="scope-math-gain" class="scope-knob-input" type="range" min="0" max="1" step="0.01" value="0.55" aria-valuetext=${mathGainLabel}>
              </div>
              <div class="scope-knob-unit">
                <div class="scope-knob" data-knob="weave" aria-hidden="true"><span class="scope-knob-face" style=${weaveStyle}></span></div>
                <label for="scope-weave">weave</label><output for="scope-weave">${weaveLabel}</output>
                <input id="scope-weave" class="scope-knob-input" type="range" min="0" max="1" step="0.01" value="0.72" aria-valuetext=${weaveLabel}>
              </div>
            </div>
          </div>
        </div>

        <div class="scope-controls">
          <div class="scope-control-head"><span class="label">vertical / harmonic deck</span><span>${channelPrefix} · ${layerPrefix}</span></div>
          <div class="scope-knobs">
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="frequency" aria-hidden="true"><span class="scope-knob-face" style=${frequencyStyle}></span></div>
              <label for="scope-frequency">frequency</label><output for="scope-frequency">${frequencyLabel}</output>
              <input id="scope-frequency" class="scope-knob-input" type="range" min="0.5" max="8" step="0.1" value="2" aria-valuetext=${frequencyLabel}>
            </div>
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="amplitude" aria-hidden="true"><span class="scope-knob-face" style=${amplitudeStyle}></span></div>
              <label for="scope-amplitude">amplitude</label><output for="scope-amplitude">${amplitudeLabel}</output>
              <input id="scope-amplitude" class="scope-knob-input" type="range" min="0.1" max="1" step="0.01" value="0.72" aria-valuetext=${amplitudeLabel}>
            </div>
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="phase" aria-hidden="true"><span class="scope-knob-face" style=${phaseStyle}></span></div>
              <label for="scope-phase">phase</label><output for="scope-phase">${phaseLabel}</output>
              <input id="scope-phase" class="scope-knob-input" type="range" min="0" max="360" step="1" value="0" aria-valuetext=${phaseLabel}>
            </div>
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="layerRatio" aria-hidden="true"><span class="scope-knob-face" style=${layerRatioStyle}></span></div>
              <label for="scope-layer-ratio">${layerPrefix} ratio</label><output for="scope-layer-ratio">${layerRatioLabel}</output>
              <input id="scope-layer-ratio" class="scope-knob-input" type="range" min="1" max="12" step="0.1" value="1" aria-valuetext=${layerRatioLabel}>
            </div>
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="layerAmplitude" aria-hidden="true"><span class="scope-knob-face" style=${layerAmplitudeStyle}></span></div>
              <label for="scope-layer-amplitude">${layerPrefix} gain</label><output for="scope-layer-amplitude">${layerAmplitudeLabel}</output>
              <input id="scope-layer-amplitude" class="scope-knob-input" type="range" min="0" max="1" step="0.01" value="0.72" aria-valuetext=${layerAmplitudeLabel}>
            </div>
            <div class="scope-knob-unit">
              <div class="scope-knob" data-knob="layerPhase" aria-hidden="true"><span class="scope-knob-face" style=${layerPhaseStyle}></span></div>
              <label for="scope-layer-phase">${layerPrefix} phase</label><output for="scope-layer-phase">${layerPhaseLabel}</output>
              <input id="scope-layer-phase" class="scope-knob-input" type="range" min="0" max="360" step="1" value="0" aria-valuetext=${layerPhaseLabel}>
            </div>
          </div>
          <div class="scope-layer-head label"><span>harmonic layers</span><span>${layerPrefix} · ${layerEnabledLabel}</span></div>
          <div class="scope-layer-buttons" aria-label="harmonic layer select">
            <button type="button" data-layer="0" data-layer-enabled=${l1Enabled} aria-pressed=${l1Pressed}><span>L1</span><i></i></button>
            <button type="button" data-layer="1" data-layer-enabled=${l2Enabled} aria-pressed=${l2Pressed}><span>L2</span><i></i></button>
            <button type="button" data-layer="2" data-layer-enabled=${l3Enabled} aria-pressed=${l3Pressed}><span>L3</span><i></i></button>
            <button type="button" data-layer="3" data-layer-enabled=${l4Enabled} aria-pressed=${l4Pressed}><span>L4</span><i></i></button>
            <button id="scope-layer-toggle" type="button" aria-pressed=${layerEnabledPressed}>on/off</button>
            <button id="scope-layer-add" type="button" disabled=${addLayerDisabled}>+</button>
            <button id="scope-layer-remove" type="button" disabled=${removeLayerDisabled}>−</button>
          </div>
          <div class="scope-wave-label label">layer waveform · ${layerPrefix}</div>
          <div class="scope-wave-buttons">
            <button type="button" data-wave="sine" aria-pressed=${sinePressed}><span>∿</span>sine</button>
            <button type="button" data-wave="square" aria-pressed=${squarePressed}><span>⌐</span>square</button>
            <button type="button" data-wave="saw" aria-pressed=${sawPressed}><span>/</span>saw</button>
            <button type="button" data-wave="triangle" aria-pressed=${trianglePressed}><span>△</span>triangle</button>
          </div>
          <div class="scope-measurements"><span>rms <b>${rmsLabel}</b></span><span>peak <b>${peakLabel}</b></span><span>math <b>${mathRmsLabel}</b></span></div>
          <div class="scope-actions">
            <button id="scope-run" class="scope-button scope-button-primary" type="button" aria-pressed=${runPressed} disabled=${reducedMotion}>${scopeRunLabel}</button>
            <button id="scope-reset" class="scope-button" type="button">reset</button>
          </div>
          <p class="scope-note">4 layers / channel · weave + math<br>time + spectrum · no network</p>
          <div class="scope-sweep-bank"><span class="label">sweep mode</span><button id="scope-sweep-mode" class="scope-rocker" type="button" data-sweep-mode aria-pressed=${sweepModePressed}><i></i>${sweepModeLabel}</button><span class="scope-bank-note">one sweep / hold</span></div>
        </div>
      </div>
      <div class="scope-connector-bay" aria-label="BNC inputs">
        <span class="scope-bay-label">BNC / INPUTS</span>
        <button class="scope-bnc scope-bnc-ch1" type="button" data-bnc="ch1" aria-label="select CH1"><i></i><span>1</span></button>
        <button class="scope-bnc scope-bnc-ch2" type="button" data-bnc="ch2" aria-label="select CH2"><i></i><span>2</span></button>
        <button class="scope-bnc scope-bnc-ch3" type="button" data-bnc="ch3" aria-label="select CH3"><i></i><span>3</span></button>
        <span class="scope-bnc scope-bnc-ext" aria-hidden="true"><i></i><span>EXT</span></span>
        <span class="scope-bnc scope-bnc-gnd" aria-hidden="true"><i></i><span>GND</span></span>
        <span class="scope-vent" aria-hidden="true"></span>
      </div>
      <div class="scope-footer"><span>dc coupled</span><span>sweep / ${sweepModeLabel}</span><span>ordito kernel · layered harmonic engine</span></div>
    </div>`;

    mount(scopeView, scopeMount);

    // Canvas renderer: the grid and spectrum are cached offscreen. Animation
    // only draws numeric samples, with no SVG path strings or DOM attributes.
    const scopeCanvas = scopeMount.querySelector(".scope-canvas");
    const scopeCtx = scopeCanvas.getContext("2d");
    const scopeColors = {
      phosphor: "#b5f58a",
      ch1: "#b5f58a",
      ch2: "#63d6a0",
      ch3: "#d0f56a",
      math: "#e2f7b0",
    };
    const backgroundCanvas = document.createElement("canvas");
    backgroundCanvas.width = SCOPE_WIDTH;
    backgroundCanvas.height = SCOPE_HEIGHT;
    const spectrumCanvas = document.createElement("canvas");
    spectrumCanvas.width = SCOPE_WIDTH;
    spectrumCanvas.height = SCOPE_HEIGHT;

    function paintGrid(context, { center = false, border = false } = {}) {
      context.fillStyle = "#07150d";
      context.fillRect(0, 0, SCOPE_WIDTH, SCOPE_HEIGHT);
      context.save();
      context.strokeStyle = scopeColors.phosphor;
      context.lineWidth = 1;
      context.globalAlpha = 0.12;
      context.beginPath();
      for (let x = 36; x < SCOPE_WIDTH; x += 36) {
        context.moveTo(x, 0);
        context.lineTo(x, SCOPE_HEIGHT);
      }
      for (let y = 36; y < SCOPE_HEIGHT; y += 36) {
        context.moveTo(0, y);
        context.lineTo(SCOPE_WIDTH, y);
      }
      context.stroke();
      context.globalAlpha = 0.25;
      context.beginPath();
      for (let x = 180; x < SCOPE_WIDTH; x += 180) {
        context.moveTo(x, 0);
        context.lineTo(x, SCOPE_HEIGHT);
      }
      for (let y = 180; y < SCOPE_HEIGHT; y += 180) {
        context.moveTo(0, y);
        context.lineTo(SCOPE_WIDTH, y);
      }
      context.stroke();
      if (center) {
        context.globalAlpha = 0.32;
        context.beginPath();
        context.moveTo(0, SCOPE_MID);
        context.lineTo(SCOPE_WIDTH, SCOPE_MID);
        context.moveTo(SCOPE_WIDTH / 2, 0);
        context.lineTo(SCOPE_WIDTH / 2, SCOPE_HEIGHT);
        context.stroke();
      }
      if (border) {
        context.globalAlpha = 0.35;
        context.lineWidth = 2;
        context.strokeRect(1, 1, SCOPE_WIDTH - 2, SCOPE_HEIGHT - 2);
      }
      context.restore();
    }

    paintGrid(backgroundCanvas.getContext("2d"), { center: true });

    function tracePath(context, values, amplitude) {
      context.beginPath();
      const samples = values.length - 1;
      for (let index = 0; index <= samples; index += 1) {
        const x = (index / samples) * SCOPE_WIDTH;
        const y = SCOPE_MID - values[index] * amplitude * SCOPE_AMPLITUDE;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
    }

    function strokeTrace(context, values, amplitude, color, width, alpha = 1) {
      context.save();
      context.strokeStyle = color;
      context.lineCap = "round";
      context.lineJoin = "round";
      tracePath(context, values, amplitude);
      // A wide translucent stroke keeps the phosphor glow without an SVG
      // filter or a costly canvas blur on every animation pass.
      context.globalAlpha = alpha * 0.16;
      context.lineWidth = 9;
      context.stroke();
      context.globalAlpha = alpha;
      context.lineWidth = width;
      context.stroke();
      context.restore();
    }

    function strokePoints(context, points, color, width) {
      context.save();
      context.strokeStyle = color;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.beginPath();
      const samples = points.length / 2 - 1;
      for (let index = 0; index <= samples; index += 1) {
        const x = points[index * 2];
        const y = points[index * 2 + 1];
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.globalAlpha = 0.16;
      context.lineWidth = 9;
      context.stroke();
      context.globalAlpha = 1;
      context.lineWidth = width;
      context.stroke();
      context.restore();
    }

    function renderSpectrum(data) {
      const context = spectrumCanvas.getContext("2d");
      context.clearRect(0, 0, SCOPE_WIDTH, SCOPE_HEIGHT);
      paintGrid(context, { border: true });
      strokePoints(context, data.points, scopeColors.phosphor, 1.35);
      context.save();
      context.strokeStyle = scopeColors.phosphor;
      context.globalAlpha = 0.55;
      context.lineWidth = 1;
      context.setLineDash([3, 5]);
      context.beginPath();
      context.moveTo(data.x, data.y);
      context.lineTo(data.x, 318);
      context.stroke();
      context.restore();
      context.save();
      context.strokeStyle = scopeColors.phosphor;
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(data.x, data.y - 7);
      context.lineTo(data.x + 5, data.y);
      context.lineTo(data.x, data.y + 7);
      context.lineTo(data.x - 5, data.y);
      context.closePath();
      context.stroke();
      context.fillStyle = scopeColors.phosphor;
      context.font = '500 10px "IBM Plex Mono", ui-monospace, monospace';
      context.fillText("MKR", data.x, Math.max(18, data.y - 14));
      context.restore();
    }

    let renderedSpectrum = null;
    function drawScope(channelData, math, spectrumData) {
      if (spectrumData !== renderedSpectrum) {
        renderSpectrum(spectrumData);
        renderedSpectrum = spectrumData;
      }
      scopeCtx.clearRect(0, 0, SCOPE_WIDTH, SCOPE_HEIGHT);
      scopeCtx.drawImage(backgroundCanvas, 0, 0);
      channelData.forEach((data, index) => {
        const name = channelNames[index];
        strokeTrace(scopeCtx, data.values, data.amplitude, scopeColors[name], 1.8);
      });
      strokeTrace(scopeCtx, math.values, 1, scopeColors.math, 1.35, 0.85);
      scopeCtx.save();
      scopeCtx.translate(0, 250);
      scopeCtx.scale(1, 0.3);
      scopeCtx.drawImage(spectrumCanvas, 0, 0);
      scopeCtx.restore();
    }

    effect(() => {
      const channelData = channelNames.map((name) => waveData[name]());
      const math = mathData();
      const spectrumData = spectrum();
      trace.run("oscillator · canvas draw", "effect", "oscillator", () => drawScope(channelData, math, spectrumData));
    }, "oscillator · canvas paint");

    const knobInputs = {};
    function knobSource(name) {
      if (name === "speed") return speed;
      if (name === "mathGain") return mathGain;
      if (name === "weave") return activeChannel().weave;
      if (name.startsWith("layer")) {
        const layer = activeChannel().layers[selectedLayers[selectedChannel.peek()]()];
        if (name === "layerRatio") return layer.ratio;
        if (name === "layerAmplitude") return layer.amplitude;
        if (name === "layerPhase") return layer.phase;
      }
      return activeChannel()[name];
    }
    function syncKnobInputs(channel, layerIndex) {
      const layer = channel.layers[layerIndex];
      knobInputs.frequency.value = String(channel.frequency.peek());
      knobInputs.amplitude.value = String(channel.amplitude.peek());
      knobInputs.phase.value = String(channel.phase.peek());
      knobInputs.weave.value = String(channel.weave.peek());
      knobInputs.layerRatio.value = String(layer.ratio.peek());
      knobInputs.layerAmplitude.value = String(layer.amplitude.peek());
      knobInputs.layerPhase.value = String(layer.phase.peek());
    }
    function selectedChannelName() {
      return selectedChannel.peek();
    }
    function syncSelectedControls() {
      const name = selectedChannelName();
      syncKnobInputs(channels[name], selectedLayers[name].peek());
      knobInputs.speed.value = String(speed.peek());
      knobInputs.mathGain.value = String(mathGain.peek());
    }

    for (const name of ["frequency", "amplitude", "phase", "speed", "mathGain", "weave", "layerRatio", "layerAmplitude", "layerPhase"]) {
      const inputId = { layerRatio: "layer-ratio", layerAmplitude: "layer-amplitude", layerPhase: "layer-phase", mathGain: "math-gain" }[name] || name;
      const input = scopeMount.querySelector(`#scope-${inputId}`);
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
    syncSelectedControls();

    function selectChannel(name) {
      batch(() => selectedChannel.set(name));
      syncSelectedControls();
    }
    for (const button of scopeMount.querySelectorAll("button[data-channel], button[data-bnc]")) {
      button.addEventListener("click", () => selectChannel(button.dataset.channel || button.dataset.bnc));
    }
    for (const button of scopeMount.querySelectorAll("button[data-layer]")) {
      button.addEventListener("click", () => {
        const index = Number(button.dataset.layer);
        batch(() => selectedLayers[selectedChannel.peek()].set(index));
        syncSelectedControls();
      });
    }
    for (const button of scopeMount.querySelectorAll("button[data-wave]")) {
      button.addEventListener("click", () => {
        const layer = activeChannel().layers[selectedLayers[selectedChannel.peek()]()];
        batch(() => layer.waveform.set(button.dataset.wave));
      });
    }
    scopeMount.querySelector("#scope-layer-toggle").addEventListener("click", () => {
      const layer = activeChannel().layers[selectedLayers[selectedChannel.peek()]()];
      batch(() => {
        if (layer.enabled.peek() && activeChannel().layers.filter((item) => item.enabled.peek()).length === 1) return;
        layer.enabled.update((value) => !value);
      });
    });
    scopeMount.querySelector("#scope-layer-add").addEventListener("click", () => {
      const layers = activeChannel().layers;
      const index = layers.findIndex((layer) => !layer.enabled.peek());
      if (index < 0) return;
      batch(() => {
        layers[index].enabled.set(true);
        selectedLayers[selectedChannel.peek()].set(index);
      });
      syncSelectedControls();
    });
    scopeMount.querySelector("#scope-layer-remove").addEventListener("click", () => {
      const layers = activeChannel().layers;
      const index = selectedLayers[selectedChannel.peek()]();
      if (layers.filter((layer) => layer.enabled.peek()).length <= 1 || !layers[index].enabled.peek()) return;
      batch(() => {
        layers[index].enabled.set(false);
        const next = layers.findIndex((layer, layerIndex) => layerIndex !== index && layer.enabled.peek());
        if (next >= 0) selectedLayers[selectedChannel.peek()].set(next);
      });
      syncSelectedControls();
    });

    scopeMount.querySelector("#scope-sweep-mode").addEventListener("click", () => {
      batch(() => sweepMode.update((value) => value === "auto" ? "single" : "auto"));
    });

    const runButton = scopeMount.querySelector("#scope-run");
    runButton.addEventListener("click", () => batch(() => running.update((value) => !value)));

    const resetButton = scopeMount.querySelector("#scope-reset");
    resetButton.addEventListener("click", () => {
      batch(() => {
        for (const name of channelNames) {
          const channel = channels[name];
          const defaults = channelDefaults[name];
          channel.frequency.set(defaults.frequency);
          channel.amplitude.set(defaults.amplitude);
          channel.phase.set(defaults.phase);
          channel.weave.set(defaults.weave);
          channel.layers.forEach((layer, index) => {
            const layerDefaults = defaults.layers[index];
            layer.ratio.set(layerDefaults.ratio);
            layer.amplitude.set(layerDefaults.amplitude);
            layer.phase.set(layerDefaults.phase);
            layer.waveform.set(layerDefaults.waveform);
            layer.enabled.set(layerDefaults.enabled);
          });
          selectedLayers[name].set(0);
        }
        speed.set(1);
        phase.set(0);
        mathGain.set(0.55);
        sweepMode.set("auto");
        selectedChannel.set("ch1");
        running.set(true);
      });
      syncSelectedControls();
    });

    // Start and stop the frame loop with visibility, run state, motion
    // preference. The effect never tracks phase itself.
    let scopeRaf = null;
    let scopeLastTime = null;

    function scopeFrameBody(now) {
      scopeRaf = null;
      if (!running.peek() || !scopeInView.peek() || reducedMotion.peek()) return;
      if (scopeLastTime === null) {
        scopeLastTime = now;
      } else if (now - scopeLastTime >= SCOPE_FRAME_MS) {
        const dt = Math.min((now - scopeLastTime) / 1000, 0.05);
        const nextPhase = phase.peek() + dt * speed.peek() * 1.8;
        scopeLastTime = now;
        if (sweepMode.peek() === "single" && nextPhase >= TAU) {
          trace.run("oscillator · phase write", "write", "oscillator", () => {
            batch(() => {
              phase.set(nextPhase % TAU);
              running.set(false);
            });
          });
          return;
        }
        trace.run("oscillator · phase write", "write", "oscillator", () => {
          batch(() => phase.set(nextPhase % TAU));
        });
      }
      scopeRaf = requestAnimationFrame(scopeFrame);
    }

    function scopeFrame(now) {
      trace.run("oscillator · animation frame", "frame", "oscillator", () => scopeFrameBody(now));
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
    }, "oscillator · animation scheduler");

    const scopeSection = document.getElementById("oscillograph");
    if (scopeSection && "IntersectionObserver" in window) {
      const observer = new IntersectionObserver((entries) => {
        const inView = entries.some((entry) => entry.isIntersecting);
        if (inView) trace.begin("oscillator");
        scopeInView.set(inView);
      }, { threshold: 0.08 });
      observer.observe(scopeSection);
    } else {
      trace.begin("oscillator");
      scopeInView.set(true);
    }

    if (typeof motionQuery.addEventListener === "function") {
      motionQuery.addEventListener("change", (event) => reducedMotion.set(event.matches));
    } else if (typeof motionQuery.addListener === "function") {
      motionQuery.addListener((event) => reducedMotion.set(event.matches));
    }
  }
}
