// What the HUD says after a run (spec "What the person is told").

import type { Report, Stop } from "./send";

/** saved is the second half of a HUD for a capture left in the queue, by why the run stopped. */
const saved: Record<Stop, string> = {
  offline: "Saved — will add to todopia when it's reachable",
  later: "Saved — todopia is busy, will add it in a few minutes",
  signin: "Saved — sign in to todopia to add it",
  "view-only": "Saved — reconnect todopia with “Allow changes” on (log out in the extension's settings)",
  paused: "Saved — todopia has paused changes until you choose a plan",
  busy: "Saved — will add to todopia in a moment",
};

/** quickAddWords is Quick Add's HUD for its capture (id) after the run's report. */
export function quickAddWords(id: string, r: Report): string {
  const refused = r.refused.find((x) => x.capture.id === id);
  if (refused) return `todopia didn't take it: ${refused.reason} It's on the clipboard.`;
  if (r.added.some((c) => c.id === id)) {
    const earlier = r.added.length - 1;
    return earlier > 0 ? `Added to todopia, with ${earlier} saved earlier` : "Added to todopia";
  }
  return saved[r.stop ?? "busy"];
}

/** pendingWords is Send Pending Tasks' HUD when the person ran it; undefined when there was nothing to send. */
export function pendingWords(r: Report): string | undefined {
  const sent = r.added.length;
  const head = sent === 1 ? "Added 1 saved task to todopia" : sent > 1 ? `Added ${sent} saved tasks to todopia` : "";
  if (r.stop) {
    const why = saved[r.stop].replace(/^Saved — /, "");
    return head ? `${head}; the rest: ${why}` : `Nothing sent — ${why}`;
  }
  if (r.refused.length > 0) {
    const last = r.refused[r.refused.length - 1];
    return `${head ? head + ". " : ""}todopia didn't take “${last.capture.title}”: ${last.reason} It's on the clipboard.`;
  }
  return head || undefined;
}
