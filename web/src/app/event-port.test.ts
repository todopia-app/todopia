import { describe, expect, it } from "vitest";
import { createEventPort } from "./event-port.svelte";

// The `openEvent` port (spec 2026-11-27 §5.4): the event whose popover is open, read by its host.

describe("createEventPort", () => {
  it("is closed at first; openEvent opens an event, close closes it", () => {
    const e = createEventPort();
    expect(e.current).toBeNull();
    e.port.openEvent("e1");
    expect(e.current?.id).toBe("e1");
    e.close();
    expect(e.current).toBeNull();
  });

  it("every open is a new request, so a second click on the same card opens it again", () => {
    const e = createEventPort();
    e.port.openEvent("e1");
    const first = e.current;
    e.port.openEvent("e1");
    expect(e.current?.id).toBe("e1");
    expect(e.current).not.toBe(first);
    e.port.openEvent("e2");
    expect(e.current?.id).toBe("e2");
  });
});
