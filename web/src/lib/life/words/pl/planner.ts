import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/** The month's name as it stands in “in January”: `Intl` gives the nominative. */
const IN_MONTH: Readonly<Record<string, string>> = { styczeń: 'w styczniu', luty: 'w lutym', marzec: 'w marcu', kwiecień: 'w kwietniu', maj: 'w maju', czerwiec: 'w czerwcu', lipiec: 'w lipcu', sierpień: 'w sierpniu', wrzesień: 'we wrześniu', październik: 'w październiku', listopad: 'w listopadzie', grudzień: 'w grudniu' };

export const planner = (f: FormatsIn<'pl'>): PlannerTexts => {
  const days = (count: number) => f.count(count, { one: '# dzień', few: '# dni', many: '# dni', other: '# dnia' });
  /** After „z” every number but 1 takes the genitive plural: „z 2 szklanek”. */
  const ofGlasses = (count: number) => f.count(count, { one: '# szklanki', few: '# szklanek', many: '# szklanek', other: '# szklanki' });
  const offSavedUp = (count: number) => f.count(count, { one: '# wolny dzień w zapasie', few: '# wolne dni w zapasie', many: '# wolnych dni w zapasie', other: '# wolnego dnia w zapasie' });

  return {
    areas: { body: 'Ciało', mind: 'Umysł', work: 'Praca', money: 'Pieniądze', home: 'Dom', social: 'Bliscy', growth: 'Hobby' },
    places: {
      today: 'Dziś',
      calendar: 'Kalendarz',
      goals: 'Cele',
      journal: 'Dziennik',
      library: 'Książki',
      money: 'Pieniądze',
      vision: 'Marzenia',
      notes: 'Notatki',
      reset: 'Przegląd',
      settings: 'Ustawienia',
      trophies: 'Pamiątki'
    },
    /** They answer „Jak się czujesz?” and go on after „Dziś jest mi”, and say nothing about who is asked. */
    moods: texts('Okropnie', 'Smutno', 'Okej', 'Dobrze', 'Cudownie'),
    themes: { sakura: 'Sakura', dew: 'Rosa', apricot: 'Morela', pistachio: 'Pistacja', plum: 'Wieczór' },
    categories: { home: 'Dom', food: 'Jedzenie', fun: 'Przyjemności', travel: 'Dojazdy', style: 'Ubrania', care: 'Dla siebie' },
    starters: {
      water: 'Pić wodę',
      stretch: 'Poranne rozciąganie',
      walk: 'Wyjść na spacer',
      read: 'Dziesięć stron książki',
      pages: 'Napisać kilka zdań',
      tidy: '10 minut porządków',
      cook: 'Gotować w domu',
      friend: 'Napisać do bliskich',
      move: 'Trochę ruchu',
      plants: 'Podlać kwiaty',
      practise: 'Coś poćwiczyć',
      phone: 'Łóżko bez telefonu'
    },
    currencies: {
      USD: 'Dolar amerykański',
      EUR: 'Euro',
      GBP: 'Funt brytyjski',
      AED: 'Dirham ZEA',
      AMD: 'Dram armeński',
      ARS: 'Peso argentyńskie',
      AUD: 'Dolar australijski',
      AZN: 'Manat azerski',
      BAM: 'Marka bośniacka',
      BRL: 'Real brazylijski',
      BYN: 'Rubel białoruski',
      CAD: 'Dolar kanadyjski',
      CHF: 'Frank szwajcarski',
      CLP: 'Peso chilijskie',
      COP: 'Peso kolumbijskie',
      CZK: 'Korona czeska',
      DKK: 'Korona duńska',
      GEL: 'Lari gruzińskie',
      HUF: 'Forint węgierski',
      ILS: 'Szekel izraelski',
      INR: 'Rupia indyjska',
      ISK: 'Korona islandzka',
      JPY: 'Jen japoński',
      KGS: 'Som kirgiski',
      KRW: 'Won południowokoreański',
      KZT: 'Tenge kazachskie',
      MDL: 'Lej mołdawski',
      MXN: 'Peso meksykańskie',
      NOK: 'Korona norweska',
      NZD: 'Dolar nowozelandzki',
      PEN: 'Sol peruwiański',
      PLN: 'Polski złoty',
      RON: 'Lej rumuński',
      RSD: 'Dinar serbski',
      RUB: 'Rubel rosyjski',
      SEK: 'Korona szwedzka',
      SGD: 'Dolar singapurski',
      TRY: 'Lira turecka',
      UAH: 'Hrywna ukraińska',
      UZS: 'Sum uzbecki',
      ZAR: 'Rand południowoafrykański'
    },
    scenes: {
      japan: 'Japonia',
      paris: 'Paryż',
      london: 'Londyn',
      italy: 'Włochy',
      newyork: 'Nowy Jork',
      africa: 'Safari',
      egypt: 'Egipt',
      greece: 'Grecja',
      beach: 'Plaża',
      mountains: 'Góry',
      balloons: 'Dokądkolwiek',
      birthday: 'Urodziny',
      wedding: 'Ślub',
      party: 'Impreza',
      christmas: 'Boże Narodzenie',
      concert: 'Koncert',
      baby: 'Dziecko',
      home: 'Nowy dom',
      study: 'Dyplom',
      race: 'Zawody'
    },

    common: {
      close: 'Zamknij',
      save: 'Zapisz',
      remove: 'Usuń',
      delete: 'Usuń',
      edit: 'Zmień',
      day: 'Dzień',
      lifeArea: 'Sfera życia',
      lifeAreas: 'Sfery życia',
      colour: 'Kolor',
      view: 'Widok',
      partOfTheDay: 'Pora dnia',
      untitled: 'Bez tytułu',
      nothingHere: 'Na razie nic tu nie ma',
      optionsFor: (name) => `Opcje: ${name}`,
      addEvent: 'Dodaj wydarzenie',
      addEventOn: (date) => `Dodaj wydarzenie: ${date}`,
      addBook: 'Dodaj książkę',
      dayOff: 'Dzień bez planów',
      previous: { month: 'Poprzedni miesiąc', week: 'Poprzedni tydzień', day: 'Poprzedni dzień', entry: 'Poprzedni wpis' },
      next: { month: 'Następny miesiąc', week: 'Następny tydzień', day: 'Następny dzień', entry: 'Następny wpis' }
    },

    menu: {
      label: 'Planer',
      widen: 'Rozwiń menu',
      narrow: 'Zwiń menu',
      quickAdd: 'Zanotuj',
      more: 'Więcej',
      morePlaces: 'Więcej stron',
    },

    quickAdd: {
      title: 'Zanotuj w locie',
      label: 'Co ci chodzi po głowie?',
      placeholder: (price) => `Jutro o 7 basen, kawa ${price}, zadzwonić do banku`,
      hint: 'Oddzielaj przecinkami. Z godziną będzie wydarzenie, z kwotą wydatek. Notatkę zacznij od słowa „notatka”, nawyk od słowa „nawyk”.',
      kinds: { task: 'Zadanie', event: 'Wydarzenie', expense: 'Wydatek', note: 'Notatka', habit: 'Nawyk' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Dodaj ${f.number(count)}` : 'Dodaj')
    },

    timer: {
      label: (habit) => `Minutnik: ${habit}`,
      pause: 'Pauza',
      goOn: 'Dalej',
      finish: 'Gotowe',
      cancel: 'Anuluj'
    },

    hero: {
      /** The name stays in the nominative, see docs/i18n/pl.md. */
      greetings: {
        anytime: (name) => (name ? `Cześć, ${name}` : 'Cześć'),
        morning: (name) => (name ? `Cześć, ${name}` : 'Cześć'),
        afternoon: (name) => (name ? `Dzień dobry, ${name}` : 'Dzień dobry'),
        evening: (name) => (name ? `Dobry wieczór, ${name}` : 'Dobry wieczór'),
        night: (name) => (name ? `Śpij dobrze, ${name}` : 'Śpij dobrze')
      },
      next: (title, time) => `Dalej: ${title}*, ${time}*`,
      now: (title, time) => `Teraz: ${title}*, do ${time}*`,
      today: (title) => `Dziś: ${title}`,
      tomorrow: (title, time) => `Jutro: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Jutro: ${title}`,
      over: 'To już wszystko na dziś',
      sunrise: 'Wschód słońca',
      sunset: 'Zachód słońca',
      byHour: 'Pogoda godzina po godzinie',
      timeOfDay: 'Pora dnia'
    },

    habits: {
      title: 'Codziennie po trochu',
      done: (done, all) => `Dziś ${done} z ${all}`,
      filters: { all: 'Wszystkie', Morning: 'Rano', Day: 'Dzień', Evening: 'Wieczór' },
      add: 'Dodaj nawyk',
      less: 'Mniej',
      more: 'Więcej',
      resetToday: 'Wyzeruj dzisiaj',
      gone: (name) => `Usunięto: ${name}`,
      start: (name) => `Zacznij: ${name}`,
      lastSeven: (count) => `${days(count)} z ostatnich siedmiu`,
      streak: (count) => `${days(count)} z rzędu`
    },

    habitForm: {
      newTitle: 'Dodaj nawyk',
      editTitle: 'Zmień nawyk',
      name: 'Nazwa',
      howMuch: 'Ile dziennie',
      unit: 'Czego',
      /** In a list beside any number: the nominative is the only form that never says „1 minut”. */
      units: { '': 'raz dziennie', min: 'minuty', pages: 'strony', glasses: 'szklanki', steps: 'kroki', hours: 'godziny' },
      parts: { Morning: 'Rano', Day: 'W ciągu dnia', Evening: 'Wieczorem' },
      flower: 'Wygląd',
      colours: texts('Koral', 'Morela', 'Miód', 'Łąka', 'Szałwia', 'Niebo', 'Borówka', 'Bez', 'Róża', 'Glina'),
      icon: 'Ikona',
      icons: {
        flower: 'Kwiat',
        sprout: 'Kiełek',
        person: 'Człowiek',
        pen: 'Pióro',
        target: 'Tarcza',
        message: 'Wiadomość',
        cook: 'Garnek',
        dumbbell: 'Hantel',
        droplets: 'Krople',
        moon: 'Księżyc',
        leaf: 'Liść',
        book: 'Książka',
        laptop: 'Laptop',
        sparkles: 'Iskierki',
        piggy: 'Skarbonka',
        phone: 'Telefon',
        activity: 'Puls',
        notebook: 'Zeszyt',
        languages: 'Języki',
        footprints: 'Ślady stóp',
        heart: 'Serce',
        music: 'Muzyka',
        home: 'Dom'
      },
      plant: 'Dodaj'
    },

    water: {
      title: 'Woda',
      label: (glasses, goal) => `${glasses} z ${ofGlasses(goal)}`,
      today: (glasses, goal) => `Dziś *${glasses}* z ${ofGlasses(goal)}`,
      less: 'O jedną mniej',
      pour: 'Dolej',
      changeGoal: 'Zmień cel na dzień',
      lower: 'Zmniejsz cel',
      raise: 'Zwiększ cel',
      aDayLabel: 'Szklanki dziennie',
      aDay: (count) => f.count(count, { one: 'szklanka dziennie', few: 'szklanki dziennie', many: 'szklanek dziennie', other: 'szklanki dziennie' })
    },

    mood: { title: 'Jak się czujesz?' },

    schedule: {
      title: 'W ciągu dnia',
      noon: 'Południe',
      more: (count) => `Jeszcze ${count}`,
      seeWeek: 'Cały tydzień',
      tapToAdd: 'Dotknij dowolnej godziny i wpisz pierwszy plan',
      drag: 'Przeciągnij, żeby zmienić godzinę',
      moved: { title: (title, time) => `${title}, teraz o ${time}`, text: (time) => `Było o ${time}` }
    },

    eventForm: {
      newTitle: 'Nowe wydarzenie',
      editTitle: 'Zmień wydarzenie',
      what: 'Co się szykuje?',
      from: 'Od',
      until: 'Do',
      allDay: 'Cały dzień',
      removed: 'Usunięto z kalendarza'
    },

    tasks: {
      title: 'Tylko te trzy',
      allDone: 'Na dziś wystarczy. To był dobry dzień.',
      left: (count) => `Jeszcze ${count} i masz wolne`,
      moveUp: 'Wyżej',
      moveDown: 'Niżej',
      doLater: 'Odłóż na później',
      task: 'Zadanie',
      add: 'Coś ważnego',
      later: 'Później',
      makeRoom: 'Skończ albo odłóż jedno z trzech, a zrobi się miejsce.',
      done: (task) => `Zrobione: ${task}`,
      toToday: 'Weź na dziś',
      toTodayLabel: (task) => `Weź na dziś: ${task}`,
      removeLabel: (task) => `Usuń: ${task}`,
      addLater: 'Zapisz na później'
    },

    sleep: {
      title: 'Sen',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0h ${minutes}\u00a0min` : `${hours}\u00a0h`),
      ofSleep: 'snu',
      notAdded: 'Jeszcze nie wpisano',
      notAddedOn: (weekday) => `${weekday}, jeszcze nie wpisano`,
      nights: 'Ostatnie siedem nocy',
      night: (weekday, from, to) => `${weekday}, od ${from} do ${to}`,
      bedtime: 'Zasypiam',
      wakeUp: 'Wstaję',
      addThese: 'Dotknij, jeśli tak było, albo przesuń',
      addMore: 'Wpisz kilka nocy, a zobaczysz, jak ci się śpi.',
      steady: (minutes) => `Zasypiasz prawie o tej samej porze, plus minus ${minutes}\u00a0min.`,
      wanders: (minutes) => `Zasypiasz raz wcześniej, raz później, plus minus ${minutes}\u00a0min.`
    },

    books: {
      title: 'Półka z książkami',
      readThisYear: (count) => `${count}\u00a0w\u00a0tym\u00a0roku`,
      openLibrary: 'Otwórz wszystkie książki',
      alsoReading: 'Czytam też',
      pageOf: (page, pages) => `Strona ${page} z ${pages}`,
      of: (pages) => `z ${pages}`,
      shelves: { now: 'Czytam', want: 'W kolejce', done: 'Przeczytane' },
      shelf: 'Półka',
      page: 'Strona',
      pages: 'Liczba stron',
      stars: 'Gwiazdki',
      star: (stars) => f.count(stars, { one: '# gwiazdka', few: '# gwiazdki', many: '# gwiazdek', other: '# gwiazdki' }),
      remove: 'Zdejmij z półki',
      removed: 'Zdjęto z półki',
      bookTitle: 'Tytuł',
      author: 'Kto napisał',
      cover: 'Obrazek na okładce',
      pictures: { waves: 'Fale', sun: 'Słońce', hill: 'Wzgórza', dot: 'Kropki', arch: 'Łuk' },
      colours: texts('Niebieski', 'Miodowy', 'Malinowy', 'Morski', 'Czerwony', 'Zielony', 'Nocny', 'Liliowy', 'Kremowy'),
      add: 'Dodaj książkę'
    },

    breathe: {
      title: 'Weź oddech',
      secondsLeft: (seconds) => `${seconds}\u00a0s`,
      start: 'Start',
      startLabel: 'Zacznij oddychać',
      stop: 'Zakończ',
      phases: { In: 'Wdech', Hold: 'Pauza', Out: 'Wydech' },
      pattern: 'Rytm',
      patterns: { Calm: 'Spokój', Focus: 'Skupienie', Sleep: 'Sen' }
    },

    balance: {
      title: 'Co wypełnia tydzień',
      label: 'Ostatnie siedem dni według sfer życia',
      nothing: (area) => `${area}: na razie nic`,
      share: (area, share) => `${area}: ${f.percent(share)} w tym tygodniu`
    },

    inARow: { days, offSavedUp },

    daysCounted: {
      title: 'Dzień po dniu',
      label: (count) => f.count(count, { one: '# dzień, w którym coś się udało', few: '# dni, w których coś się udało', many: '# dni, w których coś się udało', other: '# dnia, w którym coś się udało' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Notatki', all: 'Wszystkie notatki', write: 'Napisz' },
    boardPeek: { title: 'Kiedyś, ale niedługo' },

    countdown: {
      title: 'Na co czekasz?',
      /** Days, not nights: „Kioto, 94 noce” would be how long the trip is. */
      sleeps: (count) => f.count(count, { one: 'dzień', few: 'dni', many: 'dni', other: 'dnia' }),
      today: 'To dziś',
      change: (title) => `Zmień: ${title}`,
      add: 'Dodaj coś, na co czekasz',
      placeholder: 'Paryż, ślub, koncert…',
      what: 'Na co czekasz?',
      date: 'Data',
      picture: 'Obrazek'
    },

    calendar: {
      today: 'Dziś',
      views: { Month: 'Miesiąc', Week: 'Tydzień', Day: 'Dzień', Agenda: 'Lista' },
      add: 'Wydarzenie',
      addShort: 'Dodaj',
      allDay: 'Cały dzień',
      allDayRow: 'cały dzień',
      addAllDayOn: (date) => `Dodaj wydarzenie na cały dzień: ${date}`,
      keys: 'Strzałki przesuwają wydarzenie, a z klawiszem Shift zmieniają jego długość.',
      hours: 'Godziny',
      clearWeek: 'Tydzień bez planów',
      weekDays: 'Dni tego tygodnia',
      withEvents: (date, events) => `${date}, ${f.count(events, { one: '# wydarzenie', few: '# wydarzenia', many: '# wydarzeń', other: '# wydarzenia' })}`,
      more: (count) => `+${count}`
    },

    goals: {
      title: 'Śpiesz się powoli',
      sub: (goals, reached) => `${f.count(goals, { one: '# cel', few: '# cele', many: '# celów', other: '# celu' })}, osiągnięte: ${f.number(reached)}`,
      views: { cards: 'Wszystkie', areas: 'Według sfer' },
      add: 'Cel',
      empty: 'Nie ma jeszcze celów',
      plant: 'Nowy cel',
      noArea: 'Bez sfery',
      /** A calendar is drawn beside it. No „do”: it would need the genitive, and people write dates of their own. */
      by: (date) => date,
      quoted: (why) => `„${why}”`,
      addStep: 'Dodaj krok',
      addStepTo: (goal) => `Dodaj krok do celu: ${goal}`,
      rest: (count) => `Jeszcze ${f.number(count)}`,
      /** Not „z”: the unit would need the genitive, „z 2 piosenek”. */
      progress: (done, all) => `*${done}* / ${all}`,
      less: (goal) => `Mniej: ${goal}`,
      more: (goal) => `Więcej: ${goal}`
    },

    journal: {
      title: 'Jak minął dzień?',
      written: (count) => `${days(count)} w dzienniku.`,
      lookingBack: 'Jak to było',
      today: 'Dziś',
      date: (weekday, date) => `${weekday}, ${date}`,
      feels: 'Dziś jest mi',
      remember: 'Warto zapamiętać',
      prompts: texts('Sukces, choćby malutki', 'Komu chcesz podziękować', 'Co można puścić wolno'),
      rest: 'Cała reszta',
      start: 'Zacznij od środka',
      save: 'Zapisz',
      saved: { title: 'Bezpiecznie schowane', text: 'Będzie tu czekać, gdy zechcesz do tego wrócić.' },
      back: 'Wróć do dzisiaj',
      recent: 'Ostatnie wpisy',
      onlyMood: 'Tylko nastrój',
      month: 'Miesiąc w nastrojach',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'jest wpis',
      entries: 'Wpisy',
      average: 'Średnio',
      lovely: 'Cudowne dni'
    },

    library: {
      title: 'Ulubiona półka',
      sub: (read, waiting, pages) => `Przeczytane: ${read}, w kolejce: ${waiting}. ${f.count(pages, { one: '# strona', few: '# strony', many: '# stron', other: '# strony' })} do tej pory.`,
      add: 'Książka',
      open: 'Teraz otwarte',
      read: (count) => `Przeczytane: ${count}`,
      someday: (count) => `W kolejce: ${count}`,
      choose: 'Wybierz za mnie',
      empty: 'Półka czeka'
    },

    money: {
      title: 'Pieniądze',
      quietDays: (count) => f.count(count, { one: '# spokojny dzień w tym miesiącu', few: '# spokojne dni w tym miesiącu', many: '# spokojnych dni w tym miesiącu', other: '# spokojnego dnia w tym miesiącu' }),
      add: 'Wydatek',
      ask: 'Ile możesz wydać w tym miesiącu?',
      canSpend: (month) => `Możesz jeszcze wydać ${IN_MONTH[month] ?? month}`,
      over: 'ponad plan',
      /** The month comes in the nominative. „Za” takes the accusative, which looks the same for all twelve; „w” would need „grudniu”. */
      leftIn: (month) => `oszczędności za ${month}`,
      overIn: (month) => `ponad plan za ${month}`,
      toGo: (count) => `Jeszcze ${days(count)}`,
      spentOf: (spent, budget) => `Wydane: ${spent} z *${budget}*`,
      change: (amount) => `Zmień: ${amount}`,
      moreThanOnHand: 'To więcej, niż teraz masz.',
      aDay: (amount) => `${amount} dziennie`,
      split: 'Podziel na kategorie',
      forMonth: (month) => `za ${month}`,
      spentIn: (month) => `Wydatki za ${month}`,
      byDay: (month) => `Wydatki za ${month}, dzień po dniu`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Budżety',
      budgetOf: (category) => `Budżet na miesiąc: ${category}`,
      findPicture: 'Znajdź ikonę',
      newCategory: 'Nowa kategoria',
      noCategory: 'Bez kategorii',
      limitsTogether: 'Limity razem',
      limit: 'Limit na miesiąc',
      setLimit: 'Ustaw limit',
      quiet: 'Spokojne dni, bez wydatków',
      /** Stands right behind a large number: a second one may not follow at once. */
      quietStreak: (count) => `teraz z rzędu: ${count}`,
      quietKinds: { quiet: 'bez wydatków', spent: 'były wydatki', unknown: 'nie wiadomo' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Ostatnie 6 miesięcy',
      down: (share) => `O *${f.percent(share)}* mniej niż w zeszłym miesiącu do tego dnia`,
      up: (share) => `O *${f.percent(share)}* więcej niż w zeszłym miesiącu do tego dnia`,
      search: 'Szukaj we wszystkich wydatkach',
      found: 'Znaleziono',
      notFound: 'Nic nie znaleziono.',
      latest: 'Wydatki',
      remove: (name) => `Usuń: ${name}`,
      removed: 'Wydatek usunięty',
      nothing: 'Na razie bez wydatków.',
      showAll: (count) => `Pokaż wszystkie (${count})`
    },

    accounts: {
      title: 'Moje pieniądze',
      onHand: 'pod ręką',
      checked: (date) => `sprawdzone ${date}`,
      add: 'Dodaj konto',
      why: 'i zobacz, ile masz razem pieniędzy',
      more: (count) => `Jeszcze ${count}`,
      fewer: 'Pokaż mniej',
      aside: (names) => `Odłożone: ${names}`,
      noRate: (names) => `Poza sumą, brak kursu: ${names}`,
      ratesFrom: (date) => `Według kursu z ${date}`,
      kinds: { cash: 'Gotówka', card: 'Karta', savings: 'Oszczędności', invest: 'Inwestycje' },
      newTitle: 'Nowe konto',
      name: 'Nazwa',
      kind: 'Rodzaj',
      currency: 'Waluta',
      howMuch: 'Ile tam teraz jest?',
      setAside: 'Odłożone, nie do wydawania',
      fillIn: 'Wpisz stan',
      correct: 'Popraw saldo',
      transfer: 'Przelej',
      transferTitle: 'Przelej pieniądze',
      from: 'Skąd',
      to: 'Dokąd',
      leaves: 'Ile',
      arrives: 'Ile dotrze',
      bothAmounts: 'Dla tych walut nie ma kursu. Wpisz obie kwoty.',
      opening: 'Na początku',
      unwritten: 'Niezapisane',
      income: 'Przychód',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Twój kurs',
      rateHint: 'Puste pole: kurs banków',
      removed: 'Konto usunięte',
      closed: 'Konto zamknięte',
      reopen: 'Otwórz ponownie'
    },

    expenseForm: {
      title: 'Nowy wydatek',
      amount: 'Kwota',
      what: 'Na co?',
      kind: 'Kategoria',
      save: 'Zapisz',
      saved: (amount) => `Zapisane: ${amount}`,
      nameless: 'Wydatek',
      newIncome: 'Nowy przychód',
      source: 'Skąd?',
      addIncome: 'Zapisz przychód',
      inMain: (sign) => `To samo w ${sign}`
    },

    board: {
      title: 'Kiedyś, ale niedługo',
      howPhone: 'Przytrzymaj, żeby przesunąć. Dotknij, żeby podpisać.',
      how: 'Przesuwaj, aż poczujesz, że to twoje. Kliknij dwa razy, żeby podpisać.',
      words: 'Słowa',
      photo: 'Zdjęcie',
      choosePhoto: 'Wybierz zdjęcie',
      refused: { title: 'Tego obrazka nie da się otworzyć', text: 'Spróbuj z plikiem JPEG albo PNG.' },
      removed: 'Zdjęto z tablicy',
      empty: 'Pusta ściana',
      pinPhoto: 'Przypnij zdjęcie',
      yourWords: 'Twoje słowa',
      caption: 'Dodaj podpis',
      wordsLabel: (text) => `Słowa: ${text}`,
      pictureLabel: (text) => `Obrazek: ${text}`,
      turn: 'Obróć',
      resize: 'Zmień rozmiar',
      write: 'Napisz'
    },

    notes: {
      title: 'Luźne myśli',
      sub: 'Wszystko, czego nie chcesz zapomnieć.',
      add: 'Notatka',
      search: 'Szukaj w notatkach',
      all: 'Wszystkie',
      pinned: 'Przypięte',
      pin: (title) => `Przypnij: ${title}`,
      notFound: 'Nie ma tego w żadnej notatce.',
      noneHere: 'Na razie nie ma tu notatek.',
      empty: 'Jeszcze ani jednej luźnej myśli',
      write: 'Napisz notatkę',
      justNow: 'przed chwilą',
      minutesAgo: (minutes) => f.count(minutes, { one: 'minutę temu', few: '# minuty temu', many: '# minut temu', other: '# minuty temu' }),
      hoursAgo: (hours) => f.count(hours, { one: 'godzinę temu', few: '# godziny temu', many: '# godzin temu', other: '# godziny temu' }),
      daysAgo: (count) => f.count(count, { one: 'dzień temu', few: '# dni temu', many: '# dni temu', other: '# dnia temu' })
    },

    checkIn: {
      eyebrow: (week) => `Przegląd tygodnia, ${week}`,
      title: 'Poukładaj tydzień',
      sub: 'Kwadrans bez pośpiechu, raz w tygodniu.',
      steps: texts('Wyrzuć to z głowy', 'Obejrzyj się za siebie', 'Co rośnie', 'Nowy tydzień', 'Jedno zdanie'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `Krok ${step} z ${steps}`,
      back: 'Wstecz',
      next: 'Dalej',
      finish: 'Tydzień na półkę',
      emptied: (things) => f.count(things, { one: 'O jedną rzecz mniej w głowie', few: 'O # rzeczy mniej w głowie', many: 'O # rzeczy mniej w głowie', other: 'O # rzeczy mniej w głowie' }),
      pockets: 'Wszystko, co jeszcze chodzi ci po głowie. Z każdej linijki będzie zadanie.',
      pocketsLabel: 'Wszystko, co jeszcze chodzi ci po głowie',
      pocketsExample: 'Odpisać Ani\nUmówić dentystę\nTen dziwny dźwięk w lodówce',
      ofHabits: 'nawyków',
      days: 'dni',
      tasks: (count) => f.count(count, { one: 'zadanie', few: 'zadania', many: 'zadań', other: 'zadania' }),
      daysOf: (done, all) => `${done} z ${all}`,
      noHabits: 'Jeszcze bez nawyków.',
      plantHabit: 'Dodaj nawyk',
      remember: 'Co chcesz zapamiętać?',
      rememberExample: 'Światło we wtorek, tamta zupa, ten telefon',
      focus: 'Na nowy tydzień',
      focusOn: (goal) => `Weź na nowy tydzień: ${goal}`,
      inFocus: 'W nowym tygodniu',
      noGoals: 'Nie ma jeszcze celów.',
      steer: 'Jedna myśl na cały tydzień',
      steerLine: 'Jedna myśl na cały tydzień.',
      steerExample: 'Więcej spacerów'
    },

    trophies: {
      eyebrow: 'Pamiątki',
      title: 'Półka małych zwycięstw',
      sub: (won, all) => `Zebrane: ${won} z ${all}`,
      inARow: 'Z rzędu',
      days: (count) => f.count(count, { one: 'dzień', few: 'dni', many: 'dni', other: 'dnia' }),
      covers: 'Odpuścisz dzień? Zastąpi go wolny dzień.',
      daysOff: (count) => (count ? offSavedUp(count) : 'Brak wolnych dni w zapasie'),
      earn: 'Jeden za każde siedem dni z rzędu.',
      medals: { bronze: 'Brąz', silver: 'Srebro', gold: 'Złoto' },
      medalCount: (medal, won, all) => `${medal} ${won}/${all}`
    },

    area: {
      sub: (habits, goals) =>
        [
          f.count(habits, { one: '# nawyk', few: '# nawyki', many: '# nawyków', other: '# nawyku' }),
          f.count(goals, { one: '# cel', few: '# cele', many: '# celów', other: '# celu' })
        ].join(', '),
      plant: 'Dodaj nawyk'
    },

    settings: {
      title: 'Twój kąt, twoje zasady',
      notSaved: 'Tutaj nic się nie zapisuje.',
      name: 'Twoje imię',
      colours: 'Kolory',
      language: 'Język',
      money: 'Pieniądze',
      currency: 'Waluta',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Niebo',
      followTime: 'Niebo jak teraz za oknem',
      skyText: 'Po wyłączeniu w dolinie zawsze jest pogodny ranek. Plan dnia i tak trzyma się zegara.',
      startOver: 'Zacznij od nowa',
      clears: 'Wymaże wszystko, także na twoich innych urządzeniach.',
      clearsDemo: 'Przywróci przykład i wymaże twoje zmiany.',
      reset: 'Zresetuj wszystko',
      sure: 'Wymazać wszystko?',
      reallySure: 'Na pewno? Tego nie da się cofnąć.',
      keep: 'Zostaw, jak jest',
      yes: 'Tak, od nowa',
      clear: 'Wymaż wszystko',
      sampleBack: 'Przykład wrócił na miejsce',
      fresh: 'Czysta kartka',
      seeFilled: 'Zobacz wypełniony planer'
    }
  };
};
