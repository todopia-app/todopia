// The page of chillplanner.com as HTML, one language at a time. Pure: words and colours in, a document out. `generate.mjs`
// writes it to `web/chill/`; the browser adds the theme switch and the live pieces (`src/landing-chill/page.ts`).
import { FIRST, PLACES } from "../../src/landing-chill/places.ts";
import { BUY, LEGAL, ORIGIN, SELLER, SIGN_IN, SUPPORT } from "../../src/landing-chill/links.ts";
import { LANGUAGES, tagOf, WORDS } from "./words.mjs";

const SRC = "/src/landing-chill";
const PICTURE = { wide: [2160, 1440], phone: [975, 1600] };
const SOURCE = "en";

export const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const e = escape;
/** Where a language's page lies: at the root of the site for English, in its folder for the others. */
export const fileOf = (language) => (language === SOURCE ? "chill/index.html" : `chill/${language}/index.html`);
const urlOf = (language) => `${ORIGIN}/${language === SOURCE ? "" : language}`;
/** From one language's page to another's, whatever the site is mounted under. */
const wayTo = (from, to) => `${from === SOURCE ? "./" : "../"}${to === SOURCE ? "" : `${to}/`}`;
/** The picture of the place the page opens in, the one with words. */
const picture = (layout, language) => `${SRC}/media/first/${language}-${layout}.webp`;


// ---------- Drawings (from the first Chill Planner page) ----------

const PLANTS = {
  cosmos: { width: 443, height: 973, foot: 46.7, seats: [[62.5, 6.9, 71.3], [79.8, 25.7, 44.2]] },
  daisy: { width: 437, height: 633, foot: 44.4, seats: [[36.2, 10.4, 51.5], [14.7, 28.5, 31.9]] },
  "far-lupin": { width: 381, height: 943, foot: 45.1, seats: [] },
  "far-fern": { width: 368, height: 812, foot: 54.9, seats: [] },
};
const BLUSH = ["cosmos-blush", "cosmos-blush-aside"];
const BUTTER = ["daisy-butter", "daisy-butter-aside"];
/** x from the middle, size, y, lean: from 768 px on, then on a phone; in thousandths of the device's width and degrees. */
const TRACE = [
  ["far-fern", [], 1, [-575, 1.02, 0, -6], [-545, 1.5, 420, -5]],
  ["far-lupin", [], 1, [-640, 0.8, 0, -4], [-565, 1.35, 460, -1]],
  ["far-fern", [], -1, [590, 0.98, 0, 7], [555, 1.5, 380, 5]],
  ["cosmos", BLUSH, -1, [-545, 0.74, 0, -4], [-540, 1.1, 330, -1]],
  ["daisy", BUTTER, 1, [575, 1.14, 0, 3], [560, 1.2, 480, 2]],
];
const LAST = [
  ["far-fern", [], 1, [-440, 0.31, 0, -8], [-430, 0.55, 0, -8]],
  ["far-lupin", [], 1, [-385, 0.28, 0, -3], [-330, 0.55, 0, 0]],
  ["cosmos", BLUSH, -1, [-335, 0.26, 0, -2], [-260, 0.5, 0, 0]],
  ["daisy", BUTTER, 1, [335, 0.36, 0, 2], [260, 0.66, 0, 0]],
  ["far-lupin", [], -1, [385, 0.26, 0, 3], [340, 0.5, 0, 0]],
  ["far-fern", [], -1, [440, 0.32, 0, 8], [430, 0.58, 0, 8]],
];
const flower = (name, loading) => `<img src="${SRC}/garden/${name}.svg" alt="" decoding="async" fetchpriority="low"${loading} />`;
function garden(name, beds, loading) {
  const plants = beds.map(([plant, flowers], i) => {
    const heads = flowers.map((head, seat) => `<span class="lp-seat lp-seat-${plant}-${seat}">${flower(head, loading)}</span>`).join("");
    return `<span class="lp-plant lp-${name}-${i}">${flower(plant, loading)}${heads}</span>`;
  });
  return `<div class="lp-garden" aria-hidden="true">${plants.join("")}</div>`;
}

/** Twenty letters fill the first line of a phone; longer ones are written smaller, and Cyrillic letters are wider. */
const fitOf = ({ hero }) => Math.max(0.8, Math.min(1, 20 / Math.max(...[hero.title, hero.accent].map((line) => line.length * (/\p{Script=Cyrillic}/u.test(line) ? 1.14 : 1)))));

