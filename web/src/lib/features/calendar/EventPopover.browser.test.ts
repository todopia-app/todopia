import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { CalendarLoadState, EventResponse, ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../../test/commands-fixtures";
import { calendarAccount, externalCalendar, externalEvent, ts } from "../../../../test/sync-fixtures";
import EventPopover from "./EventPopover.svelte";

// The event popover (spec 2026-11-27 §5.4, ADR 0045): what an external event says, read-only, anchored to its card.

let anchor: HTMLButtonElement | undefined;
afterEach(() => {
  anchor?.remove();
  anchor = undefined;
});

function setup(over: Parameters<typeof externalEvent>[1] = {}) {
  anchor = document.createElement("button");
  anchor.textContent = "card";
  anchor.style.cssText = "position:fixed;left:100px;top:100px;width:120px;height:40px";
  document.body.append(anchor);
  const engine = fakeEngine({
    calendarAccounts: [calendarAccount("a1", { email: "work@example.com" })],
    externalCalendars: [externalCalendar("c1", { accountId: "a1", name: "Meetings", color: "blue", loadState: CalendarLoadState.LOADED })],
    externalEvents: [
      externalEvent("e1", {
        calendarId: "c1",
        title: "Weekly sync",
        scheduleKind: ScheduleKind.TIMED,
        startAt: ts(Date.parse("2026-11-27T09:00:00Z")),
        endAt: ts(Date.parse("2026-11-27T10:00:00Z")),
        tz: "UTC",
        htmlLink: "https://calendar.google.com/event?eid=1",
        ...over,
      }),
    ],
  });
  const onclose = vi.fn();
  const screen = render(EventPopover, { props: { engine, eventId: "e1", anchor, zone: "UTC", hour12: false, onclose } });
  return { screen, onclose };
}

const dialog = () => document.querySelector<HTMLElement>('[aria-label="Weekly sync"]');

describe("EventPopover", () => {
  it("opens anchored and closes on Esc and outside click", async () => {
    const { onclose } = setup();
    await expect.poll(dialog).not.toBeNull();
    expect(dialog()!.textContent).toContain("Weekly sync");
    expect(dialog()!.textContent).toContain("09:00–10:00");
    expect(dialog()!.textContent).toContain("Meetings · work@example.com");
    const link = dialog()!.querySelector<HTMLAnchorElement>('a[href="https://calendar.google.com/event?eid=1"]')!;
    expect(link.textContent).toContain("Open in Google Calendar");
    expect(link.target).toBe("_blank");
    await userEvent.keyboard("{Escape}");
    expect(onclose).toHaveBeenLastCalledWith("escape");
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 600, clientY: 600, pointerType: "mouse" }));
    expect(onclose).toHaveBeenLastCalledWith("outside");
  });

  it("Join opens the conference URL in a new tab", async () => {
    setup({ conferenceUrl: "https://meet.google.com/abc-defg-hij" });
    await expect.poll(dialog).not.toBeNull();
    const join = [...dialog()!.querySelectorAll("a")].find((a) => a.textContent?.includes("Join"))!;
    expect(join.textContent).toBe("Join Google Meet");
    expect(join.href).toBe("https://meet.google.com/abc-defg-hij");
    expect(join.target).toBe("_blank");
    expect(join.rel).toBe("noopener noreferrer");
  });

  it("description links only http(s)", async () => {
    setup({ description: "Agenda: https://example.com/agenda and javascript:alert(1) and <b>bold</b>" });
    await expect.poll(dialog).not.toBeNull();
    const desc = dialog()!.querySelector<HTMLElement>("[data-description]")!;
    expect([...desc.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://example.com/agenda"]);
    expect(desc.textContent).toContain("javascript:alert(1)");
    expect(desc.textContent).toContain("<b>bold</b>"); // text, never HTML
    expect(desc.querySelector("b")).toBeNull();
  });

  it("long descriptions clamp with Show more", async () => {
    setup({ description: Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join("\n") });
    await expect.poll(dialog).not.toBeNull();
    const desc = dialog()!.querySelector<HTMLElement>("[data-description]")!;
    const more = [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === "Show more")!;
    expect(more).toBeDefined();
    const clamped = desc.getBoundingClientRect().height;
    more.click();
    await expect.poll(() => desc.getBoundingClientRect().height).toBeGreaterThan(clamped * 2);
    expect([...dialog()!.querySelectorAll("button")].some((b) => b.textContent === "Show more")).toBe(false);
  });

  it("own events show no answer; an invitation shows the person's", async () => {
    setup({ response: EventResponse.NONE });
    await expect.poll(dialog).not.toBeNull();
    expect(dialog()!.textContent).not.toContain("You:");
    anchor?.remove();
    document.body.innerHTML = "";
    setup({ response: EventResponse.TENTATIVE, recurring: true, location: "Room 4" });
    await expect.poll(dialog).not.toBeNull();
    expect(dialog()!.textContent).toContain("You: Maybe");
    expect(dialog()!.textContent).toContain("Repeats");
    expect(dialog()!.textContent).toContain("Room 4");
  });

  it("all-day events show dates only", async () => {
    setup({ scheduleKind: ScheduleKind.ALL_DAY, startAt: undefined, endAt: undefined, startDate: "2026-11-27", endDate: "2026-11-28" });
    await expect.poll(dialog).not.toBeNull();
    const when = dialog()!.querySelector<HTMLElement>("[data-when]")!.textContent!;
    expect(when).not.toMatch(/\d{1,2}:\d{2}/);
    expect(when).toMatch(/27/);
    expect(when).toMatch(/28/);
  });

  it("says when with the weekday; a span over days names its end on its own day; a zero-length event one time", async () => {
    setup();
    await expect.poll(dialog).not.toBeNull();
    expect(dialog()!.querySelector("[data-when]")!.textContent).toBe("Fri 27 Nov, 09:00–10:00");
    anchor?.remove();
    document.body.innerHTML = "";
    setup({ startAt: ts(Date.parse("2026-11-23T22:00:00Z")), endAt: ts(Date.parse("2026-11-25T00:00:00Z")) });
    await expect.poll(dialog).not.toBeNull();
    expect(dialog()!.querySelector("[data-when]")!.textContent).toBe("Mon 23 Nov 22:00 – Wed 25 Nov 00:00");
    anchor?.remove();
    document.body.innerHTML = "";
    setup({ startAt: ts(Date.parse("2026-11-27T09:00:00Z")), endAt: ts(Date.parse("2026-11-27T09:00:00Z")) });
    await expect.poll(dialog).not.toBeNull();
    expect(dialog()!.querySelector("[data-when]")!.textContent).toBe("Fri 27 Nov, 09:00");
  });
});

