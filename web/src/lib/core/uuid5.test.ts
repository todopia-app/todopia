import { describe, expect, it } from "vitest";
import { uuidBytes } from "./id";
import { uuidv5 } from "./uuid5";

// UUIDv5 and its SHA-1 (a lazy chunk, `uuid5-chunk.ts`): the same known answers the Go side computes (`tasktag.LinkID`).

describe("uuid5", () => {
  it("uuidv5 vector", () => {
    expect(uuidv5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", "www.example.com")).toBe(
      "2ed6657d-e927-568b-95e1-2665a8aea6a2",
    );
  });

  // Known answers from Python's uuid.uuid5(uuid.NAMESPACE_DNS, name).
  it.each([
    ["ключ", "ff123a47-9d83-5361-b0a1-db044a308d6f"],
    ["日本語🙂", "e7dcd0e3-8af7-535f-8aad-22d7d8ae8188"],
    ["x".repeat(200), "ddcc691a-b8e2-53e5-b059-6a232874b2eb"],
    ["a".repeat(55), "ab36061e-9983-59b3-a171-f60bda1e5897"],
    ["b".repeat(56), "e676f367-ec8d-542e-a978-7a2613a3feca"],
  ])("uuidv5 known answer %#", (name, want) => {
    expect(uuidv5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", name)).toBe(want);
  });

  it("uuidv5 hashes raw bytes as they are (bytes above 0x7f are not UTF-8 encoded)", () => {
    const ns = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
    expect(uuidv5(ns, new TextEncoder().encode("ключ"))).toBe("ff123a47-9d83-5361-b0a1-db044a308d6f");
    const raw = uuidBytes("de2cde0f-1a39-55a1-bcaa-43c445f1f470");
    expect(uuidv5(ns, raw)).not.toBe(uuidv5(ns, new TextDecoder().decode(raw)));
  });

  it("uuidv5 rejects a malformed namespace", () => {
    expect(() => uuidv5("nope", "x")).toThrow();
  });
});
