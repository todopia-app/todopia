import type { Words } from "./shape";

export const lv: Words = {
  language: "Latviešu",
  meta: {
    title: "Chill Planner, plānotājs tiem, kuri plānotājus pamet",
    description: "Tavas dienas, nauda un noskaņojums vienā mājīgā lietotnē. Izlaidīsi dienu, un nekas nenovītīs.",
  },
  nav: { label: "Galvenā izvēlne", features: "Kas iekšā", price: "Cena", questions: "Jautājumi", language: "Valoda" },
  signIn: { ask: "Tev jau ir?", link: "Ieiet" },
  buy: {
    button: "Ņemu par 9,99\u00a0$",
    promise: ["Samaksā vienreiz.", "Bez abonementa.", "Neder? Uzraksti 7\u00a0dienu laikā pēc pirkuma, un atdosim visu naudu."],
    price: "9,99\u00a0$",
    once: "Samaksā vienreiz, un tas ir tavs.",
  },
  hero: {
    title: "Plānotājs tiem,",
    accent: "kuri plānotājus pamet.",
    text: "Tavas dienas, nauda un noskaņojums vienā mājīgā lietotnē. Izlaidīsi dienu, un nekas nenovītīs.",
    tryIt: "Izmēģināt",
    picture: "Chill Planner lapa Šodien: sveiciens virs ezera, kur ieradumi aug kā puķes, un trīs dienas uzdevumi",
  },

  places: {
    today: "Šodien",
    text: "Izvēlies vietu. Viss plānotājs pārcelsies uz turieni.",
    all: "16 vietas, visas iekļautas cenā.",
    label: "Vietas",
    next: "Uz nākamo vietu",
    names: {
      light: ["Gaišs", "pie ezera."],
      ann: ["Ann", "pilī starp mākoņiem."],
      blossom: ["Sakura", "zem ziedošiem ķiršiem."],
      halloween: ["Helovīns", "spoku namā."],
      mint: ["Piparmētra", "jūras dibenā."],
      christmas: ["Ziemassvētki", "apsnigušā ciemā."],
      lavender: ["Lavanda", "lavandu laukā."],
      neon: ["Neons", "neona pilsētā."],
      forest: ["Mežs", "dziļi mežā."],
      midnight: ["Pusnakts", "virs mākoņiem."],
      paper: ["Papīrs", "skiču burtnīcā."],
      nordic: ["Ziemeļi", "ziemeļu ostā."],
      espresso: ["Espresso", "kafejnīcā uz stūra."],
      olive: ["Olīva", "pie siltas jūras."],
      oled: ["OLED", "atklātā kosmosā."],
      dark: ["Tumšs", "naktī pie ezera."],
    },
  },

  grow: {
    title: "Pa druskai, gandrīz katru dienu.",
    text: "Atzīmē kaut ko un skaties, kā tas aug. Izlaidīsi dažas dienas, un tas tik un tā ziedēs.",
  },
  midway: "Jūti, kā mazliet atlaida? Tāds ir viss plānotājs.",

  weather: {
    title: "Ārā līst? Arī te līst.",
    text: "Plānotājs var rādīt īsto laiku tur, kur esi.",
    label: "Laikapstākļi",
    skies: { clear: "Saule", cloudy: "Mākoņi", rain: "Lietus", snow: "Sniegs", thunder: "Negaiss" },
  },

  mood: {
    title: "Nu, kā šodien jūties?",
    text: "Pietiek ar vienu pieskārienu.",
  },

  money: {
    title: "Vai varu to atļauties?",
    text: "Pieraksti, cik iztērē. Plānotājs saskaitīs.",
    label: "Pamēģini",
    spends: [
      ["Koncerta biļete", 43, "fun"],
      ["Puķe mājām", 26, "home"],
      ["Frizieris", 31, "care"],
      ["Galda spēle", 19, "fun"],
    ],
  },

  board: { title: "Piespraud to, par ko sapņo.", text: "Droši pārbīdi." },

  care: { title: "Ieplāno arī atpūtu." },

  calendar: {
    title: "Atrodi laiku arī sev.",
    text: "Darbs tur jau ir. Kalendārs, uzdevumi un ieradumi ir vienuviet, tāpēc vieta paliek arī tev.",
    picture: "Nedēļa kalendārā: dienā darbs, bet ap to peldēšana, keramika, vakariņas pie mammas un džeza vakars",
  },

  capture: {
    title: "Viena rindiņa, un galva ir brīva.",
    text: "Raksti, kā pagadās. Viss pats nostāsies savās vietās.",
    label: "Ātri pieraksti",
    sample: "krāsa durvīm 24\u00a0$, apliet papardes katru vakaru, filma sestdien plkst. 20:00, salabot zvanu",
    private: "To, ko te uzrakstīsi, mēs nekur nesūtām.",
  },

  also: {
    title: "Kas vēl iekšā",
    notes: [
      ["Vakariņas, kas vienmēr izdodas", "Cepti tomāti, baltās pupiņas, daudz olīveļļas. Maize. Un neaizmirst citronu."],
      ["Mamma saka", "No jauna var sākt arī četros pēcpusdienā. Diena neapvainosies."],
      ["Iemācīties uz ģitāras", "Blackbird, Zilais lakatiņš, tā, ko dungo Teo"],
    ],
  },

  price: {
    title: "Samaksā vienreiz, un viss.",
    compared: "Atsevišķas lietotnes tam visam kopā var maksāt vairāk nekā 100\u00a0$ gadā.",
    included: [
      ["calendar", "Kalendārs, uzdevumi, ieradumi, mērķi"],
      ["library", "Nauda un grāmatas"],
      ["journal", "Dienasgrāmata, noskaņojums, piezīmes, sapņu dēlis"],
      ["devices", "Telefons un dators. Atjauninājumi iekļauti cenā."],
    ],
    picture: "Naudas lapa telefonā",
    levels: {
      title: "Divi izmēri, viens plānotājs",
      text: "Par 9,99\u00a0$ tev ir viss plānotājs. Lielākais ir tiem, kuru plāni jau ir citās lietotnēs.",
      chill: ["Chill Planner", "9,99\u00a0$ vienreiz"],
      full: ["Pilnā versija", "29\u00a0$ gadā vai uz visiem laikiem no 49\u00a0$"],
      rows: [
        ["Šodien, ieradumi, kalendārs, uzdevumi, atgādinājumi", true, true],
        ["Nauda, dienasgrāmata, grāmatas, mērķi, piezīmes, sapņu dēlis", true, true],
        ["Visas 16 vietas", true, true],
        ["Telefons un dators, visur vienādi", true, true],
        ["Vieta foto un failiem", "1\u00a0GB", "10\u00a0GB"],
        ["Tavs Google, Outlook vai iCloud kalendārs iekšā", false, true],
        ["Tajā var strādāt tavs AI palīgs", false, true],
        ["Imports no TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Pārdomā un saņem visu atpakaļ", "7\u00a0dienas", "30\u00a0dienas"],
      ],
      yes: "Jā",
      no: "Nē",
      later: "Sāc ar mazāko. Ja kādreiz gribēsi lielāko, piemaksāsi tikai starpību, un arī to 30 dienu laikā var atgūt.",
    },
  },

  sheet: {
    title: "Tavs mierīgais stūrītis.",
    close: "Aizvērt",
    reasons: ["Dienas, nauda un noskaņojums kopā", "Telefonā un datorā, visur vienādi", "Samaksā vienreiz, atjauninājumi iekļauti"],
    tax: "PVN iekļauts.",
    provider: "Pārdevējs: {seller}.",
    toForm: "Uz drošu maksājumu",
    loading: "Sagatavojam maksājuma veidlapu",
    owned: { title: "Tev plānotājs jau ir.", text: "Tas tevi gaida.", button: "Atvērt manu plānotāju" },
    declined: "Maksājums neizdevās, un nauda nav noņemta. Pamēģini vēlreiz vai izvēlies citu veidu.",
    failed: { title: "Neizdevās atvērt maksājuma veidlapu.", text: "Nauda nav noņemta. Pamēģini vēlreiz pēc brīža vai uzraksti mums.", button: "Mēģināt vēlreiz" },
  },

  questions: {
    title: "Ja vēl kas nav skaidrs",
    items: [
      ["Kā tikt iekšā, kad samaksāts?", "Plānotājs atveras uzreiz. Citā ierīcē ieiesi ar e-pastu un sešu ciparu kodu."],
      ["Vai kaut kas jāinstalē?", "Nē. Tas atveras telefona un datora pārlūkā un visur ir vienāds."],
      ["Vai mana dienasgrāmata ir privāta?", "Tā glabājas mūsu serverī, lai būtu visās tavās ierīcēs. Mēs to nelasām, nepārdodam un nevienam nerādām."],
      ["Vai varu dabūt naudu atpakaļ?", "Jā, visu. Tikai uzraksti mums 7\u00a0dienu laikā pēc pirkuma."],
      ["Vai manu dienasgrāmatu lasa mākslīgais intelekts?", "Nē. Nekas no tā, ko raksti, pats no sevis nenonāk pie mākslīgā intelekta. Pilnajā versijā vari pieslēgt savu palīgu, ja gribi."],
    ],
  },
  final: "Pirmajai dienai pietiek ar glāzi ūdens.",
  footer: { label: "Palīdzība un dokumenti", privacy: "Privātums", terms: "Noteikumi", refunds: "Naudas atmaksa", english: "Palīdzība un dokumenti pagaidām ir angļu valodā." },
};
