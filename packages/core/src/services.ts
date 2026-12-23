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
};

function _svcStorageGet(storage: ServiceCacheStorage, key: string): Promise<string | null> {
  const result = storage.getItem(key);
  if (result instanceof Promise) return result;
  return Promise.resolve(result);
}

function _svcStorageSet(storage: ServiceCacheStorage, key: string, value: string): Promise<void> {
  const result = storage.setItem(key, value);
  if (result instanceof Promise) return result;
  return Promise.resolve();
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
  const memCache = new Map<string, unknown>();
  const inFlight = new Map<string, Promise<unknown>>();

  if ("prefetch" in config) {
    throw new Error(
      'defineServices: "prefetch" is reserved for the prefetch() helper on the returned object; rename the method.'
    );
  }

  // Pre-hydrate the no-argument cache entries. A synchronous storage fills the
  // memory cache before the first call; an asynchronous one fills it when its
  // reads resolve (and a failing read is ignored, never an unhandled rejection).
  if (storage) {
    const hydrate = (key: string, raw: string | null): void => {
      if (raw === null) return;
      try {
        memCache.set(key, JSON.parse(raw));
      } catch {
        /* corrupt entry — ignore */
      }
    };
    for (const [methodName, methodConfig] of Object.entries(config)) {
      if (methodConfig.cache !== "auto") continue;
      const baseKey = `${keyPrefix}${methodName}`;
      try {
        const result = storage.getItem(baseKey);
        if (result instanceof Promise) {
          result
            .then((raw) => hydrate(baseKey, raw))
            .catch(() => {
              /* storage unavailable */
            });
        } else {
          hydrate(baseKey, result);
        }
      } catch {
        /* storage unavailable */
      }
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
    if (memCache.has(key)) return memCache.get(key);

    if (storage) {
      let existing: string | null = null;
      try {
        existing = await _svcStorageGet(storage, key);
      } catch {
        /* cache storage unavailable — treat as a miss */
      }
      if (existing !== null) {
        try {
          const parsed = JSON.parse(existing);
          memCache.set(key, parsed);
          return parsed;
        } catch {
          /* corrupt — fall through */
        }
      }
    }

    if (inFlight.has(key)) return inFlight.get(key);

    const promise = _svcWithRetry(() => methodConfig.fn(...args), methodConfig.retry ?? 0, methodName)
      .then(async (value) => {
        memCache.set(key, value);
        inFlight.delete(key);
        // `undefined` has no JSON form (JSON.stringify returns undefined and a
        // web storage would coerce it to the string "undefined", which then
        // fails to parse on every load). Keep it in memory only.
        if (storage && value !== undefined) {
          try {
            await _svcStorageSet(storage, key, JSON.stringify(value));
          } catch {
            /* non-fatal */
          }
        }
        return value;
      })
      .catch((err) => {
        inFlight.delete(key);
        throw err;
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

  return wrapped as DefinedServices<T>;
}
