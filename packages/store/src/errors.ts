/**
 * Thrown by a store when it *did* read the stored record and the record itself
 * is no good: unparseable text, or a shape that is not serialized path state.
 *
 * The distinction matters because `PathStore.load` throwing is otherwise
 * ambiguous. "The server returned 503" and "the bytes on disk are garbage" both
 * arrive as an exception, but they deserve opposite treatment: a record that
 * cannot be parsed will never become loadable and should be cleared, while a
 * store that could not be reached says nothing about the record and must never
 * cost the user their saved progress. `restoreOrStart` deletes only for this
 * type; for every other failure it asks `onLoadFailed`, or rejects.
 *
 * Custom `PathStore` implementations should throw it for the same reason.
 */
export class UnusableStateError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "UnusableStateError";
  }
}

/**
 * Passed to `onLoadFailed` when the saved record was written by a newer version
 * of Pathwrite than this one, for example after an app was rolled back. The
 * record is good, so it is kept: a newer version of the app can still open it.
 * Loading it again will not help until the app is updated.
 */
export class NewerStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NewerStateError";
  }
}
