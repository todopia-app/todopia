import type { Words } from "./shape";

export const ro: Words = {
  language: "Română",
  meta: {
    title: "Chill Planner, un planner pentru cine nu se ține de plannere",
    description: "O aplicație tihnită pentru zilele, banii și starea ta. Dacă sari o zi, nimic nu se ofilește.",
  },
  nav: { label: "Meniul principal", features: "Ce găsești", price: "Preț", questions: "Întrebări", language: "Limbă" },
  signIn: { ask: "Îl ai deja?", link: "Intră în cont" },
  buy: {
    button: "Ia-l cu 9,99\u00a0$",
    promise: ["O singură plată.", "Fără abonament.", "Ai 7\u00a0zile să-ți ceri banii înapoi."],
    price: "9,99\u00a0$",
    once: "Plătești o dată și e al tău.",
  },
  hero: {
    title: "Un planner pentru cine",
    accent: "nu se ține de plannere.",
    text: "O aplicație tihnită pentru zilele, banii și starea ta. Dacă sari o zi, nimic nu se ofilește.",
    tryIt: "Încearcă-l",
    picture: "Pagina Azi din Chill Planner: un salut deasupra unui lac unde obiceiurile cresc ca florile și cele trei treburi ale zilei",
  },

  places: {
    today: "Azi,",
    text: "Alege un loc. Tot plannerul se mută acolo.",
    all: "16 locuri, toate incluse.",
    label: "Locuri",
    next: "Mergi la locul următor",
    names: {
      light: ["Luminos", "pe malul lacului."],
      ann: ["Ann", "la castelul din nori."],
      blossom: ["Sakura", "sub cireșii în floare."],
      halloween: ["Halloween", "la conacul bântuit."],
      mint: ["Mentă", "pe fundul mării."],
      christmas: ["Crăciun", "într-un sat înzăpezit."],
      lavender: ["Lavandă", "în lanul de lavandă."],
      neon: ["Neon", "în orașul cu neoane."],
      forest: ["Pădure", "în inima pădurii."],
      midnight: ["Miezul nopții", "deasupra norilor."],
      paper: ["Hârtie", "într-un caiet de schițe."],
      nordic: ["Nordic", "într-un port din nord."],
      espresso: ["Espresso", "la cafeneaua din colț."],
      olive: ["Măslin", "la o mare caldă."],
      oled: ["OLED", "în spațiu."],
      dark: ["Întunecat", "la lac, noaptea."],
    },
  },

  grow: {
    title: "Lucruri mici, aproape zilnic.",
    text: "Bifează ceva și privește cum crește. Sari câteva zile și tot înflorește.",
  },
  midway: "Parcă ți-e puțin mai ușor? Asta e toată ideea.",

  weather: {
    title: "Plouă afară? Plouă și aici.",
    text: "Plannerul poate urma vremea adevărată de acolo de unde ești.",
    label: "Vreme",
    skies: { clear: "Soare", cloudy: "Nori", rain: "Ploaie", snow: "Zăpadă", thunder: "Furtună" },
  },

  mood: {
    title: "Și cum a fost azi?",
    text: "O atingere e de ajuns.",
  },

  money: {
    title: "Îmi permit asta?",
    text: "Notează ce cheltuiești. Socotelile le face plannerul.",
    label: "Încearcă",
    spends: [
      ["Bilet la concert", 43, "fun"],
      ["Plantă de casă", 26, "home"],
      ["Tuns", 31, "care"],
      ["Joc de societate", 19, "fun"],
    ],
  },

  board: { title: "Prinde pe perete ce visezi.", text: "Hai, mută pozele." },

  care: { title: "Și odihna e pe listă." },

  calendar: {
    title: "Fă-ți și ție loc în săptămână.",
    text: "Munca e deja acolo. Calendarul, treburile și obiceiurile stau într-un singur loc, așa că e loc și pentru tine.",
    picture: "O săptămână în calendar: ziua la muncă, iar în jur înot, ceramică, cină la mama și o seară de jazz",
  },

  capture: {
    title: "Un rând și ai mintea limpede.",
    text: "Scrie cum îți vine. Se așază singur.",
    label: "Notează din mers",
    sample: "vopsea pentru ușă 24\u00a0$, ud ferigile în fiecare seară, seară de film sâmbătă la 20, repar soneria",
    private: "Ce scrii aici rămâne pe pagina asta.",
  },

  also: {
    title: "Mai găsești aici",
    notes: [
      ["Cina care iese mereu", "Roșii coapte, fasole albă, mult ulei de măsline. Pâine. Nu uita lămâia."],
      ["Ce zice mama", "Poți s-o iei de la capăt și la patru după-amiaza. Ziua nu se supără."],
      ["Cântece de învățat", "Blackbird, Dust in the Wind, cel pe care îl fredonează Teo"],
    ],
  },

  price: {
    title: "Un preț mic, o singură dată.",
    compared: "Aplicații separate pentru toate astea pot costa peste 100\u00a0$ pe an.",
    included: [
      ["calendar", "Calendar, treburi, obiceiuri, obiective"],
      ["library", "Bani și cărți"],
      ["journal", "Jurnal, stare, notițe, panou"],
      ["devices", "Telefon și laptop. Cu tot cu actualizări."],
    ],
    picture: "Pagina de bani pe un telefon",
    levels: {
      title: "Două mărimi, un singur planner",
      text: "Cu 9,99\u00a0$ ai tot plannerul. Cel mare e pentru cine își ține deja planurile în alte aplicații.",
      chill: ["Chill Planner", "9,99\u00a0$, o singură dată"],
      full: ["Versiunea completă", "29\u00a0$ pe an sau pe viață de la 49\u00a0$"],
      rows: [
        ["Azi, obiceiuri, calendar, treburi, mementouri", true, true],
        ["Bani, jurnal, cărți, obiective, notițe, panou", true, true],
        ["Toate cele 16 locuri", true, true],
        ["Telefon și laptop, mereu la fel", true, true],
        ["Loc pentru poze și fișiere", "1\u00a0GB", "10\u00a0GB"],
        ["Calendarul tău Google, Outlook sau iCloud înăuntru", false, true],
        ["Poate lucra în el propriul tău asistent AI", false, true],
        ["Import din TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Te răzgândești și primești toți banii", "7\u00a0zile", "30\u00a0de zile"],
      ],
      yes: "Da",
      no: "Nu",
      later: "Începe cu cel mic. Dacă îl vrei vreodată pe cel mare, plătești doar diferența, și pe ea o poți cere înapoi timp de 30\u00a0de zile.",
    },
  },

  sheet: {
    title: "Colțul tău de liniște.",
    close: "Închide",
    reasons: ["Zilele, banii și starea ta, la un loc", "Pe telefon și pe laptop, mereu la zi", "O singură plată, cu toate actualizările"],
    tax: "TVA inclus.",
    provider: "Vândut de {seller}.",
    toForm: "Mergi la plata securizată",
    loading: "Pregătim formularul de plată",
    owned: { title: "Îl ai deja.", text: "Plannerul tău te așteaptă.", button: "Deschide plannerul" },
    declined: "Plata nu a mers și nu s-a luat niciun ban. Mai încearcă sau alege alt mod de plată.",
    failed: { title: "Nu am ajuns la pagina de plată.", text: "Nu ai plătit nimic. Mai încearcă peste o clipă sau scrie-ne.", button: "Mai încearcă" },
  },

  questions: {
    title: "Înainte să întrebi",
    items: [
      ["Cum intru după ce plătesc?", "Se deschide imediat. Pe orice alt dispozitiv intri cu e-mailul tău și un cod din șase cifre."],
      ["Trebuie să-l instalez?", "Nu. Se deschide în browser, pe telefon și pe laptop, și e la zi peste tot."],
      ["Jurnalul meu e privat?", "E păstrat pe serverul nostru, ca să-l ai pe toate dispozitivele tale. Nu îl citim, nu îl vindem și nu îl arătăm nimănui."],
      ["Pot să-mi iau banii înapoi?", "Da, pe toți. Scrie-ne un e-mail în primele 7\u00a0zile de la cumpărare."],
      ["Citește vreun AI ce scriu?", "Nu. Nimic din ce scrii nu ajunge de la sine la un serviciu de AI. În versiunea completă îți poți conecta propriul asistent, dacă vrei."],
    ],
  },
  final: "În prima zi ajunge un pahar cu apă.",
  footer: { label: "Ajutor și informații legale", privacy: "Confidențialitate", terms: "Termeni", refunds: "Rambursări", english: "Ajutorul și informațiile legale sunt deocamdată în engleză." },
};
