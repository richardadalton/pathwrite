import type { PathDefinition, PathEngine } from "@daltonr/pathwrite-core";

/**
 * Reactive props for mounting PathShell with a `validateWhen` the test can
 * change: assigning it re-renders the shell the way a parent's prop would.
 */
export function validateWhenProps(
  initial: boolean,
  fixed: { path: PathDefinition; engine?: PathEngine } & Record<string, unknown>
) {
  let validateWhen = $state(initial);
  return {
    ...fixed,
    get validateWhen() {
      return validateWhen;
    },
    set validateWhen(next: boolean) {
      validateWhen = next;
    },
  };
}