/**
 * The sheet of what is drawn by numbers, for the site's policy allows no `style` in the HTML: where each plant stands, how large the
 * first headline is in a language, and the colours of the place the page opens in.
 */
export function renderSheet(grounds, own) {
  const rules = [];
  for (const [name, beds] of [["trace", TRACE], ["last", LAST]])
    beds.forEach(([plant, , turn, wide, phone], i) => {
      const { width, height, foot } = PLANTS[plant];
      const place = (on, [x, size, y, lean]) => `--${on}x: ${x}; --${on}s: ${size}; --${on}y: ${y}; --${on}r: ${lean}deg;`;
      rules.push(`.lp-${name}-${i} {\n  --w: ${width};\n  --h: ${height};\n  --foot: ${(foot / 100).toFixed(3)};\n  --turn: ${turn};\n  ${place("w", wide)}\n  ${place("p", phone)}\n}`);
    });
  for (const [plant, { seats }] of Object.entries(PLANTS)) seats.forEach(([x, y, size], i) => rules.push(`.lp-seat-${plant}-${i} {\n  left: ${x}%;\n  top: ${y}%;\n  width: ${size}%;\n}`));
  for (const language of LANGUAGES) rules.push(`.lp:lang(${language}) {\n  --fit: ${fitOf(WORDS[language]).toFixed(3)};\n}`);
  const { wide, phone } = grounds[FIRST];
  rules.push(`.lp {\n  --wide-top: ${wide[0]};\n  --wide-bottom: ${wide[1]};\n  --phone-top: ${phone[0]};\n  --phone-bottom: ${phone[1]};\n}`);
  for (const [from, to] of YEAR) rules.push(`.lp-from-${from}.lp-to-${to} {\n  --from: var(--season-${from});\n  --to: var(--season-${to});\n}`);
  // The phone's first: a wider screen's rule comes after it and wins.
  for (const layout of ["phone", "wide"]) {
    const states = own[layout];
    for (const [state, [x, y, width, height]] of Object.entries(states)) {
      // The way from the one to the other, in parts of the card itself: that is what a percent of `translate` is.
      const from = (at, size, side) => ((100 * (states.chip[side] - at)) / size).toFixed(2);
      const rule = `.lp-own-${state} {\n  left: ${x}%;\n  top: ${y}%;\n  width: ${width}%;\n  height: ${height}%;${state === "card" ? `\n  --from-x: ${from(x, width, 0)}%;\n  --from-y: ${from(y, height, 1)}%;` : ""}\n}`;
      rules.push(layout === "phone" ? rule : `@media (min-width: 768px) {\n${rule}\n}`);
    }
  }
  return `/* Written by scripts/chill/generate.mjs. */\n${rules.join("\n")}\n`;
}

/** The dark spruces on the far shore: evening arrives as a forest, not as a line. */
function spruces() {
  const row = (count, base, rise, seed) =>
    Array.from({ length: count }, (_, i) => {
      const wild = Math.abs(Math.sin((i + 1) * seed) * 43758.5453) % 1;
      const height = base + rise * wild;
      return { x: (1440 / (count - 1)) * i + (wild - 0.5) * 18, height, width: height * 0.36 };
    });
  const spruce = ({ x, height, width }) =>
    [0, 0.3, 0.58]
      .map((top, i) => {
        const bottom = 190 - height + height * (top + 0.46);
        const half = width * (0.42 + i * 0.3);
        return [`M${x} ${190 - height + height * top}L${x + half} ${bottom}Q${x} ${bottom - 7} ${x - half} ${bottom}Z`];
      })
      .join("")
      .replace(/-?\d+\.\d+/g, (number) => String(Math.round(Number(number))));
  const line = (trees) => trees.map(spruce).join("");
  return `<svg class="lp-spruces" viewBox="0 0 1440 190" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false"><path class="lp-far" d="${line(row(38, 62, 58, 12.9898))}" /><path class="lp-far" d="M0 152Q360 132 720 150T1440 144V190H0Z" /><path d="${line(row(29, 70, 74, 78.233))}" /><path d="M0 172Q300 158 640 170T1440 164V191H0Z" /></svg>`;
}

