/*
 * Wraps plain async service functions with declarative caching, in-flight
 * deduplication, configurable retry, and prefetch. It knows nothing about
 * paths, and the engine knows nothing about it.
 */

/** Synchronous key-value store (e.g. localStorage, sessionStorage). */
export interface SyncServiceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Asynchronous key-value store (e.g. React Native AsyncStorage). */
export interface AsyncServiceStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** Union accepted by defineServices — sync or async storage. */
export type ServiceCacheStorage = SyncServiceStorage | AsyncServiceStorage;

export type CachePolicy = "auto" | "none";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => Promise<any>;

export interface ServiceMethodConfig<F extends AnyFn> {
  fn: F;
  cache: CachePolicy;
  /**
   * How long a cached answer is used for, in milliseconds. After that the
   * function is called again. Without it, an answer in `storage` is kept until
   * `clear()` removes it. No effect with `cache: "none"`.
   */
  maxAgeMs?: number;
  retry?: number;
}

type ServiceConfig<T extends Record<string, AnyFn>> = {
  [K in keyof T]: ServiceMethodConfig<T[K]>;
};

export interface DefineServicesOptions {
  storage?: ServiceCacheStorage;
  keyPrefix?: string;
}

/**
 * Thrown when all retry attempts for a service method have been exhausted.
 */
export class ServiceUnavailableError extends Error {
  constructor(
    public readonly method: string,
    public readonly attempts: number,
    public readonly cause: unknown
  ) {
    super(`Service method "${method}" failed after ${attempts} attempt(s).`);
    this.name = "ServiceUnavailableError";
  }
}

export type PrefetchManifest<T extends Record<string, AnyFn>> = {
  [K in keyof T]?: Parameters<T[K]>[] | undefined;
};

export type DefinedServices<T extends Record<string, AnyFn>> = T & {
  prefetch(manifest?: PrefetchManifest<T>): Promise<void>;
  /**
   * Forgets the cached answer to one call, in memory and in `storage`, so the
   * next such call runs the function. The arguments pick the answer:
   * `services.clear("getUser", 7)` leaves `getUser(8)` alone. A call already
   * under way still answers whoever made it, but is not cached. Rejects if
   * `storage` could not remove it.
   */
  clear<K extends keyof T>(method: K, ...args: Parameters<T[K]>): Promise<void>;
};

/** A cached answer, in memory and, as JSON, in storage. */
interface CacheEntry {
  savedAt: number;
  value: unknown;
}

/** The answer stored under `key`, or `null` if there is none that can be used. */
async function _svcReadEntry(storage: ServiceCacheStorage, key: string): Promise<CacheEntry | null> {
  try {
    const entry = JSON.parse((await storage.getItem(key)) ?? "null") as CacheEntry | null;
    return typeof entry?.savedAt === "number" ? entry : null;
  } catch {
    return null; // storage unavailable, or a corrupt entry
  }
}

function _svcSerializeArgs(args: unknown[]): string {
  try {
    return JSON.stringify(args);
  } catch {
    return args.map(String).join(",");
  }
}

async function _svcWithRetry<T>(fn: () => Promise<T>, maxRetries: number, methodName: string): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 200 * Math.pow(2, attempt)));
      }
    }
  }
  throw new ServiceUnavailableError(methodName, maxRetries + 1, lastErr);
}

/**
 * Wraps a set of async service methods with caching, deduplication, and retry.
 *
 * @example
 * ```ts
 * const services = defineServices(
 *   {
 *     getRoles:   { fn: api.getRoles,   cache: 'auto' },
 *     getUser:    { fn: api.getUser,    cache: 'auto', retry: 2 },
 *     submitForm: { fn: api.submitForm, cache: 'none' },
 *   },
 *   { storage: localStorage, keyPrefix: 'myapp:svc:' }
 * );
 *
 * await services.prefetch();
 * const roles = await services.getRoles();
 * ```
 */
