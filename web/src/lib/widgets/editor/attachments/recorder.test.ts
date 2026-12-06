import { describe, expect, it } from "vitest";
import { pickRecorderMime } from "./recorder";

describe("pickRecorderMime (M5d A25)", () => {
  const only = (...ok: string[]) => (m: string) => ok.includes(m);

  it("prefers WebM / Opus, then AAC in MP4, then plain MP4", () => {
    expect(pickRecorderMime(only("audio/webm;codecs=opus", "audio/mp4"))).toBe("audio/webm;codecs=opus");
    expect(pickRecorderMime(only("audio/mp4;codecs=mp4a.40.2", "audio/mp4"))).toBe("audio/mp4;codecs=mp4a.40.2");
    expect(pickRecorderMime(only("audio/mp4"))).toBe("audio/mp4");
  });

  it("none supported: null (the browser's default then)", () => {
    expect(pickRecorderMime(only())).toBeNull();
  });
});
