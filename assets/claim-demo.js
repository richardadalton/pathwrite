// The home page's live claim, run by the Pathwrite core package.
// The two paths below are the whole workflow. Everything after them only draws it.
import { PathEngine, LocalStorageStore, persistence, restoreOrStart } from "./vendor/pathwrite.js";

const euro = (n) => "€" + Number(n).toLocaleString("en-IE");

// Stands in for a call to the insurer's own system.
const policies = {
  coverLimit: async () => {
    await new Promise((done) => setTimeout(done, 700));
    return 25000;
  },
};

/* ---- The workflow ---- */

const needs = (field, message) => ({ data }) => ({ [field]: data[field] ? undefined : message });

const vehiclePath = {
  id: "vehicle",
  steps: [
    { id: "owner", title: "Whose car", fieldErrors: needs("owner", "Choose whose car it is.") },
    {
      id: "insurer",
      title: "Their insurer",
      meta: { when: "Only for the other driver" },
      shouldSkip: ({ data }) => data.owner !== "theirs",
      fieldErrors: needs("insurer", "Choose one. It's fine not to know."),
    },
    { id: "damage", title: "Damage", fieldErrors: needs("damage", "Choose where it was hit.") },
  ],
};

const claimPath = {
  id: "claim",
  subPaths: [vehiclePath],
  steps: [
    { id: "kind", title: "What happened", fieldErrors: needs("kind", "Choose what happened.") },
    {
      id: "police",
      title: "Crime report",
      meta: { when: "Only for theft" },
      shouldSkip: ({ data }) => data.kind !== "theft",
      fieldErrors: needs("police", "Enter the reference the police gave you. Anything will do here."),
    },
    {
      id: "cars",
      title: "Vehicles",
      meta: { when: "Only for a crash" },
      shouldSkip: ({ data }) => data.kind !== "crash",
      fieldErrors: ({ data }) => ({ cars: data.cars.length ? undefined : "Add at least one vehicle." }),
      onSubPathComplete: (id, car, { data }) => ({ cars: [...data.cars, car] }),
    },
    {
      id: "hurt",
      title: "Injuries",
      meta: { when: "Only for a crash" },
      shouldSkip: ({ data }) => data.kind !== "crash",
      fieldErrors: needs("hurt", "Tell us whether anyone was hurt."),
    },
    {
      id: "care",
      title: "Medical care",
      meta: { when: "Only if someone was hurt" },
      shouldSkip: ({ data }) => data.kind !== "crash" || data.hurt !== "yes",
      fieldErrors: needs("care", "Choose the closest answer."),
    },
    {
      id: "amount",
      title: "Repair cost",
      canMoveNext: async ({ data }) => {
        const limit = await policies.coverLimit();
        if (Number(data.amount) <= limit) return true;
        return { allowed: false, reason: `Your policy covers up to ${euro(limit)}.` };
      },
    },
    {
      id: "visit",
      title: "Assessor visit",
      meta: { when: "Only over €10,000" },
      shouldSkip: ({ data }) => Number(data.amount) <= 10000,
      fieldErrors: needs("visit", "Choose a day."),
    },
    { id: "review", title: "Check and send" },
  ],
};

const initialData = { kind: "", police: "", cars: [], hurt: "", care: "", amount: "1500", visit: "" };

/* ---- The screen ---- */

const FORMS = {
  kind: { ask: "What happened to your car?", options: { crash: "Crash", theft: "Theft", glass: "Broken glass" } },
  police: { ask: "What is your crime reference?" },
  cars: { ask: "Which vehicles were involved?" },
  hurt: { ask: "Was anyone hurt?", options: { yes: "Yes", no: "No" } },
  care: { ask: "What care did they need?", options: { none: "None yet", doctor: "Saw a doctor", hospital: "Went to hospital" } },
  amount: { ask: "What will the repair cost?" },
  visit: { ask: "When can our assessor call?", options: { mon: "Monday", tue: "Tuesday", wed: "Wednesday" } },
  review: { ask: "Check your claim" },
  owner: { ask: "Whose car is it?", options: { mine: "Mine", theirs: "Another driver's" } },
  insurer: { ask: "Who insures the other driver?", options: { us: "Harbour too", other: "Someone else", unknown: "I don't know" } },
  damage: { ask: "Where was it hit?", options: { front: "Front", side: "Side", rear: "Rear" } },
};

