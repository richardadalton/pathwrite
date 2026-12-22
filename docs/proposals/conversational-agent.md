# A conversational front end: an LLM walks the user through a path

Proposal. Status: **draft 2026-12-22**, for discussion. Not part of the 1.0 gate (`STRATEGY.md`).

---

## The idea

Pathwrite is headless: the engine owns the workflow, and a front end only reads snapshots and calls actions. A web form is one front end. A text chat was built on it once before, and it was easy, because the engine already does the hard part.

This proposal takes that one step further. An LLM becomes the front end. It reads the path's state, asks the user for what the current step needs, records the answers, and moves the path on, in text or in voice. The user talks; the engine decides.

The split matters:

- **The engine decides what is valid.** Guards, `fieldErrors`, `shouldSkip`, `StepChoice`, sub-paths and async checks all run inside `next()`, exactly as they do behind a form. The model never judges whether an answer is acceptable.
- **The model decides how to talk.** It phrases questions, accepts answers in any order, explains a blocked step in plain words, and summarises before the end.

A confused model, or a user trying to talk it past a step, still cannot get past a guard, because the guard is code, not an instruction in a prompt.

---

## Why Pathwrite suits this

Most of what a conversational front end needs already exists:

| Need | What already provides it |
|---|---|
| "Can we go on?" | `next()`: on a blocked step it does not move, and the snapshot says why. Since 0.17.0 this is the only check, and it is exactly what a chat loop does. |
| An explanation when blocked | `blockingError` (a guard's reason) and `fieldErrors` / `fieldWarnings`, keyed by field. |
| Answers in any order | `setData` writes to the whole path's data, not just the current step. "I'm Jane, moving to Cork in March" can fill three fields at once, and `shouldSkip` drops steps that no longer apply. |
| Branching | `StepChoice` and sub-paths, unchanged. |
| Slow checks | Async guards and hooks (an eligibility call to an API) run inside `next()`; the error phase and `retry()` cover failures. |
| Coming back later | `@daltonr/pathwrite-store`'s `persistence()` and `restoreOrStart()`, unchanged. A user returns tomorrow and the model can say where they were. |
| Progress | `stepIndex`, `stepCount`, `progress`, and the root progress during a sub-path. |

---

## The gaps

### 1. The engine does not describe its fields

The engine knows which fields have errors, but not which fields a step has, their types, their allowed values, or how to ask for them. A web form carries that in its markup. An LLM needs it as data: without it, the model can only learn a step's fields from the errors it gets after trying `next()`, and it would have to guess types and allowed values.

`PathStep.meta` (`Record<string, unknown>`) already exists and is copied into the snapshot's step summaries, so a description can live there today with no change to core:

```ts
{
  id: "contact",
  title: "Contact details",
  meta: {
    agent: {
      purpose: "How we reach the applicant about this application.",
      fields: {
        email: { type: "string", format: "email", required: true, ask: "What email should we use?" },
        phone: { type: "string", required: false },
        contactPreference: { type: "string", enum: ["email", "phone"], required: true },
      },
    },
  },
  fieldErrors: ({ data }) => ({ /* unchanged */ }),
}
```

If the prototype shows the shape holds up, it could become a proper optional `fields` schema on `PathStep` in core. That would also serve other front ends: generated forms, accessibility labels, documentation. See D1.

### 2. Cancel now deletes saved work

Since 0.17.0 a top-level cancel discards the persisted record (`cancelBehaviour: "discard"`, the default). A model that hears "never mind" and calls cancel would wipe the user's progress. Confirming a cancel well is N10 in `narrowing.md`, still open. Until it is solved, the model gets no cancel tool (D4).

### 3. `goToStep` does not check guards

`goToStep()` jumps without running the current step's guard; `goToStepChecked()` runs it. A model given a free `go_to_step` could skip a step the user never completed. The tool must use `goToStepChecked()`, and only towards steps already visited (D4).

### 4. Final submission must not rest on the model's word

Completing the path runs `onComplete`, which in real workflows submits something. A model that mishears "yes", or is talked into it, should not be able to submit. See D5.

---

## Design

A new headless package, working name `@daltonr/pathwrite-agent`. Like the other adapters it wraps a `PathEngine`, but instead of reactive UI state it exposes **tools**: JSON Schema definitions plus an executor.

```ts
const agent = createPathAgent(engine, { /* options */ });

agent.tools;                      // JSON Schema tool definitions, stable for a given path
await agent.call(name, input);    // runs one tool against the engine, returns a JSON result
agent.state();                    // the same view get_state returns
```

It depends on core only. It does not depend on any LLM SDK: the host passes `agent.tools` to its model and routes tool calls to `agent.call`. The demo binds it to Claude through `@anthropic-ai/sdk` (D2).

### The tools

| Tool | Does | Notes |
|---|---|---|
| `get_state` | Returns the state view below. | Also returned after every other tool, so the model rarely needs to call it. |
| `set_fields({ field: value, ... })` | Validates each value against the field description (type, enum), then calls `setData` for each. | Rejects unknown fields and wrong types with a message, so the model cannot invent fields. Writes to any step's fields, so answers can come early. |
| `next` | Calls `next()` and reports whether the step changed, and if not, why. | The core of the loop. On the last step, see D5. |
| `previous` | Calls `previous()`. | |
| `go_to_step({ stepId })` | Calls `goToStepChecked()`, only to a step already visited. | For "can I change my email?". |

No `cancel` (gap 2). No `start`: the host starts or restores the path.

### What the model sees

A compact view built from the snapshot, not the raw snapshot:

```json
{
  "path": "Job application",
  "status": "idle",
  "step": { "id": "contact", "title": "Contact details", "purpose": "..." },
  "progress": { "step": 3, "of": 6 },
  "fields": {
    "email": { "type": "string", "format": "email", "required": true, "value": null },
    "contactPreference": { "type": "string", "enum": ["email", "phone"], "required": true, "value": "email" }
  },
  "errors": { "email": "Required." },
  "warnings": {},
  "blocked": null,
  "completed": false
}
```

- Only the current step's fields and values are shown, not the whole data object. That keeps each result small and keeps unrelated personal data out of the context. A summary tool for the final read-back is D5's concern.
- `errors` follow the shell's `showErrors` rule: empty until the user has attempted Next on this step. Otherwise the model nags about empty fields before it has even asked the question (D6).
- `blocked` is `blockingError`.

### The loop

1. The host starts or restores the path and sends the model a fixed system prompt plus `agent.tools`.
2. The model reads the state and asks for what the step needs.
3. The user answers. The model calls `set_fields`, then `next`.
4. If the step changed, the model asks the next step's questions. If not, it rephrases the errors or the guard's reason.
5. At the end, the model reads back a summary, and the submission happens as D5 decides.

### Voice

The same loop, with speech-to-text in front and text-to-speech behind. The workflow layer does not change. What changes is the conversation:

- read back values that are easy to mishear, such as names, emails, dates and numbers, before `set_fields`;
- keep turns short;
- confirm before submission (D5 matters more here, because a transcribed "yes" is weaker evidence than a click).

Voice is a demo, not part of the package.

### Using Claude

The demo uses `@anthropic-ai/sdk` with `claude-opus-5-5`:

- tools marked `strict: true`, so tool inputs match their schemas;
- `tool_choice: auto` (Opus 5.5 does not accept a forced tool choice), with the prompt saying when to call which tool;
- adaptive thinking, with `effort` set explicitly and measured: chat turns may do well at `low`;
- the tool definitions and system prompt stay byte-stable, so prompt caching works; state arrives in tool results, never in the system prompt;
- the refusal fallback enabled, and `stop_reason` checked before tool calls run.

Either the SDK's Tool Runner (`client.beta.messages.toolRunner` with `betaZodTool`) or a hand-written loop fits. A hand-written loop is the better start, because D5 needs the host to step in between turns.

---

## Decisions

**D1. Where field descriptions live.**
(a) A convention in `meta.agent`, read by the agent package; no change to core.
(b) A new optional `fields` schema on `PathStep` in core.
*Recommend (a) for the prototype, and (b) only once the prototype shows which properties are needed.* Moving from (a) to (b) is additive.

**D2. Whether the package depends on an LLM SDK.**
*Recommend no:* tools as JSON Schema plus an executor, with the Claude binding in the demo. The package stays zero-dependency like core, and its tests need no network.

**D3. What the model sees.**
*Recommend the compact view above*: the current step only, plus progress. The alternative, the full snapshot and all data, costs tokens on every turn and puts more personal data in the context than the step needs.

**D4. Which navigation the model gets.**
*Recommend `next`, `previous`, and `go_to_step` through `goToStepChecked()` to visited steps only. No cancel until N10 is solved.* If a host wants cancel sooner, it can offer its own button outside the model.

**D5. How the final submission is confirmed.**
(a) The model calls `next` on the last step after asking the user. That relies on the model.
(b) `next` on the last step does not complete the path: it returns `needsConfirmation` with a summary, and the host completes the path only on a real user action, such as a button, or in voice a confirmation checked by host code.
*Recommend (b).* It keeps the one irreversible step out of the model's hands, which is the same principle as the guards.

**D6. When errors are shown to the model.**
*Recommend the `showErrors` rule*: only after an attempted Next on that step, unless the host opts in.

**D7. When to do this.**
*Recommend a prototype in `apps/` now, against the existing job-application workflow (`apps/shared-workflows/demo-workflow-job-application`), and a published package only after 1.0.* The prototype needs no change to any published package, so it cannot affect the 1.0 gate.

---

## Proof

The executor is deterministic and is tested like the rest of Pathwrite:

- example tests for each tool, including the failures: unknown field, wrong type, `go_to_step` to an unvisited step, `next` on the last step under D5;
- a property suite: for any sequence of tool calls, the agent never reaches a step the engine's own guards would have blocked. This reuses the oracle the demo properties already use (run `next()` and see whether the step changed).

The conversation is not deterministic and is checked with an eval rather than tests:

- a small set of scripted users (answers out of order, a wrong email, a change of mind, a user who tries to skip a step, a user who says "cancel");
- scored on: the path completed, the data matches what the user said, no value was invented, no guard was argued past;
- each run calls the model and costs money, so the set stays small and runs only on request.

---

## Order of work

1. **Prototype** in `apps/` with the job-application workflow: `meta.agent` descriptions on its steps, the five tools, a hand-written Claude loop, and a terminal chat.
2. **Settle D1 and D5** from what the prototype shows.
3. **The executor's tests**: examples and the property suite.
4. **A small eval**, with the scripted users above.
5. **After 1.0**: extract `@daltonr/pathwrite-agent`, and decide whether field descriptions move into core.
6. **Voice demo**, on the same loop.

---

## Out of scope

- A UI component. The host owns the chat or voice interface.
- Choosing a speech provider.
- Free-form questions about things outside the path ("what's the salary?"). The host can give the model other tools; this package covers the path.
- Multi-user paths, which are a separate proposal (`multi-user-sync-spec.md`).
