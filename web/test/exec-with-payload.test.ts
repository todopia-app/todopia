import { describe, expect, it } from "vitest";
import { execWithPayload } from "./exec-with-payload";

describe("execWithPayload", () => {
  it("hands the child its payload as a regular file on stdin, not a socket a synchronous call streams into", () => {
    const payload = Buffer.alloc(4 * 1024 * 1024, 7);
    // `test -f /dev/stdin` holds for a regular file only: `execFileSync`'s `input` arrives through a socket, which
    // on macOS now and then loses the writable wake-up and blocks the caller's event loop for good.
    const out = execWithPayload("/bin/sh", ["-c", "test -f /dev/stdin && wc -c"], payload, { encoding: "utf8" });
    expect(Number(String(out).trim())).toBe(payload.length);
  });

  it("turns a child that never ends into an error instead of a frozen caller", () => {
    expect(() => execWithPayload("/bin/sleep", ["5"], Buffer.from("x"), { timeout: 200 })).toThrow(/ETIMEDOUT/);
  });
});
