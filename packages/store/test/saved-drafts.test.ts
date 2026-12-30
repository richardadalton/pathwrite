import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { PathDefinition } from "@daltonr/pathwrite-core";
import { LocalStorageStore, restoreOrStart } from "../src/index";

/**
 * Drafts written by a published version, exactly as it wrote them. From 1.0,
 * every later 1.x version has to open them ("What 1.0 promises"). Never edit a
 * file here to make a test pass: people have drafts like it. When the saved
 * format gains something, add a draft from the version that introduced it.
 */
const drafts = ["0.21.0"];

type Claim = { kind: string; injured: boolean; documents: string[]; amount: number };

const document: PathDefinition<{ title: string }> = {
  id: "document",
  steps: [{ id: "name" }, { id: "file" }],
};
const claim: PathDefinition<Claim> = {
  id: "claim",
  subPaths: [document],
  steps: [
    { id: "policy" },
    { id: "kind", select: ({ data }) => data.kind, steps: [{ id: "car" }, { id: "home" }] },
    { id: "injury", shouldSkip: ({ data }) => !data.injured },
    {
      id: "evidence",
      fieldErrors: ({ data }) => ({ documents: data.documents.length ? undefined : "Add a document." }),
      onSubPathComplete: (_id, sub, { data }, meta) => ({
        documents: [...data.documents, `${sub.title} (${meta?.from})`],
      }),
    },
    { id: "review" },
  ],
};

it.each(drafts)("opens a draft saved by %s inside a sub-path, and finishes it", async (version) => {
  const saved = readFileSync(new URL(`./fixtures/draft-${version}.json`, import.meta.url), "utf8");
  const store = new LocalStorageStore({
    prefix: "",
    storage: {
      getItem: () => saved,
      setItem: () => {},
      removeItem: () => expect.fail("the draft was deleted"),
    },
  });
  const { engine, restored } = await restoreOrStart({ store, key: "draft", path: claim });

  expect(restored).toBe(true);
  expect(engine.snapshot()).toMatchObject({
    pathId: "document",
    stepId: "file",
    nestingLevel: 1,
    data: { title: "Photo" },
    rootProgress: { stepIndex: 2, stepCount: 4 },
  });

  await engine.next(); // back to the claim
  expect(engine.snapshot()).toMatchObject({
    stepId: "evidence",
    hasAttemptedNext: true,
    data: { kind: "home", injured: false, amount: 120, documents: ["Photo (evidence)"] },
  });
  await engine.previous(); // past the skipped step
  expect(engine.snapshot()).toMatchObject({ stepId: "kind", formId: "home" });
  await engine.next();
  await engine.next();
  await engine.next();
  expect(engine.snapshot()?.status).toBe("completed");
});
