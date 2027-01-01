import { getContext, setContext } from 'svelte';

const KEY = Symbol('the pace of a scene');

/** Said by whoever shows a scene: true while somebody goes through its hours and wants each at once. */
export const providePace = (isHurried: () => boolean): void => void setContext(KEY, isHurried);

/** Call it while the scene is being set up. Alone, a scene takes its time. */
export const usePace = (): (() => boolean) => getContext<(() => boolean) | undefined>(KEY) ?? (() => false);
