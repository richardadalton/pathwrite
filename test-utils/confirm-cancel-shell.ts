import { describe, it, expect, afterEach, vi } from "vitest";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition, PathSnapshot, ShellLabels } from "@daltonr/pathwrite-core";

/**
 * Confirming a cancel in a PathShell (docs/proposals/confirm-cancel.md).
 * Written once here and run by all six shells through a small driver each, so
 * that no shell can behave differently from the others.
 *
 * Buttons are found by their text, which every shell is given or defaults to.
 */

export interface ConfirmShellProps {
  confirm?: (message: string, snapshot: PathSnapshot) => boolean | Promise<boolean>;
  labels?: Partial<ShellLabels>;
  /** Replace the footer with one button, "FOOTER CANCEL", that calls the `cancel` action it is given. */
  customFooter?: boolean;
}

export interface ConfirmShellDriver {
  /**
   * Mount PathShell on `engine`, with autoStart off. Every step (CONFIRM_STEP_KEYS) renders:
   * an element with `data-pw-step="<key>"`; a "STEP CANCEL" button that calls
   * the `cancel` from usePathContext(); and a decoy button with the class
   * `pw-shell__btn--cancel`, as a shell nested in the step would have.
   */
  mount(engine: PathEngine, path: PathDefinition, props: ConfirmShellProps): Promise<void>;
  root(): HTMLElement;
  flush(): Promise<void>;
  swapEngine(engine: PathEngine): Promise<void>;
  unmount(): void;
}

export const CONFIRM_STEP_KEYS = ["app:one", "app:two", "sub:only", "plain:only"];

const QUESTION = "Discard this application?";
const app: PathDefinition = { id: "app", confirmCancel: QUESTION, steps: [{ id: "one" }, { id: "two" }] };
const form: PathDefinition = { ...app, steps: [{ id: "one" }] };
const sub: PathDefinition = { id: "sub", confirmCancel: "Discard this address?", steps: [{ id: "only" }] };
const plain: PathDefinition = { id: "plain", steps: [{ id: "only" }] };

