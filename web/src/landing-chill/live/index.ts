import { mount, type Component } from "svelte";
import Also from "./Also.svelte";
import Board from "./Board.svelte";
import Capture from "./Capture.svelte";
import Care from "./Care.svelte";
import Grow from "./Grow.svelte";
import Money from "./Money.svelte";
import Mood from "./Mood.svelte";
import Piece from "./Piece.svelte";
import Weather from "./Weather.svelte";
import { openWorld } from "./world.svelte";

export { dress } from "./world.svelte";

const PIECES: Record<string, Component<never>> = { grow: Grow, weather: Weather, mood: Mood, money: Money, board: Board, care: Care, capture: Capture, also: Also };

/** Puts a live piece of the app into its place on the page; its words that are the page's own stand in the HTML. */
export async function put(target: HTMLElement, language: string): Promise<void> {
  const piece = PIECES[target.dataset.live ?? ""];
  if (!piece) throw new Error(`chill: no live piece ${target.dataset.live}`);
  const world = await openWorld(language);
  const props = JSON.parse(target.dataset.words ?? "{}") as Record<string, unknown>;
  await new Promise<void>((onready) => mount(Piece, { target, props: { world, piece: piece as unknown as Component<Record<string, unknown>>, props, onready: () => onready() } }));
  target.dataset.here = "";
}
