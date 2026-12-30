/**
 * orditojs.dev — the signal circuit.
 *
 * Two writable signals feed two computed nodes and a combined result. Native
 * range inputs write numbers inside batch(); ordito bindings render the values
 * and the effect-run counters. The wires are CSS-only and pause offscreen.
 */
import { signal, computed, effect, batch, html, mount } from "@orditojs/core";

// Keep this block scoped: the widget build concatenates the page modules.
{
  const circuitMount = document.getElementById("circuit-demo");

  if (circuitMount) {
    const a = signal(2);
    const b = signal(3);
    const sum = computed(() => a() + b());
    const product = computed(() => a() * b());
    const result = computed(() => sum() + product());

    const sumRuns = signal(0);
    const productRuns = signal(0);
    const resultRuns = signal(0);
    const circuitInView = signal(false);

    // Count runs after the initial mount. peek() keeps the counter write from
    // becoming another dependency of the effect being counted.
    function countEffectRuns(source, counter) {
      let initial = true;
      effect(() => {
        source();
        if (initial) {
          initial = false;
          return;
        }
        counter.set(counter.peek() + 1);
      });
    }

    countEffectRuns(sum, sumRuns);
    countEffectRuns(product, productRuns);
    countEffectRuns(result, resultRuns);

    const circuitView = html`<div class="circuit">
      <div class="circuit-controls">
        <div class="label">writable signals</div>
        <label class="circuit-dial" for="circuit-a">
          <span class="circuit-dial-head"><b>a</b><output for="circuit-a">${a}</output></span>
          <input id="circuit-a" type="range" min="0" max="10" step="1" value="2">
        </label>
        <label class="circuit-dial" for="circuit-b">
          <span class="circuit-dial-head"><b>b</b><output for="circuit-b">${b}</output></span>
          <input id="circuit-b" type="range" min="0" max="10" step="1" value="3">
        </label>
        <button id="circuit-reset" class="circuit-reset" type="button">reset dials</button>
        <p class="circuit-hint">each input writes one number inside <code>batch()</code>.</p>
      </div>

      <div class="circuit-board" data-active=${circuitInView}>
        <div class="circuit-node circuit-input circuit-a">
          <span class="circuit-node-kind">signal</span><b>a</b><output>${a}</output>
        </div>
        <span class="circuit-link circuit-link-a" aria-hidden="true"></span>
        <div class="circuit-node circuit-computed circuit-sum">
          <span class="circuit-node-kind">computed</span><b>sum = a + b</b><output>${sum}</output><small>${sumRuns} effect runs</small>
        </div>
        <span class="circuit-link circuit-link-sum" aria-hidden="true"></span>
        <div class="circuit-node circuit-result">
          <span class="circuit-node-kind">computed</span><b>result = sum + product</b><output>${result}</output><small>${resultRuns} effect runs</small>
        </div>
        <div class="circuit-node circuit-input circuit-b">
          <span class="circuit-node-kind">signal</span><b>b</b><output>${b}</output>
        </div>
        <span class="circuit-link circuit-link-b" aria-hidden="true"></span>
        <div class="circuit-node circuit-computed circuit-product">
          <span class="circuit-node-kind">computed</span><b>product = a × b</b><output>${product}</output><small>${productRuns} effect runs</small>
        </div>
        <span class="circuit-link circuit-link-product" aria-hidden="true"></span>
      </div>

      <aside class="circuit-trace">
        <div class="label">effect trace</div>
        <div class="circuit-trace-row"><span>sum effect</span><b>${sumRuns}</b></div>
        <div class="circuit-trace-row"><span>product effect</span><b>${productRuns}</b></div>
        <div class="circuit-trace-row"><span>result effect</span><b>${resultRuns}</b></div>
        <p>runs after mount. try a = 0, then move b: product stays 0 and its effect stays quiet.</p>
      </aside>
    </div>`;

    mount(circuitView, circuitMount);

    const aInput = circuitMount.querySelector("#circuit-a");
    const bInput = circuitMount.querySelector("#circuit-b");
    const reset = circuitMount.querySelector("#circuit-reset");

    function wireDial(input, source) {
      input.addEventListener("input", () => {
        batch(() => source.set(Number(input.value)));
      });
    }

    wireDial(aInput, a);
    wireDial(bInput, b);
    reset.addEventListener("click", () => {
      batch(() => {
        a.set(2);
        b.set(3);
      });
      aInput.value = "2";
      bInput.value = "3";
    });

    // The wires are decorative; don't animate them while the section is away.
    const circuitSection = document.getElementById("circuit");
    if (circuitSection && "IntersectionObserver" in window) {
      const observer = new IntersectionObserver((entries) => {
        circuitInView.set(entries.some((entry) => entry.isIntersecting));
      }, { threshold: 0.05 });
      observer.observe(circuitSection);
    } else {
      circuitInView.set(true);
    }
  }
}
