// The push client (M5c §6.2, R15): the facade of the lazy `assets/push-[hash].js` chunk, loaded only
// through `model/notifications.svelte.ts`'s dynamic import.
export { getKey, register, revoke, type PushError, type PushResult, type SubscriptionKeys } from "./client";
export { onOpenTask, registerWorker, subscribe, unregisterWorker, unsubscribe } from "./worker";
