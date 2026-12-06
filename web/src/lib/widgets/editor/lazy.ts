/**
 * A lazy chunk of the editor (the GFM tables, the attachments): `load()` imports it once (memoised; a
 * failed import is not kept, so the next call retries), `loaded()` answers the module once that has
 * resolved, else `undefined`.
 */
export function lazy<T>(importer: () => Promise<T>): { load: () => Promise<T>; loaded: () => T | undefined } {
  let module: T | undefined;
  let pending: Promise<T> | undefined;
  return {
    load: () =>
      (pending ??= importer().then(
        (m) => (module = m),
        (error: unknown) => {
          pending = undefined;
          throw error;
        },
      )),
    loaded: () => module,
  };
}
