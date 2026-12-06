// A lazy chunk's loader (ADR 0019: what the shell does not need at first paint is a chunk of its own),
// shared by `app`'s chunks and the features' (the calendar's draft and band, the sidebar's search, tree
// keys and Tag group row). Framework-free: the importer is the caller's `import()`.

/**
 * A lazy chunk's loader and its synchronous view: `load()` starts the import once, a resolved module
 * is kept and every later call answers with it in a microtask (a fresh `import()` of a module that is
 * already loaded is still delivered about a frame late); a rejected import is not kept, so the next
 * call retries. `loaded()` answers the module once `load()` has resolved (so a host that already holds
 * it renders in the same flush as the open, never a frame late) and `undefined` before.
 */
export function createLazyChunk<T>(importer: () => Promise<T>): { load: () => Promise<T>; loaded: () => T | undefined } {
  // A module namespace or a component is never falsy.
  let module: T | undefined;
  let pending: Promise<T> | undefined;
  return {
    load: () =>
      module
        ? Promise.resolve(module)
        : (pending ??= importer().then(
            (m) => (module = m),
            (error: unknown) => {
              pending = undefined;
              throw error;
            },
          )),
    loaded: () => module,
  };
}
