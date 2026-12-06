// The live founding block (billing spec §5.5, §5.7): on load the landing asks the server for the offer
// (`GET /api/billing/offer`) and fills its `data-founding` fields, the seat bar, the chart and the founders line from
// the founders sold, through the ladder's own functions (`founding-ladder.ts`). The markup carries the launch state,
// and it stays when the server does not answer within 2 s, answers an error, or has billing off (a self-hosted server
// answers 404). Checkout charges the server's price, never the page's: the page shows the server's numbers even when
// they disagree with the ladder (with a warning); only a malformed body keeps the markup. Independent of the other
// landing scripts.

import { foundingText, LADDER, ladderBars, ladderState, type BarKind, type FoundingField, type LadderState } from "./founding-ladder";

export const OFFER_URL = "/api/billing/offer";
export const OFFER_TIMEOUT_MS = 2000;

/** The server's offer (ruling R1). */
export interface Offer {
  lifetime: { open: boolean; price: number; next: number | null; left: number; founders: number };
  pro: { monthly: number; yearly: number };
  currency: string;
}

const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

function isOffer(v: unknown): v is Offer {
  const l = (v as Offer | null)?.lifetime;
  return (
    typeof l === "object" &&
    l !== null &&
    typeof l.open === "boolean" &&
    count(l.price) &&
    (l.next === null || count(l.next)) &&
    count(l.left) &&
    count(l.founders)
  );
}

/** The offer, or null when there is none to show: billing off (404, quietly), an error, a timeout, a bad body. */
export async function loadOffer(fetchFn: typeof fetch = fetch, timeoutMs = OFFER_TIMEOUT_MS): Promise<Offer | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const res = await fetchFn(OFFER_URL, { signal: abort.signal, headers: { accept: "application/json" } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body: unknown = await res.json();
    if (!isOffer(body)) throw new Error("malformed offer");
    return body;
  } catch (e) {
    console.warn("founding offer: keeping the launch state;", e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The state the page shows: the server's numbers, which checkout charges. The tier (the chart, the seats per tier) is
 * read from the server's price on the ladder. An offer that disagrees with `ladderState(founders)` (the server's ladder
 * and `LADDER` drifted apart) is still shown, with a warning.
 */
export function stateOf(offer: Offer): LadderState {
  const { open, price, next, left, founders } = offer.lifetime;
  const ladder = ladderState(founders);
  const capTier = (LADDER.capPrice - LADDER.start) / LADDER.step;
  const tier = Math.min(capTier, Math.max(0, Math.round((price - LADDER.start) / LADDER.step)));
  const state: LadderState = open ? { closed: false, tier, price, next, left, founders } : { ...ladder, closed: true, founders };
  if (open === ladder.closed || (open && (price !== ladder.price || next !== ladder.next || left !== ladder.left))) {
    console.warn("founding offer: the server's offer disagrees with the ladder; showing the server's", offer.lifetime, ladder);
  }
  return state;
}

const LABEL: Record<BarKind, string> = { gone: "Gone", now: "Now", next: "Next", later: "Later", last: "Last" };

export interface FoundingView {
  closed: boolean;
  /** At the cap there is no next price and the seat bar (one tier of seats) does not apply. */
  atCap: boolean;
  text: Record<FoundingField, string>;
  bars: { price: number; kind: BarKind; label: string }[];
  /** Seats of this tier sold: the seat bar's filled segments. */
  sold: number;
  /** The founders line once there are founders; null keeps the markup's "Be one of the first 25." */
  why: string | null;
}

/** Everything the page shows for a state. */
export function foundingView(state: LadderState): FoundingView {
  const text = foundingText(state);
  const atCap = state.next === null;
  const perTier = Number(text["per-tier"]);
  const founders = `${state.founders} founder${state.founders === 1 ? "" : "s"} so far.`;
  return {
    closed: state.closed,
    atCap,
    text,
    bars: ladderBars(state).map((b) => ({ ...b, label: LABEL[b.kind] })),
    sold: atCap ? 0 : Math.min(perTier, Math.max(0, perTier - state.left)),
    why: state.founders === 0 ? null : atCap ? founders : `${founders} Nobody after you gets ${text.price}.`,
  };
}

/** Writes a view into the page. */
export function fillFounding(doc: Document, view: FoundingView): void {
  const all = (selector: string) => [...doc.querySelectorAll<HTMLElement>(selector)];
  if (view.closed) {
    for (const el of all("[data-founding-offer]")) el.hidden = true;
    for (const el of all("[data-founding-closed]")) el.hidden = false;
    return;
  }
  for (const el of all("[data-founding]")) {
    const field = el.dataset.founding as FoundingField;
    if (field in view.text) el.textContent = view.text[field];
  }
  for (const el of all("[data-founding-next-only]")) el.hidden = view.atCap;
  for (const bar of all("[data-founding-seats]")) {
    bar.hidden = view.atCap;
    [...bar.children].forEach((seat, i) => seat.toggleAttribute("data-sold", i < view.sold));
  }
  all("[data-founding-bar]").forEach((li, i) => {
    const bar = view.bars[i];
    if (!bar) return;
    li.dataset.price = String(bar.price);
    li.dataset.kind = bar.kind;
    const price = li.querySelector(".tier-price");
    const label = li.querySelector(".tier-label");
    if (price) price.textContent = `$${bar.price}`;
    if (label) label.textContent = bar.label;
  });
  if (view.why !== null) for (const el of all("[data-founding-why]")) el.textContent = view.why;
}

/** Loads the offer and fills the page; never rejects: a render error is reported and the markup stays. */
export function start(doc: Document, fetchFn: typeof fetch = fetch): Promise<void> {
  return loadOffer(fetchFn)
    .then((offer) => {
      if (offer) fillFounding(doc, foundingView(stateOf(offer)));
    })
    .catch((e: unknown) => console.error("founding offer: could not fill the page", e));
}

if (typeof document !== "undefined" && document.querySelector("[data-founding-offer]")) void start(document);
