import type { Words } from "./shape";

export const it: Words = {
  language: "Italiano",
  meta: {
    title: "Chill Planner, per chi ha mollato tutti i planner",
    description: "Un’app tranquilla per le tue giornate, i soldi e l’umore. Salti un giorno? Non appassisce niente.",
  },
  nav: { label: "Principale", features: "Cosa fa", price: "Prezzo", questions: "Domande", language: "Lingua" },
  signIn: { ask: "L’hai già comprato?", link: "Accedi" },
  buy: {
    button: "Lo prendo a 9,99\u00a0$",
    promise: ["Un solo pagamento.", "Niente abbonamento.", "7\u00a0giorni per chiedere il rimborso."],
    price: "9,99\u00a0$",
    once: "Un pagamento. Tuo per sempre.",
  },
  hero: {
    title: "Il planner per chi",
    accent: "li ha mollati tutti.",
    text: "Un’app tranquilla per le tue giornate, i soldi e l’umore. Salti un giorno? Non appassisce niente.",
    tryIt: "Prova qui",
    picture: "La pagina Oggi di Chill Planner: un saluto sopra un lago dove le abitudini crescono come fiori, e le tre attività del giorno",
  },

  places: {
    today: "Oggi,",
    text: "Scegli un posto. Tutto il planner si trasferisce lì.",
    all: "16 posti, tutti inclusi.",
    label: "Posti",
    next: "Vai al posto successivo",
    names: {
      light: ["Chiaro", "in riva al lago."],
      ann: ["Ann", "in un castello tra le nuvole."],
      blossom: ["Sakura", "sotto i ciliegi in fiore."],
      halloween: ["Halloween", "in una villa stregata."],
      mint: ["Menta", "in fondo al mare."],
      christmas: ["Natale", "in un paese innevato."],
      lavender: ["Lavanda", "in un campo di lavanda."],
      neon: ["Neon", "in una città al neon."],
      forest: ["Foresta", "nel cuore del bosco."],
      midnight: ["Mezzanotte", "sopra le nuvole."],
      paper: ["Carta", "dentro un album da disegno."],
      nordic: ["Nordico", "in un porto del Nord."],
      espresso: ["Espresso", "nel bar all’angolo."],
      olive: ["Oliva", "davanti a un mare caldo."],
      oled: ["OLED", "in mezzo allo spazio."],
      dark: ["Scuro", "in riva al lago, di notte."],
    },
  },

  grow: {
    title: "Quasi ogni giorno basta.",
    text: "Spunta qualcosa e guardalo crescere. Salti qualche giorno? Fiorisce lo stesso.",
  },
  midway: "Respiri già meglio? L’idea è questa.",

  weather: {
    title: "Fuori piove? Anche qui.",
    text: "Il tuo planner può seguire il tempo vero, lì dove sei.",
    label: "Meteo",
    skies: { clear: "Sole", cloudy: "Nuvole", rain: "Pioggia", snow: "Neve", thunder: "Temporale" },
  },

  mood: {
    title: "Allora, com’è andata oggi?",
    text: "Basta un tocco.",
  },

  money: {
    title: "Me lo posso permettere?",
    text: "Segna quello che spendi. I conti li fa il planner.",
    label: "Prova",
    spends: [
      ["Biglietto concerto", 43, "fun"],
      ["Pianta", 26, "home"],
      ["Parrucchiere", 31, "care"],
      ["Gioco da tavolo", 19, "fun"],
    ],
  },

  board: { title: "Appendi quello che sogni.", text: "Sposta tutto come ti pare." },

  care: { title: "Anche riposare conta." },

  calendar: {
    title: "Ritagliati un’ora tutta tua.",
    text: "Il lavoro c’è già. Calendario, attività e abitudini stanno in un posto solo, così resta spazio anche per te.",
    picture: "Una settimana nel calendario: di giorno il lavoro e, intorno, nuoto, ceramica, cena da mamma e una serata jazz",
  },

  capture: {
    title: "Svuota la testa in una riga.",
    text: "Scrivi come viene. Ci pensa lui a ordinare.",
    label: "Scrivilo al volo",
    sample: "vernice per la porta 24\u00a0$, annaffiare le felci ogni sera, serata film sabato alle 20, aggiustare il campanello",
    private: "Quello che scrivi qui resta su questa pagina.",
  },

  also: {
    title: "C’è anche questo",
    notes: [
      ["La cena che riesce sempre", "Pomodori al forno, cannellini, tanto olio buono. Pane. Non dimenticare il limone."],
      ["Cose che dice mamma", "Si può ricominciare anche alle quattro del pomeriggio. Il giorno non si offende."],
      ["Canzoni da imparare", "Blackbird, La cura, quella che canticchia Teo"],
    ],
  },

  price: {
    title: "Un prezzo piccolo. E basta.",
    compared: "Sommate, le app per tutto questo possono costare oltre 100\u00a0$ all’anno.",
    included: [
      ["calendar", "Calendario, attività, abitudini, obiettivi"],
      ["library", "Soldi e libri"],
      ["journal", "Diario, umore, note, bacheca"],
      ["devices", "Telefono e computer. Aggiornamenti inclusi."],
    ],
    picture: "La pagina dei soldi su un telefono",
    levels: {
      title: "Due misure, un planner",
      text: "Con 9,99\u00a0$ hai il planner intero. Quello grande è per chi ha già i suoi piani in altre app.",
      chill: ["Chill Planner", "9,99\u00a0$, una volta"],
      full: ["Versione completa", "29\u00a0$ all’anno, o per sempre da 49\u00a0$"],
      rows: [
        ["Oggi, abitudini, calendario, attività, promemoria", true, true],
        ["Soldi, diario, libri, obiettivi, note, bacheca", true, true],
        ["Tutti i 16 posti", true, true],
        ["Telefono e computer, sincronizzati", true, true],
        ["Spazio per foto e file", "1\u00a0GB", "10\u00a0GB"],
        ["Il tuo calendario Google, Outlook o iCloud dentro", false, true],
        ["Ci può lavorare il tuo assistente IA", false, true],
        ["Importa da TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Cambi idea e riavrai tutto", "7\u00a0giorni", "30\u00a0giorni"],
      ],
      yes: "Sì",
      no: "No",
      later: "Comincia dal piccolo. Se un giorno vuoi il grande, paghi solo la differenza, e anche quella torna indietro entro 30\u00a0giorni.",
    },
  },

  sheet: {
    title: "Il tuo angolo di calma.",
    close: "Chiudi",
    reasons: ["Giorni, soldi e umore, tutto qui", "Sul telefono e sul computer, sempre allineato", "Un pagamento, aggiornamenti inclusi"],
    tax: "IVA inclusa.",
    provider: "Venduto da {seller}.",
    toForm: "Vai al pagamento sicuro",
    loading: "Prepariamo il modulo di pagamento",
    owned: { title: "Ce l’hai già.", text: "Il tuo planner ti aspetta.", button: "Apri il mio planner" },
    declined: "Il pagamento non è riuscito e non è stato addebitato niente. Riprova o scegli un altro modo.",
    failed: { title: "Non riusciamo ad aprire il pagamento.", text: "Non hai pagato niente. Riprova tra un attimo o scrivici.", button: "Riprova" },
  },

  questions: {
    title: "Prima che tu lo chieda",
    items: [
      ["Come entro dopo aver pagato?", "Si apre subito. Sugli altri dispositivi accedi con la tua email e un codice di sei cifre."],
      ["Devo installarlo?", "No. Si apre nel browser del telefono e del computer e resta sincronizzato."],
      ["Il mio diario è privato?", "Non lo leggiamo, non lo vendiamo e non lo mostriamo a nessuno. È salvato sul nostro server, così lo ritrovi su tutti i tuoi dispositivi."],
      ["Posso riavere i soldi?", "Sì, tutti. Scrivici entro 7\u00a0giorni dall’acquisto."],
      ["Un’IA legge quello che scrivo?", "No. Niente di quello che scrivi va da solo a un servizio di IA. Nella versione completa puoi collegare un tuo assistente, se ti va."],
    ],
  },
  final: "Per cominciare basta un bicchiere d’acqua.",
  footer: { label: "Aiuto e note legali", privacy: "Privacy", terms: "Termini", refunds: "Rimborsi", english: "L’aiuto e le note legali per ora sono in inglese." },
};
