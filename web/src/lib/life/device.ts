import type { LastAccount } from "./planner.svelte";

// What the pages keep on this device only, in local storage.

export type DeviceStorage = Pick<Storage, "getItem" | "setItem">;

/** Local storage; where the browser forbids it, a memory that lasts as long as the page. */
export function deviceStorage(): DeviceStorage {
  try {
    return window.localStorage;
  } catch {
    const kept = new Map<string, string>();
    return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) };
  }
}

const KEY = "tp.life.account.v1";

/** The account this device paid from last: an id, and no more than that. */
export const lastAccount = (storage: DeviceStorage): LastAccount => ({
  read() {
    try {
      return storage.getItem(KEY);
    } catch {
      return null; // blocked: the first account is offered
    }
  },
  write(id) {
    try {
      storage.setItem(KEY, id);
    } catch (error) {
      console.warn("life: the last account cannot be remembered on this device", error);
    }
  },
});
