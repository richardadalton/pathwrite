import type { PathSnapshot } from "./index.js";

/** Keeps keyboard focus in a web shell as its path moves. See `createFocusKeeper()`. */
export interface FocusKeeper {
  /**
   * A shell calls this each time it has drawn a new snapshot, with its
   * `.pw-shell` element. A call for a snapshot it has already seen does nothing.
   */
  update: (root: HTMLElement | null | undefined, snapshot: PathSnapshot | null) => void;
  /** A shell calls this when it unmounts. */
  stop: () => void;
}

/**
 * A browser takes focus from a button that is disabled or removed, and gives it
 * to nothing: the next Tab starts from somewhere else on the page, and a screen
 * reader says nothing. The shells disable their buttons during every
 * navigation, so without this each press of Next would lose the user's place.
 *
 * - After a move, focus goes to the new step's container, whose label is the
 *   step's title. The next Tab reaches its first field.
 * - After a refusal, it goes back to the button that was pressed.
 * - After a failure, it goes to "Try again".
 *
 * It never takes focus from the step itself (one that focuses its own first
 * field, or keeps a row of tabs from step to step), from a custom header above it (a row of tabs), or from the rest of
 * the page, and does nothing until the user has been in the shell.
 */
export function createFocusKeeper(): FocusKeeper {
  let root: HTMLElement | null = null;
  let scope: Node | null = null;
  /** Undefined until the first update: `null` is a snapshot too, the empty state's. */
  let seen: PathSnapshot | null | undefined;
  /** The last one with no navigation under way. A restart shows its first step while still pending. */
  let settled: PathSnapshot | null | undefined;
  /** What the user last focused or pressed, if that was in this shell. */
  let last: HTMLElement | null = null;
  /** The button that lost focus by being disabled, or removed, when a navigation began. */
  let pressed: HTMLElement | null = null;

  const track = (event: Event) => {
    const target = event.target as HTMLElement;
    last = root?.contains(target) ? target : null;
  };
  const stop = () => {
    scope?.removeEventListener("focusin", track);
    // Safari does not focus a button that is clicked.
    scope?.removeEventListener("pointerdown", track);
    scope = null;
  };
  /** A container is focusable only while it has focus, or a click on its background would focus it. */
  const focusContainer = (container: HTMLElement | null) => {
    if (!container) return;
    container.setAttribute("tabindex", "-1");
    container.addEventListener("blur", () => container.removeAttribute("tabindex"), { once: true });
    container.focus();
  };

  return {
    stop,
    update(newRoot, snapshot) {
      if (!newRoot || snapshot === seen) return;
      seen = snapshot;
      root = newRoot;
      const newScope = root.getRootNode();
      if (newScope !== scope) {
        stop();
        scope = newScope;
        scope.addEventListener("focusin", track);
        scope.addEventListener("pointerdown", track);
      }
      if (snapshot?.pending) {
        if (last && (!last.isConnected || last.matches(":disabled"))) pressed = last;
        return;
      }
      const before = settled;
      settled = snapshot;
      const wasPressed = pressed;
      pressed = null;
      if (!last) return;

      const page = root.ownerDocument;
      const active = (scope as Document | ShadowRoot).activeElement ?? page.activeElement;
      const lost = !active || active === page.body;
      // The first match is this shell's: one nested in the step comes after it.
      const container = root.querySelector<HTMLElement>(".pw-shell__body, .pw-shell__empty");

      if (place(before) !== place(snapshot)) {
        // Past the step, so in the footer or a panel in its place.
        const inFooter =
          !!container &&
          root.contains(active) &&
          !container.contains(active) &&
          !!(container.compareDocumentPosition(active!) & Node.DOCUMENT_POSITION_FOLLOWING);
        if (lost || inFooter) focusContainer(container);
      } else if (lost && (wasPressed || before?.status !== snapshot?.status)) {
        if (wasPressed?.isConnected) return wasPressed.focus();
        if (last.isConnected && !wasPressed) return;
        // The error panel took the footer's place, or the other way round.
        const retry = Array.from(root.querySelectorAll<HTMLElement>(".pw-shell__btn--retry")).find(
          (button) => !container?.contains(button)
        );
        if (retry) retry.focus();
        else focusContainer(container);
      }
    },
  };
}

/** Which step, of which run, a snapshot shows. */
function place(snapshot: PathSnapshot | null | undefined): string {
  if (!snapshot) return "";
  return `${snapshot.runId}:${snapshot.status === "completed" ? "completed" : snapshot.stepId}`;
}
