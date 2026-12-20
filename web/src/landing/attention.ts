// How much a theme's mascot minds the pointer (`theme-mascots.ts`): only the nearest do (owner 2026-12-19). Pure.

/** Beyond this many px from a mascot's middle it looks straight ahead. */
export const REACH = 260;
/** Within this it is the one under the pointer. */
export const TOUCH = 56;

export interface Attention {
  x: number;
  y: number;
  hovered: boolean;
}

const unit = (v: number) => Math.max(-1, Math.min(1, v));

/** `dx`, `dy`: from the mascot's middle to the pointer. Full attention up close, fading to none at `REACH`. */
export function attention(dx: number, dy: number): Attention {
  const distance = Math.hypot(dx, dy);
  const pull = Math.max(0, Math.min(1, (1 - distance / REACH) * 2));
  return { x: unit(dx / 190) * pull, y: unit(dy / 170) * pull, hovered: distance < TOUCH };
}
