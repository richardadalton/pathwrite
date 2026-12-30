import type { PathSnapshot, PendingPhase, StepStatus } from "./index.js";

/**
 * Every text a `PathShell` shows or has a screen reader say, apart from what
 * comes from the path itself: titles, validation messages and questions. Pass
 * the ones to change as the shell's `labels`; the rest stay in English.
 */
export interface ShellLabels {
  /** The button that goes back a step. "Previous" */
  back: string;
  /** The button that goes on to the next step. "Next" */
  next: string;
  /** The same button on the last step. "Complete" */
  complete: string;
  /** The same button while a navigation is under way. By default it keeps its text, and shows a spinner. */
  loading?: string;
  /** The button that cancels the path. "Cancel" */
  cancel: string;
  /** Answers a `confirmCancel` question: carry on. "Keep" */
  keep: string;
  /** Answers a `confirmCancel` question: cancel the path. "Discard" */
  discard: string;
  /** Shown when no path is running. "No active path." */
  noActivePath: string;
  /** The button that starts the path, with `autoStart` off. "Start" */
  start: string;
  /** Shown when the path has been completed. "All done." */
  allDone: string;
  /** The button under it. "Start over" */
  startOver: string;
  /** The title of the error panel. "Something went wrong." */
  errorTitle: string;
  /** The same title once trying again has failed too. "Still having trouble." */
  errorTitleRepeated: string;
  /** What failed, in the error panel. The error's own message follows it. See `errorPhaseMessage()`. */
  errorMessage: (phase: PendingPhase) => string;
  /** The button that tries again. "Try again" */
  retry: string;
  /** A field's name in the list of errors and warnings, from its key. `firstName` gives "First Name". */
  fieldName: (key: string) => string;
  /** React Native: read out for the Next button while its text is a spinner. "Working, please wait" */
  working: string;
  /** React Native: read out for a progress dot, and, without a status, for the bar. "Step 2 of 5, current" */
  step: (number: number, total: number, status?: StepStatus) => string;
}

/**
 * A shell's `labels` prop: the texts to change, or a function that gives them
 * for the path and step on show. The function is called with `null` while no
 * path is running.
 */
export type ShellLabelsProp =
  Partial<ShellLabels> | ((snapshot: PathSnapshot | null) => Partial<ShellLabels>);

/**
 * Converts a camelCase or lowercase field key to a display label.
 * `"firstName"` → `"First Name"`, `"email"` → `"Email"`.
 * Used by shells to render labeled field-error summaries.
 */
export function formatFieldKey(key: string): string {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

/**
 * Returns a human-readable description of which operation failed, keyed by
 * the `PendingPhase` value on `snapshot.error.phase`. Used by shells to render
 * the error panel message.
 */
export function errorPhaseMessage(phase: PendingPhase): string {
  switch (phase) {
    case "entering":
      return "Failed to load this step.";
    case "validating":
      return "The check could not be completed.";
    case "leaving":
      return "Failed to save your progress.";
    case "completing":
      return "Your submission could not be sent.";
    default:
      return "An unexpected error occurred.";
  }
}

/**
 * `labels` with the English text for each one that is missing or `undefined`.
 * If `labels` is a function, it is called with `snapshot`.
 */
export function shellLabels(labels: ShellLabelsProp = {}, snapshot: PathSnapshot | null = null): ShellLabels {
  const chosen = typeof labels === "function" ? labels(snapshot) : labels;
  const given = Object.fromEntries(Object.entries(chosen).filter(([, text]) => text !== undefined));
  return {
    back: "Previous",
    next: "Next",
    complete: "Complete",
    cancel: "Cancel",
    keep: "Keep",
    discard: "Discard",
    noActivePath: "No active path.",
    start: "Start",
    allDone: "All done.",
    startOver: "Start over",
    errorTitle: "Something went wrong.",
    errorTitleRepeated: "Still having trouble.",
    errorMessage: errorPhaseMessage,
    retry: "Try again",
    fieldName: formatFieldKey,
    working: "Working, please wait",
    step: (number, total, status) => `Step ${number} of ${total}${status ? `, ${status}` : ""}`,
    ...given,
  };
}
