import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/** The month's name as it stands in “in January”: `Intl` gives the nominative. */
const IN_MONTH: Readonly<Record<string, string>> = { januar: 'januarju', februar: 'februarju', marec: 'marcu', april: 'aprilu', maj: 'maju', junij: 'juniju', julij: 'juliju', avgust: 'avgustu', september: 'septembru', oktober: 'oktobru', november: 'novembru', december: 'decembru' };

export const planner = (f: FormatsIn<'sl'>): PlannerTexts => {
  const days = (count: number) => f.count(count, { one: '# dan', two: '# dneva', few: '# dnevi', other: '# dni' });
  /** After „od“ every number but 1 takes the genitive plural: „od 2 kozarcev“. */
  const ofGlasses = (count: number) => f.count(count, { one: '# kozarca', two: '# kozarcev', few: '# kozarcev', other: '# kozarcev' });
  const offSavedUp = (count: number) => f.count(count, { one: '# prost dan v zalogi', two: '# prosta dneva v zalogi', few: '# prosti dnevi v zalogi', other: '# prostih dni v zalogi' });

  return {
    areas: { body: 'Telo', mind: 'Um', work: 'Delo', money: 'Denar', home: 'Dom', social: 'Ljudje', growth: 'Hobiji' },
    places: {
      today: 'Danes',
      calendar: 'Koledar',
      goals: 'Cilji',
      journal: 'Dnevnik',
      library: 'Knjige',
      money: 'Denar',
      vision: 'Želje',
      notes: 'Zapiski',
      reset: 'Pregled tedna',
      settings: 'Nastavitve',
      trophies: 'Spominki'
    },
    /** They answer „Kako si danes?“ and stand behind „Počutje danes“, and say nothing about who is asked. */
    moods: texts('Grozno', 'Otožno', 'V redu', 'Lepo', 'Čudovito'),
    themes: { sakura: 'Sakura', dew: 'Rosa', apricot: 'Marelica', pistachio: 'Pistacija', plum: 'Večer' },
    categories: { home: 'Stanovanje', food: 'Hrana', fun: 'Za dušo', travel: 'Prevoz', style: 'Oblačila', care: 'Skrb zase' },
    starters: {
      water: 'Piti vodo',
      stretch: 'Jutranje raztezanje',
      walk: 'Sprehod',
      read: 'Deset strani knjige',
      pages: 'Napisati par vrstic',
      tidy: '10 minut pospravljanja',
      cook: 'Kuhati doma',
      friend: 'Pisati svojim',
      move: 'Malo se razgibati',
      plants: 'Zaliti rože',
      practise: 'Vaja za nov hobi',
      phone: 'Noč brez mobija'
    },
    currencies: {
      USD: 'Ameriški dolar',
      EUR: 'Evro',
      GBP: 'Britanski funt',
      AED: 'Dirham ZAE',
      AMD: 'Armenski dram',
      ARS: 'Argentinski peso',
      AUD: 'Avstralski dolar',
      AZN: 'Azerbajdžanski manat',
      BAM: 'Bosanska marka',
      BRL: 'Brazilski real',
      BYN: 'Beloruski rubelj',
      CAD: 'Kanadski dolar',
      CHF: 'Švicarski frank',
      CLP: 'Čilski peso',
      COP: 'Kolumbijski peso',
      CZK: 'Češka krona',
      DKK: 'Danska krona',
      GEL: 'Gruzijski lari',
      HUF: 'Madžarski forint',
      ILS: 'Izraelski šekel',
      INR: 'Indijska rupija',
      ISK: 'Islandska krona',
      JPY: 'Japonski jen',
      KGS: 'Kirgiški som',
      KRW: 'Južnokorejski von',
      KZT: 'Kazahstanski tenge',
      MDL: 'Moldavski lej',
      MXN: 'Mehiški peso',
      NOK: 'Norveška krona',
      NZD: 'Novozelandski dolar',
      PEN: 'Perujski sol',
      PLN: 'Poljski zlot',
      RON: 'Romunski lej',
      RSD: 'Srbski dinar',
      RUB: 'Ruski rubelj',
      SEK: 'Švedska krona',
      SGD: 'Singapurski dolar',
      TRY: 'Turška lira',
      UAH: 'Ukrajinska grivna',
      UZS: 'Uzbeški sum',
      ZAR: 'Južnoafriški rand'
    },
    scenes: {
      japan: 'Japonska',
      paris: 'Pariz',
      london: 'London',
      italy: 'Italija',
      newyork: 'New York',
      africa: 'Safari',
      egypt: 'Egipt',
      greece: 'Grčija',
      beach: 'Plaža',
      mountains: 'Gore',
      balloons: 'Kamorkoli',
      birthday: 'Rojstni dan',
      wedding: 'Poroka',
      party: 'Praznovanje',
      christmas: 'Božič',
      concert: 'Koncert',
      baby: 'Dojenček',
      home: 'Nov dom',
      study: 'Diploma',
      race: 'Tekma'
    },

    common: {
      close: 'Zapri',
      save: 'Shrani',
      remove: 'Odstrani',
      delete: 'Izbriši',
      edit: 'Uredi',
      day: 'Dan',
      lifeArea: 'Področje življenja',
      lifeAreas: 'Področja življenja',
      colour: 'Barva',
      view: 'Pogled',
      partOfTheDay: 'Del dneva',
      untitled: 'Brez naslova',
      nothingHere: 'Tu še ni ničesar',
      optionsFor: (name) => `Možnosti: ${name}`,
      addEvent: 'Dodaj dogodek',
      addEventOn: (date) => `Dodaj dogodek: ${date}`,
      addBook: 'Dodaj knjigo',
      dayOff: 'Dan brez načrtov',
      previous: { month: 'Prejšnji mesec', week: 'Prejšnji teden', day: 'Prejšnji dan', entry: 'Prejšnji zapis' },
      next: { month: 'Naslednji mesec', week: 'Naslednji teden', day: 'Naslednji dan', entry: 'Naslednji zapis' }
    },

    menu: {
      label: 'Planer',
      widen: 'Razširi meni',
      narrow: 'Zoži meni',
      quickAdd: 'Zapiši',
      more: 'Več',
      morePlaces: 'Več strani',
    },

    quickAdd: {
      title: 'Hitro zapiši',
      label: 'Kaj ti roji po glavi?',
      placeholder: (price) => `Jutri ob 7 plavanje, kava ${price}, poklicati na banko`,
      hint: 'Ločuj z vejico. Dodaj uro in nastane dogodek, dodaj znesek in nastane strošek. Zapisek začni z besedo „zapisek“, navado z besedo „navada“.',
      kinds: { task: 'Naloga', event: 'Dogodek', expense: 'Strošek', note: 'Zapisek', habit: 'Navada' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Dodaj ${f.number(count)}` : 'Dodaj')
    },

    timer: {
      label: (habit) => `Časovnik: ${habit}`,
      pause: 'Premor',
      goOn: 'Nadaljuj',
      finish: 'Končano',
      cancel: 'Prekliči'
    },

    hero: {
      greetings: {
        anytime: (name) => (name ? `Živjo, ${name}` : 'Živjo'),
        morning: (name) => (name ? `Živjo, ${name}` : 'Živjo'),
        afternoon: (name) => (name ? `Dober dan, ${name}` : 'Dober dan'),
        evening: (name) => (name ? `Dober večer, ${name}` : 'Dober večer'),
        night: (name) => (name ? `Lahko noč, ${name}` : 'Lahko noč')
      },
      next: (title, time) => `Potem: ${title}*, ${time}*`,
      now: (title, time) => `Zdaj: ${title}*, do ${time}*`,
      today: (title) => `Danes: ${title}`,
      tomorrow: (title, time) => `Jutri: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Jutri: ${title}`,
      over: 'To je za danes vse',
      sunrise: 'Sončni vzhod',
      sunset: 'Sončni zahod',
      byHour: 'Vreme po urah',
      timeOfDay: 'Del dneva'
    },

    habits: {
      title: 'Vsak dan po malem',
      done: (done, all) => `Danes ${done} od ${all}`,
      filters: { all: 'Vse', Morning: 'Jutro', Day: 'Dan', Evening: 'Večer' },
      add: 'Dodaj navado',
      less: 'Manj',
      more: 'Več',
      resetToday: 'Ponastavi za danes',
      gone: (name) => `Odstranjeno: ${name}`,
      start: (name) => `Začni: ${name}`,
      lastSeven: (count) => `${days(count)} od zadnjih sedmih`,
      streak: (count) => (count === 1 ? 'Prvi dan' : `${days(count)} zapored`)
    },

    habitForm: {
      newTitle: 'Dodaj navado',
      editTitle: 'Uredi navado',
      name: 'Ime',
      howMuch: 'Koliko na dan',
      unit: 'Enota',
      /** In a list beside any number: „1 × na dan“ and „5 × na dan“ are both right. */
      units: { '': '× na dan', min: 'min', pages: 'strani', glasses: 'kozarcev', steps: 'korakov', hours: 'h' },
      parts: { Morning: 'Zjutraj', Day: 'Čez dan', Evening: 'Zvečer' },
      flower: 'Videz',
      colours: texts('Korala', 'Marelica', 'Med', 'Travnik', 'Žajbelj', 'Nebo', 'Borovnica', 'Španski bezeg', 'Vrtnica', 'Glina'),
      icon: 'Ikona',
      icons: {
        flower: 'Cvet',
        sprout: 'Kalček',
        person: 'Oseba',
        pen: 'Pero',
        target: 'Tarča',
        message: 'Sporočilo',
        cook: 'Lonec',
        dumbbell: 'Utež',
        droplets: 'Kapljice',
        moon: 'Luna',
        leaf: 'List',
        book: 'Knjiga',
        laptop: 'Prenosnik',
        sparkles: 'Iskrice',
        piggy: 'Pujsek hranilnik',
        phone: 'Telefon',
        activity: 'Utrip',
        notebook: 'Zvezek',
        languages: 'Jeziki',
        footprints: 'Stopinje',
        heart: 'Srce',
        music: 'Glasba',
        home: 'Hiša'
      },
      plant: 'Dodaj'
    },

    water: {
      title: 'Voda',
      label: (glasses, goal) => `${glasses} od ${ofGlasses(goal)}`,
      today: (glasses, goal) => `Danes *${glasses}* od ${ofGlasses(goal)}`,
      less: 'En manj',
      pour: 'Dolij',
      changeGoal: 'Spremeni dnevni cilj',
      lower: 'Znižaj cilj',
      raise: 'Zvišaj cilj',
      aDayLabel: 'Kozarci na dan',
      aDay: (count) => f.count(count, { one: 'kozarec na dan', two: 'kozarca na dan', few: 'kozarci na dan', other: 'kozarcev na dan' })
    },

    mood: { title: 'Kako si danes?' },

    schedule: {
      title: 'Od jutra do večera',
      noon: 'Poldne',
      more: (count) => `Še ${count}`,
      seeWeek: 'Ves teden',
      tapToAdd: 'Tapni katero koli uro in vpiši, kaj te čaka',
      drag: 'Povleci in spremeni uro',
      moved: { title: (title, time) => `${title}, zdaj ob ${time}`, text: (time) => `Prej ob ${time}` }
    },

    eventForm: {
      newTitle: 'Nov dogodek',
      editTitle: 'Uredi dogodek',
      what: 'Kaj se obeta?',
      from: 'Od',
      until: 'Do',
      allDay: 'Ves dan',
      removed: 'Ni več v koledarju'
    },

    tasks: {
      title: 'Samo te tri',
      allDone: 'Za danes je opravljeno. Lep dan je bil.',
      left: (count) => `Še ${count}, potem počitek`,
      moveUp: 'Premakni gor',
      moveDown: 'Premakni dol',
      doLater: 'Pusti za pozneje',
      task: 'Naloga',
      add: 'Nekaj pomembnega',
      later: 'Pozneje',
      makeRoom: 'Dokončaj ali odloži eno od treh, pa bo prostor.',
      done: (task) => `Opravljeno: ${task}`,
      toToday: 'Daj na danes',
      toTodayLabel: (task) => `Daj na danes: ${task}`,
      removeLabel: (task) => `Odstrani: ${task}`,
      addLater: 'Dodaj za pozneje'
    },

    sleep: {
      title: 'Spanje',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0h ${minutes}\u00a0min` : `${hours}\u00a0h`),
      ofSleep: 'spanja',
      notAdded: 'Še ni zapisano',
      notAddedOn: (weekday) => `${weekday}, še ni zapisano`,
      nights: 'Zadnjih sedem noči',
      night: (weekday, from, to) => `${weekday}, od ${from} do ${to}`,
      bedtime: 'Grem spat',
      wakeUp: 'Vstanem',
      addThese: 'Tapni, če drži, ali popravi uri',
      addMore: 'Zapiši nekaj noči in pokazalo se bo, kako spiš.',
      steady: (minutes) => `Spat greš skoraj vedno ob isti uri, plus minus ${minutes}\u00a0min.`,
      wanders: (minutes) => `Spat greš enkrat prej, drugič pozneje, plus minus ${minutes}\u00a0min.`
    },

    books: {
      title: 'Knjižna polica',
      readThisYear: (count) => `${count}\u00a0letos`,
      openLibrary: 'Vse knjige',
      alsoReading: 'Berem tudi',
      pageOf: (page, pages) => `Stran ${page} od ${pages}`,
      of: (pages) => `od ${pages}`,
      shelves: { now: 'Berem', want: 'Za branje', done: 'Prebrano' },
      shelf: 'Polica',
      page: 'Stran',
      pages: 'Število strani',
      stars: 'Zvezdice',
      star: (stars) => f.count(stars, { one: '# zvezdica', two: '# zvezdici', few: '# zvezdice', other: '# zvezdic' }),
      remove: 'Vzemi s police',
      removed: 'Ni več na polici',
      bookTitle: 'Naslov',
      author: 'Kdo je napisal',
      cover: 'Slika na platnici',
      pictures: { waves: 'Valovi', sun: 'Sonce', hill: 'Griči', dot: 'Pike', arch: 'Lok' },
      colours: texts('Modra', 'Medena', 'Malinova', 'Turkizna', 'Rdeča', 'Zelena', 'Nočna', 'Lila', 'Krem'),
      add: 'Dodaj knjigo'
    },

    breathe: {
      title: 'Zadihaj',
      secondsLeft: (seconds) => `${seconds}\u00a0s`,
      start: 'Začni',
      startLabel: 'Začni dihalno vajo',
      stop: 'Končaj',
      phases: { In: 'Vdihni', Hold: 'Zadrži', Out: 'Izdihni' },
      pattern: 'Ritem',
      patterns: { Calm: 'Mir', Focus: 'Zbranost', Sleep: 'Spanje' }
    },

    balance: {
      title: 'Kaj polni tvoj teden',
      label: 'Zadnjih sedem dni po področjih življenja',
      nothing: (area) => `${area}: še nič`,
      share: (area, share) => `${area}: ta teden ${f.percent(share)}`
    },

    inARow: { days, offSavedUp },

    daysCounted: {
      title: 'Dan za dnem',
      label: (count) => f.count(count, { one: '# dan, ko je kaj uspelo', two: '# dneva, ko je kaj uspelo', few: '# dnevi, ko je kaj uspelo', other: '# dni, ko je kaj uspelo' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Zapiski', all: 'Vsi zapiski', write: 'Napiši' },
    boardPeek: { title: 'Nekega lepega dne' },

    countdown: {
      title: 'Česa se veseliš?',
      /** Days, not nights: „Kjoto, 94 noči“ would be how long the trip is. */
      sleeps: (count) => f.count(count, { one: 'dan', two: 'dneva', few: 'dnevi', other: 'dni' }),
      today: 'Danes je ta dan',
      change: (title) => `Uredi: ${title}`,
      add: 'Dodaj nekaj, česar se veseliš',
      placeholder: 'Pariz, poroka, koncert…',
      what: 'Česa se veseliš?',
      date: 'Datum',
      picture: 'Slika'
    },

    calendar: {
      today: 'Danes',
      views: { Month: 'Mesec', Week: 'Teden', Day: 'Dan', Agenda: 'Seznam' },
      add: 'Dogodek',
      addShort: 'Dodaj',
      allDay: 'Ves dan',
      allDayRow: 'ves dan',
      addAllDayOn: (date) => `Dodaj celodnevni dogodek: ${date}`,
      keys: 'S puščicami dogodek premikaš, s tipko Shift zraven pa mu spreminjaš dolžino.',
      hours: 'Ure',
      clearWeek: 'Teden brez načrtov',
      weekDays: 'Dnevi tega tedna',
      withEvents: (date, events) => `${date}, ${f.count(events, { one: '# dogodek', two: '# dogodka', few: '# dogodki', other: '# dogodkov' })}`,
      more: (count) => `+${count}`
    },

    goals: {
      /** The proverb, whole. */
      title: 'Počasi se daleč pride',
      sub: (goals, reached) => `${f.count(goals, { one: '# cilj', two: '# cilja', few: '# cilji', other: '# ciljev' })}, doseženo: ${f.number(reached)}`,
      views: { cards: 'Vsi', areas: 'Po področjih' },
      add: 'Cilj',
      empty: 'Ciljev še ni',
      plant: 'Nov cilj',
      noArea: 'Brez področja',
      /** A calendar is drawn beside it. No „do“: it would need the genitive, and people write dates of their own. */
      by: (date) => date,
      quoted: (why) => `„${why}“`,
      addStep: 'Dodaj korak',
      addStepTo: (goal) => `Dodaj korak k cilju: ${goal}`,
      rest: (count) => `Še ${f.number(count)}`,
      /** Not „od“: the unit would need another form. */
      progress: (done, all) => `*${done}* / ${all}`,
      less: (goal) => `Manj: ${goal}`,
      more: (goal) => `Več: ${goal}`
    },

    journal: {
      title: 'Kako je minil dan?',
      written: (count) => `${days(count)} v dnevniku.`,
      lookingBack: 'Kako je bilo',
      today: 'Danes',
      date: (weekday, date) => `${weekday}, ${date}`,
      feels: 'Počutje danes',
      remember: 'Vredno spomina',
      prompts: texts('Kaj je uspelo, tudi malenkost', 'Kdo ali kaj ti je polepšalo dan', 'Kaj lahko pustiš za sabo'),
      rest: 'Vse drugo',
      start: 'Začni kar na sredini',
      save: 'Shrani',
      saved: { title: 'Na varnem', text: 'Tu te bo čakalo, ko se ozreš nazaj.' },
      back: 'Nazaj na danes',
      recent: 'Zadnji zapisi',
      onlyMood: 'Samo razpoloženje',
      month: 'Razpoloženje skozi mesec',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'je zapis',
      entries: 'Zapisi',
      average: 'Povprečje',
      lovely: 'Čudoviti dnevi'
    },

    library: {
      title: 'Najljubša polica',
      sub: (read, waiting, pages) => `Prebrano: ${read}, čaka: ${waiting}. Do zdaj ${f.count(pages, { one: '# stran', two: '# strani', few: '# strani', other: '# strani' })}.`,
      add: 'Knjiga',
      open: 'Zdaj berem',
      read: (count) => `Prebrano: ${count}`,
      someday: (count) => `Čaka: ${count}`,
      choose: 'Izberi namesto mene',
      empty: 'Polica čaka'
    },

    money: {
      title: 'Denar',
      quietDays: (count) => f.count(count, { one: '# miren dan ta mesec', two: '# mirna dneva ta mesec', few: '# mirni dnevi ta mesec', other: '# mirnih dni ta mesec' }),
      add: 'Strošek',
      ask: 'Koliko lahko porabiš ta mesec?',
      canSpend: (month) => `Še lahko porabiš v ${IN_MONTH[month] ?? month}`,
      over: 'čez proračun',
      /** The month comes in the nominative. „Za“ takes the accusative, which looks the same for all twelve. */
      leftIn: (month) => `ostalo od proračuna za ${month}`,
      overIn: (month) => `čez proračun za ${month}`,
      toGo: (count) => `Še ${days(count)}`,
      spentOf: (spent, budget) => `Porabljeno ${spent} od *${budget}*`,
      change: (amount) => `Spremeni: ${amount}`,
      moreThanOnHand: 'To je več, kot imaš zdaj.',
      aDay: (amount) => `${amount} na dan`,
      split: 'Razdeli po kategorijah',
      forMonth: (month) => `za ${month}`,
      spentIn: (month) => `Stroški za ${month}`,
      byDay: (month) => `Stroški za ${month}, dan za dnem`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Proračuni',
      budgetOf: (category) => `Mesečni proračun: ${category}`,
      findPicture: 'Poišči ikono',
      newCategory: 'Nova kategorija',
      noCategory: 'Brez kategorije',
      limitsTogether: 'Omejitve skupaj',
      limit: 'Omejitev na mesec',
      setLimit: 'Nastavi proračun',
      quiet: 'Mirni dnevi, brez stroškov',
      /** Stands right behind a large number: a second one may not follow at once. */
      quietStreak: (count) => `zdaj zapored: ${count}`,
      quietKinds: { quiet: 'brez stroškov', spent: 's stroški', unknown: 'ni zapisano' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Zadnjih 6 mesecev',
      down: (share) => `*${f.percent(share)}* manj kot prejšnji mesec do istega dne`,
      up: (share) => `*${f.percent(share)}* več kot prejšnji mesec do istega dne`,
      search: 'Išči po vseh izdatkih',
      found: 'Najdeno',
      notFound: 'Nič ni najdeno.',
      latest: 'Izdatki',
      remove: (name) => `Izbriši: ${name}`,
      removed: 'Strošek je izbrisan',
      nothing: 'Še brez stroškov.',
      showAll: (count) => `Pokaži vse (${count})`
    },

    accounts: {
      title: 'Moj denar',
      onHand: 'pri roki',
      checked: (date) => `preverjeno ${date}`,
      add: 'Dodaj račun',
      why: 'in poglej, koliko denarja imaš skupaj',
      more: (count) => `Še ${count}`,
      fewer: 'Pokaži manj',
      aside: (names) => `Na strani: ${names}`,
      noRate: (names) => `Ni v vsoti, ni tečaja: ${names}`,
      ratesFrom: (date) => `Po tečaju z dne ${date}`,
      kinds: { cash: 'Gotovina', card: 'Kartica', savings: 'Prihranki', invest: 'Naložbe' },
      newTitle: 'Nov račun',
      name: 'Ime',
      kind: 'Vrsta',
      currency: 'Valuta',
      howMuch: 'Koliko je tam zdaj?',
      setAside: 'Na strani, ni za trošenje',
      fillIn: 'Vpiši stanje',
      correct: 'Popravi stanje',
      transfer: 'Prenesi',
      transferTitle: 'Prenesi denar',
      from: 'Od kod',
      to: 'Kam',
      leaves: 'Koliko',
      arrives: 'Koliko prispe',
      bothAmounts: 'Za ti valuti ni tečaja. Vpiši oba zneska.',
      opening: 'Na začetku',
      unwritten: 'Ni zapisano',
      income: 'Prihodek',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Tvoj tečaj',
      rateHint: 'Prazno polje: tečaj bank',
      removed: 'Račun je odstranjen',
      closed: 'Račun zaprt',
      reopen: 'Odpri znova'
    },

    expenseForm: {
      title: 'Nov strošek',
      amount: 'Znesek',
      what: 'Za kaj je šel denar?',
      kind: 'Kategorija',
      save: 'Dodaj strošek',
      saved: (amount) => `Zapisano: ${amount}`,
      nameless: 'Strošek',
      newIncome: 'Nov prihodek',
      source: 'Od kod?',
      addIncome: 'Dodaj prihodek',
      inMain: (sign) => `Isto v ${sign}`
    },

    board: {
      title: 'Nekega lepega dne',
      howPhone: 'Pridrži in premakni, tapni in piši.',
      how: 'Premikaj, dokler ne bo po tvoje. Dvakrat klikni in piši.',
      words: 'Besede',
      photo: 'Fotka',
      choosePhoto: 'Izberi fotko',
      refused: { title: 'Te slike ni mogoče odpreti', text: 'Poskusi z JPEG ali PNG.' },
      removed: 'Sneto s table',
      empty: 'Prazna tabla',
      pinPhoto: 'Pripni fotko',
      yourWords: 'Tvoje besede',
      caption: 'Dodaj pripis',
      wordsLabel: (text) => `Besede: ${text}`,
      pictureLabel: (text) => `Slika: ${text}`,
      turn: 'Zavrti',
      resize: 'Spremeni velikost',
      write: 'Napiši'
    },

    notes: {
      title: 'Kar ti pade na pamet',
      sub: 'Vse, česar nočeš pozabiti.',
      add: 'Zapisek',
      search: 'Išči po zapiskih',
      all: 'Vsi',
      pinned: 'Pripeti',
      pin: (title) => `Pripni: ${title}`,
      notFound: 'Tega ni v nobenem zapisku.',
      noneHere: 'Tu še ni zapiskov.',
      empty: 'Še nobene vrstice',
      write: 'Napiši zapisek',
      justNow: 'pravkar',
      minutesAgo: (minutes) => f.count(minutes, { one: 'pred # minuto', two: 'pred # minutama', few: 'pred # minutami', other: 'pred # minutami' }),
      hoursAgo: (hours) => f.count(hours, { one: 'pred # uro', two: 'pred # urama', few: 'pred # urami', other: 'pred # urami' }),
      daysAgo: (count) => f.count(count, { one: 'pred # dnem', two: 'pred # dnevoma', few: 'pred # dnevi', other: 'pred # dnevi' })
    },

    checkIn: {
      eyebrow: (week) => `Pregled tedna, ${week}`,
      title: 'Uredi si misli',
      sub: 'Četrt ure miru, enkrat na teden.',
      steps: texts('Izprazni glavo', 'Ozri se nazaj', 'Kaj raste', 'Nov teden', 'En stavek'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `Korak ${step} od ${steps}`,
      back: 'Nazaj',
      next: 'Naprej',
      finish: 'Pospravi teden',
      emptied: (things) => f.count(things, { one: '# stvar manj v glavi', two: '# stvari manj v glavi', few: '# stvari manj v glavi', other: '# stvari manj v glavi' }),
      pockets: 'Vse, kar ti še roji po glavi. Iz vsake vrstice nastane naloga.',
      pocketsLabel: 'Vse, kar ti še roji po glavi',
      pocketsExample: 'Odpisati Ani\nNaročiti se pri zobarju\nTisti čudni zvok iz hladilnika',
      ofHabits: 'navad',
      days: 'dni',
      tasks: (count) => f.count(count, { one: 'naloga', two: 'nalogi', few: 'naloge', other: 'nalog' }),
      daysOf: (done, all) => `${done} od ${all}`,
      noHabits: 'Še brez navad.',
      plantHabit: 'Dodaj navado',
      remember: 'Kaj si želiš zapomniti?',
      rememberExample: 'Svetloba v torek, tista juha, tisti klic',
      focus: 'Za nov teden',
      focusOn: (goal) => `Vzemi v nov teden: ${goal}`,
      inFocus: 'V novem tednu',
      noGoals: 'Ciljev še ni.',
      steer: 'Ena misel za ves teden',
      steerLine: 'Ena misel za ves teden.',
      steerExample: 'Prej domov'
    },

    trophies: {
      eyebrow: 'Spominki',
      title: 'Polica malih zmag',
      sub: (won, all) => `Zbrano: ${won} od ${all}`,
      inARow: 'Zapored',
      days: (count) => f.count(count, { one: 'dan', two: 'dneva', few: 'dnevi', other: 'dni' }),
      covers: 'Izpustiš dan? Prost dan iz zaloge ga pokrije.',
      daysOff: (count) => (count ? offSavedUp(count) : 'Ni prostih dni v zalogi'),
      earn: 'Eden za vsakih sedem dni zapored.',
      medals: { bronze: 'Bron', silver: 'Srebro', gold: 'Zlato' },
      medalCount: (medal, won, all) => `${medal} ${won}/${all}`
    },

    area: {
      sub: (habits, goals) =>
        [
          f.count(habits, { one: '# navada', two: '# navadi', few: '# navade', other: '# navad' }),
          f.count(goals, { one: '# cilj', two: '# cilja', few: '# cilji', other: '# ciljev' })
        ].join(', '),
      plant: 'Dodaj navado'
    },

    settings: {
      title: 'Tvoj kotiček, tvoja pravila',
      notSaved: 'Tu se nič ne shranjuje.',
      name: 'Tvoje ime',
      colours: 'Barve',
      language: 'Jezik',
      money: 'Denar',
      currency: 'Valuta',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Nebo',
      followTime: 'Nebo kot skozi okno',
      skyText: 'Če to izklopiš, je v dolini vedno jasno jutro. Urnik še naprej sledi pravi uri.',
      startOver: 'Začni znova',
      clears: 'Izbriše vse, tudi na tvojih drugih napravah.',
      clearsDemo: 'Vrne vzorčni planer in izbriše tvoje spremembe.',
      reset: 'Izbriši vse',
      sure: 'Izbrišem vse?',
      reallySure: 'Res? Tega ni mogoče razveljaviti.',
      keep: 'Pusti, kot je',
      yes: 'Da, začni znova',
      clear: 'Izbriši',
      sampleBack: 'Vzorčni planer je spet tu',
      fresh: 'Nov začetek',
      seeFilled: 'Poglej izpolnjen planer'
    }
  };
};
