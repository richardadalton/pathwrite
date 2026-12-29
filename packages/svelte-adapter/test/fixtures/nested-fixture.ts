import type { PathDefinition } from "@daltonr/pathwrite-core";
/** Hook call counters shared between the fixture component and the test. */
export const calls = { enterA: 0, leaveA: 0, enterB: 0 };
export function resetCalls(): void {
  calls.enterA = 0;
  calls.leaveA = 0;
  calls.enterB = 0;
}
export const innerPath: PathDefinition = {
  id: "inner",
  steps: [
    {
      id: "inner-a",
      onEnter: () => {
        calls.enterA++;
      },
      onLeave: () => {
        calls.leaveA++;
      },
    },
    {
      id: "inner-b",
      onEnter: () => {
        calls.enterB++;
      },
      fieldErrors: ({ data }) => (data.city ? {} : { city: "City required" }),
    },
  ],
};

/** For the restoreKey storage tests: two plain tabs, and a handle on the outer context. */
export const twoTabs: PathDefinition = { id: "inner", steps: [{ id: "inner-a" }, { id: "inner-b" }] };
export const outerSeen: { stored: () => unknown; isDirty: () => boolean | undefined } = {
  stored: () => undefined,
  isDirty: () => undefined,
};

/** For the sub-path test: a nested form that can open a sub-path. */
export const productPath: PathDefinition = { id: "product", steps: [{ id: "sku" }] };
export const detailsPath: PathDefinition = {
  id: "details",
  steps: [{ id: "form", onSubPathComplete: (_id, data) => ({ sku: data.sku }) }],
  subPaths: [productPath],
};
