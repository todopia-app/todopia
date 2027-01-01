// The sites one build answers as (ADR 0111): todopia, and Chill Planner at its own host. The same short list as the
// server's (`platform/site`), chosen by the page's host: a name, its marks, and how a person is met. The server decides
// what an account may do; here are only words and first screens. Any host that is not Chill Planner's is todopia's: a
// self-host has a name of its own.

export interface Site {
  readonly key: "todopia" | "chill";
  readonly name: string;
  /** The host the words name ("Open … in Safari"). */
  readonly host: string;
  readonly support: string;
  /** What `/app/` opens on a device that remembers no page. */
  readonly start: "calendar" | "today";
  /** The life pages of an account that never switched them. */
  readonly lifePages: boolean;
  /** Sign-in is a code by mail, without passwords and providers. */
  readonly codeOnly: boolean;
  /** The site's own mark in place of todopia's icons and mascot; none = todopia's. */
  readonly mark?: { readonly icon: string; readonly touch: string; readonly manifest: string };
}

const TODOPIA: Site = { key: "todopia", name: "todopia", host: "todopia.app", support: "hello@todopia.app", start: "calendar", lifePages: false, codeOnly: false };
const CHILL: Site = {
  key: "chill",
  name: "Chill Planner",
  host: "chillplanner.com",
  support: "support@chillplanner.com",
  start: "today",
  lifePages: true,
  codeOnly: true,
  mark: { icon: "/chill/icon.svg", touch: "/chill/apple-touch-icon.png", manifest: "/app/manifest-chill.webmanifest" },
};

/** Chill Planner's hosts: its own, and a stand's on this machine (every `*.localhost` is the loopback address). */
const CHILL_HOSTS: ReadonlySet<string> = new Set(["chillplanner.com", "chill.localhost"]);

export const siteOf = (hostname: string): Site => (CHILL_HOSTS.has(hostname.toLowerCase()) ? CHILL : TODOPIA);

/** The site of this page (todopia where there is no page: a worker's test, a script). */
export const site: Site = siteOf(globalThis.location?.hostname ?? "");

/**
 * The words of the interface in the site's name. They are written for todopia, in every language, and its name is a word
 * that is never inflected there, so the other site's stands in its place; todopia itself changes nothing.
 */
export function named(text: string, s: Site = site): string {
  if (s.key === "todopia" || !/todopia/i.test(text)) return text;
  return text.replaceAll(TODOPIA.support, s.support).replaceAll(TODOPIA.host, s.host).replace(/todopia/gi, s.name);
}
