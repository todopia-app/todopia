import type { Words } from "./shape";

export const sk: Words = {
  language: "Slovenčina",
  meta: {
    title: "Chill Planner, diár pre ľudí, čo pri diári nevydržia",
    description: "Jedna útulná appka na tvoje dni, peniaze aj náladu. Vynecháš deň a\u00a0nič nezvädne.",
  },
  nav: { label: "Hlavné menu", features: "Čo je vnútri", price: "Cena", questions: "Otázky", language: "Jazyk" },
  signIn: { ask: "Už ho máš?", link: "Prihlásiť sa" },
  buy: {
    button: "Beriem ho za 9,99\u00a0$",
    promise: ["Zaplatíš raz.", "Žiadne predplatné.", "Nesadne\u00a0ti? Napíš do 7\u00a0dní a\u00a0peniaze vrátime."],
    price: "9,99\u00a0$",
    once: "Jedna platba, navždy.",
  },
  hero: {
    title: "Diár pre ľudí,",
    accent: "čo pri diári nevydržia.",
    text: "Jedna útulná appka na tvoje dni, peniaze aj náladu. Vynecháš deň a\u00a0nič nezvädne.",
    tryIt: "Vyskúšať",
    picture: "Stránka Dnes v Chill Planneri: pozdrav nad jazerom, kde návyky rastú ako kvety, a tri úlohy na dnešok",
  },

  places: {
    today: "Dnes",
    text: "Vyber si miesto. Celý diár sa tam presťahuje.",
    all: "16 miest, všetky v cene.",
    label: "Miesta",
    next: "Na ďalšie miesto",
    names: {
      light: ["Svetlý", "pri jazere."],
      ann: ["Ann", "na zámku v oblakoch."],
      blossom: ["Sakura", "pod rozkvitnutou sakurou."],
      halloween: ["Halloween", "v strašidelnom dome."],
      mint: ["Mäta", "na dne mora."],
      christmas: ["Vianoce", "v zasneženej dedine."],
      lavender: ["Levanduľa", "v levanduľovom poli."],
      neon: ["Neón", "v neónovom meste."],
      forest: ["Les", "hlboko v lese."],
      midnight: ["Polnoc", "nad oblakmi."],
      paper: ["Papier", "v skicári."],
      nordic: ["Severský", "v prístave na severe."],
      espresso: ["Espresso", "v kaviarni na rohu."],
      olive: ["Oliva", "pri teplom mori."],
      oled: ["OLED", "vo vesmíre."],
      dark: ["Tmavý", "pri jazere v noci."],
    },
  },

  grow: {
    title: "Stačí maličkosť, skoro každý deň.",
    text: "Niečo odškrtni a sleduj, ako to rastie. Pár dní vynecháš, a aj tak to rozkvitne.",
  },
  midway: "Cítiš, ako sa ti trochu uľavilo? Presne preto to celé vzniklo.",

  weather: {
    title: "Vonku prší? Tu tiež.",
    text: "Diár sa vie riadiť skutočným počasím tam, kde si.",
    label: "Počasie",
    skies: { clear: "Slnko", cloudy: "Oblaky", rain: "Dážď", snow: "Sneh", thunder: "Búrka" },
  },

  mood: {
    title: "Tak čo, ako ti dnes je?",
    text: "Stačí raz ťuknúť.",
  },

  money: {
    title: "Môžem si to dovoliť?",
    text: "Zapisuj si, čo minieš. Diár to spočíta.",
    label: "Skús to",
    spends: [
      ["Lístok na koncert", 43, "fun"],
      ["Kvet do bytu", 26, "home"],
      ["Kaderníctvo", 31, "care"],
      ["Spoločenská hra", 19, "fun"],
    ],
  },

  board: { title: "Pripni si, o\u00a0čom snívaš.", text: "Len do toho, presúvaj." },

  care: { title: "Aj oddych patrí na zoznam." },

  calendar: {
    title: "Nájdi si čas aj pre seba.",
    text: "Práca tam už je. Kalendár, úlohy aj návyky sú na jednom mieste, takže zostane miesto aj na teba.",
    picture: "Týždeň v kalendári: cez deň práca a okolo nej plávanie, keramika, večera u mamy a džezový večer",
  },

  capture: {
    title: "Jeden riadok a\u00a0v\u00a0hlave je ticho.",
    text: "Píš hala-bala. Roztriedi sa to samo.",
    label: "Rýchlo si zapíš",
    sample: "farba na dvere 24\u00a0$, polievať paprade každý večer, kino v sobotu o 20:00, opraviť zvonček",
    private: "Čo sem napíšeš, nikam neposielame.",
  },

  also: {
    title: "Vnútri je toho viac",
    notes: [
      ["Večera, ktorá vyjde vždy", "Pečené paradajky, biela fazuľa, veľa olivového oleja. Chlieb. Nevynechať citrón."],
      ["Čo povedala mama", "Začať odznova sa dá aj o štvrtej poobede. Deň sa neurazí."],
      ["Naučiť sa na gitare", "Blackbird, Dievča z Horehronia, tá, čo si pohmkáva Theo"],
    ],
  },

  price: {
    title: "Zaplatíš raz a\u00a0máš pokoj.",
    compared: "Samostatné appky na toto všetko môžu stáť vyše 100\u00a0$ za rok.",
    included: [
      ["calendar", "Kalendár, úlohy, návyky, ciele"],
      ["library", "Peniaze a\u00a0knihy"],
      ["journal", "Denník, nálada, poznámky, nástenka"],
      ["devices", "Mobil aj počítač. Aktualizácie v cene."],
    ],
    picture: "Stránka s peniazmi v mobile",
    levels: {
      title: "Dve veľkosti, jeden diár",
      text: "Za 9,99\u00a0$ máš celý diár. Väčší je pre tých, čo už majú plány v iných appkách.",
      chill: ["Chill Planner", "9,99\u00a0$ raz"],
      full: ["Plná verzia", "29\u00a0$ ročne alebo navždy od 49\u00a0$"],
      rows: [
        ["Dnes, návyky, kalendár, úlohy, pripomenutia", true, true],
        ["Peniaze, denník, knihy, ciele, poznámky, nástenka", true, true],
        ["Všetkých 16 miest", true, true],
        ["Mobil aj počítač, všade rovnako", true, true],
        ["Miesto na fotky a súbory", "1\u00a0GB", "10\u00a0GB"],
        ["Tvoj kalendár Google, Outlook alebo iCloud vnútri", false, true],
        ["Môže v ňom pracovať tvoj AI asistent", false, true],
        ["Import z TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Rozmyslíš si to a dostaneš všetko späť", "7\u00a0dní", "30\u00a0dní"],
      ],
      yes: "Áno",
      no: "Nie",
      later: "Začni s menším. Keď budeš niekedy chcieť väčší, doplatíš len rozdiel, a aj ten ti do 30\u00a0dní vrátime.",
    },
  },

  sheet: {
    title: "Tvoj pokojný kútik.",
    close: "Zavrieť",
    reasons: ["Dni, peniaze aj nálada spolu", "V mobile aj v počítači, všade rovnako", "Zaplatíš raz, novinky sú v\u00a0cene"],
    tax: "Vrátane DPH.",
    provider: "Predáva {seller}.",
    toForm: "K\u00a0bezpečnej platbe",
    loading: "Pripravujeme platobný formulár",
    owned: { title: "Svoj diár už máš.", text: "Čaká na teba.", button: "Otvoriť môj diár" },
    declined: "Platba neprešla a\u00a0nič sa nestrhlo. Skús to znova alebo vyber iný spôsob.",
    failed: { title: "Platba sa nedá otvoriť.", text: "Nič sa nestrhlo. Skús to o chvíľu znova alebo nám napíš.", button: "Skúsiť znova" },
  },

  questions: {
    title: "Skôr než sa opýtaš",
    items: [
      ["Ako sa po zaplatení dostanem dnu?", "Diár sa otvorí hneď. Na inom zariadení sa prihlásiš e-mailom a\u00a0šesťmiestnym kódom."],
      ["Musím niečo inštalovať?", "Nie. Otvorí sa v prehliadači v mobile aj v počítači a všade je rovnaký."],
      ["Je môj denník súkromný?", "Je uložený na našom serveri, aby bol na všetkých tvojich zariadeniach. Nečítame ho, nepredávame a\u00a0nikomu neukazujeme."],
      ["Dostanem peniaze späť, ak mi nesadne?", "Áno, všetky. Stačí nám napísať do 7\u00a0dní od nákupu."],
      ["Číta môj denník umelá inteligencia?", "Nie. Nič z toho, čo napíšeš, nejde samo do žiadnej AI služby. V plnej verzii si môžeš pripojiť vlastného asistenta, ak budeš chcieť."],
    ],
  },
  final: "Na prvý deň stačí pohár vody.",
  footer: { label: "Pomoc a\u00a0dokumenty", privacy: "Súkromie", terms: "Podmienky", refunds: "Vrátenie peňazí", english: "Pomoc a\u00a0dokumenty sú zatiaľ v\u00a0angličtine." },
};
