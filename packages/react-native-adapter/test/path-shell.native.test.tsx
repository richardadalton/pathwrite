/**
 * The React Native PathShell on real React Native primitives, through React
 * Native's Jest preset (see jest.config.cjs). Run by Jest, not Vitest.
 *
 * The Vitest suites render the shell through a DOM stub
 * (test/__mocks__/react-native.ts). These tests check, on the real
 * components, what that stub can only approximate: presses, disabled and busy
 * states, accessibility props, the busy spinner, and React Native's rule that
 * every string sits inside <Text>. Several are ports of stub tests, so the
 * pair asserts the same thing against both. See
 * docs/proposals/real-react-native.md.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import {
  AccessibilityInfo,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Text,
  View,
} from "react-native";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition } from "@daltonr/pathwrite-core";
import { PathProvider, PathShell } from "../src/index";

const contentFor = (path: PathDefinition) =>
  Object.fromEntries(path.steps.map((s) => [`${path.id}:${s.id}`, <Text key={s.id}>Content {s.id}</Text>]));

const twoSteps: PathDefinition = {
  id: "p",
  steps: [
    { id: "a", title: "A" },
    { id: "b", title: "B" },
  ],
};

/** A first step whose onLeave waits until released, so a navigation stays in flight. */
function slowLeave() {
  let release!: () => void;
  let leaves = 0;
  const path: PathDefinition = {
    id: "p",
    steps: [
      {
        id: "a",
        title: "A",
        onLeave: () => {
          leaves++;
          return new Promise<void>((r) => (release = r));
        },
      },
      { id: "b", title: "B" },
    ],
  };
  return { path, release: () => release(), leaves: () => leaves };
}

/** Press without waiting for the navigation it starts. */
const pressAndLeave = async (name: RegExp) => {
  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name }));
};

const flush = () => act(async () => {});

/** The rendered host tree as screen.toJSON() returns it. */
type HostJSON = { type: string; children: (HostJSON | string)[] | null };

/**
 * React Native's text rule: every string must be rendered by a <Text>. The DOM
 * accepts a bare string anywhere, so the stub cannot check this. Walks the
 * rendered host tree and lists every host element other than Text that has a
 * string child.
 */
function stringsOutsideText(): string[] {
  const found: string[] = [];
  const walk = (node: HostJSON | HostJSON[] | string | null) => {
    if (node === null || typeof node === "string") return;
    if (Array.isArray(node)) return node.forEach(walk);
    for (const child of node.children ?? []) {
      if (typeof child === "string" && node.type !== "Text") found.push(`${node.type}: "${child}"`);
      else walk(child);
    }
  };
  walk(screen.toJSON() as HostJSON | HostJSON[] | null);
  return found;
}

describe("PathShell on real React Native", () => {
  it("renders React Native's own host components, not the Vitest stub's DOM elements", () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} />);
    const types = new Set(screen.root.findAll(() => true).map((n: { type: unknown }) => String(n.type)));
    expect(types.has("View")).toBe(true);
    expect(types.has("Text")).toBe(true);
    for (const dom of ["div", "span", "button"]) expect(types.has(dom)).toBe(false);
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });
});

