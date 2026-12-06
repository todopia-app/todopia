// The start URL of a notification's click (M5c A21, R24): the service worker opens
// `/app/?task=<id>[&occ=<YYYY-MM-DD>]` when no app window is open; `Shell` reads it before it drops
// the query and runs `task.reveal` once the store has the task (or after the first catch-up).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The task to reveal: `task` a UUID (else undefined), `occ` kept only when it is a `YYYY-MM-DD` date; other parameters ignored. */
export function revealQuery(search: string): { id: string; occurrence?: string } | undefined {
  const q = new URLSearchParams(search);
  const id = q.get("task");
  if (id === null || !UUID.test(id)) return undefined;
  const occ = q.get("occ");
  return occ !== null && DATE.test(occ) ? { id, occurrence: occ } : { id };
}
