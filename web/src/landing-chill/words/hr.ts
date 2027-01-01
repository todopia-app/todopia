import type { Words } from "./shape";

export const hr: Words = {
  language: "Hrvatski",
  meta: {
    title: "Chill Planner, planer za ljude koji odustaju od planera",
    description: "Tvoji dani, novac i\u00a0raspoloženje na jednom toplom mjestu. Preskočiš dan, ništa ne uvene.",
  },
  nav: { label: "Glavni izbornik", features: "Što je unutra", price: "Cijena", questions: "Pitanja", language: "Jezik" },
  signIn: { ask: "Već ga imaš?", link: "Prijavi se" },
  buy: {
    button: "Uzimam za 9,99\u00a0$",
    promise: ["Platiš jednom.", "Bez pretplate.", "Ne\u00a0paše\u00a0ti? Javi se u\u00a0roku od 7\u00a0dana od kupnje i\u00a0vraćamo sav novac."],
    price: "9,99\u00a0$",
    once: "Platiš jednom. Tvoj je zauvijek.",
  },
  hero: {
    title: "Planer za ljude",
    accent: "koji odustaju od planera.",
    text: "Tvoji dani, novac i\u00a0raspoloženje na jednom toplom mjestu. Preskočiš dan, ništa ne uvene.",
    tryIt: "Isprobaj",
    picture: "Stranica Danas u Chill Planneru: pozdrav nad jezerom gdje navike rastu kao cvijeće i tri zadatka za danas",
  },

  places: {
    today: "Danas",
    text: "Odaberi mjesto. Cijeli planer seli onamo.",
    all: "16 mjesta, sva su u cijeni.",
    label: "Mjesta",
    next: "Na sljedeće mjesto",
    names: {
      light: ["Svijetla", "uz jezero."],
      ann: ["Ann", "u dvorcu u oblacima."],
      blossom: ["Sakura", "pod rascvalim trešnjama."],
      halloween: ["Halloween", "u ukletoj kući."],
      mint: ["Metvica", "na dnu mora."],
      christmas: ["Božić", "u snježnom selu."],
      lavender: ["Lavanda", "u polju lavande."],
      neon: ["Neon", "u neonskom gradu."],
      forest: ["Šuma", "duboko u šumi."],
      midnight: ["Ponoć", "iznad oblaka."],
      paper: ["Papir", "u bloku za crtanje."],
      nordic: ["Nordijska", "u luci na sjeveru."],
      espresso: ["Espresso", "u kafiću na uglu."],
      olive: ["Maslina", "uz toplo more."],
      oled: ["OLED", "u svemiru."],
      dark: ["Tamna", "uz jezero noću."],
    },
  },

  grow: {
    title: "Skoro svaki dan po jedna sitnica.",
    text: "Označi nešto i gledaj kako raste. Preskočiš par dana, a svejedno procvate.",
  },
  midway: "Je li ti malo laknulo? Cijeli je planer takav.",

  weather: {
    title: "Vani pada kiša? I ovdje pada.",
    text: "Planer može pratiti pravo vrijeme ondje gdje jesi.",
    label: "Prognoza",
    skies: { clear: "Sunce", cloudy: "Oblaci", rain: "Kiša", snow: "Snijeg", thunder: "Oluja" },
  },

  mood: {
    title: "Pa, kako ti je danas?",
    text: "Jedan dodir je dovoljan.",
  },

  money: {
    title: "Mogu li si to priuštiti?",
    text: "Zapisuj što potrošiš. Planer računa umjesto tebe.",
    label: "Isprobaj",
    spends: [
      ["Karta za koncert", 43, "fun"],
      ["Biljka za stan", 26, "home"],
      ["Frizer", 31, "care"],
      ["Društvena igra", 19, "fun"],
    ],
  },

  board: { title: "Stavi na zid ono o\u00a0čemu sanjaš.", text: "Slobodno premještaj." },

  care: { title: "I\u00a0odmor je na popisu." },

  calendar: {
    title: "Nađi vremena i\u00a0za sebe.",
    text: "Posao je već tu. Kalendar, zadaci i navike na istom su mjestu, pa ostane mjesta i za tebe.",
    picture: "Tjedan u kalendaru: danju posao, a oko njega plivanje, keramika, večera kod mame i večer jazza",
  },

  capture: {
    title: "Jedan redak i\u00a0glava je lakša.",
    text: "Piši kako ti dođe. Sve se samo složi.",
    label: "Zapiši u hodu",
    sample: "boja za vrata 24\u00a0$, zaliti paprati svaku večer, film u subotu u 20:00, popraviti zvono",
    private: "Ono što ovdje napišeš nikamo ne šaljemo.",
  },

  also: {
    title: "Unutra ima još svašta",
    notes: [
      ["Večera koja uvijek uspije", "Pečene rajčice, bijeli grah, puno maslinova ulja. Kruh. I ne zaboraviti limun."],
      ["Mama kaže", "Ispočetka se može krenuti i u četiri popodne. Dan se neće uvrijediti."],
      ["Naučiti na gitari", "Blackbird, Projdi vilo, ona koju pjevuši Teo"],
    ],
  },

  price: {
    title: "Platiš jednom i\u00a0to je to.",
    compared: "Zasebne aplikacije za sve ovo mogu koštati više od 100\u00a0$ na godinu.",
    included: [
      ["calendar", "Kalendar, zadaci, navike, ciljevi"],
      ["library", "Novac i\u00a0knjige"],
      ["journal", "Dnevnik, raspoloženje, bilješke, ploča\u00a0želja"],
      ["devices", "Mobitel i laptop. Sve nadogradnje su u cijeni."],
    ],
    picture: "Stranica s novcem na mobitelu",
    levels: {
      title: "Dvije veličine, jedan planer",
      text: "Za 9,99\u00a0$ imaš cijeli planer. Veći je za one čiji su planovi već u drugim aplikacijama.",
      chill: ["Chill Planner", "9,99\u00a0$ jednom"],
      full: ["Puna verzija", "29\u00a0$ na godinu ili zauvijek od 49\u00a0$"],
      rows: [
        ["Danas, navike, kalendar, zadaci, podsjetnici", true, true],
        ["Novac, dnevnik, knjige, ciljevi, bilješke, ploča želja", true, true],
        ["Svih 16 mjesta", true, true],
        ["Mobitel i laptop, uvijek isto", true, true],
        ["Mjesto za fotke i datoteke", "1\u00a0GB", "10\u00a0GB"],
        ["Tvoj Google, Outlook ili iCloud kalendar unutra", false, true],
        ["U njemu može raditi tvoj AI asistent", false, true],
        ["Uvoz iz TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Predomisliš se i dobiješ sve natrag", "7\u00a0dana", "30\u00a0dana"],
      ],
      yes: "Da",
      no: "Ne",
      later: "Počni s manjim. Ako jednom poželiš veći, platiš samo razliku, a i nju možeš dobiti natrag u roku od 30\u00a0dana.",
    },
  },

  sheet: {
    title: "Tvoj mirni kutak.",
    close: "Zatvori",
    reasons: ["Dani, novac i\u00a0raspoloženje zajedno", "Na mobitelu i laptopu, uvijek isto", "Platiš jednom, nadogradnje uključene"],
    tax: "PDV je uključen.",
    provider: "Prodaje {seller}.",
    toForm: "Nastavi na sigurno plaćanje",
    loading: "Pripremamo obrazac za plaćanje",
    owned: { title: "Već imaš svoj planer.", text: "Čeka te.", button: "Otvori moj planer" },
    declined: "Plaćanje nije prošlo i\u00a0ništa nije naplaćeno. Probaj opet ili izaberi drugi način.",
    failed: { title: "Plaćanje se ne može otvoriti.", text: "Ništa nije naplaćeno. Probaj opet za koji trenutak ili nam piši.", button: "Probaj opet" },
  },

  questions: {
    title: "Prije nego što pitaš",
    items: [
      ["Kako ući nakon plaćanja?", "Planer se otvori odmah. Na drugom uređaju prijaviš se e-mailom i\u00a0šesteroznamenkastim kodom."],
      ["Moram li nešto instalirati?", "Ne. Otvara se u pregledniku na mobitelu i laptopu i svugdje je isti."],
      ["Je li moj dnevnik privatan?", "Spremljen je na našem serveru da ga imaš na svim svojim uređajima. Ne čitamo ga, ne prodajemo i\u00a0nikome ne pokazujemo."],
      ["Mogu li dobiti novac natrag?", "Da, sav. Dovoljno je da nam pišeš u\u00a0roku od 7\u00a0dana od kupnje."],
      ["Čita li moj dnevnik umjetna inteligencija?", "Ne. Ništa od onoga što napišeš ne odlazi samo od sebe AI servisima. U punoj verziji možeš povezati vlastitog asistenta, ako želiš."],
    ],
  },
  final: "Za prvi dan dovoljna je čaša vode.",
  footer: { label: "Pomoć i\u00a0dokumenti", privacy: "Privatnost", terms: "Uvjeti", refunds: "Povrat novca", english: "Pomoć i\u00a0dokumenti zasad su na engleskom." },
};