const PICTURES = {
  crash:
    '<path class="fill" d="M5 35h34v9H5z"/><path d="M4 44V35l4-3 5-10h16l7 10 4 3v9z"/><path d="M12 32h21"/><circle cx="13" cy="44" r="4.5"/><circle cx="32" cy="44" r="4.5"/><path d="m47 19 3 7 8-3-4 8 7 4-8 2 1 8-6-5"/>',
  theft:
    '<rect class="fill" x="14" y="28" width="36" height="24" rx="4"/><rect x="14" y="28" width="36" height="24" rx="4"/><path d="M22 28v-8a10 10 0 0 1 19-4M32 38v5"/>',
  glass:
    '<path class="fill" d="M8 46 17 16h30l9 30z"/><path d="M8 46 17 16h30l9 30z"/><path d="m33 16-4 12 7 5-6 13M29 28l-9 4M36 33l9-3"/>',
};

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in node ? (node[k] = v) : node.setAttribute(k, v);
  node.append(...children.filter((c) => c != null));
  return node;
};
const picture = (id) => {
  const holder = document.createElement("span");
  holder.innerHTML = `<svg viewBox="0 0 64 60" aria-hidden="true">${PICTURES[id]}</svg>`; // fixed text from above
  return holder.firstChild;
};

const carName = (car) => `${FORMS.owner.options[car.owner]}, ${FORMS.damage.options[car.damage].toLowerCase()}`;
const answer = (id, data) => {
  if (id === "cars") return data.cars.length === 1 ? carName(data.cars[0]) : `${data.cars.length} vehicles`;
  if (id === "amount") return euro(data.amount);
  return FORMS[id].options?.[data[id]] ?? data[id] ?? "";
};

/** What stops the user, once they have tried to go on. */
const problem = (snap) =>
  snap.error?.message ??
  snap.blockingError ??
  (snap.hasAttemptedNext ? Object.values(snap.fieldErrors).find(Boolean) : undefined);

