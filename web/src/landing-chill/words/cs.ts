import type { Words } from "./shape";

export const cs: Words = {
  language: "Čeština",
  meta: {
    title: "Chill Planner, diář pro lidi, kteří u\u00a0diáře nevydrží",
    description: "Jedna útulná aplikace na tvoje dny, peníze i\u00a0náladu. Vynecháš den, a\u00a0nic nezvadne.",
  },
  nav: { label: "Hlavní menu", features: "Co je uvnitř", price: "Cena", questions: "Otázky", language: "Jazyk" },
  signIn: { ask: "Už ho máš?", link: "Přihlásit se" },
  buy: {
    button: "Beru ho za 9,99\u00a0$",
    promise: ["Zaplatíš jednou.", "Žádné předplatné.", "Nesedne? Napiš do 7\u00a0dní a\u00a0peníze vrátíme."],
    price: "9,99\u00a0$",
    once: "Jedna platba, napořád.",
  },
  hero: {
    title: "Diář pro lidi,",
    accent: "kteří u\u00a0diáře nevydrží.",
    text: "Jedna útulná aplikace na tvoje dny, peníze i\u00a0náladu. Vynecháš den, a\u00a0nic nezvadne.",
    tryIt: "Vyzkoušet",
    picture: "Stránka Dnes v Chill Planneru: pozdrav nad jezerem, kde návyky rostou jako květiny, a tři úkoly na dnešek",
  },

  places: {
    today: "Dnes",
    text: "Vyber si místo. Celý diář se tam přestěhuje.",
    all: "16 míst, všechna v ceně.",
    label: "Místa",
    next: "Na další místo",
    names: {
      light: ["Světlý", "u jezera."],
      ann: ["Ann", "na zámku v oblacích."],
      blossom: ["Sakura", "pod rozkvetlou sakurou."],
      halloween: ["Halloween", "ve strašidelném domě."],
      mint: ["Máta", "na dně moře."],
      christmas: ["Vánoce", "v zasněžené vesnici."],
      lavender: ["Levandule", "v levandulovém poli."],
      neon: ["Neon", "v neonovém městě."],
      forest: ["Les", "hluboko v lese."],
      midnight: ["Půlnoc", "nad mraky."],
      paper: ["Papír", "v náčrtníku."],
      nordic: ["Severský", "v přístavu na severu."],
      espresso: ["Espresso", "v kavárně na rohu."],
      olive: ["Oliva", "u teplého moře."],
      oled: ["OLED", "ve vesmíru."],
      dark: ["Tmavý", "u jezera v noci."],
    },
  },

  grow: {
    title: "Stačí maličkost, skoro každý den.",
    text: "Něco odškrtni a sleduj, jak to roste. Pár dní vynecháš, a stejně to rozkvete.",
  },
  midway: "Cítíš, jak se ti trochu ulevilo? Přesně kvůli tomu to celé vzniklo.",

  weather: {
    title: "Venku prší? Tady taky.",
    text: "Diář se umí řídit skutečným počasím tam, kde jsi.",
    label: "Počasí",
    skies: { clear: "Slunce", cloudy: "Mraky", rain: "Déšť", snow: "Sníh", thunder: "Bouřka" },
  },

  mood: {
    title: "Tak co, jak ti dneska je?",
    text: "Stačí jednou ťuknout.",
  },

  money: {
    title: "Můžu si to dovolit?",
    text: "Zapisuj si, co utratíš. Diář to spočítá.",
    label: "Zkus to",
    spends: [
      ["Lístek na koncert", 43, "fun"],
      ["Kytka do bytu", 26, "home"],
      ["Kadeřnictví", 31, "care"],
      ["Desková hra", 19, "fun"],
    ],
  },

  board: { title: "Připíchni si, o\u00a0čem sníš.", text: "Jen do toho, přesouvej." },

  care: { title: "I\u00a0odpočinek patří na seznam." },

  calendar: {
    title: "Najdi si čas i\u00a0pro sebe.",
    text: "Práce už tam je. Kalendář, úkoly i návyky jsou na jednom místě, takže zbude místo i na tebe.",
    picture: "Týden v kalendáři: přes den práce a kolem ní plavání, keramika, večeře u mámy a jazzový večer",
  },

  capture: {
    title: "Jeden řádek a\u00a0hlava je čistá.",
    text: "Klidně páté přes deváté. Samo se to roztřídí.",
    label: "Rychle zapsat",
    sample: "barva na dveře 24\u00a0$, zalévat kapradiny každý večer, film v sobotu ve 20:00, opravit zvonek",
    private: "Co sem napíšeš, nikam neposíláme.",
  },

  also: {
    title: "Uvnitř je toho víc",
    notes: [
      ["Večeře, která vyjde vždycky", "Pečená rajčata, bílé fazole, hodně olivového oleje. Chleba. Nevynechat citron."],
      ["Co říkala máma", "Začít znovu se dá i ve čtyři odpoledne. Den se neurazí."],
      ["Naučit se na kytaru", "Blackbird, Slavíci z Madridu, ta, co si brouká Theo"],
    ],
  },

  price: {
    title: "Zaplatíš jednou a\u00a0máš klid.",
    compared: "Samostatné aplikace na tohle všechno můžou stát přes 100\u00a0$ za rok.",
    included: [
      ["calendar", "Kalendář, úkoly, návyky, cíle"],
      ["library", "Peníze a\u00a0knihy"],
      ["journal", "Deník, nálada, poznámky, nástěnka"],
      ["devices", "Mobil i počítač. Aktualizace v ceně."],
    ],
    picture: "Stránka s penězi v mobilu",
    levels: {
      title: "Dvě velikosti, jeden diář",
      text: "Za 9,99\u00a0$ máš celý diář. Větší je pro ty, kdo už mají plány v jiných aplikacích.",
      chill: ["Chill Planner", "9,99\u00a0$ jednou"],
      full: ["Plná verze", "29\u00a0$ ročně, nebo navždy od 49\u00a0$"],
      rows: [
        ["Dnes, návyky, kalendář, úkoly, připomenutí", true, true],
        ["Peníze, deník, knihy, cíle, poznámky, nástěnka", true, true],
        ["Všech 16 míst", true, true],
        ["Mobil i počítač, všude stejně", true, true],
        ["Místo na fotky a soubory", "1\u00a0GB", "10\u00a0GB"],
        ["Tvůj kalendář Google, Outlook nebo iCloud uvnitř", false, true],
        ["Může v něm pracovat tvůj AI asistent", false, true],
        ["Import z TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Rozmyslíš si to a dostaneš vše zpět", "7\u00a0dní", "30\u00a0dní"],
      ],
      yes: "Ano",
      no: "Ne",
      later: "Začni tím menším. Když budeš někdy chtít větší, doplatíš jen rozdíl, a i ten ti do 30\u00a0dnů vrátíme.",
    },
  },

  sheet: {
    title: "Tvůj klidný koutek.",
    close: "Zavřít",
    reasons: ["Dny, peníze i\u00a0nálada pohromadě", "V mobilu i v počítači, všude stejně", "Zaplatíš jednou, novinky v\u00a0ceně"],
    tax: "Včetně DPH.",
    provider: "Prodává {seller}.",
    toForm: "K\u00a0bezpečné platbě",
    loading: "Připravujeme platební formulář",
    owned: { title: "Svůj diář už máš.", text: "Čeká na tebe.", button: "Otevřít můj diář" },
    declined: "Platba neprošla a\u00a0nic se nestrhlo. Zkus to znovu, nebo vyber jiný způsob.",
    failed: { title: "Platba se nedá otevřít.", text: "Nic se nestrhlo. Zkus to za chvilku znovu, nebo nám napiš.", button: "Zkusit znovu" },
  },

  questions: {
    title: "Než se zeptáš",
    items: [
      ["Jak se po zaplacení dostanu dovnitř?", "Diář se otevře hned. Na jiném zařízení se přihlásíš e-mailem a\u00a0šestimístným kódem."],
      ["Musím něco instalovat?", "Ne. Otevře se v prohlížeči v mobilu i v počítači a všude je stejný."],
      ["Je můj deník soukromý?", "Je uložený na našem serveru, aby byl na všech tvých zařízeních. Nečteme ho, neprodáváme a\u00a0nikomu neukazujeme."],
      ["Dostanu peníze zpátky, když mi nesedne?", "Ano, všechny. Stačí nám do 7\u00a0dní napsat."],
      ["Čte můj deník umělá inteligence?", "Ne. Nic z toho, co napíšeš, neputuje samo do žádné AI služby. V plné verzi si můžeš připojit vlastního asistenta, když budeš chtít."],
    ],
  },
  final: "Na první den stačí sklenice vody.",
  footer: { label: "Pomoc a\u00a0dokumenty", privacy: "Soukromí", terms: "Podmínky", refunds: "Vrácení peněz", english: "Pomoc a\u00a0dokumenty jsou zatím v\u00a0angličtině." },
};
