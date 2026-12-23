import { KeyValueStore } from "./key-value-store.js";

/**
 * Minimal interface for a synchronous key-value string storage backend.
 * Both `localStorage` and `sessionStorage` satisfy this interface, as does
 * any custom stub you inject for testing or SSR environments.
 */
export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /**
   * Return every key currently held in the storage backend.
   * Required by `LocalStorageStore.list()` and `LocalStorageStore.clear()`.
   * Implementations that don't need those methods may omit this.
   */
  getAllKeys?(): string[];
}

export interface LocalStorageStoreOptions {
  /**
   * Prefix prepended to every storage key to avoid collisions.
   * Defaults to `"@daltonr/pathwrite:"`.
   */
  prefix?: string;
  /**
   * Storage backend to use.
   * - Omit (or `undefined`): uses global `localStorage` when available, otherwise falls back to
   *   an in-process memory store (useful in Node / test environments).
   * - Pass a `StorageAdapter` (e.g. `sessionStorage`, or a custom stub): uses that object.
   * - Pass `null`: forces the in-memory fallback regardless of environment.
   */
  storage?: StorageAdapter | null;
}

/**
 * Whether `localStorage` can be touched at all. In a sandboxed iframe, or with
 * site data blocked, merely *reading* `localStorage` throws a SecurityError —
 * `typeof localStorage` included — so the probe has to be wrapped.
 */
function localStorageIsUsable(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage !== null;
  } catch {
    console.warn(
      "[pathwrite] localStorage is not accessible here (sandboxed frame or blocked storage); LocalStorageStore is using in-memory storage for this session."
    );
    return false;
  }
}

function createMemoryStorage(): StorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
    getAllKeys() {
      return Array.from(map.keys());
    },
  };
}

/** The browser's `localStorage`, looked up on each use. */
function browserStorage(): StorageAdapter {
  return {
    getItem: (k: string) => localStorage.getItem(k),
    setItem: (k: string, v: string) => localStorage.setItem(k, v),
    removeItem: (k: string) => localStorage.removeItem(k),
    getAllKeys: () => {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k !== null) keys.push(k);
      }
      return keys;
    },
  };
}

export class LocalStorageStore extends KeyValueStore {
  constructor({ prefix, storage }: LocalStorageStoreOptions = {}) {
    // Only when the caller left it out: `null` asks for memory.
    if (storage === undefined && localStorageIsUsable()) storage = browserStorage();
    super(
      "LocalStorageStore",
      "the StorageAdapter to implement getAllKeys(). " +
        "Add getAllKeys() to your custom adapter or use the built-in localStorage/memory backends.",
      storage ?? createMemoryStorage(),
      prefix
    );
  }
}
