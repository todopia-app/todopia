import { describe, expect, it } from "vitest";
import { syncLabel } from "./sync-label";

describe("syncLabel", () => {
  it("is quiet while sync works and names being offline, with the pending count", () => {
    expect(syncLabel("synced", 0)).toBe("");
    expect(syncLabel("synced", 3)).toBe("");
    expect(syncLabel("syncing", 3)).toBe("");
    expect(syncLabel("connecting", 3)).toBe("");
    expect(syncLabel("offline", 0)).toBe("Offline");
    expect(syncLabel("offline", 3)).toBe("Offline · 3 pending");
  });
});
