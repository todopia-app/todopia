import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { settings, task, ts } from "../../../../test/sync-fixtures";
import { cameBack } from "./offer-rule";

const at = (iso: string) => Date.parse(iso);
const row = (created: string, timezone: string) => settings("s1", "u1", { timezone, createdAt: timestampFromMs(at(created)) });
const own = [task("t1")];

describe("cameBack", () => {
  it("is a later day on the person's clock, not 24 hours nor a UTC day", () => {
    // 23:30 in Chisinau; half an hour later it is tomorrow there, and still the same UTC day.
    const late = row("2026-12-23T21:30:00Z", "Europe/Chisinau");
    expect(cameBack(late, own, at("2026-12-23T21:59:00Z"))).toBe(false);
    expect(cameBack(late, own, at("2026-12-23T22:01:00Z"))).toBe(true);
    // 17:00 in New York; the UTC day turns at 19:00 there, the person's does not.
    const west = row("2026-12-23T22:00:00Z", "America/New_York");
    expect(cameBack(west, own, at("2026-12-24T01:00:00Z"))).toBe(false);
    expect(cameBack(west, own, at("2026-12-24T14:00:00Z"))).toBe(true);
  });

  it("needs a task that is not in Trash", () => {
    const old = row("2026-12-01T10:00:00Z", "UTC");
    const now = at("2026-12-23T10:00:00Z");
    expect(cameBack(old, [], now)).toBe(false);
    expect(cameBack(old, [task("gone", { deletedAt: ts(1) })], now)).toBe(false);
    expect(cameBack(old, [task("gone", { deletedAt: ts(1) }), task("t1")], now)).toBe(true);
  });

  it("falls back to the device's zone, and never fires without the day of creation", () => {
    expect(cameBack(row("2026-12-01T10:00:00Z", ""), own, at("2026-12-23T10:00:00Z"))).toBe(true);
    expect(cameBack(settings("s1", "u1", { timezone: "UTC" }), own, at("2026-12-23T10:00:00Z"))).toBe(false);
  });
});
