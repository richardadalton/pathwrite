import { afterEach, describe, expect, it } from "vitest";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition } from "@daltonr/pathwrite-core";
import type { ConfirmShellDriver } from "./confirm-cancel-shell";

/**
 * What a web PathShell tells a screen reader (B-037). Written once here and run
 * by all five through the driver their confirm-cancel tests already have. React
 * Native has its own rules: packages/react-native-adapter/test/accessibility.test.ts.
 *
 * These check the markup. Only a real screen reader can say how it sounds.
 */
export function describeShellAccessibility(shell: string, makeDriver: () => ConfirmShellDriver) {
  describe(`${shell} PathShell: what a screen reader is told`, () => {
    const drivers: ConfirmShellDriver[] = [];
    afterEach(() => drivers.splice(0).forEach((d) => d.unmount()));

    async function open(path: PathDefinition, data = {}) {
      const engine = new PathEngine({ hasPersistence: true });
      await engine.start(path, data);
      const driver = makeDriver();
      drivers.push(driver);
      await driver.mount(engine, path, {});
      await driver.flush();
      const all = <E extends HTMLElement = HTMLElement>(selector: string) =>
        Array.from(driver.root().querySelectorAll<E>(selector));
      const act = async (action: () => unknown) => {
        await action();
        await driver.flush();
      };
      return { engine, all, act, alerts: () => all('[role="alert"]') };
    }

    /** Whether anything inside `node` changes while `action` runs: a live region that changes is read out. */
    async function changes(node: Node, action: () => Promise<unknown>) {
      let changed = false;
      // Comments are not read out. Angular writes debugging notes in them.
      const look = (records: MutationRecord[]) => {
        changed ||= records.some((r) => r.target.nodeType !== Node.COMMENT_NODE);
      };
      const observer = new MutationObserver(look);
      observer.observe(node, { childList: true, characterData: true, subtree: true });
      await action();
      look(observer.takeRecords());
      observer.disconnect();
      return changed;
    }

    const two: PathDefinition = {
      id: "app",
      steps: [
        { id: "one", title: "One" },
        { id: "two", title: "Two" },
      ],
    };

    it("the progress steps are a list, with the current one marked", async () => {
      const s = await open(two);
      const items = () => s.all('.pw-shell__header [role="list"] > [role="listitem"]');
      const current = () => s.all('.pw-shell__header [aria-current="step"]').map((e) => e.textContent);
      expect(items().length).toBe(2);
      expect(current().length).toBe(1);
      expect(current()[0]).toContain("One");

      await s.act(() => s.engine.next());
      expect(items().length).toBe(2);
      expect(current().length).toBe(1);
      expect(current()[0]).toContain("Two");
    });

    it("so are the root path's steps during a sub-path", async () => {
      const s = await open(two);
      await s.act(() => s.engine.startSubPath({ id: "sub", steps: [{ id: "only" }] }));
      expect(s.all('.pw-shell__root-progress [role="list"] > [role="listitem"]').length).toBe(2);
      const current = s.all('.pw-shell__root-progress [aria-current="step"]');
      expect(current.length).toBe(1);
      expect(current[0].textContent).toContain("One");
    });

    it("the validation summary is an alert, and still a list", async () => {
      const s = await open({
        id: "app",
        steps: [{ id: "one", fieldErrors: () => ({ name: "Enter a name." }) }, { id: "two" }],
      });
      expect(s.alerts()).toEqual([]);
      await s.act(() => s.engine.next());
      expect(s.alerts().length).toBe(1);
      expect(s.alerts()[0].textContent).toContain("Enter a name.");
      const list = s.alerts()[0].querySelector("ul.pw-shell__validation");
      expect(list, "the list keeps its own role").not.toBeNull();
      expect(list!.hasAttribute("role")).toBe(false);
    });

    it("typing does not make unchanged messages be read out again", async () => {
      const s = await open({
        id: "app",
        steps: [
          {
            id: "one",
            fieldErrors: () => ({ name: "Enter a name." }),
            fieldWarnings: () => ({ email: "Unusual address." }),
          },
          { id: "two" },
        ],
      });
      await s.act(() => s.engine.next());
      const region = (role: string) => s.all(`[role="${role}"]`)[0];
      const typing = () => s.act(() => s.engine.setData("other", "x"));
      expect(await changes(region("alert"), typing), "the errors").toBe(false);
      expect(await changes(region("status"), typing), "the warnings").toBe(false);
    });

    it("warnings are polite, in a region that was there before them", async () => {
      const s = await open({
        id: "app",
        steps: [
          { id: "one", fieldWarnings: ({ data }) => (data.odd ? { email: "Unusual address." } : {}) },
          { id: "two" },
        ],
      });
      const [region, ...others] = s.all('[role="status"]');
      expect(others).toEqual([]);
      expect(region.textContent!.trim()).toBe("");
      // Takes no room while empty: the shell is a flex column with a gap.
      expect(region.style.position).toBe("absolute");

      await s.act(() => s.engine.setData("odd", true));
      expect(s.all('[role="status"]')[0], "the same region").toBe(region);
      expect(region.querySelector("ul.pw-shell__warnings")!.textContent).toContain("Unusual address.");
      expect(region.style.position).toBe("");

      await s.act(() => s.engine.setData("odd", false));
      expect(region.textContent!.trim()).toBe("");
      expect(region.style.position).toBe("absolute");
      expect(s.alerts()).toEqual([]);
    });

    it("a refused Next is an alert", async () => {
      const s = await open({
        id: "app",
        steps: [{ id: "one", canMoveNext: () => ({ allowed: false, reason: "Not yet." }) }, { id: "two" }],
      });
      await s.act(() => s.engine.next());
      expect(s.alerts().map((e) => e.textContent!.trim())).toEqual(["Not yet."]);
    });

    it("the error panel is an alert, each time it appears", async () => {
      const s = await open({
        id: "app",
        steps: [
          {
            id: "one",
            onLeave: async () => {
              throw new Error("Server down.");
            },
          },
          { id: "two" },
        ],
      });
      for (const go of [() => s.engine.next(), () => s.engine.retry()]) {
        await s.act(go);
        expect(s.alerts().length).toBe(1);
        expect(s.alerts()[0].textContent).toContain("Server down.");
      }
    });

    // It used to offer "Save and come back later" too, which saved nothing (B-042).
    it("the error panel offers only to try again, however often that fails", async () => {
      const s = await open({
        id: "app",
        steps: [{ id: "one" }],
        onComplete: async () => {
          throw new Error("Server down.");
        },
      });
      await s.act(() => s.engine.next());
      for (let retries = 0; retries < 4; retries++) {
        const buttons = s.all(".pw-shell__error button");
        expect(buttons.map((b) => b.textContent!.trim())).toEqual(["Try again"]);
        await s.act(() => buttons[0].click());
        expect(s.engine.snapshot()?.error?.retryCount).toBe(retries + 1);
      }
    });

    it("a refused submission is an alert, with the usual buttons still there", async () => {
      const s = await open({
        id: "app",
        steps: [{ id: "one" }, { id: "two" }],
        onComplete: async () => ({ allowed: false, reason: "Policy 1234 has expired." }),
      });
      await s.act(() => s.engine.next());
      await s.act(() => s.engine.next());
      expect(s.alerts().map((e) => e.textContent!.trim())).toEqual(["Policy 1234 has expired."]);
      expect(s.all(".pw-shell__error")).toEqual([]);
      const back = s.all<HTMLButtonElement>(".pw-shell__btn--back")[0];
      expect(back.disabled).toBe(false);
      await s.act(() => back.click());
      expect(s.engine.snapshot()?.stepId).toBe("one");
    });
  });
}
