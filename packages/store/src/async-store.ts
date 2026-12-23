import { KeyValueStore } from "./key-value-store.js";

/**
 * Minimal interface for an async key-value string storage backend.
 * `@react-native-async-storage/async-storage` satisfies this interface directly,
 * as does any other async key-value store with the same shape.
 */
export interface AsyncStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  /**
   * Return every key currently held in the storage backend.
   * Required by `AsyncStorageStore.list()` and `AsyncStorageStore.clear()`.
   * Implementations that don't need those methods may omit this.
   */
  getAllKeys?(): Promise<readonly string[]>;
}

export interface AsyncStorageStoreOptions {
  /**
   * The async storage backend to use.
   * Pass `AsyncStorage` from `@react-native-async-storage/async-storage`,
   * or any object that satisfies `AsyncStorageAdapter`.
   */
  storage: AsyncStorageAdapter;
  /**
   * Prefix prepended to every storage key to avoid collisions.
   * Defaults to `"@daltonr/pathwrite:"`.
   */
  prefix?: string;
}

export class AsyncStorageStore extends KeyValueStore {
  constructor(options: AsyncStorageStoreOptions) {
    super(
      "AsyncStorageStore",
      "the AsyncStorageAdapter to implement getAllKeys(). " +
        "Pass an adapter that supports key enumeration, such as @react-native-async-storage/async-storage.",
      options.storage,
      options.prefix
    );
  }
}