export function describeConfirmCancel(
  shell: string,
  makeDriver: () => ConfirmShellDriver,
  /** React Native has no keyboard focus or Escape to manage, and announces the panel instead. */
  platform: "dom" | "native" = "dom"
) {
  describe(`${shell} PathShell: confirming a cancel`, () => {
    const drivers: ConfirmShellDriver[] = [];
    afterEach(() => drivers.splice(0).forEach((d) => d.unmount()));

    async function open(
      path: PathDefinition = app,
      props: ConfirmShellProps = {},
      engine = new PathEngine()
    ) {
      if (!engine.snapshot()) await engine.start(path, {});
      const driver = makeDriver();
      drivers.push(driver);
      await driver.mount(engine, path, props);
      await driver.flush();
      const button = (text: string) =>
        Array.from(driver.root().querySelectorAll<HTMLButtonElement>("button")).find(
          (b) => (b.textContent ?? "").trim() === text
        );
      const press = async (text: string) => {
        const b = button(text);
        if (!b) throw new Error(`no "${text}" button in: ${driver.root().textContent}`);
        b.focus();
        b.click();
        await driver.flush();
      };
      const act = async (action: () => unknown) => {
        await action();
        await driver.flush();
      };
      const text = () => driver.root().textContent ?? "";
      const step = () => driver.root().querySelector<HTMLElement>("[data-pw-step]");
      /** What is where the footer goes. */
      const showing = () => (button("Keep") ? "question" : button("Cancel") ? "footer" : "neither");
      return { engine, driver, button, press, act, text, step, showing };
    }

    for (const [layout, path] of [
      ["wizard", app],
      ["form", form],
    ] as const) {
      it(`swaps the ${layout} footer for the question, and Discard cancels`, async () => {
        const s = await open(path);
        const node = s.step();
        const cancel = s.button("Cancel");
        expect(s.text()).not.toContain(QUESTION);
        await s.press("Cancel");
        expect(s.text()).toContain(QUESTION);
        // A framework may reuse the footer's elements for the panel. Focus
        // would then never move, and a screen reader would say nothing.
        expect(s.button("Keep"), "Keep is a new button, not Cancel renamed").not.toBe(cancel);
        expect(s.showing()).toBe("question");
        expect(s.button("Cancel")).toBeUndefined();
        expect(s.button("Next") ?? s.button("Complete")).toBeUndefined();
        expect(s.engine.snapshot()?.stepId).toBe("one");
        expect(node, "the step has rendered").not.toBeNull();
        expect(s.step(), "the step is not re-created").toBe(node);
        await s.press("Discard");
        expect(s.engine.snapshot()).toBeNull();
        expect(s.text()).toContain("No active path.");
      });
    }

    it("brings the footer back on Keep, and can ask again", async () => {
      const s = await open();
      await s.press("Cancel");
      await s.press("Keep");
      expect(s.showing()).toBe("footer");
      expect(s.text()).not.toContain(QUESTION);
      expect(s.engine.snapshot()?.stepId).toBe("one");
      await s.press("Cancel");
      expect(s.showing()).toBe("question");
      await s.press("Discard");
      expect(s.engine.snapshot()).toBeNull();
    });

    it("cancels at once when the path has no question", async () => {
      const confirm = vi.fn(() => false);
      const s = await open(plain, { confirm });
      await s.press("Cancel");
      expect(s.engine.snapshot()).toBeNull();
      expect(confirm).not.toHaveBeenCalled();
    });

    it("uses the labels it is given", async () => {
      const s = await open(app, { labels: { keep: "Weiter", discard: "Verwerfen" } });
      await s.press("Cancel");
      expect(s.button("Keep") ?? s.button("Discard")).toBeUndefined();
      await s.press("Weiter");
      await s.press("Cancel");
      await s.press("Verwerfen");
      expect(s.engine.snapshot()).toBeNull();
    });

    it("asks a sub-path its own question, or none", async () => {
      const s = await open();
      await s.act(() => s.engine.startSubPath(sub));
      await s.press("Cancel");
      expect(s.text()).toContain("Discard this address?");
      await s.press("Discard");
      expect(s.engine.snapshot()?.pathId).toBe("app");
      expect(s.showing()).toBe("footer");
      await s.act(() => s.engine.startSubPath(plain));
      await s.press("Cancel");
      expect(s.engine.snapshot()?.pathId).toBe("app");
      expect(s.showing()).toBe("footer");
    });

    it("keeps the question through edits and a move to another step", async () => {
      const s = await open();
      await s.press("Cancel");
      await s.act(() => s.engine.setData("name", "Ada"));
      await s.act(() => s.engine.next());
      expect(s.engine.snapshot()?.stepId).toBe("two");
      expect(s.showing()).toBe("question");
      await s.press("Discard");
      expect(s.engine.snapshot()).toBeNull();
    });

    it("disables Discard, not Keep, while a navigation is in flight", async () => {
      let release!: (ok: boolean) => void;
      const s = await open({
        ...app,
        steps: [{ id: "one", canMoveNext: () => new Promise<boolean>((r) => (release = r)) }, { id: "two" }],
      });
      await s.press("Cancel");
      const moving = s.engine.next();
      await s.driver.flush();
      expect(s.button("Discard")?.disabled).toBe(true);
      expect(s.button("Keep")?.disabled).toBe(false);
      release(true);
      await s.act(() => moving);
      expect(s.button("Discard")?.disabled).toBe(false);
    });

    const failing: PathDefinition = {
      ...app,
      steps: [
        {
          id: "one",
          onLeave: () => {
            throw new Error("offline");
          },
        },
        { id: "two" },
      ],
    };
    const drops: [string, PathDefinition, (e: PathEngine) => unknown, "footer" | "neither"][] = [
      ["the path is restarted", app, (e) => e.restart(), "footer"],
      ["another path starts", app, (e) => e.start(plain), "footer"],
      ["a sub-path opens", app, (e) => e.startSubPath(plain), "footer"],
      ["a navigation fails", failing, (e) => e.next(), "neither"],
      ["the path completes", form, (e) => e.next(), "neither"],
      ["the path is cancelled from code", app, (e) => e.cancel(), "neither"],
    ];
    for (const [what, path, action, then] of drops) {
      it(`drops the question when ${what}`, async () => {
        const s = await open(path);
        await s.press("Cancel");
        expect(s.showing()).toBe("question");
        await s.act(() => action(s.engine));
        expect(s.text()).not.toContain(QUESTION);
        expect(s.showing()).toBe(then);
      });
    }

    it("does not bring a dropped question back, and can ask it again", async () => {
      const s = await open();
      await s.press("Cancel");
      await s.act(() => s.engine.startSubPath(plain));
      await s.act(() => s.engine.cancel());
      expect(s.showing()).toBe("footer");
      await s.press("Cancel");
      expect(s.showing()).toBe("question");
      await s.press("Discard");
      expect(s.engine.snapshot()).toBeNull();
    });

    it("drops the question when it is given another engine", async () => {
      const s = await open();
      const other = new PathEngine();
      await other.start(app, {});
      await s.press("Cancel");
      await s.driver.swapEngine(other);
      await s.driver.flush();
      expect(s.showing()).toBe("footer");
      await s.press("Cancel");
      await s.press("Discard");
      expect(other.snapshot()).toBeNull();
      expect(s.engine.snapshot()?.pathId).toBe("app");
    });

    it("drops the question when it unmounts, so the next shell on the engine can ask", async () => {
      const first = await open();
      await first.press("Cancel");
      drivers.splice(0).forEach((d) => d.unmount());
      const second = await open(app, {}, first.engine);
      expect(second.showing()).toBe("footer");
      await second.press("Cancel");
      expect(second.showing()).toBe("question");
    });

    it("asks through `confirm` instead when the app supplies it", async () => {
      const answers: ((yes: boolean) => void)[] = [];
      const confirm = vi.fn<(message: string, snapshot: PathSnapshot) => Promise<boolean>>(
        () => new Promise((r) => answers.push(r))
      );
      const s = await open(app, { confirm });
      await s.press("Cancel");
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm.mock.calls[0][0]).toBe(QUESTION);
      expect(confirm.mock.calls[0][1]).toMatchObject({ pathId: "app", runId: s.engine.snapshot()!.runId });
      expect(s.showing()).toBe("footer");
      await s.act(() => answers[0](false));
      expect(s.engine.snapshot()?.pathId).toBe("app");
      await s.press("Cancel");
      await s.act(() => answers[1](true));
      expect(s.engine.snapshot()).toBeNull();
    });

    it("never applies a late yes to another engine", async () => {
      let answer!: (yes: boolean) => void;
      const s = await open(app, { confirm: () => new Promise<boolean>((r) => (answer = r)) });
      const other = new PathEngine();
      await other.start(app, {});
      await s.press("Cancel");
      await s.driver.swapEngine(other);
      await s.act(() => answer(true));
      expect(other.snapshot()?.pathId).toBe("app");
    });

    it("does not ask for a cancel from a step or a custom footer", async () => {
      const confirm = vi.fn(() => false);
      const inStep = await open(app, { confirm });
      await inStep.press("STEP CANCEL");
      expect(inStep.engine.snapshot()).toBeNull();
      const inFooter = await open(app, { confirm, customFooter: true });
      await inFooter.press("FOOTER CANCEL");
      expect(inFooter.engine.snapshot()).toBeNull();
      expect(confirm).not.toHaveBeenCalled();
    });

    if (platform === "dom") {
      const panel = (root: HTMLElement) => root.querySelector<HTMLElement>(".pw-shell__confirm")!;

      it("labels the panel with the question, focuses Keep, and gives focus back to Cancel", async () => {
        const s = await open();
        await s.press("Cancel");
        expect(panel(s.driver.root()).getAttribute("role")).toBe("group");
        expect(panel(s.driver.root()).getAttribute("aria-label")).toBe(QUESTION);
        expect(document.activeElement?.textContent?.trim()).toBe("Keep");
        await s.press("Keep");
        expect(document.activeElement).toBe(s.button("Cancel"));
      });

      it("keeps on Escape, without the key reaching a dialog around the shell", async () => {
        const s = await open();
        const outer = vi.fn();
        document.addEventListener("keydown", outer);
        try {
          await s.press("Cancel");
          const key = (k: string) =>
            document.activeElement!.dispatchEvent(
              new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })
            );
          key("a");
          await s.driver.flush();
          expect(s.showing()).toBe("question");
          expect(outer).toHaveBeenCalledTimes(1);
          key("Escape");
          await s.driver.flush();
          expect(s.showing()).toBe("footer");
          expect(outer).toHaveBeenCalledTimes(1);
          expect(document.activeElement).toBe(s.button("Cancel"));
          expect(s.engine.snapshot()?.pathId).toBe("app");
        } finally {
          document.removeEventListener("keydown", outer);
        }
      });
    }
  });
}
