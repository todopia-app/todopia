import { describe, expect, it } from "vitest";
import { isModK } from "./keys";

const ev = (o: Partial<KeyboardEvent>) => ({ key: "k", code: "KeyK", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o });

describe("isModK", () => {
  it("is ⌘K on Apple, Ctrl+K elsewhere, with no other modifier", () => {
    expect(isModK(ev({ metaKey: true }), true)).toBe(true);
    expect(isModK(ev({ ctrlKey: true }), true)).toBe(false);
    expect(isModK(ev({ ctrlKey: true }), false)).toBe(true);
    expect(isModK(ev({ metaKey: true }), false)).toBe(false);
    expect(isModK(ev({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isModK(ev({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isModK(ev({ metaKey: true, key: "K" }), true)).toBe(true);
    expect(isModK(ev({}), true)).toBe(false);
  });

  it("reads the code when the layout types a non-ASCII letter, never for another ASCII key", () => {
    expect(isModK(ev({ metaKey: true, key: "л" }), true)).toBe(true);
    expect(isModK(ev({ metaKey: true, key: "л", code: "KeyL" }), true)).toBe(false);
    expect(isModK(ev({ metaKey: true, key: "z", code: "KeyK" }), true)).toBe(false);
  });
});
