import { UnusableStateError } from "./errors.js";
import type { SerializedPathState, PathStore } from "@daltonr/pathwrite-core";

/** String storage that answers either at once, as `localStorage` does, or with a promise. */
interface KeyValueStorage {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
  getAllKeys?(): readonly string[] | Promise<readonly string[]>;
}

/** Runs a storage operation, making sure that whatever it throws is an `Error`. */
async function attempt<T>(operation: () => T | Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err));
  }
}

/**
 * What `LocalStorageStore` and `AsyncStorageStore` have in common, which is
 * everything but where the storage comes from. `await` is happy with a plain
 * value, so one implementation serves both.
 *
 * Each operation calls the storage before it first waits. With `localStorage`,
 * a save has therefore been written by the time `save()` returns, so one made
 * as the page closes is not lost.
 */
export abstract class KeyValueStore implements PathStore {
  private readonly prefix: string;

  /**
   * @param name        The class name, for error messages. (Not read from the
   *                    constructor, whose name a minifier changes.)
   * @param listingHint What to say when `list()` is not possible.
   */
  protected constructor(
    private readonly name: string,
    private readonly listingHint: string,
    private readonly storage: KeyValueStorage,
    prefix: string | undefined
  ) {
    this.prefix = prefix ?? "@daltonr/pathwrite:";
  }

  private storageKey(key: string): string {
    return this.prefix + encodeURIComponent(key);
  }

  async save(key: string, state: SerializedPathState): Promise<void> {
    await attempt(() => this.storage.setItem(this.storageKey(key), JSON.stringify(state)));
  }

  async load(key: string): Promise<SerializedPathState | null> {
    const raw = await this.storage.getItem(this.storageKey(key));
    if (raw === null || raw === undefined) return null;
    try {
      return JSON.parse(raw) as SerializedPathState;
    } catch (err) {
      // We read the record; its contents are not JSON. That is a property of
      // the record, not of the storage, so it is reported as unusable and
      // restoreOrStart may clear it. A getItem() failure above is left to
      // propagate as-is: it says nothing about the record.
      throw new UnusableStateError(`${this.name}.load: the stored value for "${key}" is not valid JSON.`, {
        cause: err,
      });
    }
  }

  async delete(key: string): Promise<void> {
    await attempt(() => this.storage.removeItem(this.storageKey(key)));
  }

  /**
   * Returns every key stored under this store's prefix, decoded back to the
   * original key strings passed to `save()`.
   */
  async list(): Promise<string[]> {
    if (!this.storage.getAllKeys) throw new Error(`${this.name}.list() requires ${this.listingHint}`);
    return attempt(async () =>
      Array.from(await this.storage.getAllKeys!())
        .filter((k) => k.startsWith(this.prefix))
        .map((k) => decodeURIComponent(k.slice(this.prefix.length)))
    );
  }

  /**
   * Removes every entry stored under this store's prefix.
   */
  async clear(): Promise<void> {
    for (const key of await this.list()) await this.delete(key);
  }
}
