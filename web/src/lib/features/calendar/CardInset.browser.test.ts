import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../ui/fonts.css";
import "../../ui/tokens.css";
import { ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, dateOfEpochDay, timestampOf } from "../../core/time";
import { IDENTITY } from "../../model/time-axis";
import { indexedEngine, mountCalendar, reactiveView, timed, today, ZONE } from "../../../../test/calendar-harness";
import { externalCalendar, externalEvent } from "../../../../test/sync-fixtures";
import Draft from "./Draft.svelte";
import type { GhostState } from "./gestures.svelte";
import Ghost from "./Ghost.svelte";

// Where a card's title line and checkbox sit at every height: 5 px from the card's top, or centred on a card too short
// for that. The card, an event's card, the ghost of a drag and the draft of a new task hold them at one place, so a card
// picked up, put down or named never moves its text.

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

const day = today();
const at = (minute: number) => atWallTime(dateOfEpochDay(day), minute, ZONE);
const schedule = { kind: "timed" as const, startAt: at(600), endAt: at(660), tz: ZONE };

async function calendar() {
  const event = externalEvent("e1", { title: "Event", scheduleKind: ScheduleKind.TIMED, startAt: timestampOf(at(600)), endAt: timestampOf(at(660)), tz: ZONE });
  const engine = indexedEngine([timed("t1", day, 600, 60)], { calendars: [externalCalendar("c1", { name: "Meetings", color: "blue" })], events: [event] });
  const m = await mountCalendar(engine, reactiveView({ view: "day" }));
  unmount = m.unmount;
  await m.untilQuiet();
  return m.el;
}

const subjects: Record<string, () => Promise<HTMLElement>> = {
  "a card": async () => (await calendar()).querySelector<HTMLElement>('.card[data-key="t1"]')!,
  "an event's card": async () => (await calendar()).querySelector<HTMLElement>('[data-event-id="e1"]')!,
  "a ghost": async () => {
    const ghost: GhostState = {
      proposal: { kind: "draft", schedule },
      allowed: true,
      hue: "blue",
      title: "Ghost",
      geo: { origin: day, colW: 200, pxPerMin: 1, axis: IDENTITY },
    };
    const { container } = await render(Ghost, { props: { ghost, zone: ZONE, hour12: false } });
    return container.querySelector<HTMLElement>(".ghost")!;
  },
  "a draft": async () => {
    const { container } = await render(Draft, { props: { schedule, title: "Draft", zone: ZONE, hour12: false, onsubmit() {}, oncancel() {}, onleave() {} } });
    const draft = container.querySelector<HTMLElement>(".draft")!;
    draft.style.width = "200px";
    return draft;
  },
};

/** The middle of the title's line: of its letters, so whatever box holds them. */
function titleMiddle(el: HTMLElement): number {
  const title = el.querySelector<HTMLElement>("[data-task-title], .title")!;
  if (title instanceof HTMLInputElement) {
    const r = title.getBoundingClientRect();
    return (r.top + r.bottom) / 2;
  }
  const letters = document.createRange();
  letters.selectNodeContents(title);
  const r = letters.getBoundingClientRect();
  return (r.top + r.bottom) / 2;
}

describe.each(Object.entries(subjects))("%s", (_, mounted) => {
  it("holds its title's line 5 px from the top, or centred when it is too short for that", async () => {
    const el = await mounted();
    await document.fonts.load('13px "Inter Variable"');
    el.style.transition = "none";
    const LINE = 18;
    // Letters stand on whole pixels, so the title is within one; the checkbox is exact.
    for (let height = 16; height <= 48; height += 0.75) {
      el.style.height = `${height}px`;
      const top = el.getBoundingClientRect().top;
      const middle = Math.min((height - LINE) / 2, 5) + LINE / 2;
      expect(Math.abs(titleMiddle(el) - top - middle), `the title in ${height} px`).toBeLessThanOrEqual(1);
      const box = el.querySelector<HTMLElement>(".check input, .check .box");
      if (!box) continue; // an event has no checkbox
      const r = box.getBoundingClientRect();
      expect(Math.abs((r.top + r.bottom) / 2 - top - middle), `the checkbox in ${height} px`).toBeLessThanOrEqual(0.1);
      expect(r.height, `the checkbox's size in ${height} px`).toBeCloseTo(Math.min(14, height - 2), 1);
      expect(r.width).toBeCloseTo(r.height, 1);
    }
  });
});
