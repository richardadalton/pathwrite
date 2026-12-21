import type { PathEngine } from "@daltonr/pathwrite-core";

/**
 * A reactive holder for an engine, so a test can hand usePath() an engine
 * getter over `$state` and swap the engine the way a component prop would.
 * Runes only compile in `.svelte` / `.svelte.ts` files, hence this module.
 */
export function engineBox(initial: PathEngine) {
  let engine = $state.raw(initial);
  return {
    get engine() {
      return engine;
    },
    set engine(next: PathEngine) {
      engine = next;
    },
  };
}
