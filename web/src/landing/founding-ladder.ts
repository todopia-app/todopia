// The Founding Lifetime's price ladder (docs/specs/2026-12-01-founding-ladder-design.md): the state from one number,
// the founders sold so far. Bound by the shared corpus proto/testdata/founding-ladder/cases.json, which the billing
// step's server port runs too; the server charges its own price, never the page's.

export interface LadderConfig {
  start: number;
  step: number;
  perTier: number;
  capPrice: number;
  seats: number;
}

export const LADDER: LadderConfig = { start: 49, step: 10, perTier: 25, capPrice: 149, seats: 500 };

export interface LadderState {
  closed: boolean;
  tier: number;
  price: number;
  /** The next tier's price; null at the cap. */
  next: number | null;
  /** Seats left at this price: the tier's rest, or at the cap every seat left. */
  left: number;
  founders: number;
}

export type BarKind = "gone" | "now" | "next" | "later" | "last";

export interface LadderBar {
  price: number;
  kind: BarKind;
}

export type FoundingField = "price" | "next" | "left" | "of" | "per-tier" | "step";

const BARS = 7;

/** The cap's tier; throws when the config would show a price no one can pay or a chart that lies. */
function capTierOf(config: LadderConfig): number {
  const { start, step, perTier, capPrice, seats } = config;
  const capTier = (capPrice - start) / step;
  const whole = [start, step, perTier, capPrice, seats].every((n) => Number.isInteger(n) && n > 0);
  if (!whole || !Number.isInteger(capTier) || capTier < BARS - 1 || seats <= capTier * perTier) {
    throw new RangeError(`founding ladder: bad config ${JSON.stringify(config)}`);
  }
  return capTier;
}

export function ladderState(sold: number, config: LadderConfig = LADDER): LadderState {
  const capTier = capTierOf(config);
  if (!Number.isInteger(sold) || sold < 0) throw new RangeError(`founding ladder: bad sales count ${sold}`);
  if (sold >= config.seats) {
    return { closed: true, tier: capTier, price: config.capPrice, next: null, left: 0, founders: sold };
  }
  const tier = Math.min(Math.floor(sold / config.perTier), capTier);
  const price = config.start + config.step * tier;
  const atCap = tier === capTier;
  return {
    closed: false,
    tier,
    price,
    next: atCap ? null : price + config.step,
    left: atCap ? config.seats - sold : config.perTier - (sold % config.perTier),
    founders: sold,
  };
}

/** Seven bars around the current tier: up to two gone before it, the tiers after it, and the cap's price last. */
export function ladderBars(state: LadderState, config: LadderConfig = LADDER): LadderBar[] {
  if (state.closed) return [];
  const capTier = capTierOf(config);
  const first = Math.max(0, Math.min(state.tier - 2, capTier - (BARS - 1)));
  const tiers = [...Array.from({ length: BARS - 1 }, (_, i) => first + i), capTier];
  return tiers.map((tier) => ({ price: config.start + config.step * tier, kind: kindOf(tier, state.tier, capTier) }));
}

function kindOf(tier: number, now: number, capTier: number): BarKind {
  if (tier < now) return "gone";
  if (tier === now) return "now";
  if (tier === now + 1) return "next";
  if (tier === capTier) return "last";
  return "later";
}

/**
 * The text of each `data-founding` field on the landing. `of` is the seats at this price ("25 of 25 left"): a tier,
 * or at the cap every seat from the cap's first to the last. The phrases that hold `next` sit in
 * `[data-founding-next-only]`, hidden while `next` is "".
 */
export function foundingText(state: LadderState, config: LadderConfig = LADDER): Record<FoundingField, string> {
  const capTier = capTierOf(config);
  return {
    price: `$${state.price}`,
    next: state.next === null ? "" : `$${state.next}`,
    left: String(state.left),
    of: String(state.tier === capTier ? config.seats - capTier * config.perTier : config.perTier),
    "per-tier": String(config.perTier),
    step: `$${config.step}`,
  };
}
