import { site, type Site } from "../lib/core/site";

/**
 * Gives the page the site's name and marks (ADR 0111): `app/index.html` is one file and says todopia. Before anything
 * mounts, so the tab, an install and "Add to Home Screen" read the right ones. Nothing to do on todopia.
 */
export function dressPage(doc: Document, s: Site = site): void {
  if (!s.mark) return;
  doc.title = s.name;
  const set = (selector: string, attribute: string, value: string) => doc.head.querySelector(selector)?.setAttribute(attribute, value);
  set('meta[name="apple-mobile-web-app-title"]', "content", s.name);
  set('link[rel="manifest"]', "href", s.mark.manifest);
  set('link[rel="apple-touch-icon"]', "href", s.mark.touch);
  const icon = doc.head.querySelector('link[rel="icon"]');
  icon?.removeAttribute("sizes");
  icon?.setAttribute("type", "image/svg+xml");
  icon?.setAttribute("href", s.mark.icon);
}
