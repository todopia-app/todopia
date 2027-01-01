import type { Words } from "./shape";

export const hu: Words = {
  language: "Magyar",
  meta: {
    title: "Chill Planner, planner annak, aki eddig mindet félbehagyta",
    description: "Egy barátságos app, amiben együtt van a napod, a pénzed és a hangulatod. Ha kihagysz egy napot, semmi sem hervad el.",
  },
  nav: { label: "Főmenü", features: "Mi van benne", price: "Ár", questions: "Kérdések", language: "Nyelv" },
  signIn: { ask: "Már megvetted?", link: "Belépés" },
  buy: {
    button: "Megveszem 9,99\u00a0$-ért",
    promise: ["Egyszer fizetsz.", "Nincs előfizetés.", "7\u00a0napig visszakérheted a pénzed."],
    price: "9,99\u00a0$",
    once: "Egyszer fizetsz, és a tiéd.",
  },
  hero: {
    title: "Planner annak, aki",
    accent: "eddig mindet félbehagyta.",
    text: "Egy barátságos app, amiben együtt van a napod, a pénzed és a hangulatod. Ha kihagysz egy napot, semmi sem hervad el.",
    tryIt: "Próbáld ki",
    picture: "A Ma oldal a Chill Plannerben: köszöntés egy tó fölött, ahol a szokások virágként nőnek, és a nap három teendője",
  },

  places: {
    today: "Ma",
    text: "Válassz egy helyet. Az egész planner odaköltözik.",
    all: "16 hely, mind benne van az árban.",
    label: "Helyek",
    next: "Ugrás a következő helyre",
    names: {
      light: ["Világos", "egy tó partján."],
      ann: ["Ann", "egy kastélyban a felhők közt."],
      blossom: ["Szakura", "virágzó cseresznyefák alatt."],
      halloween: ["Halloween", "egy kísértetházban."],
      mint: ["Menta", "a tenger fenekén."],
      christmas: ["Karácsony", "egy behavazott faluban."],
      lavender: ["Levendula", "egy levendulamezőn."],
      neon: ["Neon", "egy neonfényes városban."],
      forest: ["Erdő", "az erdő mélyén."],
      midnight: ["Éjfél", "a felhők fölött."],
      paper: ["Papír", "egy vázlatfüzetben."],
      nordic: ["Északi", "egy északi kikötőben."],
      espresso: ["Espresso", "a sarki kávézóban."],
      olive: ["Olíva", "egy meleg tengernél."],
      oled: ["OLED", "kint az űrben."],
      dark: ["Sötét", "egy éjszakai tónál."],
    },
  },

  grow: {
    title: "Apró dolgok, majdnem mindennap.",
    text: "Pipálj ki valamit, és nézd, ahogy nő. Kihagysz pár napot, akkor is kivirágzik.",
  },
  midway: "Ugye, egy kicsit könnyebb? Ennyi az egész.",

  weather: {
    title: "Kint esik? Itt is esik.",
    text: "A planner követni tudja az igazi időjárást ott, ahol vagy.",
    label: "Időjárás",
    skies: { clear: "Nap", cloudy: "Felhők", rain: "Eső", snow: "Hó", thunder: "Zivatar" },
  },

  mood: {
    title: "Na, milyen volt a mai nap?",
    text: "Egy koppintás elég.",
  },

  money: {
    title: "Belefér ez most?",
    text: "Írd fel, mire költesz. A planner kiszámolja.",
    label: "Próbáld ki",
    spends: [
      ["Koncertjegy", 43, "fun"],
      ["Szobanövény", 26, "home"],
      ["Fodrász", 31, "care"],
      ["Társasjáték", 19, "fun"],
    ],
  },

  board: { title: "Tűzd ki, amiről álmodsz.", text: "Nyugodtan rakosgasd a képeket." },

  care: { title: "A pihenés is rajta van a listán." },

  calendar: {
    title: "Magadra is jusson idő a héten.",
    text: "A munka már ott van. A naptár, a teendők és a szokások egy helyen vannak, így rád is jut hely.",
    picture: "Egy hét a naptárban: nappal munka, körülötte úszás, kerámiaóra, vacsora anyánál és egy jazzest",
  },

  capture: {
    title: "Egy sor, és kitisztul a fejed.",
    text: "Írd le, ahogy jön. Magától a helyére kerül.",
    label: "Firkantsd le",
    sample: "festék az ajtóra 24\u00a0$, páfrányok öntözése minden este, filmest szombaton 8-kor, megjavítani a csengőt",
    private: "Amit ide írsz, ezen az oldalon marad.",
  },

  also: {
    title: "Ez is benne van",
    notes: [
      ["A vacsora, ami mindig bejön", "Sült paradicsom, fehérbab, sok olívaolaj. Kenyér. A citromot ne hagyd ki."],
      ["Amit anya mond", "Délután négykor is újra lehet kezdeni. A nap nem haragszik meg érte."],
      ["Megtanulni való dalok", "Blackbird, Dust in the Wind, amit Teó szokott dúdolni"],
    ],
  },

  price: {
    title: "Egyszer fizetsz, és nem sokat.",
    compared: "Ha mindenre külön appod van, az évente több mint 100\u00a0$ is lehet.",
    included: [
      ["calendar", "Naptár, teendők, szokások, célok"],
      ["library", "Pénz és könyvek"],
      ["journal", "Napló, hangulat, jegyzetek, álomtábla"],
      ["devices", "Telefon és laptop. A frissítések is benne vannak."],
    ],
    picture: "A pénzoldal egy telefonon",
    levels: {
      title: "Két méret, egy planner",
      text: "9,99\u00a0$ az egész planner ára. A nagyobb azoknak való, akiknek a tervei már más appokban vannak.",
      chill: ["Chill Planner", "9,99\u00a0$, egyszer"],
      full: ["Teljes változat", "29\u00a0$ évente, vagy örökre 49\u00a0$-tól"],
      rows: [
        ["Ma, szokások, naptár, teendők, emlékeztetők", true, true],
        ["Pénz, napló, könyvek, célok, jegyzetek, álomtábla", true, true],
        ["Mind a 16 hely", true, true],
        ["Telefon és laptop, mindig egyformán", true, true],
        ["Hely fotóknak és fájloknak", "1\u00a0GB", "10\u00a0GB"],
        ["A Google-, Outlook- vagy iCloud-naptárad is benne", false, true],
        ["Dolgozhat benne a saját AI-asszisztensed", false, true],
        ["Importálás innen: TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Meggondolod magad, és mindent visszakapsz", "7\u00a0nap", "30\u00a0nap"],
      ],
      yes: "Igen",
      no: "Nem",
      later: "Kezdd a kisebbel. Ha egyszer a nagyobb kell, csak a különbséget fizeted, és azt is visszakérheted 30\u00a0napig.",
    },
  },

  sheet: {
    title: "A te nyugodt kis kuckód.",
    close: "Bezárás",
    reasons: ["Napok, pénz, hangulat egy helyen", "Telefonon és laptopon, mindig egyformán", "Egyszeri ár, minden frissítéssel"],
    tax: "Áfával együtt.",
    provider: "Az eladó a {seller}.",
    toForm: "Biztonságos fizetés",
    loading: "Mindjárt itt a fizetési űrlap",
    owned: { title: "Már a tiéd.", text: "Vár rád a plannered.", button: "Megnyitom a planneremet" },
    declined: "A fizetés nem ment át, és nem vontunk le semmit. Próbáld újra, vagy válassz másik fizetési módot.",
    failed: { title: "Nem nyílt meg a fizetési oldal.", text: "Nem fizettél semmit. Próbáld újra egy kicsit később, vagy írj nekünk.", button: "Újra megpróbálom" },
  },

  questions: {
    title: "Mielőtt megkérdeznéd",
    items: [
      ["Hogyan jutok be fizetés után?", "Rögtön megnyílik. Más eszközön az e-mail-címeddel és egy hatjegyű kóddal lépsz be."],
      ["Telepítenem kell?", "Nem. A böngésződben nyílik meg telefonon és laptopon, és mindenhol ugyanaz van benne."],
      ["Olvassa valaki a naplómat?", "Nem. A szerverünkön van, hogy minden eszközödön elérd. Nem olvassuk, nem adjuk el, és senkinek sem mutatjuk meg."],
      ["Visszakaphatom a pénzem?", "Igen, az egészet. Írj nekünk egy e-mailt a vásárlástól számított 7\u00a0napon belül."],
      ["Olvassa mesterséges intelligencia?", "Nem. Semmi sem megy magától MI-szolgáltatáshoz abból, amit írsz. A teljes változatban összekötheted a saját asszisztenseddel, ha szeretnéd."],
    ],
  },
  final: "Kezdd egy pohár vízzel. Az első napra ennyi elég.",
  footer: { label: "Segítség és jogi tudnivalók", privacy: "Adatvédelem", terms: "Feltételek", refunds: "Visszatérítés", english: "A segítség és a jogi tudnivalók egyelőre angolul vannak." },
};
