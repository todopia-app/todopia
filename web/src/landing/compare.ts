// The compare pages' one script (`/vs/<slug>`, `/alternatives`, `/guides/<slug>`): the visit's pageview and touch, so a sign-up that starts
// here keeps the search engine or post that brought it (`stats.ts`), and the landing's live demo (`features.ts`), each page
// with its own few tabs (`scripts/compare/window.mjs`).
import "./stats";
// A guide names Lifetime's price in its text: the server's, as on the landing. It runs only on a page that has the field.
import "./founding-live";

void import("./features");

// The sources are folded into one line: a footnote's number, and a link to them, open it before the browser goes there.
const sources = document.querySelector<HTMLDetailsElement>("#sources details");
const LEADS_TO_SOURCES = /^#(?:sources|src-\d+)$/;
document.addEventListener("click", (e) => {
  const href = (e.target as Element).closest("a")?.getAttribute("href") ?? "";
  if (sources && LEADS_TO_SOURCES.test(href)) sources.open = true;
});
if (sources && LEADS_TO_SOURCES.test(location.hash)) {
  sources.open = true;
  document.querySelector(location.hash)?.scrollIntoView();
}
