/**
 * The app's visit (funnel analytics spec §5.3), a lazy chunk `main.ts` loads at idle: one pageview of the normalized
 * path (no id leaves the page), and on the demo a `demo` event at the visitor's first press. Inside the landing's demo
 * frame only that event is sent: the landing already counted the visit.
 */
export async function startStats(win: Window = window): Promise<void> {
  const stats = await import("../lib/stats");
  const path = stats.appPath(win.location.pathname);
  if (win.top === win) stats.sendPageview(path, stats.pageTouch());
  if (path === "/app/demo") win.addEventListener("pointerdown", () => stats.track("demo"), { once: true, capture: true });
}
