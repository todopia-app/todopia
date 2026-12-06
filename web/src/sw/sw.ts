// The service worker (M5c §7.1, A20-A22), built alone into the classic script `/app/sw.js` by the
// serviceWorker() plugin in vite.config.ts. Two handlers that matter (K5): a push shows the
// reminder, a click opens it. No fetch handler, no caching, no `pushsubscriptionchange` (A36).
import { openMessage, pickClient, targetUrl, type ReminderData } from "./click";
import { notificationOf } from "./notification";
import type { NotificationEvent, PushEvent, ServiceWorkerGlobalScope } from "./scope";

const sw = self as unknown as ServiceWorkerGlobalScope;

sw.addEventListener("install", (e) => e.waitUntil(sw.skipWaiting()));
sw.addEventListener("activate", (e) => e.waitUntil(sw.clients.claim()));
sw.addEventListener("push", (e) => e.waitUntil(show(e)));
sw.addEventListener("notificationclick", (e) => e.waitUntil(open(e)));

function payload(e: PushEvent): unknown {
  try {
    return e.data?.json() ?? null;
  } catch {
    return null; // not JSON: shown as the generic reminder
  }
}

/** Every push shows a notification (A7: a silent push is penalized). */
function show(e: PushEvent): Promise<void> {
  const n = notificationOf(payload(e), Date.now());
  return sw.registration.showNotification(n.title, n.options);
}

function dataOf(raw: unknown): ReminderData {
  if (typeof raw !== "object" || raw === null) return {};
  const { task, occ } = raw as Record<string, unknown>;
  return { task: typeof task === "string" ? task : undefined, occ: typeof occ === "string" ? occ : undefined };
}

/** Focuses an open app window and tells it which task to open, else opens one on the task's URL. */
async function open(e: NotificationEvent): Promise<void> {
  e.notification.close();
  const data = dataOf(e.notification.data);
  const client = pickClient(await sw.clients.matchAll({ type: "window", includeUncontrolled: true }));
  if (!client) {
    await sw.clients.openWindow(targetUrl(data));
    return;
  }
  await client.focus().catch(() => client);
  const message = openMessage(data);
  if (message) client.postMessage(message);
}
