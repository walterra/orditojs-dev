/**
 * orditojs.dev — a read-only form playback.
 *
 * This is a real ordito form, not a collection of animated divs. The schema
 * owns the fields; the playback writes through their value signals and the
 * ordito html runtime binds those signals to disabled controls. There is no
 * submit path and the injected fetch implementation cannot make a request.
 *
 * The section is a fictional Blade Runner / Voight-Kampff intake. Questions
 * and names are original; the spelling is Voight-Kampff.
 */
import {
  batch,
  boolean,
  computed,
  createForm,
  html,
  mount,
  number,
  object,
  signal,
  string,
} from "@orditojs/core";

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

  const vkForm = createForm(vkSchema, {
    url: "/__voight_kampff_playback__",
    fetchImpl: async () => {
      throw new Error("read-only playback form: no request allowed");
    },
  });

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

  // createForm starts with undefined values. Seed empty values directly so
  // the inputs never render the string "undefined" before playback begins.
  batch(() => {
    for (const step of vkSteps) {
      vkForm.fields[step.key].value.set(vkInitial[step.key]);
    }
  });

  const vkPrevious = new Map(
    vkSteps.map((step) => [step.key, vkInitial[step.key]]),
  );

  function vkSetField(key, value) {
    if (vkPrevious.get(key) === value) return;
    vkPrevious.set(key, value);
    vkForm.fields[key].value.set(value);
  }

  // The optional email field starts undefined; this writable reactive wrapper
  // presents an empty input without putting the string "undefined" in it.
  const vkContactSource = vkForm.fields.contact.value;
  const vkContactValue = () => vkContactSource() ?? "";
  vkContactValue.peek = () => vkContactSource.peek() ?? "";
  vkContactValue.set = (value) => vkContactSource.set(value);
  const vkContactError = computed(() => vkForm.fields.contact.error() ?? "");
  const vkContactInvalid = computed(() => Boolean(vkForm.fields.contact.error()));

  const vkLocations = [
    "Los Angeles · 2049",
    "New York · 2049",
    "London · 2049",
    "Tokyo · 2049",
  ];
  const vkLocationQuery = computed(() => (vkForm.fields.location.value() ?? "").toLowerCase());
  const vkLocationMatches = computed(() => {
    const query = vkLocationQuery().trim();
    if (!query) return [];
    return vkLocations.filter((name) => name.toLowerCase().includes(query)).slice(0, 3);
  });
  const vkLocationOpen = computed(() => {
    const query = vkLocationQuery().trim();
    return query.length > 0 && query !== "los angeles · 2049" && vkLocationMatches().length > 0;
  });
  const vkLocationHidden = computed(() => !vkLocationOpen());
  const vkLocationRow = (index) => computed(() => vkLocationMatches()[index] ?? "");
  const vkLocationRowHidden = (index) => computed(() => !vkLocationMatches()[index]);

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
  });
  const vkFormState = computed(() => vkForm.valid() ? "schema valid" : "schema checking");

  const vkView = html`<form class="vk-form" aria-label="Fictional Voight-Kampff test">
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
          <span class="vk-field-label">examiner contact · email validation</span>
          <input name="contact" type="email" disabled value=${vkContactValue} autocomplete="off" aria-invalid=${vkContactInvalid}>
          <small class="vk-error" role="alert">${vkContactError}</small>
        </label>
        <label class="vk-field">
          <span class="vk-field-label">empathy index · special range field</span>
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
  </form>`;

  const vkMountPoint = document.getElementById("forms-demo");
  if (vkMountPoint) mount(vkView, vkMountPoint);

  const vkReduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (vkReduce) {
    for (const step of vkSteps) vkSetField(step.key, step.value);
    vkPlayback.set(vkSteps.length);
  } else if (vkMountPoint) {
    let vkRaf = null;
    let vkStartedAt = null;

    function vkFrame(now) {
      if (vkStartedAt === null) vkStartedAt = now;
      const elapsed = (now - vkStartedAt) / 1000;
      const time = elapsed % (vkTotal + vkHold);
      const values = vkValuesAt(time);
      for (const [key, value] of Object.entries(values)) vkSetField(key, value);

      let index = vkSteps.findIndex((step) => time < step.start + step.duration + step.gap);
      if (index < 0) index = vkSteps.length;
      if (index !== vkPlayback.peek()) vkPlayback.set(index);
      vkRaf = requestAnimationFrame(vkFrame);
    }

    function vkStart() {
      if (vkRaf !== null) return;
      vkStartedAt = null;
      vkRaf = requestAnimationFrame(vkFrame);
    }

    function vkStop() {
      if (vkRaf !== null) cancelAnimationFrame(vkRaf);
      vkRaf = null;
      vkStartedAt = null;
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