describe("PathShell on real React Native — navigation by pressing", () => {
  it("Next moves forward and Previous moves back", async () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} />);
    expect(await screen.findByText("Content a")).toBeTruthy();
    await userEvent.press(screen.getByRole("button", { name: /^Next/ }));
    expect(await screen.findByText("Content b")).toBeTruthy();
    await userEvent.press(screen.getByRole("button", { name: /^Previous/ }));
    expect(await screen.findByText("Content a")).toBeTruthy();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("Complete on the last step shows the completion panel, and Start over restarts", async () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} />);
    await userEvent.press(await screen.findByRole("button", { name: /^Next/ }));
    await userEvent.press(await screen.findByRole("button", { name: /^Complete/ }));
    expect(await screen.findByText("All done.")).toBeTruthy();
    await userEvent.press(screen.getByRole("button", { name: "Start over" }));
    expect(await screen.findByText("Content a")).toBeTruthy();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("Cancel on a top-level path shows the empty state", async () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} />);
    await userEvent.press(await screen.findByRole("button", { name: /^Cancel/ }));
    expect(await screen.findByText("No active path.")).toBeTruthy();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("an unstarted shell offers a Start button with a button role, and it starts the path", async () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} autoStart={false} />);
    await userEvent.press(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByText("Content a")).toBeTruthy();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("a sub-path renders its own content, and finishing it returns to the parent's", async () => {
    const sub: PathDefinition = { id: "sub", steps: [{ id: "a", title: "Sub A" }] };
    const engine = new PathEngine();
    await engine.start(twoSteps);
    render(
      <PathShell
        path={twoSteps}
        engine={engine}
        steps={{ ...contentFor(twoSteps), "sub:a": <Text>Sub content</Text> }}
      />
    );
    await act(() => engine.startSubPath(sub, {}));
    expect(await screen.findByText("Sub content")).toBeTruthy();
    expect(screen.queryByText("Content a")).toBeNull();
    // A sub-path's last step says Next: finishing it returns to the parent.
    await userEvent.press(screen.getByRole("button", { name: /^Next/ }));
    expect(await screen.findByText("Content a")).toBeTruthy();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("a StepChoice renders the selected inner step's content", async () => {
    const choice: PathDefinition = {
      id: "c",
      steps: [{ id: "pick", select: () => "two", steps: [{ id: "one" }, { id: "two" }] }],
    };
    render(<PathShell path={choice} steps={{ "c:one": <Text>One</Text>, "c:two": <Text>Two</Text> }} />);
    expect(await screen.findByText("Two")).toBeTruthy();
    expect(screen.queryByText("One")).toBeNull();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });
});

