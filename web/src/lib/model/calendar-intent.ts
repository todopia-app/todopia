// What the Calendars window should open with (ADR 0084): `⌘K` "Connect Outlook…" opens the window, and the window, a lazy
// chunk that is not there yet, takes the wish when it mounts. Taken once.

/**
 * A way of adding a calendar that has a form: Outlook's and any other's link, an iCloud account. With `account` it
 * replaces that link, or renews that account's password.
 */
export interface LinkWish {
  source: "outlook" | "link" | "icloud";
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
