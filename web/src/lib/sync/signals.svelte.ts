/** A single reactive value. Runes are only available in `.svelte.ts`, so plain modules use this. */
export class Signal<T> {
  value = $state<T>() as T;

  constructor(initial: T) {
    this.value = initial;
  }
}
