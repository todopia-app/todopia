import type { Words } from "./shape";

export const de: Words = {
  language: "Deutsch",
  meta: {
    title: "Chill Planner – der Planer für alle, die nie dranbleiben",
    description: "Eine gemütliche App für deine Tage, dein Geld und deine Stimmung. Lass ruhig mal einen Tag aus, hier verwelkt nichts.",
  },
  nav: { label: "Hauptmenü", features: "Was drin ist", price: "Preis", questions: "Fragen", language: "Sprache" },
  signIn: { ask: "Schon gekauft?", link: "Anmelden" },
  buy: {
    button: "Für 9,99\u00a0$ holen",
    promise: ["Einmal zahlen.", "Kein Abo.", "7\u00a0Tage Geld\u00a0zurück."],
    price: "9,99\u00a0$",
    once: "Einmal, und er gehört dir.",
  },
  hero: {
    title: "Der Planer für alle,",
    accent: "die nie dranbleiben.",
    text: "Eine gemütliche App für deine Tage, dein Geld und deine Stimmung. Lass ruhig mal einen Tag aus, hier verwelkt nichts.",
    tryIt: "Selbst ausprobieren",
    picture: "Die Seite Heute in Chill Planner: ein Gruß über einem See, an dem Gewohnheiten als Blumen wachsen, und die drei Aufgaben des Tages",
  },

  places: {
    today: "Heute",
    text: "Such dir einen Ort aus. Dein ganzer Planer zieht mit um.",
    all: "16 Orte, alle dabei.",
    label: "Orte",
    next: "Zum nächsten Ort",
    names: {
      light: ["Hell", "am See."],
      ann: ["Ann", "im Schloss über den Wolken."],
      blossom: ["Kirschblüte", "unter blühenden Kirschbäumen."],
      halloween: ["Halloween", "im Spukhaus."],
      mint: ["Minze", "auf dem Meeresgrund."],
      christmas: ["Weihnachten", "im verschneiten Dorf."],
      lavender: ["Lavendel", "im Lavendelfeld."],
      neon: ["Neon", "in der Neonstadt."],
      forest: ["Wald", "tief im Wald."],
      midnight: ["Mitternacht", "über den Wolken."],
      paper: ["Papier", "mitten im Skizzenbuch."],
      nordic: ["Nordisch", "im Hafen des Nordens."],
      espresso: ["Espresso", "im Café an der Ecke."],
      olive: ["Olive", "an einem warmen Meer."],
      oled: ["OLED", "draußen im All."],
      dark: ["Dunkel", "nachts am See."],
    },
  },

  grow: {
    title: "Kleine Dinge, fast jeden Tag.",
    text: "Hak etwas ab und sieh zu, wie es wächst. Ein paar Tage verpasst? Es blüht trotzdem.",
  },
  midway: "Schon ein bisschen leichter? Genau darum geht’s.",

  weather: {
    title: "Draußen Regen? Hier drin auch.",
    text: "Dein Planer kann das echte Wetter zeigen, da, wo du gerade bist.",
    label: "Wetter",
    skies: { clear: "Sonne", cloudy: "Wolken", rain: "Regen", snow: "Schnee", thunder: "Gewitter" },
  },

  mood: {
    title: "Und, wie war dein Tag?",
    text: "Einmal tippen reicht.",
  },

  money: {
    title: "Kann ich mir das leisten?",
    text: "Schreib kurz auf, was du ausgibst. Der Planer rechnet.",
    label: "Probier mal",
    spends: [
      ["Konzertkarte", 43, "fun"],
      ["Zimmerpflanze", 26, "home"],
      ["Friseur", 31, "care"],
      ["Brettspiel", 19, "fun"],
    ],
  },

  board: { title: "Häng auf, wovon du träumst.", text: "Schieb ruhig alles hin und her." },

  care: { title: "Ausruhen steht auch auf der Liste." },

  calendar: {
    title: "In der Woche ist auch Platz für dich.",
    text: "Die Arbeit steht schon drin. Kalender, Aufgaben und Gewohnheiten sind an einem Ort, da bleibt auch Platz für dich.",
    picture: "Eine Woche im Kalender: tagsüber Arbeit, drumherum Schwimmen, Töpfern, Essen bei Mama und ein Jazzabend",
  },

  capture: {
    title: "Eine Zeile, und der Kopf ist frei.",
    text: "Schreib drauflos. Es sortiert sich von selbst.",
    label: "Kurz notiert",
    sample: "Farbe für die Tür 24\u00a0$, jeden Abend Farne gießen, Filmabend Samstag 20 Uhr, Klingel reparieren",
    private: "Was du hier schreibst, wird nirgends gespeichert.",
  },

  also: {
    title: "Auch mit drin",
    notes: [
      ["Abendessen, das immer klappt", "Ofentomaten, weiße Bohnen, viel Olivenöl. Brot. Die Zitrone nicht vergessen."],
      ["Was Mama sagt", "Neu anfangen geht auch nachmittags um vier. Dem Tag ist das egal."],
      ["Lieder zum Üben", "Blackbird, Der Mond ist aufgegangen, das, was Theo immer summt"],
    ],
  },

  price: {
    title: "Ein kleiner Preis, dann ist Ruhe.",
    compared: "Für all das einzelne Apps? Zusammen können sie über 100\u00a0$ im Jahr kosten.",
    included: [
      ["calendar", "Kalender, Aufgaben, Gewohnheiten, Ziele"],
      ["library", "Geld und Bücher"],
      ["journal", "Tagebuch, Stimmung, Notizen, Pinnwand"],
      ["devices", "Handy und Laptop. Updates inklusive."],
    ],
    picture: "Die Geldseite auf einem Handy",
    levels: {
      title: "Zwei Größen, ein Planer",
      text: "Für 9,99\u00a0$ bekommst du den ganzen Planer. Der große ist für alle, deren Pläne schon in anderen Apps stecken.",
      chill: ["Chill Planner", "9,99\u00a0$ einmalig"],
      full: ["Vollversion", "29\u00a0$ im Jahr oder für immer ab 49\u00a0$"],
      rows: [
        ["Heute, Gewohnheiten, Kalender, Aufgaben, Erinnerungen", true, true],
        ["Geld, Tagebuch, Bücher, Ziele, Notizen, Pinnwand", true, true],
        ["Alle 16 Orte", true, true],
        ["Handy und Laptop, immer gleich", true, true],
        ["Platz für Fotos und Dateien", "1\u00a0GB", "10\u00a0GB"],
        ["Dein Kalender von Google, Outlook oder iCloud mit drin", false, true],
        ["Dein eigener KI-Assistent kann darin arbeiten", false, true],
        ["Import aus TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Anders überlegt? Das ganze Geld zurück", "7\u00a0Tage", "30\u00a0Tage"],
      ],
      yes: "Ja",
      no: "Nein",
      later: "Fang klein an. Willst du irgendwann den großen, zahlst du nur den Unterschied, und auch den bekommst du 30\u00a0Tage lang zurück.",
    },
  },

  sheet: {
    title: "Deine ruhige kleine Ecke.",
    close: "Schließen",
    reasons: ["Tage, Geld und Stimmung an einem Ort", "Auf Handy und Laptop, immer auf demselben Stand", "Einmal zahlen, alle Updates dabei"],
    tax: "Inkl.\u00a0MwSt.",
    provider: "Verkauft\u00a0von\u00a0{seller}.",
    toForm: "Weiter zur sicheren Zahlung",
    loading: "Das Zahlungsformular kommt gleich",
    owned: { title: "Du hast ihn schon.", text: "Dein Planer wartet auf dich.", button: "Planer öffnen" },
    declined: "Das hat nicht geklappt, und es wurde nichts abgebucht. Versuch es noch einmal oder wähl eine andere Zahlungsart.",
    failed: { title: "Die Kasse ist gerade nicht erreichbar.", text: "Du hast nichts bezahlt. Versuch es gleich noch einmal oder schreib uns.", button: "Noch einmal versuchen" },
  },

  questions: {
    title: "Bevor du fragst",
    items: [
      ["Wie komme ich nach dem Bezahlen rein?", "Dein Planer geht sofort auf. Auf anderen Geräten meldest du dich mit deiner E-Mail und einem sechsstelligen Code an."],
      ["Muss ich etwas installieren?", "Nein. Er läuft im Browser auf Handy und Laptop und ist überall auf demselben Stand."],
      ["Bleibt mein Tagebuch privat?", "Es liegt auf unserem Server, damit du es auf all deinen Geräten hast. Wir lesen es nicht, verkaufen es nicht und zeigen es niemandem."],
      ["Bekomme ich mein Geld zurück?", "Ja, den vollen Preis. Schreib uns innerhalb von 7\u00a0Tagen nach dem Kauf eine Mail."],
      ["Liest eine KI mit?", "Nein. Nichts, was du schreibst, geht von selbst an einen KI-Dienst. In der Vollversion kannst du deinen eigenen Assistenten verbinden, wenn du möchtest."],
    ],
  },
  final: "An Tag eins reicht ein Glas Wasser.",
  footer: { label: "Hilfe und Rechtliches", privacy: "Datenschutz", terms: "AGB", refunds: "Erstattung", english: "Hilfe und Rechtliches gibt es bisher nur auf Englisch." },
};
