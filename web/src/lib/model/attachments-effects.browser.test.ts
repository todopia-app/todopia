import { describe, expect, it } from "vitest";
import { probeDuration } from "./attachments-effects";

// The length of a dropped audio file (M5d ruling R-E1) read by a real `<audio>` element, in Chromium and WebKit
// (`browser-webkit`): a decodable file answers its duration in ms, an undecodable one answers nothing.

/** A 16-bit mono PCM WAV of `seconds` at 8 kHz (a tone every engine decodes). */
function wav(seconds: number): Blob {
  const n = Math.round(8000 * seconds);
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at: number, t: string) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + n * 2, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin((i / 8000) * 2 * Math.PI * 440) * 8000), true);
  return new Blob([v], { type: "audio/wav" });
}

describe("probeDuration", () => {
  it("a WAV of 1.5 s → about 1500 ms", async () => {
    const ms = await probeDuration(wav(1.5));
    expect(ms).toBeGreaterThanOrEqual(1490);
    expect(ms).toBeLessThanOrEqual(1510);
  });

  it("bytes that are not audio → undefined (the file is a card)", async () => {
    expect(await probeDuration(new Blob(["this is not audio"], { type: "audio/mpeg" }))).toBeUndefined();
  });
});
