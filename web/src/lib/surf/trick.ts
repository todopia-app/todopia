export const TAU = Math.PI * 2;

/** What the turns are called and worth. */
export function trick(flip: number, spin: number, grab: number, hold: number) {
  const flips = Math.round(flip / TAU);
  const halves = Math.abs(Math.round(spin / Math.PI));
  const n = Math.abs(flips);
  const times = ["", "", "Double ", "Triple ", "Quad "][Math.min(n, 4)]!;
  let name = "";
  if (n && halves > 1) name = `${times}${flips > 0 ? "Cork" : "Misty"} ${halves * 180}`;
  else if (n) name = `${times}${flips > 0 ? "Backflip" : "Frontflip"}`.replace(/ (.)/, (_, c: string) => ` ${c.toLowerCase()}`);
  else if (halves) name = `${halves * 180}`;
  const held = grab > 0.35;
  const what = ["Indy grab", "Nose grab", "Tail grab"][hold]!;
  const points = Math.round((n * 200 * (1 + (n - 1) * 0.25) + halves * 80) * (n && halves > 1 ? 1.4 : 1) + (held ? 60 + grab * 60 : 0));
  return { name: name ? (held ? `${name}, ${what.toLowerCase()}` : name) : held ? what : "", points: Math.round(points / 10) * 10 };
}
