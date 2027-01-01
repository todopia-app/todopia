// The checkout of Chill before there is an account (ADR 0111), for the landing of a site that sells so; what became of it is
// `first.ts`.
import { loadDodo, openDodo } from "./dodo";
import { closeCheckout, FRAME_TARGET, loadPaddle, openCheckout, type CheckoutEvent } from "./paddle";
import { parseSession } from "./session";

/** The class of the element the page shows for the till's form (`buyFirst`'s `frame`). */
export { FRAME_TARGET };

/** Why no checkout opened: the signed-in account has it already, or try again. */
export type BuyError = "owned" | "failed";

/**
 * Opens the checkout of Chill in the page's own element: `frame` shows it, with the class `FRAME_TARGET`. Which
 * till it is the server says (ADR 0113: the site's); Dodo's form sizes itself, for Paddle's a sheet rule sizes
 * `iframe.paddle-frame-inline` as `CheckoutView.svelte` does (the CSP refuses Paddle's own style). The form asks for the
 * e-mail address. `onpaid` runs once the till says that it is paid: send the person to
 * `/app/signin`, which says which address to enter. `onclosed` runs when they close it unpaid, `ondeclined`
 * when a card was refused where the form itself does not say so (Dodo's): the form stays and takes another.
 */
export async function buyFirst(
  o: { frame: () => void | Promise<void>; onpaid: () => void; onclosed?: () => void; ondeclined?: () => void; dark?: boolean; locale?: string },
  deps: { fetch?: typeof fetch; paddle?: { load: typeof loadPaddle; open: typeof openCheckout; close: typeof closeCheckout }; dodo?: { load: typeof loadDodo; open: typeof openDodo } } = {},
): Promise<BuyError | undefined> {
  const doFetch = deps.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const paddle = deps.paddle ?? { load: loadPaddle, open: openCheckout, close: closeCheckout };
  const dodo = deps.dodo ?? { load: loadDodo, open: openDodo };
  try {
    const res = await doFetch("/api/billing/buy", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: o.locale ?? "en" }),
    });
    if (res.status === 409) return "owned";
    if (!res.ok) return "failed";
    const s = parseSession(await res.json());
    if (!s) return "failed";
    let paid = false;
    let close = () => {};
    const onEvent = (e: CheckoutEvent) => {
      if (e === "checkout.completed" && !paid) {
        paid = true;
        close();
        o.onpaid();
      } else if (e === "checkout.declined") o.ondeclined?.();
      else if ((e === "checkout.closed" || (e === "checkout.error" && s.till === "dodo")) && !paid) {
        close();
        o.onclosed?.();
      }
    };
    if (s.till === "dodo") {
      const sdk = await dodo.load();
      await o.frame();
      close = dodo.open(sdk, s, onEvent);
    } else {
      const p = await paddle.load(s.clientToken, s.environment);
      await o.frame();
      close = () => (paid ? paddle.close(p) : undefined);
      paddle.open(p, s.transactionId, s.email, onEvent, { dark: o.dark, locale: o.locale });
    }
    return undefined;
  } catch (e) {
    console.error("buy: the checkout did not open", e);
    return "failed";
  }
}
