import type { Words } from "./shape";

export const fi: Words = {
  language: "Suomi",
  meta: {
    title: "Chill Planner: planneri sinulle, jolta plannerit jäävät kesken",
    description: "Kodikas sovellus päiville, rahoille ja fiiliksille. Jos päivä jää väliin, mikään ei kuihdu.",
  },
  nav: { label: "Päävalikko", features: "Mitä saat", price: "Hinta", questions: "Kysymykset", language: "Kieli" },
  signIn: { ask: "Onko sinulla jo planneri?", link: "Kirjaudu" },
  buy: {
    button: "Osta hintaan 9,99\u00a0$",
    promise: ["Yksi maksu.", "Ei tilausta.", "7\u00a0päivän palautusoikeus."],
    price: "9,99\u00a0$",
    once: "Maksat kerran, ja se on sinun.",
  },
  hero: {
    title: "Planneri sinulle, jolta",
    accent: "plannerit jäävät kesken.",
    text: "Kodikas sovellus päiville, rahoille ja fiiliksille. Jos päivä jää väliin, mikään ei kuihdu.",
    tryIt: "Kokeile itse",
    picture: "Chill Plannerin Tänään-sivu: tervehdys järven yllä, jossa rutiinit kasvavat kukkina, ja päivän kolme tehtävää",
  },

  places: {
    today: "Tänään",
    text: "Valitse paikka. Koko planneri muuttaa sinne.",
    all: "16 paikkaa, kaikki sisältyvät hintaan.",
    label: "Paikat",
    next: "Seuraavaan paikkaan",
    names: {
      light: ["Vaalea", "järven rannalla."],
      ann: ["Ann", "linnassa pilvien päällä."],
      blossom: ["Sakura", "kirsikkapuiden alla."],
      halloween: ["Halloween", "kummituskartanossa."],
      mint: ["Minttu", "meren pohjassa."],
      christmas: ["Joulu", "lumisessa kylässä."],
      lavender: ["Laventeli", "laventelipellolla."],
      neon: ["Neon", "neonkaupungissa."],
      forest: ["Metsä", "syvällä metsässä."],
      midnight: ["Keskiyö", "pilvien yläpuolella."],
      paper: ["Paperi", "luonnoskirjan sivuilla."],
      nordic: ["Pohjola", "pohjoisessa satamassa."],
      espresso: ["Espresso", "kulman kahvilassa."],
      olive: ["Oliivi", "lämpimän meren äärellä."],
      oled: ["OLED", "avaruudessa."],
      dark: ["Tumma", "järvellä yöllä."],
    },
  },

  grow: {
    title: "Pieniä asioita, melkein joka päivä.",
    text: "Merkitse jotain tehdyksi ja katso, kun se kasvaa. Vaikka muutama päivä jäisi väliin, se kukkii silti.",
  },
  midway: "Vähän kevyempi olo? Se on koko idea.",

  weather: {
    title: "Sataako ulkona? Täälläkin.",
    text: "Planneri voi seurata oikeaa säätä siellä, missä olet.",
    label: "Sää",
    skies: { clear: "Aurinko", cloudy: "Pilviä", rain: "Sadetta", snow: "Lunta", thunder: "Ukkosta" },
  },

  mood: {
    title: "No, millainen päivä oli?",
    text: "Yksi napautus riittää.",
  },

  money: {
    title: "Onko minulla varaa tähän?",
    text: "Kirjoita ylös, mihin rahasi menevät. Planneri laskee.",
    label: "Kokeile",
    spends: [
      ["Konserttilippu", 43, "fun"],
      ["Huonekasvi", 26, "home"],
      ["Kampaaja", 31, "care"],
      ["Lautapeli", 19, "fun"],
    ],
  },

  board: { title: "Ripusta unelmasi seinälle.", text: "Siirtele kuvia ihan vapaasti." },

  care: { title: "Lepokin on listalla." },

  calendar: {
    title: "Varaa viikosta aikaa itsellesi.",
    text: "Työt ovat jo siellä. Kalenteri, tehtävät ja rutiinit ovat samassa paikassa, joten tilaa jää sinullekin.",
    picture: "Viikko kalenterissa: päivisin töitä ja niiden ympärillä uintia, keramiikkaa, illallinen äidillä ja jazzilta",
  },

  capture: {
    title: "Yksi rivi, ja pää on kevyempi.",
    text: "Kirjoita niin kuin mieleen tulee. Asiat löytävät itse paikkansa.",
    label: "Kirjoita ylös",
    sample: "maalia oveen 24\u00a0$, kastele saniaiset joka ilta, leffailta lauantaina klo 20, korjaa ovikello",
    private: "Se, mitä kirjoitat tähän, pysyy tällä sivulla.",
  },

  also: {
    title: "Mukana on myös",
    notes: [
      ["Ruoka, joka onnistuu aina", "Paahdettuja tomaatteja, valkoisia papuja, paljon oliiviöljyä. Leipää. Älä unohda sitruunaa."],
      ["Mitä äiti sanoo", "Alusta voi aloittaa vielä neljältä iltapäivällä. Ei päivä siitä suutu."],
      ["Lauluja opeteltavaksi", "Blackbird, Dust in the Wind, se, jota Teo hyräilee"],
    ],
  },

  price: {
    title: "Pieni hinta, vain kerran.",
    compared: "Erilliset sovellukset tähän kaikkeen voivat maksaa yli 100\u00a0$ vuodessa.",
    included: [
      ["calendar", "Kalenteri, tehtävät, rutiinit, tavoitteet"],
      ["library", "Raha ja kirjat"],
      ["journal", "Päiväkirja, fiilikset, muistiinpanot, unelmataulu"],
      ["devices", "Puhelin ja läppäri. Päivitykset sisältyvät hintaan."],
    ],
    picture: "Rahasivu puhelimessa",
    levels: {
      title: "Kaksi kokoa, yksi planneri",
      text: "Hintaan 9,99\u00a0$ saat koko plannerin. Isompi on niille, joiden suunnitelmat ovat jo muissa sovelluksissa.",
      chill: ["Chill Planner", "9,99\u00a0$ kerran"],
      full: ["Täysi versio", "29\u00a0$ vuodessa tai pysyvästi alkaen 49\u00a0$"],
      rows: [
        ["Tänään, rutiinit, kalenteri, tehtävät, muistutukset", true, true],
        ["Raha, päiväkirja, kirjat, tavoitteet, muistiinpanot, unelmataulu", true, true],
        ["Kaikki 16 paikkaa", true, true],
        ["Puhelin ja läppäri, aina samassa tilassa", true, true],
        ["Tilaa kuville ja tiedostoille", "1\u00a0Gt", "10\u00a0Gt"],
        ["Google-, Outlook- tai iCloud-kalenterisi mukana", false, true],
        ["Oma tekoälyavustajasi voi työskennellä siinä", false, true],
        ["Tuonti: TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Muuta mielesi ja saat kaiken takaisin", "7\u00a0päivää", "30\u00a0päivää"],
      ],
      yes: "Kyllä",
      no: "Ei",
      later: "Aloita pienestä. Jos joskus haluat isomman, maksat vain erotuksen, ja senkin saat takaisin 30\u00a0päivän ajan.",
    },
  },

  sheet: {
    title: "Oma pieni sopukkasi.",
    close: "Sulje",
    reasons: ["Päivät, rahat ja fiilikset yhdessä", "Puhelimella ja läppärillä, aina ajan tasalla", "Yksi maksu, kaikki päivitykset"],
    tax: "Sis.\u00a0alv.",
    provider: "Myyjä on {seller}.",
    toForm: "Jatka suojattuun maksuun",
    loading: "Maksulomake on kohta valmis",
    owned: { title: "Sinulla on se jo.", text: "Plannerisi odottaa.", button: "Avaa plannerini" },
    declined: "Maksu ei mennyt läpi, eikä mitään veloitettu. Yritä uudelleen tai valitse toinen maksutapa.",
    failed: { title: "Maksusivu ei auennut.", text: "Et ole maksanut mitään. Yritä hetken päästä uudelleen tai kirjoita meille.", button: "Yritä uudelleen" },
  },

  questions: {
    title: "Ennen kuin kysyt",
    items: [
      ["Miten pääsen planneriin, kun olen maksanut?", "Planneri avautuu heti. Muilla laitteilla kirjaudut sähköpostiosoitteellasi ja kuusinumeroisella koodilla."],
      ["Pitääkö se asentaa?", "Ei. Se avautuu selaimessa puhelimella ja läppärillä ja on kaikkialla ajan tasalla."],
      ["Onko päiväkirjani yksityinen?", "Se on palvelimellamme, jotta näet sen kaikilla laitteillasi. Emme lue sitä, myy sitä emmekä näytä sitä kenellekään."],
      ["Saanko rahani takaisin?", "Saat, koko summan. Lähetä meille sähköpostia 7\u00a0päivän kuluessa ostosta."],
      ["Lukeeko tekoäly, mitä kirjoitan?", "Ei. Mikään kirjoittamasi ei mene itsestään tekoälypalveluun. Täydessä versiossa voit yhdistää oman avustajasi, jos haluat."],
    ],
  },
  final: "Ensimmäiseksi päiväksi riittää lasi vettä.",
  footer: { label: "Ohjeet ja lakiasiat", privacy: "Tietosuoja", terms: "Ehdot", refunds: "Rahojen palautus", english: "Ohjeet ja lakiasiat ovat toistaiseksi vain englanniksi." },
};
