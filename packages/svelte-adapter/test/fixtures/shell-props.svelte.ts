import type { PathDefinition, PathEngine } from "@daltonr/pathwrite-core";

/**
 * Reactive props for mounting PathShell from a test: `engine` is `$state`, so
 * assigning it re-renders the shell the way a parent's prop change would.
 * Runes only compile in `.svelte` / `.svelte.ts` files, hence this module.
 */
export function shellProps(initial: PathEngine, fixed: { path: PathDefinition } & Record<string, unknown>) {
  let engine = $state.raw(initial);
  return {
    ...fixed,
    get engine() {
      return engine;
    },
    set engine(next: PathEngine) {
      engine = next;
    },
  };
}