const MARK = `<svg viewBox="0 0 60 60" width="30" height="30" aria-hidden="true" focusable="false"><rect width="60" height="60" rx="15" fill="#ffc94d" /><path d="M21 37V24L31 14.5L41 24V37Z" fill="#dd4f33" /><path d="M18 26L31 13.5L44 26" fill="none" stroke="#14323b" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" /><rect x="27" y="25" width="8" height="8" rx="2" fill="#ffe9a8" /><path d="M14 50A8 8 0 0 1 13 34.5A8.5 8.5 0 0 1 26 34A9 9 0 0 1 40 34.5A8 8 0 0 1 49 41A5 5 0 0 1 47 50Z" fill="#fff" /></svg>`;
const ICONS = {
  calendar: "M7 3v3M17 3v3M4 10h16M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM9 15l2 2 4-4",
  library: "M12 6.5C10 5 7 4.6 3.5 5v13c3.5-.4 6.5 0 8.5 1.5 2-1.5 5-1.9 8.5-1.5V5C17 4.6 14 5 12 6.5ZM12 6.5v13",
  journal: "M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L8.5 19 4 20ZM14.5 6l3.5 3.5",
  devices: "M4 16V7a2 2 0 0 1 2-2h12M2.5 19H13M17 9h3a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 20 19h-3a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 17 9Z",
};
const icon = (name) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}" /></svg>`;

// ---------- Parts ----------

/** The stretches of the page's year: from which colour to which a section goes. */
const YEAR = [["harvest", "dusk"], ["dusk", "night"], ["night", "deep-night"], ["deep-night", "deep-night"], ["blossom", "high-summer"], ["high-summer", "early-summer"], ["early-summer", "new-leaf"], ["new-leaf", "new-leaf"], ["plum", "plum"], ["plum", "deep-plum"]];

const button = (w, extra = "") => `<a class="lp-buy${extra}" href="${BUY}" data-buy>${e(w.buy.button)}</a>`;
const head = (id, title, text, centred = false) => `<div class="lp-head${centred ? " lp-centred" : ""}"><h2 class="lp-title" id="${id}-title">${e(title)}</h2>${text ? `<p class="lp-lead">${e(text)}</p>` : ""}</div>`;
/** A section of the page's year: it goes from the colour the last one ended with to the next. `live`: the piece of the app in it, and its words. */
function section(id, from, to, { dark = false, title, text, centred = false, live, words, notes, inside = "" }) {
  const piece = live ? `<div class="lp-live" data-live="${live}"${notes ? ` data-notes="${e(JSON.stringify(notes))}"` : ""}${words ? ` data-words="${e(JSON.stringify(words))}"` : ""}></div>` : "";
  return `<section id="${id}" class="lp-section lp-from-${from} lp-to-${to}"${dark ? " data-dark" : ""} aria-labelledby="${id}-title">
      <div class="lp-wrap">${head(id, title, text, centred)}${piece}${inside}</div>
    </section>`;
}

function places(w, language) {
  const first = PLACES.find(({ id }) => id === FIRST);
  const choices = PLACES.map(({ id }) => {
    const [name, place] = w.places.names[id];
    return `<label data-place="${id}" data-where="${e(place)}"><input type="radio" name="theme" value="${id}"${id === first.id ? " checked" : ""} aria-label="${e(`${name}: ${w.places.today} ${place}`)}" /><span class="lp-window"><img src="${SRC}/media/places/${id}-window.webp" width="192" height="192" alt="" loading="lazy" decoding="async" /></span><span class="lp-name">${e(name)}</span></label>`;
  }).join("\n          ");
  return `<section id="places" aria-labelledby="places-title">
      <div class="lp-head lp-centred"><h2 class="lp-title" id="places-title">${e(w.places.today)} <span class="lp-where">${e(w.places.names[first.id][1])}</span></h2><p class="lp-lead">${e(w.places.text)}</p></div>
      <div class="lp-view">
        <picture class="lp-world"><source media="(min-width: 768px)" srcset="${picture("wide", language)}" width="${PICTURE.wide[0]}" height="${PICTURE.wide[1]}" /><img src="${picture("phone", language)}" width="${PICTURE.phone[0]}" height="${PICTURE.phone[1]}" alt="${e(w.hero.picture)}" loading="lazy" decoding="async" /></picture>
        <button type="button" class="lp-onward" aria-label="${e(w.places.next)}"></button>
      </div>
      <fieldset class="lp-strip"><legend class="lp-unseen">${e(w.places.label)}</legend>
        <div class="lp-windows">
          ${choices}
        </div>
      </fieldset>
      <p class="lp-all">${e(w.places.all)}</p>
    </section>`;
}

