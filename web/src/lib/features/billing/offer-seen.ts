// UNFINISHED, a stand-in: "the Lifetime offer was shown" must be the account's, on every device, and no synced preference
// fits it. Until the owner picks how it syncs (a `user_settings` field is a proto and a schema change), this device alone
// remembers it, per account: another browser may show the offer once more. Do not ship it as it is.

type Store = Pick<Storage, "getItem" | "setItem">;

const key = (userId: string) => `tp.lifetime-offer.${userId}`;

/** Whether the offer was shown to the account here; true too when the device cannot remember it (never nag). */
export function offerSeen(store: Store | null, userId: string): boolean {
  try {
    return store === null || store.getItem(key(userId)) !== null;
  } catch {
    return true; // blocked storage: it cannot remember, so nothing is shown
  }
}

/** Remembers it; false when the device could not, and then the offer must not show. */
export function markOfferSeen(store: Store | null, userId: string): boolean {
  if (store === null) return false;
  try {
    store.setItem(key(userId), "1");
    return true;
  } catch {
    return false; // as above
  }
}
