import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/** The month's name as it stands in “in January”: `Intl` gives the nominative. */
const IN_MONTH: Readonly<Record<string, string>> = { január: 'januári', február: 'februári', marec: 'marci', apríl: 'apríli', máj: 'máji', jún: 'júni', júl: 'júli', august: 'auguste', september: 'septembri', október: 'októbri', november: 'novembri', december: 'decembri' };

export const planner = (f: FormatsIn<'sk'>): PlannerTexts => {
  const days = (count: number) => f.count(count, { one: '# deň', few: '# dni', many: '# dňa', other: '# dní' });
  /** After „z“ every number but 1 takes the genitive plural: „z 2 pohárov“. */
  const ofGlasses = (count: number) => f.count(count, { one: '# pohára', few: '# pohárov', many: '# pohára', other: '# pohárov' });
  const offSavedUp = (count: number) => f.count(count, { one: '# voľný deň v zásobe', few: '# voľné dni v zásobe', many: '# voľného dňa v zásobe', other: '# voľných dní v zásobe' });

  return {
    areas: { body: 'Telo', mind: 'Myseľ', work: 'Práca', money: 'Peniaze', home: 'Domov', social: 'Blízki', growth: 'Záľuby' },
    places: {
      today: 'Dnes',
      calendar: 'Kalendár',
      goals: 'Ciele',
      journal: 'Denník',
      library: 'Knihy',
      money: 'Peniaze',
      vision: 'Nástenka',
      notes: 'Poznámky',
      reset: 'Ohliadnutie',
      settings: 'Nastavenia',
      trophies: 'Poklady'
    },
    /** They answer „Ako ti je?“ and stand behind „Nálada dnes“, and say nothing about who is asked. */
    moods: texts('Hrozne', 'Smutno', 'Ujde to', 'Dobre', 'Nádherne'),
    themes: { sakura: 'Sakura', dew: 'Rosa', apricot: 'Marhuľa', pistachio: 'Pistácia', plum: 'Večer' },
    categories: { home: 'Bývanie', food: 'Jedlo', fun: 'Radosti', travel: 'Doprava', style: 'Oblečenie', care: 'Pre seba' },
    starters: {
      water: 'Piť vodu',
      stretch: 'Ranný strečing',
      walk: 'Prejsť sa vonku',
      read: 'Prečítať desať strán',
      pages: 'Napísať pár riadkov',
      tidy: 'Desať minút upratovať',
      cook: 'Navariť si doma',
      friend: 'Napísať blízkym',
      move: 'Trochu sa hýbať',
      plants: 'Poliať kvety',
      practise: 'Niečo si precvičiť',
      phone: 'Spať bez mobilu'
    },
    currencies: {
      USD: 'Americký dolár',
      EUR: 'Euro',
      GBP: 'Britská libra',
      AED: 'Dirham SAE',
      AMD: 'Arménsky dram',
      ARS: 'Argentínske peso',
      AUD: 'Austrálsky dolár',
      AZN: 'Azerbajdžanský manat',
      BAM: 'Bosnianska marka',
      BRL: 'Brazílsky real',
      BYN: 'Bieloruský rubeľ',
      CAD: 'Kanadský dolár',
      CHF: 'Švajčiarsky frank',
      CLP: 'Čilské peso',
      COP: 'Kolumbijské peso',
      CZK: 'Česká koruna',
      DKK: 'Dánska koruna',
      GEL: 'Gruzínske lari',
      HUF: 'Maďarský forint',
      ILS: 'Izraelský šekel',
      INR: 'Indická rupia',
      ISK: 'Islandská koruna',
      JPY: 'Japonský jen',
      KGS: 'Kirgizský som',
      KRW: 'Juhokórejský won',
      KZT: 'Kazašské tenge',
      MDL: 'Moldavský lei',
      MXN: 'Mexické peso',
      NOK: 'Nórska koruna',
      NZD: 'Novozélandský dolár',
      PEN: 'Peruánsky sol',
      PLN: 'Poľský zlotý',
      RON: 'Rumunský lei',
      RSD: 'Srbský dinár',
      RUB: 'Ruský rubeľ',
      SEK: 'Švédska koruna',
      SGD: 'Singapurský dolár',
      TRY: 'Turecká líra',
      UAH: 'Ukrajinská hrivna',
      UZS: 'Uzbecký sum',
      ZAR: 'Juhoafrický rand'
    },
    scenes: {
      japan: 'Japonsko',
      paris: 'Paríž',
      london: 'Londýn',
      italy: 'Taliansko',
      newyork: 'New York',
      africa: 'Safari',
      egypt: 'Egypt',
      greece: 'Grécko',
      beach: 'Pláž',
      mountains: 'Hory',
      balloons: 'Kamkoľvek',
      birthday: 'Narodeniny',
      wedding: 'Svadba',
      party: 'Oslava',
      christmas: 'Vianoce',
      concert: 'Koncert',
      baby: 'Bábätko',
      home: 'Nový domov',
      study: 'Promócie',
      race: 'Preteky'
    },

    common: {
      close: 'Zavrieť',
      save: 'Uložiť',
      remove: 'Odstrániť',
      delete: 'Vymazať',
      edit: 'Upraviť',
      day: 'Deň',
      lifeArea: 'Oblasť života',
      lifeAreas: 'Oblasti života',
      colour: 'Farba',
      view: 'Zobrazenie',
      partOfTheDay: 'Časť dňa',
      untitled: 'Bez názvu',
      nothingHere: 'Zatiaľ tu nič nie je',
      optionsFor: (name) => `Možnosti: ${name}`,
      addEvent: 'Pridať udalosť',
      addEventOn: (date) => `Pridať udalosť: ${date}`,
      addBook: 'Pridať knihu',
      dayOff: 'Deň bez plánov',
      previous: { month: 'Predchádzajúci mesiac', week: 'Predchádzajúci týždeň', day: 'Predchádzajúci deň', entry: 'Predchádzajúci zápis' },
      next: { month: 'Ďalší mesiac', week: 'Ďalší týždeň', day: 'Ďalší deň', entry: 'Ďalší zápis' }
    },

    menu: {
      label: 'Diár',
      widen: 'Rozbaliť menu',
      narrow: 'Zbaliť menu',
      quickAdd: 'Zapísať',
      more: 'Viac',
      morePlaces: 'Ďalšie stránky',
    },

    quickAdd: {
      title: 'Rýchlo si zapíš',
      label: 'Čo máš v hlave?',
      placeholder: (price) => `Zajtra o 7 plávanie, káva ${price}, zavolať do banky`,
      hint: 'Oddeľuj čiarkou. Pripíš čas a bude z toho udalosť, pripíš sumu a bude z toho výdavok. Poznámku začni slovom „poznámka“, návyk slovom „návyk“.',
      kinds: { task: 'Úloha', event: 'Udalosť', expense: 'Výdavok', note: 'Poznámka', habit: 'Návyk' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Pridať ${f.number(count)}` : 'Pridať')
    },

    timer: {
      label: (habit) => `Časovač: ${habit}`,
      pause: 'Pauza',
      goOn: 'Pokračovať',
      finish: 'Hotovo',
      cancel: 'Zrušiť'
    },

    hero: {
      greetings: {
        anytime: (name) => (name ? `Ahoj, ${name}` : 'Ahoj'),
        morning: (name) => (name ? `Ahoj, ${name}` : 'Ahoj'),
        afternoon: (name) => (name ? `Krásne popoludnie, ${name}` : 'Krásne popoludnie'),
        evening: (name) => (name ? `Pokojný večer, ${name}` : 'Pokojný večer'),
        night: (name) => (name ? `Dobrú noc, ${name}` : 'Dobrú noc')
      },
      next: (title, time) => `Potom: ${title}*, ${time}*`,
      now: (title, time) => `Teraz: ${title}*, do ${time}*`,
      today: (title) => `Dnes: ${title}`,
      tomorrow: (title, time) => `Zajtra: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Zajtra: ${title}`,
      over: 'To je na dnes všetko',
      sunrise: 'Východ slnka',
      sunset: 'Západ slnka',
      byHour: 'Počasie po hodinách',
      timeOfDay: 'Časť dňa'
    },

    habits: {
      title: 'Každý deň kúsok',
      done: (done, all) => `Dnes ${done} z ${all}`,
      filters: { all: 'Všetko', Morning: 'Ráno', Day: 'Deň', Evening: 'Večer' },
      add: 'Pridať návyk',
      less: 'Menej',
      more: 'Viac',
      resetToday: 'Vynulovať dnešok',
      gone: (name) => `Odstránené: ${name}`,
      start: (name) => `Začať: ${name}`,
      lastSeven: (count) => `${days(count)} z posledných siedmich`,
      streak: (count) => (count === 1 ? 'Prvý deň' : `${days(count)} za sebou`)
    },

    habitForm: {
      newTitle: 'Pridať návyk',
      editTitle: 'Upraviť návyk',
      name: 'Názov',
      howMuch: 'Koľko denne',
      unit: 'Jednotka',
      /** In a list beside any number: „1 × denne“ and „5 × denne“ are both right. */
      units: { '': '× denne', min: 'minúty', pages: 'strany', glasses: 'poháre', steps: 'kroky', hours: 'hodiny' },
      parts: { Morning: 'Ráno', Day: 'Cez deň', Evening: 'Večer' },
      flower: 'Vzhľad',
      colours: texts('Koral', 'Marhuľa', 'Med', 'Lúka', 'Šalvia', 'Obloha', 'Čučoriedka', 'Orgován', 'Ruža', 'Hlina'),
      icon: 'Ikona',
      icons: {
        flower: 'Kvet',
        sprout: 'Klíčok',
        person: 'Postava',
        pen: 'Pero',
        target: 'Terč',
        message: 'Správa',
        cook: 'Hrniec',
        dumbbell: 'Činka',
        droplets: 'Kvapky',
        moon: 'Mesiac',
        leaf: 'List',
        book: 'Kniha',
        laptop: 'Notebook',
        sparkles: 'Iskričky',
        piggy: 'Prasiatko na peniaze',
        phone: 'Telefón',
        activity: 'Pulz',
        notebook: 'Zošit',
        languages: 'Jazyky',
        footprints: 'Stopy',
        heart: 'Srdce',
        music: 'Hudba',
        home: 'Dom'
      },
      plant: 'Pridať'
    },

    water: {
      title: 'Voda',
      label: (glasses, goal) => `${glasses} z ${ofGlasses(goal)}`,
      today: (glasses, goal) => `Dnes *${glasses}* z ${ofGlasses(goal)}`,
      less: 'O jeden menej',
      pour: 'Doliať',
      changeGoal: 'Zmeniť denný cieľ',
      lower: 'Znížiť cieľ',
      raise: 'Zvýšiť cieľ',
      aDayLabel: 'Poháre denne',
      aDay: (count) => f.count(count, { one: 'pohár denne', few: 'poháre denne', many: 'pohára denne', other: 'pohárov denne' })
    },

    mood: { title: 'Ako ti je?' },

    schedule: {
      title: 'Od rána do večera',
      noon: 'Poludnie',
      more: (count) => `Ešte ${count}`,
      seeWeek: 'Celý týždeň',
      tapToAdd: 'Ťukni na ktorúkoľvek hodinu a pridaj prvý plán',
      drag: 'Potiahnutím zmeníš čas',
      moved: { title: (title, time) => `${title}, teraz o ${time}`, text: (time) => `Predtým o ${time}` }
    },

    eventForm: {
      newTitle: 'Nová udalosť',
      editTitle: 'Upraviť udalosť',
      what: 'Čo sa chystá?',
      from: 'Od',
      until: 'Do',
      allDay: 'Celý deň',
      removed: 'V kalendári to už nie je'
    },

    tasks: {
      title: 'Len tieto tri',
      allDone: 'Na dnes hotovo. Bol to dobrý deň.',
      left: (count) => `Ešte ${count} a máš voľno`,
      moveUp: 'Posunúť vyššie',
      moveDown: 'Posunúť nižšie',
      doLater: 'Nechať na neskôr',
      task: 'Úloha',
      add: 'Niečo, na čom záleží',
      later: 'Neskôr',
      makeRoom: 'Dokonči alebo odlož jednu z troch a bude miesto.',
      done: (task) => `Hotovo: ${task}`,
      toToday: 'Dať na dnes',
      toTodayLabel: (task) => `Dať na dnes: ${task}`,
      removeLabel: (task) => `Odstrániť: ${task}`,
      addLater: 'Pridať na neskôr'
    },

    sleep: {
      title: 'Spánok',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0h ${minutes}\u00a0min` : `${hours}\u00a0h`),
      ofSleep: 'spánku',
      notAdded: 'Zatiaľ nezapísané',
      notAddedOn: (weekday) => `${weekday}, zatiaľ nezapísané`,
      nights: 'Posledných sedem nocí',
      night: (weekday, from, to) => `${weekday}, od ${from} do ${to}`,
      bedtime: 'Zaspávam',
      wakeUp: 'Vstávam',
      addThese: 'Ťukni, ak to sedí, alebo časy posuň',
      addMore: 'Zapíš pár nocí a uvidíš, ako spíš.',
      steady: (minutes) => `Zaspávaš takmer v rovnakom čase, plus mínus ${minutes}\u00a0min.`,
      wanders: (minutes) => `Zaspávaš raz skôr, raz neskôr, plus mínus ${minutes}\u00a0min.`
    },

    books: {
      title: 'Knižnica',
      readThisYear: (count) => `${count}\u00a0tento\u00a0rok`,
      openLibrary: 'Všetky knihy',
      alsoReading: 'Čítam aj',
      pageOf: (page, pages) => `Strana ${page} z ${pages}`,
      of: (pages) => `z ${pages}`,
      shelves: { now: 'Čítam', want: 'Na čítanie', done: 'Prečítané' },
      shelf: 'Polička',
      page: 'Strana',
      pages: 'Počet strán',
      stars: 'Hviezdičky',
      star: (stars) => f.count(stars, { one: '# hviezdička', few: '# hviezdičky', many: '# hviezdičky', other: '# hviezdičiek' }),
      remove: 'Zložiť z poličky',
      removed: 'Na poličke už nie je',
      bookTitle: 'Názov',
      author: 'Kto ju napísal',
      cover: 'Obrázok na obálke',
      pictures: { waves: 'Vlny', sun: 'Slnko', hill: 'Kopce', dot: 'Bodky', arch: 'Oblúk' },
      colours: texts('Modrá', 'Medová', 'Malinová', 'Tyrkysová', 'Červená', 'Zelená', 'Nočná', 'Orgovánová', 'Krémová'),
      add: 'Pridať knihu'
    },

    breathe: {
      title: 'Nadýchni sa',
      secondsLeft: (seconds) => `${seconds}\u00a0s`,
      start: 'Štart',
      startLabel: 'Začať dýchať',
      stop: 'Skončiť',
      phases: { In: 'Nádych', Hold: 'Pauza', Out: 'Výdych' },
      pattern: 'Rytmus',
      patterns: { Calm: 'Pokoj', Focus: 'Sústredenie', Sleep: 'Spánok' }
    },

    balance: {
      title: 'Čo ti zapĺňa týždeň',
      label: 'Posledných sedem dní podľa oblastí života',
      nothing: (area) => `${area}: zatiaľ nič`,
      share: (area, share) => `${area}: tento týždeň ${f.percent(share)}`
    },

    inARow: { days, offSavedUp },

    daysCounted: {
      title: 'Deň po dni',
      label: (count) => f.count(count, { one: '# deň, keď sa niečo podarilo', few: '# dni, keď sa niečo podarilo', many: '# dňa, keď sa niečo podarilo', other: '# dní, keď sa niečo podarilo' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Poznámky', all: 'Všetky poznámky', write: 'Napísať' },
    boardPeek: { title: 'Raz určite' },

    countdown: {
      title: 'Na čo sa tešíš?',
      /** Days, not nights: „Kjóto, 94 nocí“ would be how long the trip is. */
      sleeps: (count) => f.count(count, { one: 'deň', few: 'dni', many: 'dňa', other: 'dní' }),
      today: 'A je to tu',
      change: (title) => `Upraviť: ${title}`,
      add: 'Pridaj niečo, na čo sa tešíš',
      placeholder: 'Paríž, svadba, koncert…',
      what: 'Na čo sa tešíš?',
      date: 'Dátum',
      picture: 'Obrázok'
    },

    calendar: {
      today: 'Dnes',
      views: { Month: 'Mesiac', Week: 'Týždeň', Day: 'Deň', Agenda: 'Zoznam' },
      add: 'Udalosť',
      addShort: 'Pridať',
      allDay: 'Celý deň',
      allDayRow: 'celý deň',
      addAllDayOn: (date) => `Pridať celodennú udalosť: ${date}`,
      keys: 'Šípkami udalosť posunieš, so Shiftom zmeníš jej dĺžku.',
      hours: 'Hodiny',
      clearWeek: 'Týždeň bez plánov',
      weekDays: 'Dni tohto týždňa',
      withEvents: (date, events) => `${date}, ${f.count(events, { one: '# udalosť', few: '# udalosti', many: '# udalosti', other: '# udalostí' })}`,
      more: (count) => `+${count}`
    },

    goals: {
      /** The proverb, whole. */
      title: 'Pomaly ďalej zájdeš',
      sub: (goals, reached) => `${f.count(goals, { one: '# cieľ', few: '# ciele', many: '# cieľa', other: '# cieľov' })}, splnené: ${f.number(reached)}`,
      views: { cards: 'Všetky', areas: 'Podľa oblastí' },
      add: 'Cieľ',
      empty: 'Zatiaľ žiadne ciele',
      plant: 'Nový cieľ',
      noArea: 'Bez oblasti',
      /** A calendar is drawn beside it. No „do“: it would need the genitive, and people write dates of their own. */
      by: (date) => date,
      quoted: (why) => `„${why}“`,
      addStep: 'Pridať krok',
      addStepTo: (goal) => `Pridať krok k cieľu: ${goal}`,
      rest: (count) => `Ešte ${f.number(count)}`,
      /** Not „z“: the unit would need another form. */
      progress: (done, all) => `*${done}* / ${all}`,
      less: (goal) => `Menej: ${goal}`,
      more: (goal) => `Viac: ${goal}`
    },

    journal: {
      title: 'Aký bol dnešok?',
      written: (count) => `${days(count)} v denníku.`,
      lookingBack: 'Ako to bolo',
      today: 'Dnes',
      date: (weekday, date) => `${weekday}, ${date}`,
      feels: 'Nálada dnes',
      remember: 'Stojí za zapamätanie',
      prompts: texts('Čo sa podarilo, hoci aj maličkosť', 'Komu chceš poďakovať', 'Čo môžeš pustiť z hlavy'),
      rest: 'Všetko ostatné',
      start: 'Pokojne začni od stredu',
      save: 'Uložiť',
      saved: { title: 'Bezpečne odložené', text: 'Počká to tu, kým sa k tomu budeš chcieť vrátiť.' },
      back: 'Späť na dnešok',
      recent: 'Posledné zápisy',
      onlyMood: 'Len nálada',
      month: 'Mesiac v náladách',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'je tu zápis',
      entries: 'Zápisy',
      average: 'Priemer',
      lovely: 'Nádherné dni'
    },

    library: {
      title: 'Obľúbená polička',
      sub: (read, waiting, pages) => `Prečítané: ${read}, čakajú: ${waiting}. Zatiaľ ${f.count(pages, { one: '# strana', few: '# strany', many: '# strany', other: '# strán' })}.`,
      add: 'Kniha',
      open: 'Práve rozčítané',
      read: (count) => `Prečítané: ${count}`,
      someday: (count) => `Čakajú: ${count}`,
      choose: 'Vyber za mňa',
      empty: 'Polička čaká'
    },

    money: {
      title: 'Peniaze',
      quietDays: (count) => f.count(count, { one: '# pokojný deň tento mesiac', few: '# pokojné dni tento mesiac', many: '# pokojného dňa tento mesiac', other: '# pokojných dní tento mesiac' }),
      add: 'Výdavok',
      ask: 'Koľko môžeš tento mesiac minúť?',
      canSpend: (month) => `Ešte môžeš minúť v ${IN_MONTH[month] ?? month}`,
      over: 'nad rozpočet',
      /** The month comes in the nominative. „Za“ takes the accusative, which looks the same for all twelve; „v“ would need „decembri“. */
      leftIn: (month) => `ostalo za ${month}`,
      overIn: (month) => `nad rozpočet za ${month}`,
      toGo: (count) => `Ešte ${days(count)}`,
      spentOf: (spent, budget) => `Minuté ${spent} z *${budget}*`,
      change: (amount) => `Zmeniť: ${amount}`,
      moreThanOnHand: 'To je viac, než teraz máš.',
      aDay: (amount) => `${amount} na deň`,
      split: 'Rozdeliť do kategórií',
      forMonth: (month) => `za ${month}`,
      spentIn: (month) => `Výdavky za ${month}`,
      byDay: (month) => `Výdavky za ${month}, deň po dni`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Rozpočty',
      budgetOf: (category) => `Mesačný rozpočet: ${category}`,
      findPicture: 'Nájsť ikonu',
      newCategory: 'Nová kategória',
      noCategory: 'Bez kategórie',
      limitsTogether: 'Limity spolu',
      limit: 'Limit na mesiac',
      setLimit: 'Nastaviť rozpočet',
      quiet: 'Pokojné dni, bez výdavkov',
      /** Stands right behind a large number: a second one may not follow at once. */
      quietStreak: (count) => `teraz za sebou: ${count}`,
      quietKinds: { quiet: 'bez výdavkov', spent: 's výdavkami', unknown: 'nezapísané' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Posledných 6 mesiacov',
      down: (share) => `O *${f.percent(share)}* menej než minulý mesiac v tomto čase`,
      up: (share) => `O *${f.percent(share)}* viac než minulý mesiac v tomto čase`,
      search: 'Hľadať vo všetkých výdavkoch',
      found: 'Nájdené',
      notFound: 'Nič sa nenašlo.',
      latest: 'Výdavky',
      remove: (name) => `Odstrániť: ${name}`,
      removed: 'Výdavok je odstránený',
      nothing: 'Zatiaľ bez výdavkov.',
      showAll: (count) => `Zobraziť všetky (${count})`
    },

    accounts: {
      title: 'Moje peniaze',
      onHand: 'poruke',
      checked: (date) => `overené ${date}`,
      add: 'Pridať účet',
      why: 'a uvidíš, koľko máš spolu',
      more: (count) => `Ešte ${count}`,
      fewer: 'Zobraziť menej',
      aside: (names) => `Bokom: ${names}`,
      noRate: (names) => `Mimo súčtu, chýba kurz: ${names}`,
      ratesFrom: (date) => `Podľa kurzu z ${date}`,
      kinds: { cash: 'Hotovosť', card: 'Karta', savings: 'Úspory', invest: 'Investície' },
      newTitle: 'Nový účet',
      name: 'Názov',
      kind: 'Druh',
      currency: 'Mena',
      howMuch: 'Koľko tam je teraz?',
      setAside: 'Bokom, nie na míňanie',
      fillIn: 'Doplniť zostatok',
      correct: 'Opraviť zostatok',
      transfer: 'Previesť',
      transferTitle: 'Prevod peňazí',
      from: 'Odkiaľ',
      to: 'Kam',
      leaves: 'Koľko',
      arrives: 'Koľko dorazí',
      bothAmounts: 'Pre tieto meny nie je kurz. Napíš obe sumy.',
      opening: 'Na začiatku',
      unwritten: 'Nezapísané',
      income: 'Príjem',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Vlastný kurz',
      rateHint: 'Prázdne pole: kurz bánk',
      removed: 'Účet je odobraný',
      closed: 'Účet zatvorený',
      reopen: 'Znova otvoriť'
    },

    expenseForm: {
      title: 'Nový výdavok',
      amount: 'Suma',
      what: 'Za čo to bolo?',
      kind: 'Kategória',
      save: 'Pridať výdavok',
      saved: (amount) => `Zapísané: ${amount}`,
      nameless: 'Výdavok',
      newIncome: 'Nový príjem',
      source: 'Odkiaľ?',
      addIncome: 'Pridať príjem',
      inMain: (sign) => `To isté v ${sign}`
    },

    board: {
      title: 'Raz určite',
      howPhone: 'Podržaním presunieš, ťuknutím popíšeš.',
      how: 'Presúvaj, kým to nebude podľa teba. Dvojklikom popíšeš.',
      words: 'Text',
      photo: 'Fotka',
      choosePhoto: 'Vybrať fotku',
      refused: { title: 'Tento obrázok sa nedá otvoriť', text: 'Skús JPEG alebo PNG.' },
      removed: 'Zvesené z nástenky',
      empty: 'Prázdna stena',
      pinPhoto: 'Pripnúť fotku',
      yourWords: 'Tvoje slová',
      caption: 'Napíš popis',
      wordsLabel: (text) => `Text: ${text}`,
      pictureLabel: (text) => `Obrázok: ${text}`,
      turn: 'Otočiť',
      resize: 'Zmeniť veľkosť',
      write: 'Napísať'
    },

    notes: {
      title: 'Čo ti zíde na um',
      sub: 'Všetko, na čo nechceš zabudnúť.',
      add: 'Poznámka',
      search: 'Hľadať v poznámkach',
      all: 'Všetky',
      pinned: 'Pripnuté',
      pin: (title) => `Pripnúť: ${title}`,
      notFound: 'Toto v žiadnej poznámke nie je.',
      noneHere: 'Zatiaľ tu nie sú žiadne poznámky.',
      empty: 'Zatiaľ tu nie je ani riadok',
      write: 'Napísať poznámku',
      justNow: 'pred chvíľou',
      minutesAgo: (minutes) => f.count(minutes, { one: 'pred # minútou', few: 'pred # minútami', many: 'pred # minúty', other: 'pred # minútami' }),
      hoursAgo: (hours) => f.count(hours, { one: 'pred # hodinou', few: 'pred # hodinami', many: 'pred # hodiny', other: 'pred # hodinami' }),
      daysAgo: (count) => f.count(count, { one: 'pred # dňom', few: 'pred # dňami', many: 'pred # dňa', other: 'pred # dňami' })
    },

    checkIn: {
      eyebrow: (week) => `Ohliadnutie za týždňom, ${week}`,
      title: 'Uprac si v hlave',
      sub: 'Štvrťhodinka v pokoji, raz do týždňa.',
      steps: texts('Vysyp to z hlavy', 'Obzri sa späť', 'Čo rastie', 'Nový týždeň', 'Jedna veta'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `Krok ${step} z ${steps}`,
      back: 'Späť',
      next: 'Ďalej',
      finish: 'Odložiť týždeň na poličku',
      emptied: (things) => f.count(things, { one: 'O jednu vec v hlave menej', few: 'O # veci v hlave menej', many: 'O # veci v hlave menej', other: 'O # vecí v hlave menej' }),
      pockets: 'Všetko, čo sa ti ešte motá v hlave. Z každého riadka bude úloha.',
      pocketsLabel: 'Všetko, čo sa ti ešte motá v hlave',
      pocketsExample: 'Odpísať Anke\nObjednať sa k zubárovi\nTen čudný zvuk z chladničky',
      ofHabits: 'návykov',
      days: 'dní',
      tasks: (count) => f.count(count, { one: 'úloha', few: 'úlohy', many: 'úlohy', other: 'úloh' }),
      daysOf: (done, all) => `${done} z ${all}`,
      noHabits: 'Zatiaľ žiadne návyky.',
      plantHabit: 'Pridať návyk',
      remember: 'Čo si chceš zapamätať?',
      rememberExample: 'Svetlo v utorok ráno, tá polievka, ten telefonát',
      focus: 'Na nový týždeň',
      focusOn: (goal) => `Vziať do nového týždňa: ${goal}`,
      inFocus: 'V novom týždni',
      noGoals: 'Zatiaľ žiadne ciele.',
      steer: 'Jedna myšlienka na celý týždeň',
      steerLine: 'Jedna myšlienka na celý týždeň.',
      steerExample: 'Skončiť skôr'
    },

    trophies: {
      eyebrow: 'Poklady',
      title: 'Polička malých víťazstiev',
      sub: (won, all) => `Nazbierané: ${won} z ${all}`,
      inARow: 'Za sebou',
      days: (count) => f.count(count, { one: 'deň', few: 'dni', many: 'dňa', other: 'dní' }),
      covers: 'Vynecháš deň? Zaskočí zaň voľný deň.',
      daysOff: (count) => (count ? offSavedUp(count) : 'Žiadny voľný deň v zásobe'),
      earn: 'Jeden za každých sedem dní za sebou.',
      medals: { bronze: 'Bronz', silver: 'Striebro', gold: 'Zlato' },
      medalCount: (medal, won, all) => `${medal} ${won}/${all}`
    },

    area: {
      sub: (habits, goals) =>
        [
          f.count(habits, { one: '# návyk', few: '# návyky', many: '# návyku', other: '# návykov' }),
          f.count(goals, { one: '# cieľ', few: '# ciele', many: '# cieľa', other: '# cieľov' })
        ].join(', '),
      plant: 'Pridať návyk'
    },

    settings: {
      title: 'Tvoj kútik, tvoje pravidlá',
      notSaved: 'Tu sa nič neukladá.',
      name: 'Tvoje meno',
      colours: 'Farby',
      language: 'Jazyk',
      money: 'Peniaze',
      currency: 'Mena',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Obloha',
      followTime: 'Obloha ako za oknom',
      skyText: 'Keď to vypneš, bude v údolí stále jasné ráno. Plán dňa sa aj tak drží hodín.',
      startOver: 'Začať odznova',
      clears: 'Vymaže všetko, aj na tvojich ostatných zariadeniach.',
      clearsDemo: 'Vráti ukážku a vymaže tvoje zmeny.',
      reset: 'Vymazať všetko',
      sure: 'Vymazať všetko?',
      reallySure: 'Určite? Toto sa už nedá vrátiť.',
      keep: 'Nechať tak',
      yes: 'Áno, začať odznova',
      clear: 'Vymazať',
      sampleBack: 'Ukážka je späť',
      fresh: 'Čistý list',
      seeFilled: 'Ukázať vyplnený diár'
    }
  };
};