function levels({ levels: l }, button) {
  const mark = (value) => (value === true ? `<svg viewBox="0 0 24 24" width="22" height="22" role="img" aria-label="${e(l.yes)}"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>` : value === false ? `<span class="lp-none" role="img" aria-label="${e(l.no)}"></span>` : e(value));
  // `49 $-tól`: a line may end behind a hyphen, and not there.
  const whole = (price) => e(price).replace(/\$-\p{L}+/gu, (part) => `<span class="lp-whole">${part}</span>`);
  const column = ([name, price]) => `<th scope="col"><b>${e(name)}</b><span>${whole(price)}</span></th>`;
  return `<div class="lp-levels">
        <h3 class="lp-subtitle" id="levels-title">${e(l.title)}</h3>
        <p>${e(l.text)}</p>
        <table aria-labelledby="levels-title">
          <thead><tr><td></td>${column(l.chill)}${column(l.full)}</tr></thead>
          <tbody>
            ${l.rows.map(([what, chill, full]) => `<tr><th scope="row">${e(what)}</th><td>${mark(chill)}</td><td>${mark(full)}</td></tr>`).join("\n            ")}
          </tbody>
        </table>
        <p>${e(l.later)}</p>
        ${button}
      </div>`;
}

const languageMenu = (w, language) => `<details class="lp-languages"><summary aria-label="${e(w.nav.language)}: ${language.toUpperCase()}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c5 5 5 12 0 17c-5-5-5-12 0-17Z" /></svg>${language.toUpperCase()}</summary><ul>${LANGUAGES.map((id) => `<li><a href="${wayTo(language, id)}" hreflang="${tagOf(id)}" lang="${tagOf(id)}" data-language="${id}"${id === language ? ' aria-current="true"' : ""}>${e(WORDS[id].language)}</a></li>`).join("")}</ul></details>`;

/** What search engines read beside the words: the product with its one price, and the questions. */
const data = (w, language) =>
  JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Product", name: "Chill Planner", description: w.meta.description, brand: { "@type": "Brand", name: "Chill Planner" }, offers: { "@type": "Offer", url: urlOf(language), price: "9.99", priceCurrency: "USD" } },
      { "@type": "FAQPage", mainEntity: w.questions.items.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    ],
  }).replaceAll("<", "\\u003c");

/** The files of the letters that the first screen is written in, asked for at once: a headline in another font would be of another width. */
const ALPHABETS = [
  [/\p{Script=Cyrillic}/u, "/node_modules/@fontsource-variable/literata/files/literata-cyrillic-wght-normal.woff2", `${SRC}/fonts/onest-cyrillic-wght-normal.woff2`],
  [/\p{Script=Greek}/u, "/node_modules/@fontsource-variable/literata/files/literata-greek-wght-normal.woff2", "/node_modules/@fontsource-variable/commissioner/files/commissioner-greek-wght-normal.woff2"],
  [/\p{Script=Devanagari}/u, "/node_modules/@fontsource/tiro-devanagari-hindi/files/tiro-devanagari-hindi-devanagari-400-normal.woff2", `${SRC}/fonts/baloo-2-devanagari-wght-normal.woff2`],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, `${SRC}/fonts/kaisei-ja.woff2`],
  [/\p{Script=Hangul}/u, `${SRC}/fonts/gowun-ko.woff2`],
  // Latin letters beyond the first file's.
  [/[\u0100-\u0130\u0132-\u0151\u0154-\u021b]/u, `${SRC}/fonts/fraunces-europe-soft.woff2`, `${SRC}/fonts/figtree-europe-wght.woff2`],
];
function fontsOf(w) {
  const title = `${w.hero.title} ${w.hero.accent}`;
  const all = [title, w.hero.text, w.buy.button, ...w.buy.promise].join(" ");
  const serif = ALPHABETS.filter(([letters]) => letters.test(title)).map(([, file]) => file);
  const sans = ALPHABETS.filter(([letters, , file]) => file && letters.test(all)).map(([, , file]) => file);
  // Spaces, points and digits are the latin font's in every language: without it the lines would break anew when it comes.
  return [...(/\p{Script=Latin}/u.test(title) ? ["/node_modules/@fontsource-variable/fraunces/files/fraunces-latin-soft-normal.woff2"] : []), ...serif, ...sans, `${SRC}/fonts/figtree-latin-wght-normal.woff2`];
}

