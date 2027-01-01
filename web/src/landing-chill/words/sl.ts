import type { Words } from "./shape";

export const sl: Words = {
  language: "Slovenščina",
  meta: {
    title: "Chill Planner, planer za vse, ki nad planerji obupajo",
    description: "Tvoji dnevi, denar in počutje v\u00a0eni prijetni aplikaciji. Izpustiš dan in nič ne ovene.",
  },
  nav: { label: "Glavni meni", features: "Kaj je notri", price: "Cena", questions: "Vprašanja", language: "Jezik" },
  signIn: { ask: "Ga že imaš?", link: "Prijavi se" },
  buy: {
    button: "Vzamem ga za 9,99\u00a0$",
    promise: ["Plačaš enkrat.", "Brez naročnine.", "Ni\u00a0zate? Piši v\u00a07\u00a0dneh in vrnemo ves denar."],
    price: "9,99\u00a0$",
    once: "Plačaš enkrat. Tvoj je za vedno.",
  },
  hero: {
    title: "Planer za vse,",
    accent: "ki nad planerji obupajo.",
    text: "Tvoji dnevi, denar in počutje v\u00a0eni prijetni aplikaciji. Izpustiš dan in nič ne ovene.",
    tryIt: "Preizkusi",
    picture: "Stran Danes v Chill Plannerju: pozdrav nad jezerom, kjer navade rastejo kot rože, in tri naloge za danes",
  },

  places: {
    today: "Danes",
    text: "Izberi kraj. Ves planer se preseli tja.",
    all: "16 krajev, vsi so v ceni.",
    label: "Kraji",
    next: "Na naslednji kraj",
    names: {
      light: ["Svetla", "ob jezeru."],
      ann: ["Ann", "v gradu med oblaki."],
      blossom: ["Sakura", "pod cvetočimi češnjami."],
      halloween: ["Noč čarovnic", "v hiši duhov."],
      mint: ["Meta", "na dnu morja."],
      christmas: ["Božič", "v zasneženi vasi."],
      lavender: ["Sivka", "na polju sivke."],
      neon: ["Neon", "v neonskem mestu."],
      forest: ["Gozd", "globoko v gozdu."],
      midnight: ["Polnoč", "nad oblaki."],
      paper: ["Papir", "v skicirki."],
      nordic: ["Nordijska", "v pristanišču na severu."],
      espresso: ["Espresso", "v kavarni na vogalu."],
      olive: ["Oliva", "ob toplem morju."],
      oled: ["OLED", "v vesolju."],
      dark: ["Temna", "ponoči ob jezeru."],
    },
  },

  grow: {
    title: "Skoraj vsak dan ena malenkost.",
    text: "Odkljukaj nekaj in glej, kako raste. Izpustiš nekaj dni, pa vseeno zacveti.",
  },
  midway: "Ti je malo odleglo? Tak je ves planer.",

  weather: {
    title: "Zunaj dežuje? Tudi tukaj.",
    text: "Planer lahko sledi pravemu vremenu tam, kjer si.",
    label: "Vreme",
    skies: { clear: "Sonce", cloudy: "Oblaki", rain: "Dež", snow: "Sneg", thunder: "Nevihta" },
  },

  mood: {
    title: "No, kako si danes?",
    text: "En dotik je dovolj.",
  },

  money: {
    title: "Si to lahko privoščim?",
    text: "Zapisuj, kaj porabiš. Planer računa namesto tebe.",
    label: "Poskusi",
    spends: [
      ["Karta za koncert", 43, "fun"],
      ["Roža za dnevno", 26, "home"],
      ["Frizer", 31, "care"],
      ["Namizna igra", 19, "fun"],
    ],
  },

  board: { title: "Pripni si tisto, o\u00a0čemer sanjaš.", text: "Kar premikaj." },

  care: { title: "Tudi počitek je na seznamu." },

  calendar: {
    title: "Najdi čas tudi zase.",
    text: "Služba je že tam. Koledar, naloge in navade so na enem mestu, zato ostane prostor tudi zate.",
    picture: "Teden v koledarju: podnevi služba, okoli nje pa plavanje, lončarstvo, večerja pri mami in jazz večer",
  },

  capture: {
    title: "Ena vrstica in glava je lažja.",
    text: "Piši, kakor ti pride. Razvrsti se samo.",
    label: "Hitro zapiši",
    sample: "barva za vrata 24\u00a0$, zaliti praproti vsak večer, film v soboto ob 20:00, popraviti zvonec",
    private: "Kar napišeš tukaj, ostane tukaj. Ničesar ne pošljemo naprej.",
  },

  also: {
    title: "Notri je še marsikaj",
    notes: [
      ["Večerja, ki vedno uspe", "Pečeni paradižniki, beli fižol, veliko oljčnega olja. Kruh. Ne pozabi na limono."],
      ["Mama pravi", "Znova lahko začneš tudi ob štirih popoldne. Dan ti ne bo zameril."],
      ["Naučiti se na kitaro", "Blackbird, Dan ljubezni, tista, ki jo brunda Theo"],
    ],
  },

  price: {
    title: "Plačaš enkrat in to je vse.",
    compared: "Ločene aplikacije za vse to lahko stanejo več kot 100\u00a0$ na leto.",
    included: [
      ["calendar", "Koledar, naloge, navade, cilji"],
      ["library", "Denar in knjige"],
      ["journal", "Dnevnik, razpoloženje, zapiski, tabla\u00a0želja"],
      ["devices", "Telefon in računalnik. Posodobitve so v ceni."],
    ],
    picture: "Stran z denarjem na telefonu",
    levels: {
      title: "Dve velikosti, en planer",
      text: "Za 9,99\u00a0$ imaš cel planer. Večji je za tiste, ki imajo načrte že v drugih aplikacijah.",
      chill: ["Chill Planner", "9,99\u00a0$ enkrat"],
      full: ["Polna različica", "29\u00a0$ na leto ali za vedno od 49\u00a0$"],
      rows: [
        ["Danes, navade, koledar, naloge, opomniki", true, true],
        ["Denar, dnevnik, knjige, cilji, zapiski, tabla želja", true, true],
        ["Vseh 16 krajev", true, true],
        ["Telefon in računalnik, vedno enako", true, true],
        ["Prostor za fotografije in datoteke", "1\u00a0GB", "10\u00a0GB"],
        ["Tvoj koledar Google, Outlook ali iCloud v njem", false, true],
        ["V njem lahko dela tvoj AI-pomočnik", false, true],
        ["Uvoz iz TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Premisliš si in dobiš vse nazaj", "7\u00a0dni", "30\u00a0dni"],
      ],
      yes: "Da",
      no: "Ne",
      later: "Začni z manjšim. Če si kdaj zaželiš večjega, doplačaš samo razliko, in tudi to lahko v 30\u00a0dneh dobiš nazaj.",
    },
  },

  sheet: {
    title: "Tvoj mirni kotiček.",
    close: "Zapri",
    reasons: ["Dnevi, denar in počutje skupaj", "Na telefonu in računalniku, vedno enako", "Plačaš enkrat, posodobitve so v\u00a0ceni"],
    tax: "DDV je vključen.",
    provider: "Prodajalec: {seller}.",
    toForm: "Naprej na varno plačilo",
    loading: "Pripravljamo obrazec za plačilo",
    owned: { title: "Svoj planer že imaš.", text: "Čaka te.", button: "Odpri moj planer" },
    declined: "Plačilo ni uspelo in nič ni bilo zaračunano. Poskusi znova ali izberi drug način.",
    failed: { title: "Plačila ni mogoče odpreti.", text: "Nič ni bilo zaračunano. Poskusi znova čez trenutek ali nam piši.", button: "Poskusi znova" },
  },

  questions: {
    title: "Preden vprašaš",
    items: [
      ["Kako pridem noter po plačilu?", "Planer se odpre takoj. Na drugi napravi se prijaviš z\u00a0e-naslovom in šestmestno kodo."],
      ["Moram kaj namestiti?", "Ne. Odpre se v brskalniku na telefonu in računalniku in je povsod enak."],
      ["Je moj dnevnik zaseben?", "Shranjen je na našem strežniku, da ga imaš na vseh svojih napravah. Ne beremo ga, ne prodajamo in nikomur ne kažemo."],
      ["Lahko dobim denar nazaj?", "Da, v\u00a0celoti. Dovolj je, da nam pišeš v\u00a07\u00a0dneh po nakupu."],
      ["Bere moj dnevnik umetna inteligenca?", "Ne. Nič od tega, kar napišeš, ne gre samo od sebe k umetni inteligenci. V polni različici lahko povežeš svojega pomočnika, če želiš."],
    ],
  },
  final: "Za prvi dan je dovolj kozarec vode.",
  footer: { label: "Pomoč in dokumenti", privacy: "Zasebnost", terms: "Pogoji", refunds: "Vračilo denarja", english: "Pomoč in dokumenti so za zdaj v\u00a0angleščini." },
};
