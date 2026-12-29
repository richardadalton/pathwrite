// The home page's live demo: one Pathwrite engine, shown on two screens.
// The path below is the whole workflow. The form and the chat hold no rules.
import { PathEngine, LocalStorageStore, persistence, restoreOrStart } from "./vendor/pathwrite.js";

const KEY = "pathwrite-claim-demo";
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
  Number(data.amount) > 0 ? undefined : "Enter an amount, such as 1200.";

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
        return { allowed: false, reason: `This policy covers up to ${euro(limit)}.` };
      },
    },
    { id: "review", title: "Check and send" },
  ],
};

// What each step asks. Any screen can use this; none of it is a rule.
const QUESTIONS = {
  kind: { ask: "What is the claim for?", options: KINDS },
  injury: { ask: "Was anyone hurt?", options: YES_NO },
  amount: { ask: "Roughly what will it cost to put right?", hint: "In euro. Try 60000 to see it refused." },
  review: { ask: "Is this right?" },
};
const answerText = (id, data) =>
  id === "amount" ? euro(data.amount) : (QUESTIONS[id].options?.[data[id]] ?? "");

const RULES = {
  kind: "fieldErrors: " + claimPath.steps[0].fieldErrors,
  injury: "shouldSkip: " + claimPath.steps[1].shouldSkip,
  amount: String(claimPath.steps[2].canMoveNext).replace(/^async/, "canMoveNext: async"),
  review: "// Nothing left to check. next() completes the path.",
};
// Function text keeps the indentation it has above, apart from its first line.
const dedent = (code) => code.replace(/\n {6}/g, "\n");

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
  let usedChat = false; // which screen was used last, so focus stays on it
  let drawn = "";

  const send = async (id, value) => {
    usedChat = true;
    if (value !== undefined) await engine.setData(id, value);
    await engine.next();
  };

  function drawForm(snap, done) {
    $("claim-progress").replaceChildren(
      ...snap.steps.map((s) =>
        el("li", { className: s.status, ...(s.status === "current" && !done ? { "aria-current": "step" } : {}) }, s.title)
      )
    );
    const { stepId: id, data } = snap;
    const body = $("claim-body");
    if (done) {
      body.replaceChildren(
        el("h3", { tabIndex: -1 }, "Claim sent"),
        el("p", {}, "A real app would now pass these answers to your own system. This demo sends nothing.")
      );
    } else if (id === "review") {
      body.replaceChildren(
        el("h3", { tabIndex: -1 }, "Check your claim"),
        el(
          "dl",
          {},
          ...snap.steps
            .filter((s) => s.id !== "review")
            .flatMap((s) => [el("dt", {}, s.title), el("dd", {}, answerText(s.id, data))])
        )
      );
    } else {
      const q = QUESTIONS[id];
      const error = problem(snap);
      const described = error ? "claim-error" : q.hint ? "claim-hint" : "";
      const field = q.options
        ? el(
            "div",
            { className: "choices" },
            ...Object.entries(q.options).map(([value, label]) =>
              el(
                "label",
                {},
                el("input", {
                  type: "radio",
                  name: id,
                  value,
                  checked: data[id] === value,
                  onchange: () => ((usedChat = false), engine.setData(id, value)),
                }),
                label
              )
            )
          )
        : el("input", {
            id: "claim-amount",
            type: "text",
            inputMode: "numeric",
            autocomplete: "off",
            value: data[id] ?? "",
            oninput: (e) => ((usedChat = false), engine.setData(id, e.target.value.replace(/[^\d.]/g, ""))),
          });
      body.replaceChildren(
        el(
          "fieldset",
          { "aria-describedby": described },
          el("legend", {}, q.options ? q.ask : el("label", { htmlFor: "claim-amount" }, q.ask)),
          q.hint ? el("p", { id: "claim-hint", className: "hint" }, q.hint) : null,
          field
        ),
        ...(error ? [el("p", { id: "claim-error", className: "error", role: "alert" }, error)] : [])
      );
    }
    const back = $("claim-back");
    const next = $("claim-next");
    back.hidden = done || snap.isFirstStep;
    back.disabled = next.disabled = snap.pending !== null;
    next.textContent = done ? "Start again" : snap.pending ? "Checking…" : snap.isLastStep ? "Send claim" : "Next";
  }

  function drawChat(snap, done) {
    const says = (who, text) => el("li", { className: who }, text);
    const log = [says("them", "Hi, let's get your claim started.")];
    for (const s of snap.steps) {
      if (s.id === "review") {
        if (s.status === "upcoming") continue;
        log.push(says("them", "Thanks. Shall I send it?"));
        if (done) log.push(says("me", "Send it"), says("them", "Done. Your claim has been sent."));
        continue;
      }
      if (s.status === "upcoming") continue;
      log.push(says("them", QUESTIONS[s.id].ask));
      if (s.status === "completed" || done) log.push(says("me", answerText(s.id, snap.data)));
    }
    const error = done ? undefined : problem(snap);
    if (snap.pending && snap.stepId === "amount") log.push(says("them", "One moment, checking your policy…"));
    else if (error) log.push(says("them refused", error));
    const list = $("chat-log");
    list.replaceChildren(...log);
    list.scrollTop = list.scrollHeight;

    const reply = $("chat-reply");
    const q = QUESTIONS[snap.stepId];
    const quick = (label, onclick) => el("button", { type: "button", onclick, disabled: snap.pending !== null }, label);
    if (done) reply.replaceChildren(quick("Start again", () => ((usedChat = true), engine.restart())));
    else if (snap.stepId === "review") reply.replaceChildren(quick("Send it", () => send()));
    else if (q.options)
      reply.replaceChildren(
        ...Object.entries(q.options).map(([value, label]) => quick(label, () => send(snap.stepId, value)))
      );
    else {
      const box = el("input", { type: "text", inputMode: "numeric", autocomplete: "off", placeholder: "Amount in euro", "aria-label": "Reply with an amount in euro", disabled: snap.pending !== null, value: snap.data.amount ?? "" });
      reply.replaceChildren(
        el(
          "form",
          { onsubmit: (e) => (e.preventDefault(), void send("amount", box.value.replace(/[^\d.]/g, ""))) },
          box,
          el("button", { type: "submit", disabled: snap.pending !== null }, "Reply")
        )
      );
    }
  }

  function draw() {
    const snap = engine.snapshot();
    if (!snap) return;
    const done = snap.status === "completed";
    // Typing changes data only. Redrawing then would take the text box away mid-word.
    const now = JSON.stringify([snap.stepId, snap.status, snap.pending, problem(snap), snap.steps.length, snap.runId]);
    const first = drawn === "";
    const { stepId, data } = snap;
    if (now === drawn) {
      const q = QUESTIONS[stepId];
      if (q.options) for (const r of $("claim-body").querySelectorAll("input")) r.checked = r.value === data[stepId];
      const other = usedChat ? $("claim-amount") : $("chat-reply").querySelector("input");
      if (other && other !== document.activeElement) other.value = data.amount ?? "";
      return;
    }
    const inForm = $("claim-form").contains(document.activeElement);
    const inChat = $("chat").contains(document.activeElement);
    drawn = now;
    drawForm(snap, done);
    drawChat(snap, done);
    $("rule-code").textContent = dedent(RULES[stepId]);
    if (first || snap.pending) return;
    // The control that was used has been redrawn, so put focus on its successor.
    if (usedChat && (inChat || document.activeElement === document.body)) $("chat-reply").querySelector("input, button")?.focus({ preventScroll: true });
    else if (!usedChat && (inForm || document.activeElement === document.body)) $("claim-body").querySelector("input:checked, input, h3")?.focus({ preventScroll: true });
  }

  $("claim-form").addEventListener("submit", (e) => {
    e.preventDefault();
    usedChat = false;
    void (engine.snapshot()?.status === "completed" ? engine.restart() : engine.next());
  });
  $("claim-back").addEventListener("click", () => ((usedChat = false), void engine.previous()));
  engine.subscribe(draw);
  draw();
}

const initialData = { kind: "", injury: "", amount: "" };
async function boot() {
  try {
    const store = new LocalStorageStore();
    const observers = [persistence({ store, key: KEY, strategy: "onEveryChange" })];
    const { engine, restored } = await restoreOrStart({ store, key: KEY, path: claimPath, initialData, observers });
    $("claim-restored").hidden = !restored;
    run(engine);
  } catch {
    // Storage is blocked: run without saving.
    const engine = new PathEngine();
    await engine.start(claimPath, initialData);
    run(engine);
  }
}
void boot();