/** The document of one language. */
export function renderChill(language) {
  const w = WORDS[language];
  const font = (file) => `<link rel="preload" href="${file}" as="font" type="font/woff2" crossorigin />`;
  const fonts = fontsOf(w);
  return `<!doctype html>
<!-- Written by scripts/chill/generate.mjs; change the words in src/landing-chill/words/ or the page in scripts/chill/render.mjs. -->
<html lang="${tagOf(language)}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>${e(w.meta.title)}</title>
    <meta name="description" content="${e(w.meta.description)}" />
    <meta name="theme-color" content="#fefbf5" />${language === SOURCE ? `\n    <script src="/chill/first-visit.js"></script>` : ""}
    <link rel="canonical" href="${urlOf(language)}" />
    ${LANGUAGES.map((id) => `<link rel="alternate" hreflang="${tagOf(id)}" href="${urlOf(id)}" />`).join("\n    ")}
    <link rel="alternate" hreflang="x-default" href="${urlOf(SOURCE)}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Chill Planner" />
    <meta property="og:title" content="${e(w.meta.title)}" />
    <meta property="og:description" content="${e(w.meta.description)}" />
    <meta property="og:url" content="${urlOf(language)}" />
    <meta property="og:image" content="${ORIGIN}/chill/og-${language}.jpg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${e(`${w.hero.title} ${w.hero.accent}`)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="icon" href="${SRC}/icon.svg" type="image/svg+xml" />
    ${fonts.map(font).join("\n    ")}
    <link rel="stylesheet" href="${SRC}/landing.css" />
    <link rel="stylesheet" href="${SRC}/drawn.css" />
    <script type="application/ld+json">${data(w, language)}</script>
    <script type="module" src="${SRC}/page.ts"></script>
  </head>
  <body>
    <div class="lp" id="top" lang="${tagOf(language)}">
    <header>
      <nav class="lp-bar" aria-label="${e(w.nav.label)}">
        <a class="lp-brand" href="#top">Chill Planner</a>
        <div class="lp-ways"><a href="#grow">${e(w.nav.features)}</a><a class="lp-to-price" href="#price">${e(w.nav.price)}</a><a href="#questions">${e(w.nav.questions)}</a></div>
        ${languageMenu(w, language)}
        ${button(w, " lp-small")}
      </nav>
    </header>
    <main>
    <section id="hero" aria-labelledby="hero-title">
      <div class="lp-trace">${garden("trace", TRACE, "")}</div>
      <div class="lp-words">
        <h1 id="hero-title">${e(w.hero.title)} <br /><span>${e(w.hero.accent)}</span></h1>
        <p class="lp-text">${e(w.hero.text)}</p>
        ${button(w)}
        <p class="lp-terms">${w.buy.promise.map((line) => `<span>${e(line)}</span>`).join(" ")}<br /><span>${e(w.signIn.ask)} <a href="${SIGN_IN}">${e(w.signIn.link)}</a></span></p>
      </div>
      <div class="lp-device"><div class="lp-screen" data-hero><picture><source media="(min-width: 768px)" srcset="${picture("wide", language)}" width="${PICTURE.wide[0]}" height="${PICTURE.wide[1]}" /><img src="${picture("phone", language)}" width="${PICTURE.phone[0]}" height="${PICTURE.phone[1]}" alt="" /></picture></div><button type="button" class="lp-try" hidden><span>${e(w.hero.tryIt)}</span></button></div>
      <div class="lp-mist"></div>
    </section>
    ${places(w, language)}
    <section id="grow" aria-labelledby="grow-title">
      <div class="lp-wrap">${head("grow", w.grow.title, w.grow.text, true)}<div class="lp-live" data-live="grow"></div></div>
    </section>
    <section class="lp-midway"><p class="lp-subtitle">${e(w.midway)}</p>${button(w)}</section>
    ${section("weather", "harvest", "dusk", { title: w.weather.title, text: w.weather.text, centred: true, live: "weather", words: { label: w.weather.label, skies: w.weather.skies } })}
    ${section("mood", "dusk", "night", { dark: true, title: w.mood.title, text: w.mood.text, centred: true, live: "mood" })}
    ${section("money", "night", "deep-night", { dark: true, title: w.money.title, text: w.money.text, live: "money", words: { label: w.money.label, spends: w.money.spends } })}
    ${section("board", "deep-night", "deep-night", { dark: true, title: w.board.title, text: w.board.text, live: "board" })}
    <div class="lp-dawn" aria-hidden="true"></div>
    ${section("care", "blossom", "high-summer", { title: w.care.title, live: "care" })}
    ${section("calendar", "high-summer", "early-summer", { title: w.calendar.title, text: w.calendar.text, inside: `<div class="lp-week"><picture><source media="(min-width: 768px)" srcset="${SRC}/media/week-${language}.webp" width="2240" height="1400" /><img src="${SRC}/media/week-phone-${language}.webp" width="975" height="1550" alt="${e(w.calendar.picture)}" loading="lazy" decoding="async" /></picture>${["chip", "card"].map((state) => `<picture class="lp-own lp-own-${state}"><source media="(min-width: 768px)" srcset="${SRC}/media/own-${state}-${language}.webp" /><img src="${SRC}/media/own-${state}-phone-${language}.webp" alt="" loading="lazy" decoding="async" /></picture>`).join("")}</div>` })}
    ${section("capture", "early-summer", "new-leaf", { title: w.capture.title, text: w.capture.text, centred: true, live: "capture", words: { label: w.capture.label, sample: w.capture.sample }, inside: `<p class="lp-aside">${e(w.capture.private)}</p>` })}
    ${section("also", "new-leaf", "new-leaf", { title: w.also.title, live: "also", notes: w.also.notes })}
    <div class="lp-dusk">${spruces()}</div>
    <section id="price" class="lp-section lp-from-plum lp-to-plum" data-dark aria-labelledby="price-title">
      <div class="lp-wrap">
        <div class="lp-offer">
          <div>
            <h2 class="lp-title" id="price-title">${e(w.price.title)}</h2>
            <p><b>${e(w.buy.price)}.</b> ${e(w.buy.once)}</p>
            <p class="lp-lead">${e(w.price.compared)}</p>
            <ul>${w.price.included.map(([name, text]) => `<li>${icon(name)}${e(text)}</li>`).join("")}</ul>
            ${button(w)}
            <p class="lp-lead">${e(w.buy.promise[2])} ${e(w.signIn.ask)} <a href="${SIGN_IN}">${e(w.signIn.link)}</a></p>
          </div>
          <div class="lp-phone"><img src="${SRC}/media/money-${language}.webp" width="975" height="2110" alt="${e(w.price.picture)}" loading="lazy" decoding="async" /></div>
        </div>
        ${levels(w.price, "")}
      </div>
    </section>
    <section id="questions" class="lp-section lp-from-plum lp-to-deep-plum" data-dark aria-labelledby="questions-title">
      <div class="lp-wrap lp-narrow">${head("questions", w.questions.title)}${w.questions.items.map(([q, a]) => `<details name="questions"><summary>${e(q)}</summary><p>${e(a)}</p></details>`).join("\n        ")}</div>
    </section>
    <section id="final" aria-labelledby="final-title">
      <div class="lp-ground">${garden("last", LAST, ' loading="lazy"')}<div class="lp-mist"></div></div>
      <div class="lp-words"><h2 class="lp-title" id="final-title">${e(w.final)}</h2>${button(w)}</div>
    </section>
    </main>
    <footer>
      <a class="lp-brand" href="#top">${MARK}Chill Planner</a>
      <nav aria-label="${e(w.footer.label)}"><a href="${SIGN_IN}">${e(w.signIn.link)}</a>${["privacy", "terms", "refunds"].map((page) => `<a href="${LEGAL[page]}"${language === SOURCE ? "" : ' hreflang="en"'}>${e(w.footer[page])}</a>`).join("")}</nav>
      ${w.footer.english ? `<p>${e(w.footer.english)}</p>\n      ` : ""}<p><a href="mailto:${SUPPORT}">${SUPPORT}</a></p>
      <p>© 2027 Chill Planner</p>
    </footer>
    <div hidden data-sheet="${e(JSON.stringify({ ...w.sheet, provider: w.sheet.provider.replace("{seller}", SELLER.replace(" ", "\u00a0")), price: w.buy.price, once: w.buy.once, refund: w.buy.promise[2], ask: w.signIn.ask, signIn: w.signIn.link }))}"></div>
    <div class="lp-sticky" inert><p><b>${e(w.buy.price)}</b><span>${e(w.buy.once)}</span></p>${button(w, " lp-small")}</div>
    </div>
  </body>
</html>
`;
}
