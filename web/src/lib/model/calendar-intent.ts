// What the Calendars window should open with (ADR 0084): `⌘K` "Connect Outlook…" opens the window, and the window, a lazy
// chunk that is not there yet, takes the wish when it mounts. Taken once.

/** A way of adding a calendar by its link: Outlook's has steps of its own. With `account` the link replaces that one's. */
export interface LinkWish {
  source: "outlook" | "link";
  account?: string;
}

let wish: LinkWish | undefined;

export function wishLink(w: LinkWish): void {
  wish = w;
}

export function takeLinkWish(): LinkWish | undefined {
  const w = wish;
  wish = undefined;
  return w;
}
