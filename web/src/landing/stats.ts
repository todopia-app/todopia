// The landing's visit (funnel analytics spec §5.1, §5.3): one pageview with the page's UTM tags, and every link into
// the app or an OAuth start carries the visit's touch, so the account it may create records its channel. No cookies,
// no storage. Independent of the other scripts.
import { captureTouch, decorateLinks, sendPageview } from "../lib/stats";

const touch = captureTouch(location.search, document.referrer, location.hostname);
decorateLinks(document, touch);
sendPageview(location.pathname, touch);
