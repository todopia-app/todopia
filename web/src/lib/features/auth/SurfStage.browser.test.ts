import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { isDark, poster } from "../../surf/splash";
import SurfStage from "./SurfStage.svelte";
import FakeSurf from "../../../../test/FakeSurf.svelte";

// The left side of the sign-in screens: a picture at once, the game over it when it is there, and the page's own splash,
// which must never stay above a screen it does not belong to.

const splash = () => document.getElementById("surf-splash");
function pageSplash() {
  const el = document.createElement("div");
  el.id = "surf-splash";
  document.body.append(el);
}
afterEach(() => splash()?.remove());

const game = async () => ({ default: FakeSurf });

describe("SurfStage", () => {
  it("keeps the picture and loads nothing where the game cannot be played", async () => {
    const [can, load] = [vi.fn(() => false), vi.fn(game)];
    const screen = await render(SurfStage, { props: { can, load } });
    await vi.waitFor(() => expect(can).toHaveBeenCalled(), { timeout: 4000 });
    expect(load).not.toHaveBeenCalled();
    expect(screen.container.querySelector("img")!.getAttribute("src")).toBe(poster(isDark()));
  });

  it("the page's splash stays until the game is drawn, then goes", async () => {
    pageSplash();
    const screen = await render(SurfStage, { props: { can: () => true, load: game } });
    const draw = screen.getByRole("button", { name: "drawn", includeHidden: true });
    await expect.element(draw, { timeout: 4000 }).toBeInTheDocument();
    expect(splash()).not.toBeNull();
    (draw.element() as HTMLElement).click();
    await vi.waitFor(() => expect(splash()).toBeNull(), { timeout: 3000 });
  });

  it("the splash goes with the screen", async () => {
    pageSplash();
    const screen = await render(SurfStage, { props: { can: () => false, load: game } });
    await screen.unmount();
    expect(splash()).toBeNull();
  });

  it("a game that does not load leaves the picture", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const screen = await render(SurfStage, { props: { can: () => true, load: () => Promise.reject(new Error("offline")) } });
    await vi.waitFor(() => expect(warn).toHaveBeenCalled(), { timeout: 4000 });
    expect(screen.container.querySelector("img")).not.toBeNull();
    warn.mockRestore();
  });
});
