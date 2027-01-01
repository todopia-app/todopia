import type { Words } from "./shape";

export const da: Words = {
  language: "Dansk",
  meta: {
    title: "Chill Planner: en planner til dig, der har droppet alle de andre",
    description: "En hyggelig app til dine dage, dine penge og dit humør. Springer du en dag over, visner ingenting.",
  },
  nav: { label: "Hovedmenu", features: "Det får du", price: "Pris", questions: "Spørgsmål", language: "Sprog" },
  signIn: { ask: "Har du allerede købt den?", link: "Log ind" },
  buy: {
    button: "Køb den for 9,99\u00a0$",
    promise: ["Betal én gang.", "Intet abonnement.", "7\u00a0dages returret."],
    price: "9,99\u00a0$",
    once: "Betal én gang, så er den din.",
  },
  hero: {
    title: "En planner til dig, der",
    accent: "har droppet alle de andre.",
    text: "En hyggelig app til dine dage, dine penge og dit humør. Springer du en dag over, visner ingenting.",
    tryIt: "Prøv den selv",
    picture: "Siden I dag i Chill Planner: en hilsen over en sø, hvor vaner gror som blomster, og dagens tre opgaver",
  },

  places: {
    today: "I dag",
    text: "Vælg et sted. Hele din planner flytter med.",
    all: "16 steder, alle er med.",
    label: "Steder",
    next: "Til det næste sted",
    names: {
      light: ["Lys", "ved søen."],
      ann: ["Ann", "på et slot i skyerne."],
      blossom: ["Sakura", "under kirsebærtræerne."],
      halloween: ["Halloween", "i et spøgelseshus."],
      mint: ["Mynte", "på havets bund."],
      christmas: ["Jul", "i en landsby med sne."],
      lavender: ["Lavendel", "i en lavendelmark."],
      neon: ["Neon", "i en by af neon."],
      forest: ["Skov", "dybt inde i skoven."],
      midnight: ["Midnat", "over skyerne."],
      paper: ["Papir", "i en skitsebog."],
      nordic: ["Nordisk", "i en havn mod nord."],
      espresso: ["Espresso", "på caféen på hjørnet."],
      olive: ["Oliven", "ved et varmt hav."],
      oled: ["OLED", "ude i rummet."],
      dark: ["Mørk", "ved søen om natten."],
    },
  },

  grow: {
    title: "Små ting, næsten hver dag.",
    text: "Sæt et flueben, og se det gro. Springer du et par dage over, blomstrer det alligevel.",
  },
  midway: "Føles det lidt lettere nu? Det er hele idéen.",

  weather: {
    title: "Regner det ude? Det gør det også her.",
    text: "Din planner kan følge det rigtige vejr, der hvor du er.",
    label: "Vejr",
    skies: { clear: "Sol", cloudy: "Skyer", rain: "Regn", snow: "Sne", thunder: "Torden" },
  },

  mood: {
    title: "Nå, hvordan var din dag?",
    text: "Ét tryk er nok.",
  },

  money: {
    title: "Har jeg råd til det her?",
    text: "Skriv ned, hvad du bruger. Planneren regner det ud.",
    label: "Prøv",
    spends: [
      ["Koncertbillet", 43, "fun"],
      ["Stueplante", 26, "home"],
      ["Frisør", 31, "care"],
      ["Brætspil", 19, "fun"],
    ],
  },

  board: { title: "Hæng dine drømme op.", text: "Flyt bare rundt på billederne." },

  care: { title: "Hvile står også på listen." },

  calendar: {
    title: "Giv også dig selv plads i ugen.",
    text: "Arbejdet står der allerede. Kalender, opgaver og vaner er samlet ét sted, så der er også plads til dig.",
    picture: "En uge i kalenderen: arbejde om dagen og omkring det svømning, keramik, middag hos mor og en jazzaften",
  },

  capture: {
    title: "Én linje, så er det ude af hovedet.",
    text: "Skriv, som det falder dig ind. Det sorterer sig selv.",
    label: "Skriv det ned",
    sample: "maling til døren 24\u00a0$, vande bregnerne hver aften, filmaften lørdag kl. 20, ordne ringeklokken",
    private: "Det, du skriver her, forlader ikke siden.",
  },

  also: {
    title: "Det får du også",
    notes: [
      ["Aftensmaden, der altid lykkes", "Ovnbagte tomater, hvide bønner, masser af olivenolie. Brød. Glem ikke citronen."],
      ["Ting, mor siger", "Man kan godt begynde forfra klokken fire om eftermiddagen. Det er dagen ligeglad med."],
      ["Sange, jeg vil lære", "Blackbird, Dust in the Wind, den, Theo går og nynner"],
    ],
  },

  price: {
    title: "En lille pris. Kun én gang.",
    compared: "Med en app til hver ting kan det løbe op i over 100\u00a0$ om året.",
    included: [
      ["calendar", "Kalender, opgaver, vaner, mål"],
      ["library", "Penge og bøger"],
      ["journal", "Dagbog, humør, noter, drømmetavle"],
      ["devices", "Mobil og computer. Opdateringer er med."],
    ],
    picture: "Pengesiden på en mobil",
    levels: {
      title: "To størrelser, én planner",
      text: "For 9,99\u00a0$ får du hele planneren. Den store er til dig, der allerede har dine planer i andre apps.",
      chill: ["Chill Planner", "9,99\u00a0$ én gang"],
      full: ["Den fulde version", "29\u00a0$ om året, eller for altid fra 49\u00a0$"],
      rows: [
        ["I dag, vaner, kalender, opgaver, påmindelser", true, true],
        ["Penge, dagbog, bøger, mål, noter, drømmetavle", true, true],
        ["Alle 16 steder", true, true],
        ["Mobil og computer, altid ens", true, true],
        ["Plads til billeder og filer", "1\u00a0GB", "10\u00a0GB"],
        ["Din kalender fra Google, Outlook eller iCloud indeni", false, true],
        ["Din egen AI-assistent kan arbejde i den", false, true],
        ["Import fra TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Fortryd, og få det hele tilbage", "7\u00a0dage", "30\u00a0dage"],
      ],
      yes: "Ja",
      no: "Nej",
      later: "Begynd med den lille. Vil du en dag have den store, betaler du kun forskellen, og den kan du også få tilbage i 30\u00a0dage.",
    },
  },

  sheet: {
    title: "Dit eget rolige hjørne.",
    close: "Luk",
    reasons: ["Dage, penge og humør ét sted", "På mobil og computer, altid ens", "Betal én gang, alt nyt er med"],
    tax: "Inkl.\u00a0moms.",
    provider: "Sælges af {seller}.",
    toForm: "Videre til sikker betaling",
    loading: "Betalingen er klar om et øjeblik",
    owned: { title: "Du har den allerede.", text: "Din planner venter.", button: "Åbn min planner" },
    declined: "Betalingen gik ikke igennem, og der er ikke trukket noget. Prøv igen, eller vælg en anden betalingsmåde.",
    failed: { title: "Betalingssiden åbnede ikke.", text: "Du har ikke betalt noget. Prøv igen om lidt, eller skriv til os.", button: "Prøv igen" },
  },

  questions: {
    title: "Før du spørger",
    items: [
      ["Hvordan kommer jeg ind, når jeg har betalt?", "Den åbner med det samme. På andre enheder logger du ind med din mailadresse og en sekscifret kode."],
      ["Skal jeg installere den?", "Nej. Den åbner i browseren på din mobil og computer og er ens begge steder."],
      ["Er min dagbog privat?", "Den ligger på vores server, så alle dine enheder kan få fat i den. Vi læser den ikke, sælger den ikke og viser den ikke til nogen."],
      ["Kan jeg få pengene tilbage?", "Ja, alle sammen. Skriv en mail til os inden for 7\u00a0dage efter købet."],
      ["Læser en AI det, jeg skriver?", "Nej. Intet af det, du skriver, ryger af sig selv til en AI-tjeneste. I den fulde version kan du koble din egen assistent på, hvis du har lyst."],
    ],
  },
  final: "Den første dag er et glas vand nok.",
  footer: { label: "Hjælp og jura", privacy: "Privatliv", terms: "Vilkår", refunds: "Penge tilbage", english: "Hjælpen og de juridiske sider er indtil videre kun på engelsk." },
};
