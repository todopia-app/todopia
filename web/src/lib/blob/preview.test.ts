import { afterEach, describe, expect, it, vi } from "vitest";

// Node has no Worker: makePreview goes straight to the page's renderer, the `preview-worker` chunk.
const render = vi.fn();
let loads = true;
vi.mock("./preview-worker", () => {
  if (!loads) throw new Error("Failed to fetch dynamically imported module");
  return { render };
});

afterEach(() => {
  vi.resetModules();
  render.mockReset();
  loads = true;
});

describe("makePreview without a worker", () => {
  it("a renderer that cannot load (offline, a first paste) rejects: the image is not undecodable, the caller asks again later", async () => {
    loads = false;
    const { makePreview } = await import("./preview");
    await expect(makePreview(new Blob(["png"], { type: "image/png" }))).rejects.toThrow();
  });

  it("a file the loaded renderer cannot decode (or that throws in it) → null, a file card", async () => {
    const { makePreview } = await import("./preview");
    render.mockResolvedValueOnce(null);
    await expect(makePreview(new Blob(["x"]))).resolves.toBeNull();
    render.mockRejectedValueOnce(new Error("decode"));
    await expect(makePreview(new Blob(["x"]))).resolves.toBeNull();
  });
});
