import type { Words } from "./shape";

export const sv: Words = {
  language: "Svenska",
  meta: {
    title: "Chill Planner, en planner för dig som alltid tröttnar på dem",
    description: "En mysig app för dina dagar, dina pengar och ditt humör. Missar du en dag vissnar ingenting.",
  },
  nav: { label: "Huvudmeny", features: "Vad som ingår", price: "Pris", questions: "Frågor", language: "Språk" },
  signIn: { ask: "Har du redan köpt den?", link: "Logga in" },
  buy: {
    button: "Köp den för 9,99\u00a0$",
    promise: ["Betala en gång.", "Ingen prenumeration.", "7\u00a0dagars öppet köp."],
    price: "9,99\u00a0$",
    once: "Betala en gång, sen är den din.",
  },
  hero: {
    title: "En planner för dig som",
    accent: "alltid tröttnar på dem.",
    text: "En mysig app för dina dagar, dina pengar och ditt humör. Missar du en dag vissnar ingenting.",
    tryIt: "Prova själv",
    picture: "Sidan I dag i Chill Planner: en hälsning över en sjö där vanor växer som blommor, och dagens tre uppgifter",
  },

  places: {
    today: "I dag",
    text: "Välj en plats. Hela din planner flyttar dit.",
    all: "16 platser, alla ingår.",
    label: "Platser",
    next: "Till nästa plats",
    names: {
      light: ["Ljust", "vid sjön."],
      ann: ["Ann", "på slottet bland molnen."],
      blossom: ["Sakura", "under körsbärsträden."],
      halloween: ["Halloween", "i spökhuset."],
      mint: ["Mynta", "på havets botten."],
      christmas: ["Jul", "i en snöig by."],
      lavender: ["Lavendel", "i ett lavendelfält."],
      neon: ["Neon", "i en stad av neon."],
      forest: ["Skog", "djupt inne i skogen."],
      midnight: ["Midnatt", "ovanför molnen."],
      paper: ["Papper", "i en skissbok."],
      nordic: ["Nordiskt", "i en hamn i norr."],
      espresso: ["Espresso", "på kaféet runt hörnet."],
      olive: ["Oliv", "vid ett varmt hav."],
      oled: ["OLED", "ute i rymden."],
      dark: ["Mörkt", "vid sjön om natten."],
    },
  },

  grow: {
    title: "Små saker, nästan varje dag.",
    text: "Bocka av något och se det växa. Missar du några dagar blommar det ändå.",
  },
  midway: "Känns det lite lättare nu? Det är hela idén.",

  weather: {
    title: "Regnar det ute? Här med.",
    text: "Din planner kan följa det riktiga vädret där du är.",
    label: "Väder",
    skies: { clear: "Sol", cloudy: "Moln", rain: "Regn", snow: "Snö", thunder: "Åska" },
  },

  mood: {
    title: "Så, hur var det i dag?",
    text: "Ett tryck räcker.",
  },

  money: {
    title: "Har jag råd med det här?",
    text: "Skriv upp vad du gör av med. Plannern räknar.",
    label: "Prova",
    spends: [
      ["Konsertbiljett", 43, "fun"],
      ["Krukväxt", 26, "home"],
      ["Frisör", 31, "care"],
      ["Brädspel", 19, "fun"],
    ],
  },

  board: { title: "Nåla upp det du drömmer om.", text: "Flytta runt bilderna som du vill." },

  care: { title: "Vila står också på listan." },

  calendar: {
    title: "Ge dig själv plats i veckan.",
    text: "Jobbet står redan där. Kalender, uppgifter och vanor finns på samma ställe, så det blir plats för dig också.",
    picture: "En vecka i kalendern: jobb på dagarna och runt omkring simning, keramik, middag hos mamma och en jazzkväll",
  },

  capture: {
    title: "En rad, sen är det ur huvudet.",
    text: "Skriv som det kommer. Det sorterar sig självt.",
    label: "Skriv ner det",
    sample: "färg till dörren 24\u00a0$, vattna ormbunkarna varje kväll, filmkväll lördag kl. 20, laga ringklockan",
    private: "Det du skriver här stannar på den här sidan.",
  },

  also: {
    title: "Ingår också",
    notes: [
      ["Middagen som alltid funkar", "Ugnsrostade tomater, vita bönor, massor av olivolja. Bröd. Hoppa inte över citronen."],
      ["Sånt mamma säger", "Det går att börja om klockan fyra på eftermiddagen. Dagen tar inte illa upp."],
      ["Låtar att lära mig", "Blackbird, Dust in the Wind, den som Theo nynnar på"],
    ],
  },

  price: {
    title: "Ett litet pris, en enda gång.",
    compared: "Separata appar för allt det här kan kosta över 100\u00a0$ om året.",
    included: [
      ["calendar", "Kalender, uppgifter, vanor, mål"],
      ["library", "Pengar och böcker"],
      ["journal", "Dagbok, humör, anteckningar, drömtavla"],
      ["devices", "Mobil och dator. Uppdateringar ingår."],
    ],
    picture: "Pengasidan i en mobil",
    levels: {
      title: "Två storlekar, en planner",
      text: "För 9,99\u00a0$ får du hela plannern. Den stora är för dig som redan har dina planer i andra appar.",
      chill: ["Chill Planner", "9,99\u00a0$ en gång"],
      full: ["Fullversionen", "29\u00a0$ per år, eller för alltid från 49\u00a0$"],
      rows: [
        ["I dag, vanor, kalender, uppgifter, påminnelser", true, true],
        ["Pengar, dagbok, böcker, mål, anteckningar, drömtavla", true, true],
        ["Alla 16 platser", true, true],
        ["Mobil och dator, alltid lika", true, true],
        ["Plats för bilder och filer", "1\u00a0GB", "10\u00a0GB"],
        ["Din kalender från Google, Outlook eller iCloud inuti", false, true],
        ["Din egen AI-assistent kan jobba i den", false, true],
        ["Importera från TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Ångra dig och få tillbaka allt", "7\u00a0dagar", "30\u00a0dagar"],
      ],
      yes: "Ja",
      no: "Nej",
      later: "Börja med den lilla. Vill du ha den stora någon gång betalar du bara skillnaden, och även den kan du få tillbaka i 30\u00a0dagar.",
    },
  },

  sheet: {
    title: "Din egen lugna vrå.",
    close: "Stäng",
    reasons: ["Dagar, pengar och humör samlat", "I mobilen och datorn, alltid lika", "Betala en gång, allt nytt ingår"],
    tax: "Inkl.\u00a0moms.",
    provider: "Säljs av {seller}.",
    toForm: "Vidare till säker betalning",
    loading: "Betalformuläret är snart här",
    owned: { title: "Du har den redan.", text: "Din planner väntar.", button: "Öppna min planner" },
    declined: "Betalningen gick inte igenom, och inget har dragits. Försök igen eller välj ett annat sätt.",
    failed: { title: "Kassan gick inte att nå.", text: "Du har inte betalat något. Försök igen om en stund eller skriv till oss.", button: "Försök igen" },
  },

  questions: {
    title: "Innan du frågar",
    items: [
      ["Hur kommer jag in när jag har betalat?", "Den öppnas direkt. På andra enheter loggar du in med din mejladress och en sexsiffrig kod."],
      ["Måste jag installera den?", "Nej. Den öppnas i webbläsaren i mobilen och datorn och är likadan överallt."],
      ["Är min dagbok privat?", "Den ligger på vår server så att alla dina enheter kommer åt den. Vi läser den inte, säljer den inte och visar den inte för någon."],
      ["Kan jag få pengarna tillbaka?", "Ja, alltihop. Mejla oss inom 7\u00a0dagar från köpet."],
      ["Läser någon AI det jag skriver?", "Nej. Inget du skriver går av sig självt till en AI-tjänst. I fullversionen kan du koppla in en egen assistent, om du vill."],
    ],
  },
  final: "Dag ett räcker det med ett glas vatten.",
  footer: { label: "Hjälp och juridik", privacy: "Integritet", terms: "Villkor", refunds: "Återbetalning", english: "Hjälpen och de juridiska sidorna finns än så länge bara på engelska." },
};
