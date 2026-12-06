import type { UiPorts } from "../lib/commands";

// The external event popover's UI port (spec 2026-11-27 §5.4, ADR 0045): `openEvent` records the event to show,
// its host (`EventPopoverHost`) renders it anchored to the event's card or bar and closes it. Every open is a new
// request (a fresh object), so a second click on the same card opens the popover again after it was closed.

/** The open popover: its event and the request it answers. */
export interface EventRequest {
  readonly id: string;
}

export interface EventPort {
  readonly port: Pick<UiPorts, "openEvent">;
  /** The open event (reactive), `null` when none. */
  readonly current: EventRequest | null;
  /** Closes the popover. */
  close(): void;
}

export function createEventPort(): EventPort {
  let current = $state.raw<EventRequest | null>(null);
  return {
    port: { openEvent: (id) => void (current = { id }) },
    get current() {
      return current;
    },
    close: () => void (current = null),
  };
}
