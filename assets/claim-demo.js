// The home page's live claim: one Pathwrite engine, drawn as the form at the top
// of the page and as the chat on the phone further down.
// The path below is the whole workflow. The form and the chat hold no rules.
import { PathEngine, LocalStorageStore, persistence, restoreOrStart } from "./vendor/pathwrite.js";

const KEY = "pathwrite-claim-demo-2";
const KINDS = { car: "Car", home: "Home", travel: "Travel" };
const YES_NO = { yes: "Yes", no: "No" };
const euro = (n) => "€" + Number(n).toLocaleString("en-IE");

// Stands in for a call to the insurer's own system.
const policies = {
  coverLimit: async (kind) => {
    await new Promise((done) => setTimeout(done, 600));
    return { car: 20000, home: 50000, travel: 5000 }[kind];
  },
};

const amountError = (data) =>
  Number(data.amount) > 0 ? undefined : "Tell us roughly how much, such as 1200.";

const claimPath = {
  id: "claim",
  steps: [
    {
      id: "kind",
      title: "What happened",
      fieldErrors: ({ data }) => ({
        kind: data.kind ? undefined : "Choose what the claim is for.",
      }),
    },
    {
      id: "injury",
      title: "Injuries",
      shouldSkip: ({ data }) => data.kind !== "car",
      fieldErrors: ({ data }) => ({
        injury: data.injury ? undefined : "Tell us whether anyone was hurt.",
      }),
    },
    {
      id: "amount",
      title: "Cost",
      fieldErrors: ({ data }) => ({ amount: amountError(data) }),
      canMoveNext: async ({ data }) => {
        if (amountError(data)) return false;
        const limit = await policies.coverLimit(data.kind);
        if (Number(data.amount) <= limit) return true;
        return { allowed: false, reason: `Your ${KINDS[data.kind].toLowerCase()} policy covers up to ${euro(limit)}.` };
      },
    },
    { id: "review", title: "Check and send" },
  ],
};

// What each step asks. Any screen can use this; none of it is a rule.
const QUESTIONS = {
  kind: { ask: "What are you claiming for?", options: KINDS },
  injury: { ask: "Was anyone hurt?", options: YES_NO },
  amount: { ask: "How much will it cost?" },
  review: { ask: "Ready to send?" },
};
const answerText = (id, data) =>
  id === "amount" ? euro(data.amount) : (QUESTIONS[id].options?.[data[id]] ?? "");

const PICTURES = {
  car: '<path class="fill" d="M9 33h46v11H9z"/><path d="M8 44V34l5-3 6-12h25l8 12 5 3v10z"/><path d="M17 31h31M32 19v12"/><circle cx="19" cy="44" r="5.5"/><circle cx="46" cy="44" r="5.5"/>',
  home: '<path class="fill" d="M26 36h12v16H26z"/><path d="M8 30 32 10l24 20M14 26v26h36V26M26 52V36h12v16"/>',
  travel: '<path class="fill" d="M10 32h44v9H10z"/><rect x="10" y="20" width="44" height="32" rx="4"/><path d="M24 20v-6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v6M10 32h44M10 41h44"/>',
};
const picture = (id) => {
  const span = document.createElement("span");
  span.innerHTML = `<svg viewBox="0 0 64 60" aria-hidden="true">${PICTURES[id]}</svg>`; // fixed text from above
  return span.firstChild;
};

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in node ? (node[k] = v) : node.setAttribute(k, v);
  node.append(...children.filter((c) => c != null));
  return node;
};

/** What stops the user, once they have tried to go on. */
const problem = (snap) =>
  snap.error?.message ??
  snap.blockingError ??
  (snap.hasAttemptedNext ? Object.values(snap.fieldErrors).find(Boolean) : undefined);

