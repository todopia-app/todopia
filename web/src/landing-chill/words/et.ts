import type { Words } from "./shape";

export const et: Words = {
  language: "Eesti",
  meta: {
    title: "Chill Planner, planeerija neile, kel iga eelmine pooleli jäi",
    description: "Sinu päevad, raha ja tuju ühes hubases äpis. Jäta päev vahele, miski ei närtsi.",
  },
  nav: { label: "Peamenüü", features: "Mis on sees", price: "Hind", questions: "Küsimused", language: "Keel" },
  signIn: { ask: "Juba olemas?", link: "Logi sisse" },
  buy: {
    button: "Võtan 9,99\u00a0$ eest",
    promise: ["Maksad ühe korra.", "Kuutasu ei ole.", "Ei\u00a0sobi? Kirjuta 7\u00a0päeva jooksul pärast ostu ja saad kogu raha tagasi."],
    price: "9,99\u00a0$",
    once: "Maksad korra ja see on sinu.",
  },
  hero: {
    title: "Planeerija neile,",
    accent: "kel iga eelmine pooleli jäi.",
    text: "Sinu päevad, raha ja tuju ühes hubases äpis. Jäta päev vahele, miski ei närtsi.",
    tryIt: "Proovi järele",
    picture: "Chill Planneri leht Täna: tervitus järve kohal, kus harjumused kasvavad lilledena, ja päeva kolm ülesannet",
  },

  places: {
    today: "Täna",
    text: "Vali koht. Kogu planeerija kolib sinna.",
    all: "16 kohta, kõik on hinna sees.",
    label: "Kohad",
    next: "Järgmisesse kohta",
    names: {
      light: ["Hele", "järve ääres."],
      ann: ["Ann", "lossis pilvede vahel."],
      blossom: ["Sakura", "õitsvate kirsipuude all."],
      halloween: ["Halloween", "kummitusmajas."],
      mint: ["Münt", "merepõhjas."],
      christmas: ["Jõulud", "lumises külas."],
      lavender: ["Lavendel", "lavendlipõllul."],
      neon: ["Neoon", "neoonlinnas."],
      forest: ["Mets", "sügaval metsas."],
      midnight: ["Kesköö", "pilvedest kõrgemal."],
      paper: ["Paber", "visandivihikus."],
      nordic: ["Põhjamaa", "põhjamaa sadamas."],
      espresso: ["Espresso", "nurgapealses kohvikus."],
      olive: ["Oliiv", "sooja mere ääres."],
      oled: ["OLED", "avakosmoses."],
      dark: ["Tume", "öise järve ääres."],
    },
  },

  grow: {
    title: "Natuke, peaaegu iga päev.",
    text: "Märgi midagi tehtuks ja vaata, kuidas see kasvab. Jäta mõni päev vahele, õitseb ikka.",
  },
  midway: "Tundsid, kuidas natuke kergem hakkas? Selline ongi kogu planeerija.",

  weather: {
    title: "Õues sajab? Siin ka.",
    text: "Planeerija oskab näidata päris ilma seal, kus oled.",
    label: "Ilm",
    skies: { clear: "Päike", cloudy: "Pilved", rain: "Vihm", snow: "Lumi", thunder: "Äike" },
  },

  mood: {
    title: "Noh, kuidas täna tuju on?",
    text: "Ühest puudutusest piisab.",
  },

  money: {
    title: "Kas ma võin seda endale lubada?",
    text: "Pane kirja, mis kulus. Planeerija arvutab.",
    label: "Proovi",
    spends: [
      ["Kontserdipilet", 43, "fun"],
      ["Toalill", 26, "home"],
      ["Juuksur", 31, "care"],
      ["Lauamäng", 19, "fun"],
    ],
  },

  board: { title: "Pane unistused seinale.", text: "Tõsta neid julgelt ringi." },

  care: { title: "Jäta aega ka puhkamiseks." },

  calendar: {
    title: "Leia aega ka endale.",
    text: "Töö on juba seal. Kalender, ülesanded ja harjumused on ühes kohas, nii jääb ruumi ka sulle.",
    picture: "Nädal kalendris: päeval töö ja selle ümber ujumine, keraamika, õhtusöök ema juures ja džässiõhtu",
  },

  capture: {
    title: "Üks rida ja peas on ruumi.",
    text: "Kirjuta nii, nagu pähe tuleb. Kõik läheb ise oma kohale.",
    label: "Pane kiirelt kirja",
    sample: "uksevärv 24\u00a0$, kasta sõnajalgu igal õhtul, film laupäeval kell 20:00, paranda uksekell",
    private: "Seda, mida siia kirjutad, me kuhugi ei saada.",
  },

  also: {
    title: "Sees on veel palju",
    notes: [
      ["Õhtusöök, mis alati õnnestub", "Ahjutomatid, valged oad, palju oliiviõli. Leib. Ja sidrunit mitte unustada."],
      ["Ema ütleb", "Otsast alustada võib ka kell neli pärastlõunal. Päev ei solvu."],
      ["Kitarril selgeks õppida", "Blackbird, Kungla rahvas, see, mida Theo ümiseb"],
    ],
  },

  price: {
    title: "Maksad korra ja kõik.",
    compared: "Eraldi äpid selle kõige jaoks võivad aastas maksta üle 100\u00a0$.",
    included: [
      ["calendar", "Kalender, ülesanded, harjumused, eesmärgid"],
      ["library", "Raha ja raamatud"],
      ["journal", "Päevik, tuju, märkmed, unistuste\u00a0tahvel"],
      ["devices", "Telefon ja arvuti. Uuendused on hinna sees."],
    ],
    picture: "Rahaleht telefonis",
    levels: {
      title: "Kaks suurust, üks planeerija",
      text: "9,99\u00a0$ eest saad terve planeerija. Suurem on neile, kelle plaanid on juba teistes äppides.",
      chill: ["Chill Planner", "9,99\u00a0$ üks kord"],
      full: ["Täisversioon", "29\u00a0$ aastas või igaveseks alates 49\u00a0$"],
      rows: [
        ["Täna, harjumused, kalender, ülesanded, meeldetuletused", true, true],
        ["Raha, päevik, raamatud, eesmärgid, märkmed, unistuste tahvel", true, true],
        ["Kõik 16 kohta", true, true],
        ["Telefon ja arvuti, igal pool sama", true, true],
        ["Ruum fotodele ja failidele", "1\u00a0GB", "10\u00a0GB"],
        ["Sinu Google’i, Outlooki või iCloudi kalender seal sees", false, true],
        ["Selles saab töötada sinu oma AI-abiline", false, true],
        ["Import: TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Mõtled ümber ja saad kõik tagasi", "7\u00a0päeva", "30\u00a0päeva"],
      ],
      yes: "Jah",
      no: "Ei",
      later: "Alusta väiksemast. Kui tahad kunagi suuremat, maksad ainult vahe, ja ka selle saad 30\u00a0päeva jooksul tagasi.",
    },
  },

  sheet: {
    title: "Sinu rahulik nurgake.",
    close: "Sulge",
    reasons: ["Päevad, raha ja tuju ühes kohas", "Telefonis ja arvutis, igal pool sama", "Maksad korra, uuendused hinna sees"],
    tax: "KM on hinna sees.",
    provider: "Müüja: {seller}.",
    toForm: "Ava turvaline makseleht",
    loading: "Paneme maksevormi valmis",
    owned: { title: "Sul on planeerija juba olemas.", text: "See ootab sind.", button: "Ava minu planeerija" },
    declined: "Makse ei läinud läbi ja raha pole võetud. Proovi uuesti või vali teine viis.",
    failed: { title: "Maksevormi ei õnnestunud avada.", text: "Raha pole võetud. Proovi hetke pärast uuesti või kirjuta meile.", button: "Proovi uuesti" },
  },

  questions: {
    title: "Kui midagi jäi segaseks",
    items: [
      ["Kuidas ma pärast maksmist sisse saan?", "Planeerija avaneb kohe. Teises seadmes logid sisse e-posti ja kuuekohalise koodiga."],
      ["Kas ma pean midagi paigaldama?", "Ei. See avaneb telefoni ja arvuti brauseris ja on igal pool sama."],
      ["Kas mu päevik on privaatne?", "See on meie serveris, et oleks olemas kõigis su seadmetes. Me ei loe seda, ei müü ega näita kellelegi."],
      ["Kas ma saan raha tagasi?", "Jah, kogu raha. Kirjuta meile 7\u00a0päeva jooksul pärast ostu."],
      ["Kas tehisaru loeb mu päevikut?", "Ei. Miski, mida kirjutad, ei lähe iseenesest tehisarule. Täisversioonis saad soovi korral ühendada oma abilise."],
    ],
  },
  final: "Esimese päeva plaan: klaas vett.",
  footer: { label: "Abi ja dokumendid", privacy: "Privaatsus", terms: "Tingimused", refunds: "Raha tagasi", english: "Abi ja dokumendid on praegu inglise keeles." },
};
