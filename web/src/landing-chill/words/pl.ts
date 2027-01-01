import type { Words } from "./shape";

export const pl: Words = {
  language: "Polski",
  meta: {
    title: "Chill Planner, planer dla osób, które rzucają planery",
    description: "Jedna przytulna aplikacja na twoje dni, pieniądze i\u00a0nastrój. Odpuścisz jeden dzień i\u00a0nic nie zwiędnie.",
  },
  nav: { label: "Menu główne", features: "Co w\u00a0środku", price: "Cena", questions: "Pytania", language: "Język" },
  signIn: { ask: "Masz już planer?", link: "Zaloguj się" },
  buy: {
    button: "Biorę za 9,99\u00a0$",
    promise: ["Jedna płatność.", "Bez abonamentu.", "7\u00a0dni\u00a0na\u00a0zwrot\u00a0pieniędzy."],
    price: "9,99\u00a0$",
    once: "Raz i\u00a0na zawsze.",
  },
  hero: {
    title: "Planer dla osób,",
    accent: "które rzucają planery.",
    text: "Jedna przytulna aplikacja na twoje dni, pieniądze i\u00a0nastrój. Odpuścisz jeden dzień i\u00a0nic nie zwiędnie.",
    tryIt: "Wypróbuj",
    picture: "Strona Dziś w Chill Planner: powitanie nad jeziorem, gdzie nawyki rosną jak kwiaty, i trzy zadania na dziś",
  },

  places: {
    today: "Dziś",
    text: "Wybierz miejsce. Cały planer się tam przeniesie.",
    all: "16 miejsc, wszystkie w cenie.",
    label: "Miejsca",
    next: "Przejdź do następnego miejsca",
    names: {
      light: ["Jasny", "nad jeziorem."],
      ann: ["Ann", "w zamku w chmurach."],
      blossom: ["Sakura", "pod kwitnącymi wiśniami."],
      halloween: ["Halloween", "w nawiedzonym dworze."],
      mint: ["Mięta", "na dnie morza."],
      christmas: ["Boże Narodzenie", "w zaśnieżonej wiosce."],
      lavender: ["Lawenda", "na polu lawendy."],
      neon: ["Neon", "w neonowym mieście."],
      forest: ["Las", "w głębi lasu."],
      midnight: ["Północ", "ponad chmurami."],
      paper: ["Papier", "na kartach szkicownika."],
      nordic: ["Nordycki", "w porcie na północy."],
      espresso: ["Espresso", "w kawiarni na rogu."],
      olive: ["Oliwka", "nad ciepłym morzem."],
      oled: ["OLED", "w kosmosie."],
      dark: ["Ciemny", "nad jeziorem nocą."],
    },
  },

  grow: {
    title: "Małe rzeczy, prawie codziennie.",
    text: "Odhacz coś i patrz, jak rośnie. Odpuścisz kilka dni, a i tak zakwitnie.",
  },
  midway: "Czujesz, że zrobiło się trochę lżej? O\u00a0to właśnie chodzi.",

  weather: {
    title: "Na dworze deszcz? Tu też pada.",
    text: "Planer może pokazywać prawdziwą pogodę, tam, gdzie jesteś.",
    label: "Pogoda",
    skies: { clear: "Słońce", cloudy: "Chmury", rain: "Deszcz", snow: "Śnieg", thunder: "Burza" },
  },

  mood: {
    title: "No i\u00a0jak minął dzień?",
    text: "Wystarczy jedno dotknięcie.",
  },

  money: {
    title: "Stać mnie na to?",
    text: "Zapisuj, na co wydajesz. Planer policzy resztę.",
    label: "Spróbuj",
    spends: [
      ["Bilet na koncert", 43, "fun"],
      ["Kwiatek do domu", 26, "home"],
      ["Fryzjer", 31, "care"],
      ["Planszówka", 19, "fun"],
    ],
  },

  board: { title: "Przypnij to, o\u00a0czym marzysz.", text: "Śmiało, przesuwaj." },

  care: { title: "Odpoczynek też jest na liście." },

  calendar: {
    title: "Znajdź w\u00a0tygodniu miejsce dla siebie.",
    text: "Praca już tam jest. Kalendarz, zadania i nawyki są w jednym miejscu, więc zostaje też miejsce dla ciebie.",
    picture: "Tydzień w kalendarzu: w ciągu dnia praca, a wokół niej basen, ceramika, kolacja u mamy i wieczór jazzowy",
  },

  capture: {
    title: "Jedno zdanie i\u00a0masz to z\u00a0głowy.",
    text: "Pisz byle jak. Samo się poukłada.",
    label: "Zanotuj w locie",
    sample: "farba do drzwi 24\u00a0$, podlewać paprocie co wieczór, kino w sobotę o 20:00, naprawić dzwonek",
    private: "Tego, co tu wpiszesz, nigdzie nie wysyłamy.",
  },

  also: {
    title: "I\u00a0jeszcze w\u00a0środku",
    notes: [
      ["Kolacja, która zawsze się udaje", "Pieczone pomidory, biała fasola, dużo oliwy. Chleb. I nie zapomnieć o cytrynie."],
      ["Mama mówi", "Zacząć od nowa można i o czwartej po południu. Dzień się nie obrazi."],
      ["Do nauczenia na gitarze", "Blackbird, Małgośka, ta, którą nuci Teo"],
    ],
  },

  price: {
    title: "Jedna niska cena. Drugiego rachunku nie będzie.",
    compared: "Osobne aplikacje do tego wszystkiego mogą kosztować ponad 100\u00a0$ rocznie.",
    included: [
      ["calendar", "Kalendarz, zadania, nawyki, cele"],
      ["library", "Pieniądze i\u00a0książki"],
      ["journal", "Dziennik, nastrój, notatki, tablica marzeń"],
      ["devices", "Telefon i laptop. Aktualizacje w cenie."],
    ],
    picture: "Strona z pieniędzmi na telefonie",
    levels: {
      title: "Dwa rozmiary, jeden planer",
      text: "Za 9,99\u00a0$ masz cały planer. Większy jest dla osób, które mają już plany w innych aplikacjach.",
      chill: ["Chill Planner", "9,99\u00a0$ raz"],
      full: ["Pełna wersja", "29\u00a0$ rocznie albo na zawsze od 49\u00a0$"],
      rows: [
        ["Dziś, nawyki, kalendarz, zadania, przypomnienia", true, true],
        ["Pieniądze, dziennik, książki, cele, notatki, tablica marzeń", true, true],
        ["Wszystkie 16 miejsc", true, true],
        ["Telefon i laptop, zawsze zgodne", true, true],
        ["Miejsce na zdjęcia i pliki", "1\u00a0GB", "10\u00a0GB"],
        ["Twój kalendarz Google, Outlook lub iCloud w środku", false, true],
        ["Może w nim pracować twój asystent AI", false, true],
        ["Import z TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Zmiana zdania i zwrot całej kwoty", "7\u00a0dni", "30\u00a0dni"],
      ],
      yes: "Tak",
      no: "Nie",
      later: "Zacznij od mniejszego. Jeśli kiedyś zechcesz większy, dopłacisz tylko różnicę, a ją też można odzyskać przez 30\u00a0dni.",
    },
  },

  sheet: {
    title: "Twój spokojny kącik.",
    close: "Zamknij",
    reasons: ["Dni, pieniądze i\u00a0nastrój razem", "Na telefonie i laptopie, wszędzie to samo", "Jedna płatność, aktualizacje w\u00a0cenie"],
    tax: "VAT w\u00a0cenie.",
    provider: "Sprzedaje {seller}.",
    toForm: "Przejdź do bezpiecznej płatności",
    loading: "Przygotowujemy formularz płatności",
    owned: { title: "Masz już swój planer.", text: "Czeka na ciebie.", button: "Otwórz mój planer" },
    declined: "Płatność nie przeszła i\u00a0nic nie zostało pobrane. Spróbuj ponownie albo wybierz inny sposób.",
    failed: { title: "Nie udało się otworzyć płatności.", text: "Nic nie zostało pobrane. Spróbuj za chwilę jeszcze raz albo napisz do nas.", button: "Spróbuj ponownie" },
  },

  questions: {
    title: "Zanim zapytasz",
    items: [
      ["Jak wejść po zapłaceniu?", "Planer otworzy się od razu. Na innych urządzeniach zaloguj się adresem e-mail i\u00a0sześciocyfrowym kodem."],
      ["Czy muszę coś instalować?", "Nie. Planer otwiera się w przeglądarce telefonu i laptopa i wszędzie jest taki sam."],
      ["Czy mój dziennik jest prywatny?", "Jest zapisany na naszym serwerze, żeby był na wszystkich twoich urządzeniach. Nie czytamy go, nie sprzedajemy i\u00a0nikomu nie pokazujemy."],
      ["Czy mogę dostać zwrot pieniędzy?", "Tak, całej kwoty. Napisz do nas w\u00a0ciągu 7\u00a0dni."],
      ["Czy sztuczna inteligencja czyta moje wpisy?", "Nie. Nic z tego, co piszesz, nie trafia samo do usług AI. W pełnej wersji możesz podłączyć własnego asystenta, jeśli chcesz."],
    ],
  },
  final: "Zacznij od szklanki wody.",
  footer: { label: "Pomoc i\u00a0dokumenty", privacy: "Prywatność", terms: "Regulamin", refunds: "Zwroty", english: "Pomoc i\u00a0dokumenty są na razie po angielsku." },
};
