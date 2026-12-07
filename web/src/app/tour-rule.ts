import type { Overlay } from "../lib/commands";

/** What `Shell` knows when it decides whether the welcome tour opens by itself. */
export interface TourRuleState {
  demo: boolean;
  route: string;
  settingsLoaded: boolean;
  /**
   * The engine has been `synced` once in this mount. Until then the row may predate an acknowledged `onboarding.done`
   * (a reload between its ack and its delta hydrates the old row; sync AGENTS.md, the known gap).
   */
  caughtUp: boolean;
  onboardingDone: boolean;
  overlay: Overlay | null;
  editorOpen: boolean;
  /** The tour already opened by itself in this mount (closing it must not reopen it before the flag lands). */
  alreadyOpened: boolean;
}

/**
 * The welcome tour opens by itself (onboarding spec §5) once per mount, on the home route of a signed-in account
 * whose settings row is there and, after the first catch-up, says it has not seen the tour, with no overlay or editor
 * open; never in the demo.
 */
export function shouldAutoOpenTour(s: TourRuleState): boolean {
  return !s.demo && s.route === "home" && s.settingsLoaded && s.caughtUp && !s.onboardingDone && s.overlay === null && !s.editorOpen && !s.alreadyOpened;
}

/**
 * Loads the tour's chunk for an open overlay: `loaded` with the module, or `failed` when the chunk cannot load
 * (offline, a deploy that replaced the hashed files), so `Shell` closes the overlay and the next open retries
 * instead of leaving an empty `onboarding` overlay that blocks the auto-open and the command.
 */
export function loadTour<M>(load: () => Promise<M>, loaded: (m: M) => void, failed: () => void): Promise<void> {
  return load().then(loaded, failed);
}
