import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition } from "@daltonr/pathwrite-core";
import type { ConfirmShellDriver } from "./confirm-cancel-shell";

/**
 * Where keyboard focus is after a move in a web PathShell (B-041). Written once
 * here and run by all five through their confirm-cancel driver.
 */
export function describeShellFocus(shell: string, makeDriver: () => ConfirmShellDriver) {
  describe(`${shell} PathShell: keyboard focus`, () => {
    const cleanups: (() => void)[] = [];
    afterEach(() => cleanups.splice(0).forEach((clean) => clean()));

    // Browsers take focus from a button when it is disabled. jsdom does not.
    beforeEach(() => {
      const observer = new MutationObserver(() => {
        const active = document.activeElement;
        if (active instanceof HTMLButtonElement && active.disabled) active.blur();
      });
      observer.observe(document, { attributes: true, attributeFilter: ["disabled"], subtree: true });
      cleanups.push(() => observer.disconnect());
    });

    const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

    async function open(steps: PathDefinition["steps"], extra: Partial<PathDefinition> = {}) {
      const path: PathDefinition = { id: "app", steps, ...extra };
      const engine = new PathEngine();
      await engine.start(path, {});
      const driver = makeDriver();
      cleanups.push(() => driver.unmount());
      await driver.mount(engine, path, {});
      await driver.flush();
      const settle = async () => {
        await engine.settled();
        await driver.flush();
      };
      const button = (text: string) =>
        Array.from(driver.root().querySelectorAll("button")).find((b) => b.textContent!.trim() === text)!;
      return {
        engine,
        driver,
        settle,
        button,
        body: () => driver.root().querySelector<HTMLElement>(".pw-shell__body")!,
        async press(text: string) {
          button(text).focus();
          button(text).click();
          await driver.flush();
          await settle();
        },
      };
    }

    const two: PathDefinition["steps"] = [
      { id: "one", title: "Your name", onLeave: wait },
      { id: "two", title: "Your address", onLeave: wait },
    ];

    it("stays where it is when the shell appears", async () => {
      const s = await open(two);
      expect(document.activeElement).toBe(document.body);
      expect(s.body().hasAttribute("tabindex")).toBe(false);
    });

    it("goes to the new step's container, labelled with its title, after Next and after Previous", async () => {
      const s = await open(two);
      await s.press("Next");
      expect(document.activeElement).toBe(s.body());
      expect(s.body().getAttribute("role")).toBe("group");
      expect(s.body().getAttribute("aria-label")).toBe("Your address");
      await s.press("Previous");
      expect(document.activeElement).toBe(s.body());
      expect(s.body().getAttribute("aria-label")).toBe("Your name");
    });

    it("goes there too when the move takes no time", async () => {
      const s = await open([{ id: "one" }, { id: "two" }]);
      await s.press("Next");
      expect(document.activeElement).toBe(s.body());
    });

    it("leaves the container unfocusable once focus moves on", async () => {
      const s = await open(two);
      await s.press("Next");
      s.button("Cancel").focus();
      expect(s.body().hasAttribute("tabindex")).toBe(false);
    });

    it("goes back to Next when the step refuses", async () => {
      const s = await open([
        { id: "one", canMoveNext: () => wait().then(() => ({ allowed: false, reason: "Not yet." })) },
        { id: "two" },
      ]);
      await s.press("Next");
      expect(document.activeElement).toBe(s.button("Next"));
    });

    it("goes to Try again after a failure, and stays there when that fails too", async () => {
      let failures = 2;
      const s = await open([
        {
          id: "one",
          onLeave: async () => {
            await wait();
            if (failures-- > 0) throw new Error("offline");
          },
        },
        { id: "two" },
      ]);
      await s.press("Next");
      expect(document.activeElement).toBe(s.button("Try again"));
      await s.press("Try again");
      expect(document.activeElement).toBe(s.button("Try again"));
      await s.press("Try again");
      expect(s.engine.snapshot()?.stepId).toBe("two");
      expect(document.activeElement).toBe(s.body());
    });

    it("goes to the completion panel, and to the first step after Start over", async () => {
      const s = await open([{ id: "one" }], { onComplete: () => wait() });
      await s.press("Complete");
      expect(s.engine.snapshot()?.status).toBe("completed");
      expect(document.activeElement).toBe(s.body());
      await s.press("Start over");
      expect(s.engine.snapshot()?.status).toBe("idle");
      expect(document.activeElement).toBe(s.body());
    });

    it("goes to the step that opened a sub-path when that is cancelled", async () => {
      const s = await open(two);
      await s.engine.startSubPath({ id: "sub", steps: [{ id: "only" }] });
      await s.driver.flush();
      await s.press("Cancel");
      expect(s.engine.snapshot()?.pathId).toBe("app");
      expect(document.activeElement).toBe(s.body());
    });

    it("stays in the step when a control in the step starts the move", async () => {
      const s = await open(two);
      s.button("DECOY").focus();
      await s.engine.next();
      await s.settle();
      expect(s.engine.snapshot()?.stepId).toBe("two");
      // On the control, if the framework kept it for the new step, or else on the container.
      expect(s.body().contains(document.activeElement)).toBe(true);
    });

    it("stays on a control elsewhere on the page", async () => {
      const outside = document.createElement("button");
      document.body.append(outside);
      cleanups.push(() => outside.remove());
      const s = await open(two);
      s.button("Next").focus();
      outside.focus();
      await s.engine.next();
      await s.settle();
      expect(s.engine.snapshot()?.stepId).toBe("two");
      expect(document.activeElement).toBe(outside);
    });

    it("is not taken by a move made before the user has been in the shell", async () => {
      const s = await open(two);
      await s.engine.next();
      await s.settle();
      expect(document.activeElement).toBe(document.body);
    });

    it("is not moved by typing", async () => {
      const s = await open(two);
      s.button("Next").focus();
      await s.engine.setData("name", "Ada");
      await s.settle();
      expect(document.activeElement).toBe(s.button("Next"));
    });
  });
}
