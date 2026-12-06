// What a notification click opens (M5c §7.1, A21). Pure: `sw.ts` applies it to the real clients.

/** The notification's data: the task and, for a due-mode series, the occurrence's date. */
export interface ReminderData {
  task?: string;
  occ?: string;
}

/** The URL a new window opens: `/app/?task=<id>[&occ=<date>]`, `/app/` without a task. */
export function targetUrl(d: ReminderData): string {
  if (!d.task) return "/app/";
  const occ = d.occ ? `&occ=${encodeURIComponent(d.occ)}` : "";
  return `/app/?task=${encodeURIComponent(d.task)}${occ}`;
}

/** The message an open app window gets (`lib/push` `onOpenTask` reads it); undefined without a task. */
export function openMessage(d: ReminderData): { type: "tp.openTask"; id: string; occurrence?: string } | undefined {
  if (!d.task) return undefined;
  return d.occ ? { type: "tp.openTask", id: d.task, occurrence: d.occ } : { type: "tp.openTask", id: d.task };
}

/** The app window to focus: one whose path is under `/app/` but not the live demo (ADR 0042), a focused one first. */
export function pickClient<C extends { url: string; focused: boolean }>(list: readonly C[]): C | undefined {
  const app = list.filter((c) => {
    try {
      const path = new URL(c.url).pathname;
      return path.startsWith("/app/") && !/^\/app\/demo\/?$/.test(path);
    } catch {
      return false;
    }
  });
  return app.find((c) => c.focused) ?? app[0];
}
