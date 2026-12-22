import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import type { SurfHooks } from "../../surf/game";
import Surf from "./Surf.svelte";
import { BEST_KEY } from "./surf-best";

// The game's words over a game that does nothing: the score, the best, why the run ended, and "Play again", which never
// takes the keys from someone who is typing.

let field: HTMLInputElement;
beforeEach(() => {
  localStorage.removeItem(BEST_KEY);
  field = document.body.appendChild(document.createElement("input"));
});
afterEach(() => {
  field.remove();
  localStorage.removeItem(BEST_KEY);
});

async function setup() {
  let hooks!: SurfHooks;
  const game = { restart: vi.fn(), dispose: vi.fn() };
  const ready = vi.fn();
  const screen = await render(Surf, { props: { ready, start: (_el: HTMLElement, h: SurfHooks) => ((hooks = h), game) } });
  hooks.ready(true);
  return { screen, hooks, game, ready, again: screen.getByRole("button", { name: "Play again" }) };
}

describe("Surf", () => {
  it("says how to play until something is scored, then shows the score and keeps the best", async () => {
    const { screen, hooks, ready } = await setup();
    expect(ready).toHaveBeenCalledWith(true);
    await expect.element(screen.getByText(/Cross the waves/)).toBeVisible();
    hooks.score(340);
    hooks.done("Backflip +200");
    await expect.element(screen.getByTestId("surf-score")).toHaveTextContent("340");
    await expect.element(screen.getByText("Backflip +200")).toBeInTheDocument();
    await expect.element(screen.getByText(/Cross the waves/)).not.toBeInTheDocument();
    expect(localStorage.getItem(BEST_KEY)).toBe("340");
  });

  it("says why the run ended; Space plays again from an empty field", async () => {
    const { screen, hooks, game, again } = await setup();
    field.focus();
    hooks.over("You hit the reef");
    await expect.element(screen.getByText("You hit the reef")).toBeVisible();
    await expect.element(again).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(game.restart).toHaveBeenCalledOnce();
    await expect.element(again).not.toBeInTheDocument();
  });

  it("leaves the focus with someone who is typing", async () => {
    const { hooks, game, again } = await setup();
    await userEvent.fill(field, "me@");
    hooks.over("You hit the reef");
    await expect.element(again).toBeVisible();
    await userEvent.keyboard("x");
    expect(field.value).toBe("me@x");
    expect(game.restart).not.toHaveBeenCalled();
  });

  it("a machine that gives up takes the words away, and leaving ends the game", async () => {
    const { screen, hooks, game, ready } = await setup();
    hooks.ready(false);
    expect(ready).toHaveBeenLastCalledWith(false);
    await expect.element(screen.getByTestId("surf-score")).not.toBeInTheDocument();
    await screen.unmount();
    expect(game.dispose).toHaveBeenCalledOnce();
  });
});
