// The first visit to chillplanner.com in the visitor's own language. In the head of the English page alone, before anything is drawn (no
// inline script: the site's policy): from `/` on to `/de`, as the visitor once chose (the page's switch or the app's setting, `tp.lang`) or as
// the browser is set. What the address carries goes along (`utm_*`, `?theme=`). A page that names its language is never left, so nothing goes
// round; robots stay, get English here and find the others through `hreflang`. The languages are `scripts/chill/words.mjs`'s, which
// `chill.test.ts` compares.
(function () {
  var OURS = "en es de fr it pt pl nl ru uk hi ja ko ro cs sv el hu da fi nb sk bg hr sl lt lv et sr".split(" ");
  /** Names a browser may use for a language of ours, or for one that its speakers read. */
  var ALIASES = { no: "nb", nn: "nb", mo: "ro", sh: "hr", bs: "hr", cnr: "sr" };
  // A phone called Cubot is no robot.
  if (navigator.webdriver || /(^|[^u])bot\b|crawl|spider|slurp|externalhit|lighthouse|headless/i.test(navigator.userAgent)) return;

  var language = null;
  try {
    language = localStorage.getItem("tp.lang");
  } catch {
    // Forbidden storage: then the browser decides every time.
  }
  if (OURS.indexOf(language) < 0) {
    language = "en";
    var preferred = navigator.languages || [navigator.language];
    for (var i = 0; i < preferred.length; i++) {
      var name = String(preferred[i]).toLowerCase().split(/[-_]/)[0];
      if (Object.prototype.hasOwnProperty.call(ALIASES, name)) name = ALIASES[name];
      if (OURS.indexOf(name) < 0) continue;
      language = name;
      break;
    }
  }
  if (language === "en") return;

  var root = document.documentElement;
  root.style.visibility = "hidden";
  // Should the way there break down, English is better than an empty page.
  setTimeout(function () {
    root.style.visibility = "";
  }, 4000);
  location.replace(location.pathname.replace(/\/?$/, "/") + language + location.search + location.hash);
})();
