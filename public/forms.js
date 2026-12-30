/**
 * orditojs.dev — a read-only form playback.
 *
 * This is a real ordito form, not a collection of animated divs. The schema
 * owns the fields; initialValues establishes the clean baseline and playback
 * writes through their value signals, explicitly simulating each edit with
 * touch(). The ordito html runtime binds those signals to disabled controls.
 * There is no submit path and the injected fetch implementation cannot make
 * a request.
 *
 * The section is a fictional Blade Runner / Voight-Kampff intake. Questions
 * and names are original; the spelling is Voight-Kampff.
 */
import {
  boolean,
  computed,
  createForm,
  html,
  keyed,
  mount,
  number,
  object,
  signal,
  string,
  trace,
} from "./ordito-trace.js";

// Block scope keeps this module's names out of the other inlined demos when
// the widget build concatenates the page's modules into one script.
{
  const vkSchema = object({
    subject: string().min(1),
    examiner: string().min(1),
    location: string().min(1),
    contact: string().email().optional(),
    empathy: number().min(0).max(1),
    consent: boolean(),
    question1: string().min(1),
    answer1: string().min(1),
    question2: string().min(1),
    answer2: string().min(1),
  });

  const vkFieldKeys = Object.keys(vkSchema.shape);

  // name, final value. The number field is animated as a number, not a string.
  const vkSteps = [
    { key: "subject", value: "NEXUS-6 / unit 09" },
    { key: "examiner", value: "K. Voss" },
    { key: "location", value: "Los", hold: 0.8 },
    { key: "location", value: "Los Angeles · 2049", discrete: true },
    { key: "contact", value: "k.voss@", initial: undefined, hold: 1.5 },
    { key: "contact", value: "k.voss@typical.example" },
    { key: "empathy", value: 0.82 },
    { key: "consent", value: true },
    { key: "question1", value: "What does the pupil do when the light changes?" },
    { key: "answer1", value: "It dilates." },
    { key: "question2", value: "Describe a memory that is not yours." },
    { key: "answer2", value: "I don't remember." },
  ];

  const vkInitial = {};
  for (const step of vkSteps) {
    if (Object.prototype.hasOwnProperty.call(vkInitial, step.key)) continue;
    vkInitial[step.key] = Object.prototype.hasOwnProperty.call(step, "initial")
      ? step.initial
      : typeof step.value === "number" ? 0
      : typeof step.value === "boolean" ? false
      : "";
  }

  // initialValues establishes a clean, untouched baseline. The optional
  // contact field remains undefined and is presented as an empty input below.
  const vkForm = createForm(vkSchema, {
    url: "/__voight_kampff_playback__",
    fetchImpl: async () => {
      throw new Error("read-only playback form: no request allowed");
    },
    initialValues: vkInitial,
  });

  const vkPrevious = new Map(
    vkSteps.map((step) => [step.key, vkInitial[step.key]]),
  );

  // The core initialization API deliberately does not run presence validation.
  // Validate each scalar without touchAll() so the blank initial form is
  // honestly invalid while every field remains untouched.
  function vkValidateInitial() {
    for (const key of vkFieldKeys) void vkForm.fields[key].validate();
  }

  function vkResetPlayback() {
    vkForm.reset();
    for (const step of vkSteps) vkPrevious.set(step.key, vkInitial[step.key]);
    vkValidateInitial();
  }

  function vkSetField(key, value) {
    if (vkPrevious.get(key) === value) return;
    trace.run("form · field write", "write", "form", () => {
      vkPrevious.set(key, value);
      vkForm.fields[key].value.set(value);
      // Controls are disabled playback, so simulate the user's edit explicitly.
      vkForm.fields[key].touch();
    });
  }

  vkValidateInitial();

  // The optional email field starts undefined; this writable reactive wrapper
  // presents an empty input without putting the string "undefined" in it.
  const vkContactSource = vkForm.fields.contact.value;
  const vkContactValue = () => vkContactSource() ?? "";
  vkContactValue.peek = () => vkContactSource.peek() ?? "";
  vkContactValue.set = (value) => vkContactSource.set(value);
  vkContactValue.touch = () => vkForm.fields.contact.touch();
  const vkContactError = computed(() => vkForm.fields.contact.error() ?? "", "form · contact error");
  const vkContactInvalid = computed(() => Boolean(vkForm.fields.contact.error()), "form · contact invalid");

  const vkLocations = [
    "Los Angeles · 2049",
    "New York · 2049",
    "London · 2049",
    "Tokyo · 2049",
  ];
  const vkLocationQuery = computed(() => (vkForm.fields.location.value() ?? "").toLowerCase(), "form · location query");
  const vkLocationMatches = computed(() => trace.run("form · location filter", "computed", "form", () => {
    const query = vkLocationQuery().trim();
    if (!query) return [];
    return vkLocations.filter((name) => name.toLowerCase().includes(query)).slice(0, 3);
  }), "form · location matches");
  const vkLocationOpen = computed(() => {
    const query = vkLocationQuery().trim();
    return query.length > 0 && query !== "los angeles · 2049" && vkLocationMatches().length > 0;
  }, "form · location open");
  const vkLocationHidden = computed(() => !vkLocationOpen(), "form · location hidden");
  const vkLocationRow = (index) => computed(() => vkLocationMatches()[index] ?? "", "form · location row");
  const vkLocationRowHidden = (index) => computed(() => !vkLocationMatches()[index], "form · location row hidden");

  // The inspector is a view of the form API, not a second state store.
  const vkFieldValue = (key) => computed(() => trace.run("form · field serialize", "computed", "form", () => {
    const value = vkForm.fields[key].value();
    return value === undefined ? "undefined" : JSON.stringify(value);
  }), "form · field value");
  const vkFieldError = (key) => computed(() => vkForm.fields[key].error() ?? "", "form · field error");
  const vkFieldErrorHidden = (key) => computed(() => vkForm.fields[key].error() === undefined, "form · field error hidden");
  const vkFieldState = (key) => computed(() => {
    if (vkForm.fields[key].error() !== undefined) return "error";
    return vkForm.fields[key].dirty() ? "dirty" : "clean";
  }, "form · field state");
  const vkFieldDirtyOn = (key) => computed(() => vkForm.fields[key].dirty(), "form · field dirty");
  const vkFieldTouchedOn = (key) => computed(() => vkForm.fields[key].touched(), "form · field touched");
  const vkFieldDirtyLabel = (key) => computed(() => vkForm.fields[key].dirty() ? "dirty" : "clean", "form · dirty label");
  const vkFieldTouchedLabel = (key) => computed(() => vkForm.fields[key].touched() ? "touched" : "untouched", "form · touched label");
  const vkFieldRows = keyed(vkFieldKeys, { key: (key) => key }, (key) => html`<div class="vk-state-row" data-state=${vkFieldState(key)}>
    <span class="vk-state-name">${key}</span>
    <code class="vk-state-value">${vkFieldValue(key)}</code>
    <span class="vk-state-flags">
      <span class="vk-flag" data-on=${vkFieldDirtyOn(key)}>${vkFieldDirtyLabel(key)}</span>
      <span class="vk-flag" data-on=${vkFieldTouchedOn(key)}>${vkFieldTouchedLabel(key)}</span>
    </span>
    <span class="vk-state-error" hidden=${vkFieldErrorHidden(key)}>${vkFieldError(key)}</span>
  </div>`);
  const vkValuesJson = computed(() => trace.run("form · values serialize", "computed", "form", () => JSON.stringify(vkForm.values(), null, 2)), "form · values JSON");
  const vkValuesSummary = computed(() => trace.run("form · values summarize", "computed", "form", () => {
    const values = vkForm.values();
    const defined = Object.values(values).filter((value) => value !== undefined).length;
    return `${defined} / ${vkFieldKeys.length} defined`;
  }), "form · values summary");
  const vkValid = computed(() => vkForm.valid(), "form · valid");
  const vkValidText = computed(() => vkValid() ? "true" : "false", "form · valid text");
  const vkValidAttr = computed(() => vkValid() ? "valid" : "invalid", "form · valid attribute");
  const vkDirtyText = computed(() => vkForm.dirty() ? "true" : "false", "form · dirty text");
  const vkTouchedText = computed(() => vkForm.touched() ? "true" : "false", "form · touched text");
  const vkBusyText = computed(() => vkForm.busy() ? "true" : "false", "form · busy text");
  const vkErrorCount = computed(() => trace.run("form · error count", "computed", "form", () => vkFieldKeys.reduce(
    (count, key) => count + (vkForm.fields[key].error() === undefined ? 0 : 1),
    0,
  )), "form · error count");

  // A deterministic timeline: type each field, pause, then move on. The
  // timeline loops after a hold so the section is a playback, not a one-shot
  // animation that leaves a blank form behind.
  const vkGap = 0.28;
  const vkHold = 3.2;
  let vkCursor = 0;
  for (const step of vkSteps) {
    step.start = vkCursor;
    step.duration = Math.max(0.45, String(step.value).length / 32);
    step.gap = step.hold ?? vkGap;
    vkCursor += step.duration + step.gap;
  }
  const vkTotal = vkCursor;

  function vkValueAt(step, time) {
    if (time < step.start) return vkInitial[step.key];
    if (step.discrete) return step.value;
    if (time >= step.start + step.duration) return step.value;
    if (typeof step.value === "boolean") return vkInitial[step.key];
    const progress = (time - step.start) / step.duration;
    const partial = String(step.value).slice(0, Math.floor(progress * String(step.value).length));
    if (typeof step.value !== "number") return partial;
    if (partial === "" || partial === ".") return 0;
    const value = Number(partial);
    return Number.isFinite(value) ? value : 0;
  }

  function vkValuesAt(time) {
    const values = { ...vkInitial };
    for (const step of vkSteps) {
      if (time < step.start) break;
      values[step.key] = vkValueAt(step, time);
    }
    return values;
  }

  const vkPlayback = signal(0);
  const vkPlaybackLabel = computed(() => {
    const index = vkPlayback();
    if (index >= vkSteps.length) return "playback complete";
    return `playback · ${String(index + 1).padStart(2, "0")} / ${String(vkSteps.length).padStart(2, "0")}`;
  }, "form · playback label");
  const vkFormState = computed(() => vkValid() ? "schema valid" : "schema invalid", "form · form state");

  const vkView = html`<div class="vk-workspace">
    <form class="vk-form" aria-label="Fictional Voight-Kampff test">
    <div class="vk-form-head">
      <div>
        <div class="label">voight-kampff / subject intake</div>
        <div class="vk-form-title">fictional examination</div>
      </div>
      <div class="vk-playback">${vkPlaybackLabel}</div>
    </div>
    <fieldset disabled>
      <div class="vk-form-grid">
        <label class="vk-field">
          <span class="vk-field-label">subject designation</span>
          <input name="subject" disabled value=${vkForm.fields.subject.value} autocomplete="off">
        </label>
        <label class="vk-field">
          <span class="vk-field-label">examiner</span>
          <input name="examiner" disabled value=${vkForm.fields.examiner.value} autocomplete="off">
        </label>
        <label class="vk-field vk-autocomplete">
          <span class="vk-field-label">location · autocomplete</span>
          <input name="location" list="vk-location-options" autocomplete="off" disabled value=${vkForm.fields.location.value}>
          <datalist id="vk-location-options">
            <option value="Los Angeles · 2049"></option>
            <option value="New York · 2049"></option>
            <option value="London · 2049"></option>
            <option value="Tokyo · 2049"></option>
          </datalist>
          <span class="vk-suggestions" aria-hidden="true" hidden=${vkLocationHidden}>
            <span class="vk-suggestion" hidden=${vkLocationRowHidden(0)}>${vkLocationRow(0)}</span>
            <span class="vk-suggestion" hidden=${vkLocationRowHidden(1)}>${vkLocationRow(1)}</span>
            <span class="vk-suggestion" hidden=${vkLocationRowHidden(2)}>${vkLocationRow(2)}</span>
          </span>
        </label>
        <label class="vk-field">
          <span class="vk-field-label">examiner contact</span>
          <input name="contact" type="email" disabled value=${vkContactValue} autocomplete="off" aria-invalid=${vkContactInvalid}>
          <small class="vk-error" role="alert">${vkContactError}</small>
        </label>
        <label class="vk-field">
          <span class="vk-field-label">empathy index</span>
          <span class="vk-range-row">
            <input id="vk-empathy" name="empathy" type="range" min="0" max="1" step="0.01" disabled value=${vkForm.fields.empathy.value}>
            <output class="vk-range-value" for="vk-empathy">${vkForm.fields.empathy.value}</output>
          </span>
        </label>
        <label class="vk-field vk-check">
          <input name="consent" type="checkbox" disabled checked=${vkForm.fields.consent.value}>
          <span>consent to proceed</span>
        </label>
        <label class="vk-field vk-field-wide">
          <span class="vk-field-label">question 01</span>
          <textarea name="question1" rows="2" disabled value=${vkForm.fields.question1.value}></textarea>
        </label>
        <label class="vk-field vk-field-wide">
          <span class="vk-field-label">response 01</span>
          <textarea name="answer1" rows="2" disabled value=${vkForm.fields.answer1.value}></textarea>
        </label>
        <label class="vk-field vk-field-wide">
          <span class="vk-field-label">question 02</span>
          <textarea name="question2" rows="2" disabled value=${vkForm.fields.question2.value}></textarea>
        </label>
        <label class="vk-field vk-field-wide">
          <span class="vk-field-label">response 02</span>
          <textarea name="answer2" rows="2" disabled value=${vkForm.fields.answer2.value}></textarea>
        </label>
      </div>
    </fieldset>
    <div class="vk-form-foot">
      <span>${vkFormState}</span>
      <span>disabled controls · automatic playback</span>
    </div>
    </form>
    <aside class="vk-inspector" aria-label="Live ordito form state">
      <div class="vk-inspector-head">
        <div>
          <div class="label">ordito / live state</div>
          <div class="vk-inspector-title">reactive form graph</div>
        </div>
        <span class="vk-live-badge" data-valid=${vkValidAttr}>live</span>
      </div>
      <div class="vk-graph" aria-label="Reactive dependencies">
        <div class="vk-graph-node">
          <span class="vk-graph-kicker">writable</span>
          <b>field.value</b>
          <small>${vkFieldKeys.length} scalar signals</small>
        </div>
        <span class="vk-graph-arrow" aria-hidden="true">→</span>
        <div class="vk-graph-node">
          <span class="vk-graph-kicker">schema.parse</span>
          <b>field.error</b>
          <small>${vkErrorCount} error channels</small>
        </div>
        <span class="vk-graph-arrow" aria-hidden="true">→</span>
        <div class="vk-graph-node vk-graph-valid" data-valid=${vkValidAttr}>
          <span class="vk-graph-kicker">computed</span>
          <b>form.valid</b>
          <small>${vkValidText}</small>
        </div>
      </div>
      <div class="vk-graph-meta">
        <div><span>form.dirty</span><b>${vkDirtyText}</b></div>
        <div><span>form.touched</span><b>${vkTouchedText}</b></div>
        <div><span>form.busy</span><b>${vkBusyText}</b></div>
      </div>
      <details class="vk-values">
        <summary>form.values() <span>${vkValuesSummary}</span></summary>
        <pre>${vkValuesJson}</pre>
      </details>
      <div class="vk-state-head"><span>field signals</span><span>value · dirty · touched</span></div>
      <div class="vk-state-list">${vkFieldRows}</div>
      <div class="vk-inspector-note">initialValues starts clean and untouched; playback simulates each edit with value.set() + touch(), so dirty and touched follow the timeline.</div>
    </aside>
  </div>`;

  const vkMountPoint = document.getElementById("forms-demo");
  if (vkMountPoint) {
    mount(vkView, vkMountPoint);

    // The inspector has more transient rows than the form. Keep its outer
    // height locked to the form so validation and expanded values scroll
    // inside the inspector instead of moving everything below the section.
    const vkFormElement = vkMountPoint.querySelector(".vk-form");
    const vkInspectorElement = vkMountPoint.querySelector(".vk-inspector");
    if (vkFormElement && vkInspectorElement) {
      const vkSyncInspectorHeight = () => {
        vkInspectorElement.style.height = `${vkFormElement.getBoundingClientRect().height}px`;
      };
      vkSyncInspectorHeight();
      if ("ResizeObserver" in window) {
        const vkFormResizeObserver = new ResizeObserver(vkSyncInspectorHeight);
        vkFormResizeObserver.observe(vkFormElement);
      } else {
        addEventListener("resize", vkSyncInspectorHeight);
      }
      document.fonts?.ready?.then(vkSyncInspectorHeight);
    }
  }

  const vkReduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (vkReduce) {
    trace.reset("form");
    trace.begin("form");
    vkResetPlayback();
    for (const step of vkSteps) vkSetField(step.key, step.value);
    trace.run("form · playback write", "write", "form", () => vkPlayback.set(vkSteps.length));
  } else if (vkMountPoint) {
    let vkRaf = null;
    let vkStartedAt = null;
    let vkLastTime = null;

    function vkFrameBody(now) {
      if (vkStartedAt === null) vkStartedAt = now;
      const elapsed = (now - vkStartedAt) / 1000;
      const time = elapsed % (vkTotal + vkHold);
      if (vkLastTime !== null && time < vkLastTime) {
        trace.reset("form");
        trace.begin("form");
        vkResetPlayback();
      }
      vkLastTime = time;
      const values = vkValuesAt(time);
      for (const [key, value] of Object.entries(values)) vkSetField(key, value);

      let index = vkSteps.findIndex((step) => time < step.start + step.duration + step.gap);
      if (index < 0) index = vkSteps.length;
      if (index !== vkPlayback.peek()) {
        trace.run("form · playback write", "write", "form", () => vkPlayback.set(index));
      }
      vkRaf = requestAnimationFrame(vkFrame);
    }

    function vkFrame(now) {
      trace.run("form · playback frame", "frame", "form", () => vkFrameBody(now));
    }

    function vkStart() {
      if (vkRaf !== null) return;
      trace.reset("form");
      trace.begin("form");
      vkResetPlayback();
      vkStartedAt = null;
      vkLastTime = null;
      vkRaf = requestAnimationFrame(vkFrame);
    }

    function vkStop() {
      if (vkRaf !== null) cancelAnimationFrame(vkRaf);
      vkRaf = null;
      vkStartedAt = null;
      vkLastTime = null;
    }

    if ("IntersectionObserver" in window) {
      const vkObserver = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) vkStart();
        else vkStop();
      }, { threshold: 0.12 });
      vkObserver.observe(document.getElementById("forms"));
    } else {
      vkStart();
    }
  }
}
