import { describe, expect, it } from "vitest";
import { originalUrl, previewUrl } from "./urls";

const ID = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";

describe("urls", () => {
  it("the preview and the original, inline or as a download", () => {
    expect(previewUrl(ID)).toBe(`/api/attachments/${ID}/preview`);
    expect(originalUrl(ID)).toBe(`/api/attachments/${ID}/original`);
    expect(originalUrl(ID, true)).toBe(`/api/attachments/${ID}/original?download=1`);
  });
});
