import { beforeEach, describe, expect, it } from "vitest";
import { resetUuidv7ForTest, uuidBytes, uuidv7, uuidv7Floor, uuidv7Time } from "./id";

describe("id", () => {
  beforeEach(() => resetUuidv7ForTest());

  it("uuidv7 format and version", () => {
    for (let i = 0; i < 100; i++) {
      expect(uuidv7()).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
  });

  it("uuidv7 monotonic", () => {
    const now = 1_700_000_000_000;
    let prev = uuidv7(now);
    for (let i = 0; i < 10_000; i++) {
      const next = uuidv7(now);
      expect(next > prev).toBe(true);
      prev = next;
    }
  });

  it("uuidv7 stays monotonic when the clock goes backwards", () => {
    const a = uuidv7(2_000_000_000_000);
    const b = uuidv7(1_000_000_000_000);
    expect(b > a).toBe(true);
  });

  it("uuidv7Floor: ids after the floor sort after any id of that millisecond, even if the clock went backwards", () => {
    const restored = uuidv7(2_000_000_000_000); // an id written before a reload
    resetUuidv7ForTest(); // new page load: generator state is gone
    uuidv7Floor(uuidv7Time(restored)!);
    const fresh = uuidv7(1_000_000_000_000); // clock is now far in the past
    expect(fresh > restored).toBe(true);
    expect(uuidv7Time(fresh)).toBeGreaterThanOrEqual(2_000_000_000_000);
  });

  it("uuidv7Floor never lowers the generator", () => {
    const a = uuidv7(3_000_000_000_000);
    uuidv7Floor(1_000);
    expect(uuidv7(3_000_000_000_000) > a).toBe(true);
  });

  it("uuidBytes parses a UUID and rejects garbage", () => {
    expect([...uuidBytes("01900000-0000-7000-8000-000000000001")].slice(-2)).toEqual([0, 1]);
    expect(() => uuidBytes("nope")).toThrow();
  });

  it("uuidv7Time reads the timestamp back", () => {
    expect(uuidv7Time(uuidv7(1_700_000_000_123))).toBe(1_700_000_000_123);
    expect(uuidv7Time("m1")).toBeUndefined();
  });

  it("uuidv7 encodes the timestamp in the first 48 bits", () => {
    expect(uuidv7(0x0fedcba98765).replace(/-/g, "").slice(0, 12)).toBe("0fedcba98765");
  });
});