function run(engine) {
  let drawn = "";
  let lastUsed; // the screen the last answer came from
  const answer = async (id, value) => {
    await engine.setData(id, value);
    await engine.next();
  };

  function drawForm(snap, done) {
    const { stepId: id, data } = snap;
    const heading = (text) => el("h2", { tabIndex: -1 }, text);
    const error = problem(snap);
    let content;
    if (done) {
      content = [
        el("p", { className: "tick", "aria-hidden": "true" }, "\u2713"),
        heading("Your claim is on its way"),
        el("p", {}, "A real app would now hand it to your own system. This one sends nothing."),
      ];
    } else if (id === "review") {
      const rows = snap.steps.filter((s) => s.id !== "review");
      content = [
        heading("Check your claim"),
        el("dl", {}, ...rows.map((s) => el("div", {}, el("dt", {}, s.title), el("dd", {}, answerText(s.id, data))))),
      ];
    } else if (id === "amount") {
      const shown = el("output", { htmlFor: "claim-amount" }, euro(data.amount || 0));
      const slider = el("input", {
        id: "claim-amount",
        type: "range",
        min: 0,
        max: 60000,
        step: 500,
        value: data.amount || 0,
        "aria-labelledby": "claim-question",
        "aria-describedby": "claim-error",
        "aria-valuetext": euro(data.amount || 0),
        oninput: () => {
          shown.textContent = euro(slider.value);
          slider.setAttribute("aria-valuetext", euro(slider.value));
          void engine.setData("amount", slider.value);
        },
      });
      const h = heading(QUESTIONS.amount.ask);
      h.id = "claim-question";
      content = [h, shown, slider];
    } else {
      const h = heading(QUESTIONS[id].ask);
      h.id = "claim-question";
      const choice = ([value, label]) =>
        el(
          "button",
          { type: "button", "aria-pressed": String(data[id] === value), onclick: () => answer(id, value) },
          PICTURES[value] ? picture(value) : null,
          label
        );
      content = [h, el("div", { className: `choices ${id}`, role: "group", "aria-labelledby": "claim-question" }, ...Object.entries(QUESTIONS[id].options).map(choice))];
    }
    $("claim-body").replaceChildren(...content, el("p", { id: "claim-error", className: "error", role: "alert" }, done ? "" : (error ?? "")));
    $("claim-bar").style.width = `${done ? 100 : 8 + snap.progress * 84}%`;
    $("claim-step").textContent = done ? "Sent" : `Step ${snap.stepIndex + 1} of ${snap.stepCount}`;

    const back = $("claim-back");
    const next = $("claim-next");
    back.hidden = done || snap.isFirstStep;
    // Choosing an answer moves on by itself, unless the user has come back to change one.
    next.hidden = !done && !!QUESTIONS[id].options && !data[id];
    back.disabled = next.disabled = snap.pending !== null;
    next.textContent = done ? "Start again" : snap.pending ? "Checking your policy\u2026" : snap.isLastStep ? "Send claim" : "Continue";
  }

  function drawChat(snap, done) {
    const says = (who, text) => el("li", { className: who }, text);
    const log = [says("them", "Hi, it\u2019s Harbour. Let\u2019s get your claim started.")];
    for (const s of snap.steps) {
      if (s.status === "upcoming") continue;
      log.push(says("them", QUESTIONS[s.id].ask));
      if (s.status === "completed" || done) log.push(says("me", s.id === "review" ? "Send it" : answerText(s.id, snap.data)));
    }
    if (done) log.push(says("them", "Done. Your claim is on its way."));
    else if (snap.pending && snap.stepId === "amount") log.push(says("them", "One moment, checking your policy\u2026"));
    else if (problem(snap)) log.push(says("them", problem(snap)));
    const list = $("chat-log");
    list.replaceChildren(...log);
    list.scrollTop = list.scrollHeight;

    const reply = $("chat-reply");
    const busy = snap.pending !== null;
    const quick = (label, onclick) => el("button", { type: "button", onclick, disabled: busy }, label);
    const options = QUESTIONS[snap.stepId].options;
    if (done) reply.replaceChildren(quick("Start again", () => engine.restart()));
    else if (snap.stepId === "review") reply.replaceChildren(quick("Send it", () => engine.next()));
    else if (options) reply.replaceChildren(...Object.entries(options).map(([value, label]) => quick(label, () => answer(snap.stepId, value))));
    else {
      const box = el("input", { type: "text", inputMode: "numeric", autocomplete: "off", placeholder: "Amount in euro", "aria-label": "Amount in euro", disabled: busy });
      const send = (e) => (e.preventDefault(), void answer("amount", box.value.replace(/[^\d.]/g, "")));
      reply.replaceChildren(el("form", { onsubmit: send }, box, el("button", { type: "submit", disabled: busy }, "Send")));
    }
  }

  function draw() {
    const snap = engine.snapshot();
    if (!snap) return;
    const done = snap.status === "completed";
    // Moving the slider changes data only. Redrawing then would take it away mid-drag.
    const now = JSON.stringify([snap.stepId, snap.status, snap.pending, problem(snap), snap.runId]);
    if (now === drawn) return;
    const first = drawn === "";
    const used = ["claim-form", "chat"].find((id) => $(id).contains(document.activeElement)) ?? lastUsed;
    if (!first) lastUsed = used;
    drawn = now;
    drawForm(snap, done);
    drawChat(snap, done);
    if (first || snap.pending) return;
    // The control that was used has been redrawn, so put focus on what replaced it.
    const inForm = problem(snap) && snap.stepId === "amount" ? $("claim-amount") : $("claim-body").querySelector("h2");
    if (used === "claim-form") inForm.focus({ preventScroll: true });
    if (used === "chat") $("chat-reply").querySelector("input, button")?.focus({ preventScroll: true });
  }

  $("claim-form").addEventListener("submit", (e) => {
    e.preventDefault();
    void (engine.snapshot()?.status === "completed" ? engine.restart() : engine.next());
  });
  $("claim-back").addEventListener("click", () => void engine.previous());
  engine.subscribe(draw);
  draw();
}

const initialData = { kind: "", injury: "", amount: "1500" };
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
