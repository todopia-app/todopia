// Installing the web app (ADR 0079): the browser's own question where it has one, else the steps for this browser.

/** How this browser puts the app on a device: `prompt` its own question, `share` an iPhone's share menu, `menu` the
 *  browser's menu, `browser` first out of the app that opened the link (Instagram and others install nothing). */
export type InstallWay = "prompt" | "share" | "menu" | "browser";

export interface InstallVisitor {
  userAgent: string;
  touchPoints: number;
  isInstalled: boolean;
  /** The browser has offered its question. */
  canPrompt: boolean;
}

/** Apps that open links in a browser of their own. */
const INSIDE_AN_APP = /\bInstagram\b|\bBarcelona\b|musical_ly|BytedanceWebview|\bTikTok\b|\bFBAN\/|\bFBAV\/|\bFB_IAB\b|\bPinterest\/|\bSnapchat\b|\bTwitter for iPhone\b|\bTwitterAndroid\b|\bLinkedInApp\b/;

/** The way that fits; null where the app is installed, or a computer's browser that has not offered it. */
export function installWay({ userAgent, touchPoints, isInstalled, canPrompt }: InstallVisitor): InstallWay | null {
  if (isInstalled) return null;
  // iPads ask for desktop pages and say they are Macs: only the touch screen gives them away.
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);
  const phone = ios || /Android/.test(userAgent);
  if (phone && INSIDE_AN_APP.test(userAgent)) return "browser";
  if (canPrompt) return "prompt";
  if (ios) return "share";
  return phone ? "menu" : null;
}

/** Chrome's offer; it comes once, early. */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
}

class Installation {
  #offer = $state.raw<InstallPrompt | undefined>();
  #isInstalled = $state(false);

  /** Starts listening; `main.ts` calls it before anything is drawn. */
  watch(): void {
    this.#isInstalled = matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)").matches || ("standalone" in navigator && navigator.standalone === true);
    addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault(); // no banner over the page: the person asks for it in Settings or in ⌘K
      this.#offer = event as InstallPrompt;
    });
    addEventListener("appinstalled", () => {
      this.#offer = undefined;
      this.#isInstalled = true;
    });
  }

  get way(): InstallWay | null {
    if (typeof navigator === "undefined") return null;
    return installWay({ userAgent: navigator.userAgent, touchPoints: navigator.maxTouchPoints, isInstalled: this.#isInstalled, canPrompt: this.#offer !== undefined });
  }

  /** The browser's question. An offer can be used once. */
  async ask(): Promise<void> {
    const offer = this.#offer;
    this.#offer = undefined;
    await offer?.prompt();
  }
}

/** A fact about this browser: one for the page. */
export const installation = new Installation();
