import { type PathDefinition, type SerializedPathState } from "@daltonr/pathwrite-core";
import { LocalStorageStore, persistence, restoreOrStart } from "@daltonr/pathwrite-store";

const quote: PathDefinition = {
  id: "quote",
  steps: [{ id: "car" }, { id: "driver" }, { id: "price" }],
};

/** In memory, and it says what it's asked to do. */
class LoggingStore extends LocalStorageStore {
  override async save(key: string, state: SerializedPathState) {
    console.log("  save", state.currentStepIndex, state.data);
    return super.save(key, state);
  }
  override async delete(key: string) {
    console.log("  delete");
    return super.delete(key);
  }
}

const store = new LoggingStore({ storage: null });
const key = "visitor-7";

async function visit() {
  const saving = persistence({ store, key });
  const { engine, restored } = await restoreOrStart({ store, key, path: quote, observers: [saving] });
  console.log(restored ? "restored at" : "started at", engine.snapshot()!.stepId);
  return { engine, saving };
}

const first = await visit();
await first.engine.setData("car", "Fiat 500");
await first.engine.next();
await first.saving.flush();

const second = await visit(); // the next day
await second.engine.next();
await second.engine.next();
await second.saving.flush();

await visit();