export function defineServices<T extends Record<string, AnyFn>>(
  config: ServiceConfig<T>,
  options: DefineServicesOptions = {}
): DefinedServices<T> {
  const { storage, keyPrefix = "pw-svc:" } = options;
  const memCache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<unknown>>();

  for (const reserved of ["prefetch", "clear"]) {
    if (reserved in config) {
      throw new Error(
        `defineServices: "${reserved}" is reserved for the ${reserved}() helper on the returned object; rename the method.`
      );
    }
  }

  function cacheKey(methodName: string, args: unknown[]): string {
    return args.length === 0
      ? `${keyPrefix}${methodName}`
      : `${keyPrefix}${methodName}:${_svcSerializeArgs(args)}`;
  }

  async function callMethod(
    methodName: string,
    methodConfig: ServiceMethodConfig<AnyFn>,
    args: unknown[]
  ): Promise<unknown> {
    if (methodConfig.cache === "none") {
      return _svcWithRetry(() => methodConfig.fn(...args), methodConfig.retry ?? 0, methodName);
    }

    const key = cacheKey(methodName, args);
    const { maxAgeMs = Infinity } = methodConfig;
    const isFresh = (entry: CacheEntry) => Date.now() - entry.savedAt < maxAgeMs;

    const known = memCache.get(key);
    if (known && isFresh(known)) return known.value;
    if (inFlight.has(key)) return inFlight.get(key);

    const answer = async (): Promise<unknown> => {
      // clear() removes the call from `inFlight`. Its answer must not be kept then.
      const isWanted = () => inFlight.get(key) === promise;
      const stored = storage ? await _svcReadEntry(storage, key) : null;
      if (stored && isFresh(stored)) {
        if (isWanted()) memCache.set(key, stored);
        return stored.value;
      }
      const value = await _svcWithRetry(() => methodConfig.fn(...args), methodConfig.retry ?? 0, methodName);
      if (!isWanted()) return value;
      const entry: CacheEntry = { savedAt: Date.now(), value };
      memCache.set(key, entry);
      // `undefined` has no JSON form, so it is kept in memory only.
      if (storage && value !== undefined) {
        try {
          await storage.setItem(key, JSON.stringify(entry));
        } catch {
          /* non-fatal */
        }
      }
      return value;
    };
    const promise: Promise<unknown> = answer().finally(() => {
      if (inFlight.get(key) === promise) inFlight.delete(key);
    });
    inFlight.set(key, promise);
    return promise;
  }

  const wrapped: Record<string, AnyFn> = {};

  for (const [methodName, methodConfig] of Object.entries(config)) {
    wrapped[methodName] = (...args: unknown[]) =>
      callMethod(methodName, methodConfig as ServiceMethodConfig<AnyFn>, args);
  }

  wrapped.prefetch = async (manifest?: PrefetchManifest<T>): Promise<void> => {
    const tasks: Promise<unknown>[] = [];
    if (manifest) {
      for (const [methodName, argSets] of Object.entries(manifest) as [
        string,
        Parameters<AnyFn>[] | undefined,
      ][]) {
        const methodConfig = config[methodName];
        if (!methodConfig || methodConfig.cache === "none") continue;
        if (!argSets || argSets.length === 0) {
          tasks.push(callMethod(methodName, methodConfig, []));
        } else {
          for (const argSet of argSets) tasks.push(callMethod(methodName, methodConfig, argSet));
        }
      }
    } else {
      // Without a manifest, prefetch the cacheable methods that can be called
      // with no arguments. `fn.length` counts the parameters before the first
      // default or rest parameter, so `(opts = {}) => …` and `(...ids) => …`
      // qualify and `(id) => …` does not. Use a manifest to prefetch methods
      // that need arguments.
      for (const [methodName, methodConfig] of Object.entries(config)) {
        if (methodConfig.cache !== "auto" || methodConfig.fn.length > 0) continue;
        tasks.push(callMethod(methodName, methodConfig, []));
      }
    }
    await Promise.allSettled(tasks);
  };

  wrapped.clear = async (method: string, ...args: unknown[]): Promise<void> => {
    const key = cacheKey(method, args);
    memCache.delete(key);
    inFlight.delete(key);
    await storage?.removeItem(key);
  };

  return wrapped as DefinedServices<T>;
}
