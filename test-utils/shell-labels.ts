import { describe, it, expect, afterEach } from "vitest";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition, ShellLabels, ShellLabelsProp } from "@daltonr/pathwrite-core";
import type { ConfirmShellDriver } from "./confirm-cancel-shell";

/**
 * A PathShell's `labels`, in every state it can be in. Run by all six shells
 * through their confirm-cancel driver, so that none keeps a text of its own.
 */

/** Every label as a text no shell would write itself. */
const LABELS: ShellLabels = {
  back: "«back»",
  next: "«next»",
  complete: "«complete»",
  loading: "«loading»",
  cancel: "«cancel»",
  keep: "«keep»",
  discard: "«discard»",
  noActivePath: "«noActivePath»",
  start: "«start»",
  allDone: "«allDone»",
  startOver: "«startOver»",
  errorTitle: "«errorTitle»",
  errorTitleRepeated: "«errorTitleRepeated»",
  errorMessage: (phase) => `«errorMessage ${phase}»`,
  retry: "«retry»",
  fieldName: (key) => `«fieldName ${key}»`,
  working: "«working»",
  step: (number, total, status) => `«step ${number}/${total} ${status}»`,
};

export function describeShellLabels(shell: string, makeDriver: () => ConfirmShellDriver) {
  describe(`${shell} PathShell: labels`, () => {
    let driver: ConfirmShellDriver | null = null;
    afterEach(() => driver?.unmount());

    async function open(labels?: Partial<ShellLabels>) {
      let broken = true;
      let pass!: () => void;
      const path: PathDefinition = {
        id: "app",
        confirmCancel: "?",
        steps: [
          {
            id: "one",
            title: "1",
            fieldErrors: ({ data }) => (data.ok ? {} : { firstName: "!" }),
            fieldWarnings: () => ({ lastName: "!" }),
            canMoveNext: ({ data }) =>
              !!data.ok && new Promise<boolean>((resolve) => (pass = () => resolve(true))),
          },
          { id: "two", title: "2" },
        ],
        onComplete: () => {
          if (broken) throw new Error("!");
        },
      };
      const engine = new PathEngine();
      driver = makeDriver();
      await driver.mount(engine, path, { labels });
      const see = async (action: () => unknown) => {
        const done = action();
        await driver!.flush();
        return { done, text: driver!.root().textContent ?? "" };
      };
      /** The text in each state of the shell, in the order a user could meet them. */
      const states: Record<string, string> = {};
      states.empty = (await see(() => {})).text;
      await see(() => engine.start(path, {}));
      states.invalid = (await see(() => engine.next())).text;
      await see(() => engine.setData("ok", true));
      const moving = await see(() => engine.next());
      states.busy = moving.text;
      pass();
      await moving.done;
      states.lastStep = (await see(() => {})).text;
      states.failed = (await see(() => engine.next())).text;
      await see(() => engine.retry());
      states.failedAgain = (await see(() => engine.retry())).text;
      await see(() => engine.previous());
      const cancel = Array.from(driver.root().querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === (labels?.cancel ?? "Cancel")
      );
      states.question = (await see(() => cancel!.click())).text;
      broken = false;
      const again = await see(() => engine.next());
      pass();
      await again.done;
      states.completed = (await see(() => engine.next())).text;
      return states;
    }

    it("are used for every text, in every state", async () => {
      const states = await open(LABELS);
      const expected: Record<string, string[]> = {
        empty: ["noActivePath", "start"],
        invalid: ["next", "cancel", "fieldName firstName", "fieldName lastName"],
        busy: ["loading"],
        lastStep: ["back", "complete"],
        failed: ["errorTitle", "errorMessage completing", "retry"],
        failedAgain: ["errorTitleRepeated"],
        question: ["keep", "discard"],
        completed: ["allDone", "startOver"],
      };
      for (const [state, names] of Object.entries(expected))
        for (const name of names) expect(states[state], state).toContain(`«${name}»`);
      // What is left once the labels are taken out has no words in it.
      for (const [state, text] of Object.entries(states)) {
        const rest = text.replace(/«[^»]*»/g, "").replace(/STEP CANCEL|DECOY/g, "");
        expect(rest, state).not.toMatch(/[a-z]{2,}/i);
      }
    });

    it("are English where none, or undefined, is given", async () => {
      const states = await open({ next: undefined, back: "Zurück" });
      expect(states.empty).toContain("No active path.");
      expect(states.invalid).toMatch(/First Name.*Last Name/s);
      expect(states.invalid).toContain("Cancel");
      expect(states.invalid).toContain("Next");
      expect(states.lastStep).toMatch(/Zurück.*Complete/s);
      expect(states.failed).toMatch(
        /Something went wrong\..*Your submission could not be sent\..*Try again/s
      );
      expect(states.failedAgain).toContain("Still having trouble.");
      expect(states.question).toMatch(/Keep.*Discard/s);
      expect(states.completed).toMatch(/All done\..*Start over/s);
    });

    it("can be a function, which follows the open path and step", async () => {
      const labels: ShellLabelsProp = (snapshot) => {
        if (!snapshot) return { start: "«begin»" };
        const { nestingLevel, isLastStep } = snapshot;
        return nestingLevel > 0 ? { next: isLastStep ? "«save»" : "«more»", cancel: "«close»" } : {};
      };
      const path: PathDefinition = { id: "app", steps: [{ id: "one" }, { id: "two" }] };
      const child: PathDefinition = { id: "child", steps: [{ id: "a" }, { id: "b" }] };
      const engine = new PathEngine();
      driver = makeDriver();
      await driver.mount(engine, path, { labels });
      const after = async (action: () => unknown) => {
        await action();
        await driver!.flush();
        return Array.from(driver!.root().querySelectorAll("button"), (b) => b.textContent).join(" ");
      };

      expect(await after(() => {})).toContain("«begin»");
      expect(await after(() => engine.start(path, {}))).toMatch(/Cancel.*Next/);
      expect(await after(() => engine.startSubPath(child, {}))).toMatch(/«close».*«more»/);
      expect(await after(() => engine.next())).toMatch(/«close».*«save»/);
      expect(await after(() => engine.next())).toMatch(/Cancel.*Next/);
    });
  });
}
