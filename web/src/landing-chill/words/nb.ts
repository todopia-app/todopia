import type { Words } from "./shape";

export const nb: Words = {
  language: "Norsk",
  meta: {
    title: "Chill Planner: en planner for deg som har gitt opp alle de andre",
    description: "En koselig app for dagene, pengene og humøret ditt. Hopper du over en dag, visner ingenting.",
  },
  nav: { label: "Hovedmeny", features: "Dette får du", price: "Pris", questions: "Spørsmål", language: "Språk" },
  signIn: { ask: "Har du allerede kjøpt den?", link: "Logg inn" },
  buy: {
    button: "Kjøp den for 9,99\u00a0$",
    promise: ["Betal én gang.", "Ikke noe abonnement.", "7\u00a0dagers åpent kjøp."],
    price: "9,99\u00a0$",
    once: "Betal én gang, så er den din.",
  },
  hero: {
    title: "En planner for deg som",
    accent: "har gitt opp alle de andre.",
    text: "En koselig app for dagene, pengene og humøret ditt. Hopper du over en dag, visner ingenting.",
    tryIt: "Prøv den selv",
    picture: "Siden I dag i Chill Planner: en hilsen over en innsjø der vaner vokser som blomster, og dagens tre gjøremål",
  },

  places: {
    today: "I dag",
    text: "Velg et sted. Hele planneren flytter med.",
    all: "16 steder, alle er inkludert.",
    label: "Steder",
    next: "Til neste sted",
    names: {
      light: ["Lys", "ved innsjøen."],
      ann: ["Ann", "på et slott i skyene."],
      blossom: ["Sakura", "under kirsebærtrærne."],
      halloween: ["Halloween", "i et spøkelseshus."],
      mint: ["Mynte", "på havets bunn."],
      christmas: ["Jul", "i en landsby med snø."],
      lavender: ["Lavendel", "i en lavendelåker."],
      neon: ["Neon", "i en by av neon."],
      forest: ["Skog", "dypt inne i skogen."],
      midnight: ["Midnatt", "over skyene."],
      paper: ["Papir", "i en skissebok."],
      nordic: ["Nordisk", "i en havn i nord."],
      espresso: ["Espresso", "på kafeen på hjørnet."],
      olive: ["Oliven", "ved et varmt hav."],
      oled: ["OLED", "ute i verdensrommet."],
      dark: ["Mørk", "ved innsjøen om natten."],
    },
  },

  grow: {
    title: "Små ting, nesten hver dag.",
    text: "Kryss av noe og se det vokse. Hopper du over noen dager, blomstrer det likevel.",
  },
  midway: "Kjennes det litt lettere nå? Det er hele poenget.",

  weather: {
    title: "Regner det ute? Det gjør det her også.",
    text: "Planneren kan følge det ekte været, der du er.",
    label: "Vær",
    skies: { clear: "Sol", cloudy: "Skyer", rain: "Regn", snow: "Snø", thunder: "Torden" },
  },

  mood: {
    title: "Hvordan har dagen din vært?",
    text: "Ett trykk er nok.",
  },

  money: {
    title: "Har jeg råd til dette?",
    text: "Skriv ned det du bruker. Planneren regner det ut.",
    label: "Prøv",
    spends: [
      ["Konsertbillett", 43, "fun"],
      ["Stueplante", 26, "home"],
      ["Frisør", 31, "care"],
      ["Brettspill", 19, "fun"],
    ],
  },

  board: { title: "Heng opp drømmene dine.", text: "Flytt gjerne rundt på bildene." },

  care: { title: "Hvile står også på lista." },

  calendar: {
    title: "Få plass til deg selv i uka også.",
    text: "Jobben står der allerede. Kalender, gjøremål og vaner er samlet på ett sted, så det er plass til deg også.",
    picture: "En uke i kalenderen: jobb på dagtid, og rundt den svømming, keramikk, middag hos mamma og en jazzkveld",
  },

  capture: {
    title: "Én linje, så er det ute av hodet.",
    text: "Skriv akkurat som det kommer, så sorterer det seg selv.",
    label: "Skriv det ned",
    sample: "maling til døra 24\u00a0$, vanne bregnene hver kveld, filmkveld lørdag kl. 20, fikse ringeklokka",
    private: "Det du skriver her, blir her.",
  },

  also: {
    title: "Dette får du også",
    notes: [
      ["Middagen som alltid funker", "Ovnsbakte tomater, hvite bønner, masse olivenolje. Brød. Ikke glem sitronen."],
      ["Ting mamma sier", "Det går an å begynne på nytt klokka fire om ettermiddagen. Dagen bryr seg ikke."],
      ["Sanger jeg vil lære", "Blackbird, Dust in the Wind, den Theo går og nynner på"],
    ],
  },

  price: {
    title: "Lav pris. Bare én gang.",
    compared: "Med en app til hver ting kan det komme på over 100\u00a0$ i året.",
    included: [
      ["calendar", "Kalender, gjøremål, vaner, mål"],
      ["library", "Penger og bøker"],
      ["journal", "Dagbok, humør, notater, drømmetavle"],
      ["devices", "Mobil og PC. Oppdateringer er inkludert."],
    ],
    picture: "Pengesiden på en mobil",
    levels: {
      title: "To størrelser, én planner",
      text: "For 9,99\u00a0$ får du hele planneren. Den store er for deg som allerede har planene dine i andre apper.",
      chill: ["Chill Planner", "9,99\u00a0$ én gang"],
      full: ["Fullversjonen", "29\u00a0$ i året, eller for alltid fra 49\u00a0$"],
      rows: [
        ["I dag, vaner, kalender, gjøremål, påminnelser", true, true],
        ["Penger, dagbok, bøker, mål, notater, drømmetavle", true, true],
        ["Alle 16 stedene", true, true],
        ["Mobil og PC, alltid likt", true, true],
        ["Plass til bilder og filer", "1\u00a0GB", "10\u00a0GB"],
        ["Kalenderen din fra Google, Outlook eller iCloud inni", false, true],
        ["Din egen KI-assistent kan jobbe i den", false, true],
        ["Import fra TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Ombestem deg og få alt tilbake", "7\u00a0dager", "30\u00a0dager"],
      ],
      yes: "Ja",
      no: "Nei",
      later: "Begynn med den lille. Vil du en dag ha den store, betaler du bare forskjellen, og den kan du også få tilbake i 30\u00a0dager.",
    },
  },

  sheet: {
    title: "Ditt eget rolige hjørne.",
    close: "Lukk",
    reasons: ["Dager, penger og humør samlet", "På mobilen og PC-en, alltid likt", "Betal én gang, alt nytt er med"],
    tax: "Inkl.\u00a0mva.",
    provider: "Selges av {seller}.",
    toForm: "Videre til sikker betaling",
    loading: "Betalingen er klar om et øyeblikk",
    owned: { title: "Du har den allerede.", text: "Planneren din venter.", button: "Åpne planneren min" },
    declined: "Betalingen gikk ikke gjennom, og ingenting er trukket. Prøv igjen eller velg en annen betalingsmåte.",
    failed: { title: "Betalingssiden åpnet seg ikke.", text: "Du har ikke betalt noe. Prøv igjen om litt, eller skriv til oss.", button: "Prøv igjen" },
  },

  questions: {
    title: "Før du spør",
    items: [
      ["Hvordan kommer jeg inn når jeg har betalt?", "Den åpner seg med en gang. På andre enheter logger du inn med e-postadressen din og en sekssifret kode."],
      ["Må jeg installere den?", "Nei. Den åpnes i nettleseren på mobilen og PC-en og er lik overalt."],
      ["Er dagboka mi privat?", "Den ligger på serveren vår, så alle enhetene dine får tak i den. Vi leser den ikke, selger den ikke og viser den ikke til noen."],
      ["Kan jeg få pengene tilbake?", "Ja, alt sammen. Send oss en e-post innen 7\u00a0dager etter kjøpet."],
      ["Er det en KI som leser det jeg skriver?", "Nei. Ingenting av det du skriver, går av seg selv til en KI-tjeneste. I fullversjonen kan du koble til din egen assistent, hvis du vil."],
    ],
  },
  final: "Den første dagen holder det med et glass vann.",
  footer: { label: "Hjelp og juss", privacy: "Personvern", terms: "Vilkår", refunds: "Pengene tilbake", english: "Hjelpen og de juridiske sidene finnes foreløpig bare på engelsk." },
};
