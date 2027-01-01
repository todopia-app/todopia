import type { Words } from "./shape";

export const sr: Words = {
  language: "Srpski",
  meta: {
    title: "Chill Planner, planer za one koji batale svaki planer",
    description: "Tvoji dani, novac i\u00a0raspoloženje na jednom toplom mestu. Preskočiš dan, ništa ne uvene.",
  },
  nav: { label: "Glavni meni", features: "Šta ima unutra", price: "Cena", questions: "Pitanja", language: "Jezik" },
  signIn: { ask: "Već ga imaš?", link: "Prijavi se" },
  buy: {
    button: "Uzimam ga za 9,99\u00a0$",
    promise: ["Platiš jednom.", "Bez pretplate.", "Nije\u00a0za\u00a0tebe? Javi se u\u00a0roku od 7\u00a0dana od kupovine i\u00a0vraćamo sav novac."],
    price: "9,99\u00a0$",
    once: "Platiš jednom. Tvoj je zauvek.",
  },
  hero: {
    title: "Planer za one",
    accent: "koji batale svaki planer.",
    text: "Tvoji dani, novac i\u00a0raspoloženje na jednom toplom mestu. Preskočiš dan, ništa ne uvene.",
    tryIt: "Isprobaj",
    picture: "Stranica Danas u Chill Planneru: pozdrav nad jezerom gde navike rastu kao cveće i tri zadatka za danas",
  },

  places: {
    today: "Danas",
    text: "Izaberi mesto. Ceo planer se seli tamo.",
    all: "16 mesta, sva su u ceni.",
    label: "Mesta",
    next: "Na sledeće mesto",
    names: {
      light: ["Svetla", "pored jezera."],
      ann: ["Ann", "u zamku među oblacima."],
      blossom: ["Sakura", "ispod rascvetalih trešanja."],
      halloween: ["Noć veštica", "u ukletoj kući."],
      mint: ["Nana", "na dnu mora."],
      christmas: ["Božić", "u zavejanom selu."],
      lavender: ["Lavanda", "u polju lavande."],
      neon: ["Neon", "u neonskom gradu."],
      forest: ["Šuma", "duboko u šumi."],
      midnight: ["Ponoć", "iznad oblaka."],
      paper: ["Papir", "u bloku za crtanje."],
      nordic: ["Sever", "u luci na severu."],
      espresso: ["Espreso", "u kafiću na ćošku."],
      olive: ["Maslina", "pored toplog mora."],
      oled: ["OLED", "u svemiru."],
      dark: ["Tamna", "pored jezera noću."],
    },
  },

  grow: {
    title: "Malo-pomalo, pa cela trešnja.",
    text: "Označi nešto i gledaj kako raste. Preskočiš par dana, a svejedno procveta.",
  },
  midway: "Je l’ ti malo laknulo? Ceo planer je takav.",

  weather: {
    title: "Napolju pada kiša? I ovde pada.",
    text: "Planer može da prati pravo vreme tamo gde si.",
    label: "Prognoza",
    skies: { clear: "Sunce", cloudy: "Oblaci", rain: "Kiša", snow: "Sneg", thunder: "Oluja" },
  },

  mood: {
    title: "A\u00a0kako si danas?",
    text: "Jedan dodir je dovoljan.",
  },

  money: {
    title: "Mogu li to sebi da priuštim?",
    text: "Zapisuj šta potrošiš. Planer računa umesto tebe.",
    label: "Probaj",
    spends: [
      ["Karta za koncert", 43, "fun"],
      ["Biljka za stan", 26, "home"],
      ["Frizer", 31, "care"],
      ["Društvena igra", 19, "fun"],
    ],
  },

  board: { title: "Okači ono o\u00a0čemu maštaš.", text: "Slobodno premeštaj." },

  care: { title: "I\u00a0odmor je na spisku." },

  calendar: {
    title: "Nađi vremena i\u00a0za sebe.",
    text: "Posao je već tu. Kalendar, zadaci i navike su na istom mestu, pa ostane mesta i za tebe.",
    picture: "Nedelja u kalendaru: danju posao, a oko njega plivanje, grnčarija, večera kod mame i džez veče",
  },

  capture: {
    title: "Jedan red i\u00a0glava je lakša.",
    text: "Piši zbrda-zdola. Planer će sve da razvrsta.",
    label: "Zapiši usput",
    sample: "farba za vrata 24\u00a0$, zaliti paprat svako veče, film u subotu u 20:00, popraviti zvono",
    private: "Ono što ovde napišeš ne šaljemo nikuda.",
  },

  also: {
    title: "Unutra ima još svašta",
    notes: [
      ["Večera koja uvek uspe", "Pečeni paradajz, beli pasulj, puno maslinovog ulja. Hleb. I ne zaboraviti limun."],
      ["Mama kaže", "Iz početka može da se krene i u četiri popodne. Dan se neće naljutiti."],
      ["Naučiti na gitari", "Blackbird, Đurđevdan, ona što je Teo pevuši"],
    ],
  },

  price: {
    title: "Platiš jednom i\u00a0to je to.",
    compared: "Zasebne aplikacije za sve ovo mogu da koštaju i\u00a0više od 100\u00a0$ godišnje.",
    included: [
      ["calendar", "Kalendar, zadaci, navike, ciljevi"],
      ["library", "Novac i\u00a0knjige"],
      ["journal", "Dnevnik, raspoloženje, beleške, tabla\u00a0želja"],
      ["devices", "Telefon i laptop. Sva ažuriranja su u ceni."],
    ],
    picture: "Stranica sa novcem na telefonu",
    levels: {
      title: "Dve veličine, jedan planer",
      text: "Za 9,99\u00a0$ imaš ceo planer. Veći je za one čiji su planovi već u drugim aplikacijama.",
      chill: ["Chill Planner", "9,99\u00a0$ jednom"],
      full: ["Puna verzija", "29\u00a0$ godišnje ili zauvek od 49\u00a0$"],
      rows: [
        ["Danas, navike, kalendar, zadaci, podsetnici", true, true],
        ["Novac, dnevnik, knjige, ciljevi, beleške, tabla želja", true, true],
        ["Svih 16 mesta", true, true],
        ["Telefon i laptop, uvek isto", true, true],
        ["Mesto za slike i fajlove", "1\u00a0GB", "10\u00a0GB"],
        ["Tvoj Google, Outlook ili iCloud kalendar unutra", false, true],
        ["U njemu može da radi tvoj AI asistent", false, true],
        ["Uvoz iz TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Predomisliš se i dobiješ sve nazad", "7\u00a0dana", "30\u00a0dana"],
      ],
      yes: "Da",
      no: "Ne",
      later: "Počni od manjeg. Ako nekad poželiš veći, platiš samo razliku, a i nju možeš da dobiješ nazad u roku od 30\u00a0dana.",
    },
  },

  sheet: {
    title: "Tvoj mirni kutak.",
    close: "Zatvori",
    reasons: ["Dani, novac i\u00a0raspoloženje zajedno", "Na telefonu i laptopu, uvek isto", "Platiš jednom, ažuriranja su u\u00a0ceni"],
    tax: "Porez uračunat.",
    provider: "Prodavac: {seller}.",
    toForm: "Na bezbedno plaćanje",
    loading: "Spremamo formular za plaćanje",
    owned: { title: "Već imaš svoj planer.", text: "Čeka te.", button: "Otvori moj planer" },
    declined: "Plaćanje nije prošlo i\u00a0ništa nije naplaćeno. Probaj opet ili izaberi drugi način.",
    failed: { title: "Plaćanje ne može da se otvori.", text: "Ništa nije naplaćeno. Probaj opet za koji trenutak ili nam piši.", button: "Probaj opet" },
  },

  questions: {
    title: "Pre nego što pitaš",
    items: [
      ["Kako da uđem kad platim?", "Planer se otvori odmah. Na drugom uređaju se prijaviš mejlom i\u00a0šestocifrenim kodom."],
      ["Moram li nešto da instaliram?", "Ne. Otvara se u pregledaču na telefonu i laptopu i svuda je isti."],
      ["Da li je moj dnevnik privatan?", "Čuva se na našem serveru da bi ti bio na svim uređajima. Ne čitamo ga, ne prodajemo i\u00a0nikome ne pokazujemo."],
      ["Mogu li da dobijem novac nazad?", "Da, sav. Dovoljno je da nam pišeš u\u00a0roku od 7\u00a0dana od kupovine."],
      ["Da li moj dnevnik čita veštačka inteligencija?", "Ne. Ništa od onoga što napišeš ne ide samo od sebe AI servisima. U punoj verziji možeš da povežeš svog asistenta, ako želiš."],
    ],
  },
  final: "Za prvi dan dovoljna je i\u00a0čaša vode.",
  footer: { label: "Pomoć i\u00a0dokumenti", privacy: "Privatnost", terms: "Uslovi", refunds: "Povraćaj novca", english: "Pomoć i\u00a0dokumenti su za sada na engleskom." },
};
