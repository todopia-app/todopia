import type { Words } from "./shape";

export const nl: Words = {
  language: "Nederlands",
  meta: {
    title: "Chill Planner, voor wie het nooit volhoudt",
    description: "Eén gezellige app voor je dagen, je geld en je humeur. Sla gerust een dag over, er verwelkt niets.",
  },
  nav: { label: "Hoofdmenu", features: "Wat erin zit", price: "Prijs", questions: "Vragen", language: "Taal" },
  signIn: { ask: "Heb je hem al?", link: "Inloggen" },
  buy: {
    button: "Ik wil hem voor $\u00a09,99",
    promise: ["Eén betaling.", "Geen abonnement.", "7\u00a0dagen\u00a0lang\u00a0je\u00a0geld\u00a0terug."],
    price: "$\u00a09,99",
    once: "Eén keer. Voorgoed van jou.",
  },
  hero: {
    title: "De planner voor wie",
    accent: "het nooit volhoudt.",
    text: "Eén gezellige app voor je dagen, je geld en je humeur. Sla gerust een dag over, er verwelkt niets.",
    tryIt: "Probeer hem zelf",
    picture: "De pagina Vandaag in Chill Planner: een groet boven een meer waar gewoontes als bloemen groeien, en de drie taken van de dag",
  },

  places: {
    today: "Vandaag",
    text: "Kies een plek. Je hele planner verhuist mee.",
    all: "16 plekken, allemaal inbegrepen.",
    label: "Plekken",
    next: "Naar de volgende plek",
    names: {
      light: ["Licht", "aan het meer."],
      ann: ["Ann", "in een kasteel in de wolken."],
      blossom: ["Sakura", "onder de kersenbloesem."],
      halloween: ["Halloween", "in een spookhuis."],
      mint: ["Munt", "op de bodem van de zee."],
      christmas: ["Kerst", "in een dorp vol sneeuw."],
      lavender: ["Lavendel", "in een lavendelveld."],
      neon: ["Neon", "in een stad vol neon."],
      forest: ["Bos", "diep in het bos."],
      midnight: ["Middernacht", "boven de wolken."],
      paper: ["Papier", "in een schetsboek."],
      nordic: ["Noords", "in een haven in het noorden."],
      espresso: ["Espresso", "in het café op de hoek."],
      olive: ["Olijf", "aan een warme zee."],
      oled: ["OLED", "ver in de ruimte."],
      dark: ["Donker", "’s nachts aan het meer."],
    },
  },

  grow: {
    title: "Een beetje, bijna elke dag.",
    text: "Vink iets af en zie het groeien. Sla gerust een paar dagen over, het bloeit toch.",
  },
  midway: "Voel je je al een beetje lichter? Daar gaat het om.",

  weather: {
    title: "Regent het buiten? Hier ook.",
    text: "Je planner kan meegaan met het echte weer, daar waar jij bent.",
    label: "Weer",
    skies: { clear: "Zon", cloudy: "Wolken", rain: "Regen", snow: "Sneeuw", thunder: "Onweer" },
  },

  mood: {
    title: "En, hoe was vandaag?",
    text: "Eén tik is genoeg.",
  },

  money: {
    title: "Kan dit er nog af?",
    text: "Schrijf op wat je uitgeeft. De planner rekent het uit.",
    label: "Probeer maar",
    spends: [
      ["Concertkaartje", 43, "fun"],
      ["Kamerplant", 26, "home"],
      ["Kapper", 31, "care"],
      ["Bordspel", 19, "fun"],
    ],
  },

  board: { title: "Prik op waar je van droomt.", text: "Toe maar, schuif er wat mee." },

  care: { title: "Rust staat ook op je lijstje." },

  calendar: {
    title: "Plan ook jezelf in.",
    text: "Je werk staat er al. Agenda, taken en gewoontes staan op één plek, dus er is ook ruimte voor jou.",
    picture: "Een week in de agenda: overdag werk, en eromheen zwemmen, keramiek, eten bij mama en een jazzavond",
  },

  capture: {
    title: "Je hoofd leeg in één regel.",
    text: "Typ maar raak. Alles komt vanzelf op zijn plek.",
    label: "Even noteren",
    sample: "verf voor de deur $\u00a024, elke avond de varens water geven, filmavond zaterdag om 20:00, bel repareren",
    private: "Wat je hier typt, blijft op deze pagina.",
  },

  also: {
    title: "Zit er ook in",
    notes: [
      ["Eten dat altijd lukt", "Tomaten uit de oven, witte bonen, veel olijfolie. Brood. De citroen niet vergeten."],
      ["Wat mama zegt", "Opnieuw beginnen kan ook om vier uur ’s\u00a0middags. De dag vindt het best."],
      ["Liedjes om te leren", "Blackbird, Het dorp, dat ene dat Theo neuriet"],
    ],
  },

  price: {
    title: "Eén keer betalen. Daarna nooit meer.",
    compared: "Losse apps hiervoor kunnen samen meer dan $\u00a0100 per jaar kosten.",
    included: [
      ["calendar", "Agenda, taken, gewoontes, doelen"],
      ["library", "Geld en boeken"],
      ["journal", "Dagboek, humeur, notities, prikbord"],
      ["devices", "Telefoon en laptop. Updates inbegrepen."],
    ],
    picture: "De geldpagina op een telefoon",
    levels: {
      title: "Twee maten, één planner",
      text: "Voor $\u00a09,99 heb je de hele planner. De grote is voor wie zijn plannen al in andere apps heeft.",
      chill: ["Chill Planner", "$\u00a09,99, één keer"],
      full: ["Volledige versie", "$\u00a029 per jaar, of voorgoed vanaf $\u00a049"],
      rows: [
        ["Vandaag, gewoontes, agenda, taken, herinneringen", true, true],
        ["Geld, dagboek, boeken, doelen, notities, prikbord", true, true],
        ["Alle 16 plekken", true, true],
        ["Telefoon en laptop, altijd gelijk", true, true],
        ["Ruimte voor foto’s en bestanden", "1\u00a0GB", "10\u00a0GB"],
        ["Je agenda van Google, Outlook of iCloud erin", false, true],
        ["Je eigen AI-assistent kan erin werken", false, true],
        ["Importeren uit TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Van gedachten veranderen en alles terugkrijgen", "7\u00a0dagen", "30\u00a0dagen"],
      ],
      yes: "Ja",
      no: "Nee",
      later: "Begin klein. Wil je ooit de grote, dan betaal je alleen het verschil, en ook dat krijg je 30\u00a0dagen lang terug.",
    },
  },

  sheet: {
    title: "Jouw rustige hoekje.",
    close: "Sluiten",
    reasons: ["Dagen, geld en humeur op één plek", "Op je telefoon en je laptop, altijd gelijk", "Eén betaling, alle updates erbij"],
    tax: "Incl.\u00a0btw.",
    provider: "Verkocht door {seller}.",
    toForm: "Verder naar veilig betalen",
    loading: "Het betaalformulier komt eraan",
    owned: { title: "Je hebt hem al.", text: "Je planner wacht op je.", button: "Open mijn planner" },
    declined: "De betaling is niet gelukt en er is niets afgeschreven. Probeer het nog eens of kies een andere manier.",
    failed: { title: "We konden de betaling niet openen.", text: "Je hebt nog niets betaald. Probeer het zo nog eens of schrijf ons.", button: "Probeer het nog eens" },
  },

  questions: {
    title: "Nog vragen?",
    items: [
      ["Hoe kom ik erin als ik betaald heb?", "Hij gaat meteen open. Op een ander apparaat log je in met je e-mailadres en een code van zes cijfers."],
      ["Moet ik iets installeren?", "Nee. Hij werkt in de browser van je telefoon en je laptop en is overal bijgewerkt."],
      ["Is mijn dagboek privé?", "Het staat op onze server, zodat al je apparaten erbij kunnen. We lezen het niet, verkopen het niet en laten het aan niemand zien."],
      ["Kan ik mijn geld terugkrijgen?", "Ja, alles. Mail ons binnen 7\u00a0dagen."],
      ["Leest een AI mee?", "Nee. Niets van wat je schrijft gaat vanzelf naar een AI-dienst. In de volledige versie kun je je eigen assistent koppelen, als je dat wilt."],
    ],
  },
  final: "Begin met een glas water.",
  footer: { label: "Hulp en juridisch", privacy: "Privacy", terms: "Voorwaarden", refunds: "Terugbetaling", english: "Hulp en juridische pagina’s zijn voorlopig in het Engels." },
};