function run(engine) {
  let drawn = "";

  /** One line of the route: done, current, still to come, or not needed. */
  function routeStep(step, summary, data, current) {
    const skipped = step.shouldSkip?.({ data }) ?? false;
    // Before the first answer nothing is ruled out, so nothing is crossed out.
    const state = skipped ? (data.kind === "" ? "maybe" : "skipped") : current ? "current" : summary?.status === "completed" ? "done" : "coming";
    const note = skipped ? step.meta.when : state === "done" && step.id !== "review" ? answer(step.id, data) : "";
    const said = { skipped: "Not needed: ", maybe: "", current: "Current: ", done: "Done: ", coming: "" }[state];
    return el(
      "li",
      { className: state },
      el("span", { className: "mark", "aria-hidden": "true" }, state === "done" ? "✓" : ""),
      el("span", { className: "name" }, el("span", { className: "sr" }, said), step.title),
      note ? el("span", { className: "note" }, note) : null
    );
  }

  function drawRoute(snap, data, done) {
    const nested = snap.nestingLevel > 0;
    const root = nested ? snap.rootProgress : snap;
    const find = (list, id) => list.find((s) => s.id === id);
    const rows = claimPath.steps.map((step) => {
      const here = !done && root.steps[root.stepIndex]?.id === step.id;
      const row = routeStep(step, find(root.steps, step.id), data, here);
      if (here && nested) {
        const inner = vehiclePath.steps.map((s) => routeStep(s, find(snap.steps, s.id), snap.data, s.id === snap.stepId));
        row.append(el("ol", {}, ...inner));
      }
      return row;
    });
    $("route-steps").replaceChildren(...rows);
    const count = claimPath.steps.filter((s) => !s.shouldSkip?.({ data })).length;
    const text = data.kind ? `${count} of ${claimPath.steps.length} steps needed` : "Depends on your answers";
    if ($("route-count").textContent !== text) $("route-count").textContent = text;
  }

  function fields(snap) {
    const { stepId: id, data } = snap;
    const labelled = { "aria-labelledby": "claim-question", "aria-describedby": "claim-error" };
    if (id === "review") {
      const rows = snap.steps.filter((s) => s.id !== "review");
      return [el("dl", {}, ...rows.map((s) => el("div", {}, el("dt", {}, s.title), el("dd", {}, answer(s.id, data)))))];
    }
    if (id === "cars") {
      const add = () => engine.startSubPath(vehiclePath, { owner: "", insurer: "", damage: "" });
      return [
        data.cars.length ? el("ul", { className: "cars" }, ...data.cars.map((car) => el("li", {}, carName(car)))) : null,
        el("button", { type: "button", className: "add", onclick: add }, data.cars.length ? "Add another vehicle" : "Add a vehicle"),
        el("p", { className: "hint" }, "Each vehicle opens a short form of its own."),
      ];
    }
    if (id === "police") {
      const oninput = (e) => void engine.setData("police", e.target.value);
      return [el("input", { type: "text", id: "claim-field", value: data.police, autocomplete: "off", oninput, ...labelled })];
    }
    if (id === "amount") {
      const shown = el("output", { htmlFor: "claim-field" }, euro(data.amount));
      const slider = el("input", { type: "range", id: "claim-field", min: 500, max: 40000, step: 500, value: data.amount, "aria-valuetext": euro(data.amount), ...labelled });
      slider.oninput = () => {
        shown.textContent = euro(slider.value);
        slider.setAttribute("aria-valuetext", euro(slider.value));
        void engine.setData("amount", slider.value);
      };
      return [shown, slider, el("p", { className: "hint" }, "Go over €10,000 to add a visit, or over €25,000 to be refused.")];
    }
    const choices = Object.entries(FORMS[id].options).map(([value, label]) =>
      el(
        "button",
        { type: "button", value, "aria-pressed": String(data[id] === value), onclick: () => void engine.setData(id, value) },
        PICTURES[value] ? picture(value) : null,
        label
      )
    );
    return [el("div", { className: "choices", role: "group", "aria-labelledby": "claim-question" }, ...choices)];
  }

  function drawForm(snap, done) {
    const nested = snap.nestingLevel > 0;
    const title = el("h2", { id: "claim-question", tabIndex: -1 }, done ? "Your claim is on its way" : FORMS[snap.stepId].ask);
    const content = done
      ? [el("p", {}, "A real app would now send it to your own server. This one sends nothing."), el("p", {}, "Start again and choose something else to see a different route.")]
      : fields(snap);
    $("claim-body").replaceChildren(
      ...(nested ? [el("p", { className: "inside" }, "Vehicles: adding one")] : []),
      title,
      ...content.filter(Boolean),
      el("p", { id: "claim-error", className: "error", role: "alert" }, done ? "" : (problem(snap) ?? ""))
    );
    const back = $("claim-back");
    const next = $("claim-next");
    back.hidden = done || (snap.isFirstStep && !nested);
    back.disabled = next.disabled = snap.pending !== null;
    if (done) next.textContent = "Start again";
    else if (snap.pending && snap.stepId === "amount") next.textContent = "Checking your policy…";
    else if (snap.isLastStep) next.textContent = nested ? "Add this vehicle" : "Send claim";
    else next.textContent = "Continue";
  }

  function draw() {
    const snap = engine.snapshot();
    if (!snap) return;
    const done = snap.status === "completed";
    const saved = engine.exportState();
    drawRoute(snap, saved.pathStack[0]?.data ?? saved.data, done);

    // Typing and dragging change data only. Redrawing the form then would take the field away mid-use.
    const typed = snap.stepId === "amount" || snap.stepId === "police";
    const place = JSON.stringify([snap.runId, snap.stepId, snap.status]);
    const now = JSON.stringify([place, snap.pending, problem(snap), typed || snap.data]);
    if (now === drawn) return;
    const first = drawn === "";
    const moved = !first && JSON.parse(drawn)[0] !== place;
    const active = document.activeElement;
    const used = $("claim-form").contains(active);
    const value = active?.value;
    drawn = now;
    drawForm(snap, done);
    if (first || snap.pending || !used) {
      if (!first && snap.pending) focusLost = used || focusLost;
      if (first || snap.pending || !focusLost) return;
    }
    focusLost = false;
    // The control that was used has been redrawn, so put focus on what replaced it.
    const again = value && [...$("claim-body").querySelectorAll("button[value]")].find((b) => b.value === value);
    const field = $("claim-body").querySelector("#claim-field, .choices button, .add");
    (moved ? $("claim-question") : (again ?? field ?? $("claim-question")))?.focus({ preventScroll: true });
  }
  let focusLost = false; // the button in use was disabled while a check ran

  $("claim-form").addEventListener("submit", (e) => {
    e.preventDefault();
    void (engine.snapshot()?.status === "completed" ? engine.restart() : engine.next());
  });
  $("claim-back").addEventListener("click", () => void engine.previous());
  engine.subscribe(draw);
  draw();
}

const KEY = "pathwrite-claim-demo-3";
async function boot() {
  try {
    const store = new LocalStorageStore();
    const observers = [persistence({ store, key: KEY, strategy: "onEveryChange" })];
    const { engine } = await restoreOrStart({ store, key: KEY, path: claimPath, initialData, observers });
    run(engine);
  } catch {
    // Storage is blocked: run without saving.
    const engine = new PathEngine();
    await engine.start(claimPath, initialData);
    run(engine);
  }
}
void boot();
