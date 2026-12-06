import { describe, expect, it } from "vitest";
import { createDropZones, type DropZone } from "./zones";

/** A zone over the client rect (left, top, right, bottom), accepting the items `accepts` says. */
function zone(rect: [number, number, number, number] | undefined, accepts: (item: string) => boolean = () => true): DropZone<string> {
  const el =
    rect &&
    ({ getBoundingClientRect: () => ({ left: rect[0], top: rect[1], right: rect[2], bottom: rect[3] }) } as unknown as HTMLElement);
  return { element: () => el, accepts, over: () => ({ allowed: true }), leave: () => {}, drop: () => {} };
}

describe("createDropZones", () => {
  it("finds the zone whose rect holds the point (the left and top edges in, the right and bottom out)", () => {
    const zones = createDropZones<string>();
    const a = zone([100, 50, 300, 250]);
    zones.register(a);
    expect(zones.at("x", 100, 50)).toBe(a);
    expect(zones.at("x", 299, 249)).toBe(a);
    expect(zones.at("x", 300, 100)).toBeUndefined();
    expect(zones.at("x", 200, 250)).toBeUndefined();
    expect(zones.at("x", 99, 100)).toBeUndefined();
  });

  it("unregisters: a zone that was removed is no longer found", () => {
    const zones = createDropZones<string>();
    const a = zone([0, 0, 100, 100]);
    const off = zones.register(a);
    expect(zones.at("x", 10, 10)).toBe(a);
    off();
    expect(zones.at("x", 10, 10)).toBeUndefined();
    off(); // idempotent
    expect(zones.at("x", 10, 10)).toBeUndefined();
  });

  it("answers the last registered zone where two overlap, and the earlier one once that is gone", () => {
    const zones = createDropZones<string>();
    const a = zone([0, 0, 100, 100]);
    const b = zone([50, 50, 150, 150]);
    zones.register(a);
    const offB = zones.register(b);
    expect(zones.at("x", 60, 60)).toBe(b);
    expect(zones.at("x", 10, 10)).toBe(a);
    offB();
    expect(zones.at("x", 60, 60)).toBe(a);
  });

  it("skips a zone that does not accept the item, falling back to one below it", () => {
    const zones = createDropZones<string>();
    const a = zone([0, 0, 100, 100]);
    const b = zone([0, 0, 100, 100], (item) => item === "task");
    zones.register(a);
    zones.register(b);
    expect(zones.at("task", 10, 10)).toBe(b);
    expect(zones.at("list", 10, 10)).toBe(a);
    const only = createDropZones<string>();
    only.register(b);
    expect(only.at("list", 10, 10)).toBeUndefined();
  });

  it("skips a zone with no element", () => {
    const zones = createDropZones<string>();
    zones.register(zone(undefined));
    expect(zones.at("x", 10, 10)).toBeUndefined();
  });

  it("covers: some zone's rect holds the point, whether or not it accepts the item", () => {
    const zones = createDropZones<string>();
    expect(zones.covers(10, 10)).toBe(false);
    zones.register(zone([0, 0, 100, 100], () => false));
    zones.register(zone(undefined));
    expect(zones.covers(10, 10)).toBe(true);
    expect(zones.covers(100, 10)).toBe(false);
  });
});
