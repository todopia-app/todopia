/**
 * Keeps `read` subscribed the way a mounted component would (an effect under a detached root), so
 * the deriveds it reads are owned and cache between reads. Returns the root's `stop`. Needs a
 * `.svelte.ts` file for the runes: plain `*.test.ts` files use this instead.
 */
export function observe(read: () => unknown): () => void {
  return $effect.root(() => {
    $effect(() => {
      read();
    });
  });
}

/** One `$state` value, writable from a plain `*.test.ts`. */
export class Cell<T> {
  value = $state() as T;
  constructor(value: T) {
    this.value = value;
  }
}

/**
 * A `$derived` kept alive by an effect under a detached root, the way a component reads a
 * selector: `value` is the cached result, recomputed after a flush only when a dependency changed.
 */
export function derived<T>(read: () => T): { readonly value: T; stop(): void } {
  let current!: { readonly v: T };
  const stop = $effect.root(() => {
    const v = $derived.by(read);
    $effect(() => {
      void v;
    });
    current = {
      get v() {
        return v;
      },
    };
  });
  return {
    get value() {
      return current.v;
    },
    stop,
  };
}