describe("PathShell on real React Native — disabled and busy while a navigation is in flight", () => {
  it("disables Next, Previous and Cancel, and reports Next as busy", async () => {
    const slow = slowLeave();
    render(<PathShell path={slow.path} steps={contentFor(slow.path)} />);
    await screen.findByText("Content a");
    await pressAndLeave(/^Next/);
    await flush();

    const next = screen.getByRole("button", { name: /working|please wait/i });
    expect(next).toBeDisabled();
    expect(next).toBeBusy();
    expect(screen.getByRole("button", { name: /^Cancel/ })).toBeDisabled();
    act(() => slow.release());
    expect(await screen.findByText("Content b")).toBeTruthy();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("a press on the busy Next or Cancel does nothing", async () => {
    const slow = slowLeave();
    render(<PathShell path={slow.path} steps={contentFor(slow.path)} />);
    await screen.findByText("Content a");
    await pressAndLeave(/^Next/);
    await flush();
    expect(slow.leaves()).toBe(1);

    await userEvent.press(screen.getByRole("button", { name: /working|please wait/i }));
    await userEvent.press(screen.getByRole("button", { name: /^Cancel/ }));
    expect(slow.leaves()).toBe(1);
    expect(screen.queryByText("No active path.")).toBeNull();

    act(() => slow.release());
    expect(await screen.findByText("Content b")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Complete/ })).toBeEnabled();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("shows ActivityIndicator in the busy Next without a loading label, and the label with one", async () => {
    const slow = slowLeave();
    const { unmount } = render(<PathShell path={slow.path} steps={contentFor(slow.path)} />);
    await screen.findByText("Content a");
    await pressAndLeave(/^Next/);
    await flush();
    expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(1);
    act(() => slow.release());
    await screen.findByText("Content b");
    unmount();

    const labelled = slowLeave();
    render(
      <PathShell path={labelled.path} steps={contentFor(labelled.path)} labels={{ loading: "Saving…" }} />
    );
    await screen.findByText("Content a");
    await pressAndLeave(/^Next/);
    await flush();
    expect(screen.getByText("Saving…")).toBeTruthy();
    expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(0);
    act(() => labelled.release());
    await screen.findByText("Content b");
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });
});

describe("PathShell on real React Native — invalid steps (punish late)", () => {
  const invalid: PathDefinition = {
    id: "p",
    steps: [
      { id: "details", title: "Details", fieldErrors: ({ data }) => (data.name ? {} : { name: "Required" }) },
      { id: "done", title: "Done" },
    ],
  };

  it("keeps Next enabled on an invalid step, and pressing it reveals the summary as a live region", async () => {
    render(<PathShell path={invalid} steps={contentFor(invalid)} />);
    const next = await screen.findByRole("button", { name: /^Next/ });
    expect(next).toBeEnabled();
    expect(screen.queryByText("Required")).toBeNull();
    await userEvent.press(next);
    expect(await screen.findByText(/Required/)).toBeTruthy();
    expect(screen.getByText("Content details")).toBeTruthy();
    expect(screen.getByTestId("pw-validation").props.accessibilityLiveRegion).toBe("polite");
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("pressing Next on a step its guard blocks shows the reason", async () => {
    const blocked: PathDefinition = {
      id: "p",
      steps: [
        { id: "a", title: "A", canMoveNext: () => ({ allowed: false, reason: "Not yet" }) },
        { id: "b", title: "B" },
      ],
    };
    render(<PathShell path={blocked} steps={contentFor(blocked)} />);
    await userEvent.press(await screen.findByRole("button", { name: /^Next/ }));
    expect(await screen.findByText("Not yet")).toBeTruthy();
    expect(screen.getByText("Content a")).toBeTruthy();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });
});

describe("PathShell on real React Native — accessibility", () => {
  it("announces Next, Previous and Cancel as buttons", async () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} />);
    expect(await screen.findByRole("button", { name: /^Next/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Cancel/ })).toBeTruthy();
    await userEvent.press(screen.getByRole("button", { name: /^Next/ }));
    expect(await screen.findByRole("button", { name: /^Previous/ })).toBeTruthy();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("disables Previous on the first step, and says so", async () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} />);
    await screen.findByText("Content a");
    const previous = screen.queryByRole("button", { name: /^Previous/ });
    if (previous) expect(previous).toBeDisabled();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("exposes the progress header as a progressbar with its position", async () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} />);
    const bar = await screen.findByRole("progressbar");
    expect(bar.props.accessibilityValue).toEqual(expect.objectContaining({ now: expect.any(Number) }));
    expect(bar.props.accessibilityValue.text).toEqual(expect.any(String));
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("labels each step dot with its number and state, as an accessibility element", async () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} />);
    // React Native applies accessibilityLabel only to an accessible view: a
    // plain View's label is ignored and its children are read instead ("1").
    // The label query alone does not check that, so check it directly.
    const first = await screen.findByLabelText(/step 1 of 2.*current/i);
    const second = screen.getByLabelText(/step 2 of 2.*upcoming/i);
    expect(first.props.accessible).toBe(true);
    expect(second.props.accessible).toBe(true);
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("reads out the labels it is given for the spinner, the dots and the bar", async () => {
    const slow = slowLeave();
    const labels = {
      working: "Bitte warten",
      step: (n: number, total: number, status?: string) =>
        `Schritt ${n} von ${total}${status ? " " + status : ""}`,
    };
    render(<PathShell path={slow.path} steps={contentFor(slow.path)} labels={labels} />);
    expect(await screen.findByLabelText("Schritt 1 von 2 current")).toBeTruthy();
    expect(screen.getByRole("progressbar").props.accessibilityValue.text).toBe("Schritt 1 von 2");
    await pressAndLeave(/^Next/);
    await flush();
    expect(screen.getByLabelText("Bitte warten")).toBeTruthy();
    act(() => slow.release());
    await screen.findByText("Content b");
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  it("shows a failed navigation as an assertive alert with a Try again button", async () => {
    let fail = true;
    const failing: PathDefinition = {
      id: "p",
      steps: [
        {
          id: "a",
          title: "A",
          onLeave: async () => {
            if (fail) throw new Error("offline");
          },
        },
        { id: "b", title: "B" },
      ],
    };
    render(<PathShell path={failing} steps={contentFor(failing)} />);
    await userEvent.press(await screen.findByRole("button", { name: /^Next/ }));
    const alert = await screen.findByTestId("pw-error");
    expect(alert.props.accessibilityRole).toBe("alert");
    expect(alert.props.accessibilityLiveRegion).toBe("assertive");
    expect(screen.queryByRole("button", { name: /^Next/ })).toBeNull();

    fail = false;
    await userEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Content b")).toBeTruthy();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });
});

describe("PathShell on real React Native — submitting", () => {
  it("shows why a submission was refused, and keeps the usual buttons", async () => {
    const refused: PathDefinition = {
      ...twoSteps,
      onComplete: async () => ({ allowed: false, reason: "Policy 1234 has expired." }),
    };
    render(<PathShell path={refused} steps={contentFor(refused)} />);
    await userEvent.press(await screen.findByRole("button", { name: /^Next/ }));
    await userEvent.press(await screen.findByRole("button", { name: /^Complete/ }));
    expect(await screen.findByText("Policy 1234 has expired.")).toBeTruthy();
    expect(screen.queryByTestId("pw-error")).toBeNull();
    expect(screen.getByRole("button", { name: /Previous/ })).toBeTruthy();
    expect(stringsOutsideText()).toEqual([]);
  });

  it("offers only to try again when it did not get through, with saving set up", async () => {
    const failing: PathDefinition = {
      ...twoSteps,
      onComplete: async () => {
        throw new Error("offline");
      },
    };
    const engine = new PathEngine({ hasPersistence: true });
    await engine.start(failing);
    await engine.next();
    render(<PathShell path={failing} engine={engine} steps={contentFor(failing)} />);
    await userEvent.press(await screen.findByRole("button", { name: /^Complete/ }));
    for (let retries = 0; retries < 3; retries++) {
      await screen.findByTestId("pw-error");
      expect(screen.getAllByRole("button")).toHaveLength(1);
      await userEvent.press(screen.getByRole("button", { name: "Try again" }));
    }
  });
});

describe("PathShell on real React Native — confirming a cancel", () => {
  const asking: PathDefinition = { ...twoSteps, confirmCancel: "Discard this application?" };
  it("asks in place of the footer; Keep brings the footer back and Discard cancels", async () => {
    render(<PathShell path={asking} steps={contentFor(asking)} />);
    await userEvent.press(await screen.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Discard this application?")).toBeTruthy();
    expect(screen.getByText("Content a")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(stringsOutsideText()).toEqual([]);

    await userEvent.press(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByText("Discard this application?")).toBeNull();

    await userEvent.press(await screen.findByRole("button", { name: "Cancel" }));
    await userEvent.press(await screen.findByRole("button", { name: "Discard" }));
    expect(await screen.findByText("No active path.")).toBeTruthy();
    // Whatever state the test ends in must obey the text rule.
    expect(stringsOutsideText()).toEqual([]);
  });

  // The preset's platform is iOS, which has no live regions. This checks that
  // the announcement is requested, not what VoiceOver says.
  it("asks iOS to announce the question once, and a failure's message", async () => {
    // The preset mocks this already, so it holds the calls of earlier tests.
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
    const failing: PathDefinition = {
      ...asking,
      steps: [
        {
          id: "a",
          onLeave: () => {
            throw new Error("offline");
          },
        },
        { id: "b" },
      ],
    };
    render(
      <PathShell
        path={failing}
        steps={contentFor(failing)}
        labels={{ errorMessage: (phase) => `Fehler: ${phase}` }}
      />
    );
    await userEvent.press(await screen.findByRole("button", { name: "Cancel" }));
    expect(announce.mock.calls).toEqual([["Discard this application?"]]);
    await userEvent.press(await screen.findByRole("button", { name: "Keep" }));
    await userEvent.press(await screen.findByRole("button", { name: /^Next/ }));
    await screen.findByTestId("pw-error");
    expect(announce).toHaveBeenCalledTimes(2);
    expect(announce.mock.calls[1][0]).toMatch(/Fehler: leaving.*offline/);
  });
});

describe("PathShell on real React Native: messages announced on iOS", () => {
  // The preset's platform is iOS. These check what is asked for, not what
  // VoiceOver says.
  // Messages wait a little before they are said, so time is the test's to move.
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());
  const listen = () => {
    // React Native's own mock has this call only in newer versions.
    const queue = jest.fn<(message: string, options: { queue?: boolean }) => void>();
    AccessibilityInfo.announceForAccessibilityWithOptions = queue;
    return (after = 1000) => {
      act(() => void jest.advanceTimersByTime(after));
      return queue.mock.calls.splice(0).map(([message, options]) => {
        expect(options).toEqual({ queue: true });
        return message;
      });
    };
  };
  const pressNext = async () => {
    await userEvent.press(await screen.findByRole("button", { name: /^Next/ }));
    await flush();
  };
  /** A path whose first step is the given one, on an engine the test can type into. */
  const open = async (step: Partial<PathDefinition["steps"][number]>, props = {}, data = {}) => {
    const path = { id: "p", steps: [{ id: "a", ...step }, { id: "b" }] } as PathDefinition;
    const engine = new PathEngine();
    await engine.start(path, data);
    const shell = (more = {}) => (
      <PathShell path={path} engine={engine} steps={contentFor(path)} {...props} {...more} />
    );
    const view = render(shell());
    await flush();
    const type = (key: string, value: unknown) => act(async () => engine.setData(key, value));
    return { engine, type, update: (more: object) => view.rerender(shell(more)) };
  };
  const required = {
    fieldErrors: ({ data }: any) => ({
      firstName: data.firstName ? undefined : "Enter a name.",
      email: data.email ? undefined : "Enter an email.",
    }),
  };

  it("announces the errors when Next is refused, each time it is", async () => {
    const said = listen();
    await open(required);
    expect(said()).toEqual([]);
    await pressNext();
    expect(said()).toEqual(["First Name: Enter a name.\nEmail: Enter an email."]);
    await pressNext();
    expect(said()).toEqual(["First Name: Enter a name.\nEmail: Enter an email."]);
  });

  it("does not repeat them while the user types, and says a new one", async () => {
    const said = listen();
    const { type } = await open({
      fieldErrors: ({ data }: any) => ({
        name: !data.name ? "Enter a name." : data.name.length < 3 ? "Too short." : undefined,
        email: "Enter an email.",
      }),
    });
    await pressNext();
    said();
    await type("other", "x");
    expect(said()).toEqual([]);
    await type("name", "Al");
    expect(said()).toEqual(["Name: Too short."]);
    await type("name", "Alice");
    expect(said()).toEqual([]);
    await pressNext();
    expect(said()).toEqual(["Email: Enter an email."]);
  });

  it("announces a guard's reason each time, also when the guard is async", async () => {
    const said = listen();
    await open({ canMoveNext: async () => ({ allowed: false, reason: "Accept the terms." }) });
    await pressNext();
    expect(said()).toEqual(["Accept the terms."]);
    await pressNext();
    expect(said()).toEqual(["Accept the terms."]);
  });

  it("announces a warning once, when it appears", async () => {
    const said = listen();
    const { type } = await open({
      fieldErrors: () => ({ name: "Enter a name." }),
      fieldWarnings: ({ data }: any) => ({ email: data.email ? "Unusual address." : undefined }),
    });
    await type("email", "a@b");
    expect(said()).toEqual(["Email: Unusual address."]);
    await type("other", "x");
    expect(said()).toEqual([]);
    await pressNext();
    expect(said()).toEqual(["Name: Enter a name."]);
  });

  it("announces errors that validateWhen brings up", async () => {
    const said = listen();
    const { update } = await open(required);
    update({ validateWhen: true });
    expect(said()).toEqual(["First Name: Enter a name.\nEmail: Enter an email."]);
  });

  it("says nothing when Next moves on, or when the step shows its own errors", async () => {
    const said = listen();
    await open(required, {}, { firstName: "Al", email: "a@b" });
    await pressNext();
    expect(screen.getByText("Content b")).toBeTruthy();
    expect(said()).toEqual([]);
    screen.unmount();
    await open(required, { validationDisplay: "inline" });
    await pressNext();
    expect(said()).toEqual([]);
  });

  it("waits for VoiceOver to finish with the button", async () => {
    const said = listen();
    await open(required);
    await pressNext();
    expect(said(300)).toEqual([]);
    expect(said(300)).toEqual(["First Name: Enter a name.\nEmail: Enter an email."]);
  });

  it("leaves out an error that was put right during the wait", async () => {
    const said = listen();
    const { type } = await open(required);
    await pressNext();
    await type("firstName", "Al");
    expect(said()).toEqual(["Email: Enter an email."]);
  });

  it("says nothing once the shell is gone", async () => {
    const said = listen();
    await open(required);
    await pressNext();
    screen.unmount();
    expect(said()).toEqual([]);
  });

  it("uses the plain call where there is none that queues", async () => {
    const info = AccessibilityInfo as any;
    const queueing = info.announceForAccessibilityWithOptions;
    info.announceForAccessibilityWithOptions = undefined;
    const plain = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
    try {
      await open(required);
      await pressNext();
      act(() => void jest.advanceTimersByTime(1000));
      expect(plain.mock.calls).toEqual([["First Name: Enter a name.\nEmail: Enter an email."]]);
    } finally {
      info.announceForAccessibilityWithOptions = queueing;
    }
  });

  it("leaves Android to its live regions", async () => {
    const os = Platform.OS;
    Platform.OS = "android";
    try {
      const said = listen();
      await open(required);
      await pressNext();
      expect(screen.getByTestId("pw-validation")).toBeTruthy();
      expect(said()).toEqual([]);
    } finally {
      Platform.OS = os;
    }
  });
});

describe("PathShell on real React Native: the on-screen keyboard", () => {
  /** What each shell on screen tells its KeyboardAvoidingView, outermost first. */
  const avoiders = () =>
    screen
      .UNSAFE_getAllByType(KeyboardAvoidingView)
      .map(({ props }) => ({ enabled: props.enabled, offset: props.keyboardVerticalOffset }));

  /** Lay the outermost shell out with its top this far down the screen. */
  const layOutAt = (top: number) => {
    const root = screen.UNSAFE_getAllByType(View).find((v) => v.props.onLayout)!;
    jest.spyOn(root.instance, "measureInWindow").mockImplementation((done: any) => done(16, top, 370, 640));
    act(() => root.props.onLayout());
  };

  it("allows for whatever is above the shell, so the footer clears the keyboard", async () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} />);
    await screen.findByText("Content a");
    layOutAt(116);
    expect(avoiders()).toEqual([{ enabled: true, offset: 116 }]);
  });

  it("uses keyboardVerticalOffset instead when it is given", async () => {
    render(<PathShell path={twoSteps} steps={contentFor(twoSteps)} keyboardVerticalOffset={0} />);
    await screen.findByText("Content a");
    layOutAt(116);
    expect(avoiders()).toEqual([{ enabled: true, offset: 0 }]);
  });

  const inner: PathDefinition = { id: "inner", steps: [{ id: "x" }] };
  const nested = (offset?: number) => (
    <PathShell
      path={twoSteps}
      steps={{
        "p:a": <PathShell path={inner} steps={contentFor(inner)} keyboardVerticalOffset={offset} />,
        "p:b": <Text>Content b</Text>,
      }}
    />
  );

  it("leaves the keyboard to the outer shell when nested, unless told otherwise", async () => {
    const { unmount } = render(nested());
    await screen.findByText("Content x");
    expect(avoiders().map((a) => a.enabled)).toEqual([true, false]);
    unmount();
    render(nested(40));
    await screen.findByText("Content x");
    expect(avoiders()[1]).toEqual({ enabled: true, offset: 40 });
  });

  it("still handles the keyboard under a PathProvider, which does not", async () => {
    render(
      <PathProvider path={twoSteps}>
        <PathShell path={twoSteps} steps={contentFor(twoSteps)} />
      </PathProvider>
    );
    await screen.findByText("Content a");
    expect(avoiders()).toEqual([{ enabled: true, offset: 0 }]);
  });
});
