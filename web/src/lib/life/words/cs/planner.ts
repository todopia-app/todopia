import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/** „Ahoj, Petro“: a name that ends in -a is called with -o, always. The others stay as they are, see docs/i18n/cs.md. */
const called = (name: string) => String(name).replace(/a$/, 'o');

/** The month's name as it stands in “in January”: `Intl` gives the nominative. */
const IN_MONTH: Readonly<Record<string, string>> = { leden: 'lednu', únor: 'únoru', březen: 'březnu', duben: 'dubnu', květen: 'květnu', červen: 'červnu', červenec: 'červenci', srpen: 'srpnu', září: 'září', říjen: 'říjnu', listopad: 'listopadu', prosinec: 'prosinci' };

export const planner = (f: FormatsIn<'cs'>): PlannerTexts => {
  const days = (count: number) => f.count(count, { one: '# den', few: '# dny', many: '# dne', other: '# dní' });
  /** After „z“ every number but 1 takes the genitive plural: „z 2 sklenic“. */
  const ofGlasses = (count: number) => f.count(count, { one: '# sklenice', few: '# sklenic', many: '# sklenice', other: '# sklenic' });
  const offSavedUp = (count: number) => f.count(count, { one: '# volný den v zásobě', few: '# volné dny v zásobě', many: '# volného dne v zásobě', other: '# volných dní v zásobě' });

  return {
    areas: { body: 'Tělo', mind: 'Mysl', work: 'Práce', money: 'Peníze', home: 'Domov', social: 'Blízcí', growth: 'Koníčky' },
    places: {
      today: 'Dnes',
      calendar: 'Kalendář',
      goals: 'Cíle',
      journal: 'Deník',
      library: 'Knihy',
      money: 'Peníze',
      vision: 'Nástěnka',
      notes: 'Poznámky',
      reset: 'Ohlédnutí',
      settings: 'Nastavení',
      trophies: 'Poklady'
    },
    /** They answer „Jak ti je?“ and stand behind „Nálada dneska“, and say nothing about who is asked. */
    moods: texts('Mizerně', 'Smutno', 'Ujde to', 'Dobře', 'Krásně'),
    themes: { sakura: 'Sakura', dew: 'Rosa', apricot: 'Meruňka', pistachio: 'Pistácie', plum: 'Večer' },
    categories: { home: 'Bydlení', food: 'Jídlo', fun: 'Radosti', travel: 'Doprava', style: 'Oblečení', care: 'Péče o sebe' },
    starters: {
      water: 'Pít vodu',
      stretch: 'Ranní protažení',
      walk: 'Projít se venku',
      read: 'Přečíst deset stránek',
      pages: 'Napsat pár řádků',
      tidy: 'Deset minut uklízet',
      cook: 'Uvařit si doma',
      friend: 'Napsat blízkým',
      move: 'Trochu se hýbat',
      plants: 'Zalít kytky',
      practise: 'Něco si procvičit',
      phone: 'Spát bez mobilu'
    },
    currencies: {
      USD: 'Americký dolar',
      EUR: 'Euro',
      GBP: 'Britská libra',
      AED: 'Dirham SAE',
      AMD: 'Arménský dram',
      ARS: 'Argentinské peso',
      AUD: 'Australský dolar',
      AZN: 'Ázerbájdžánský manat',
      BAM: 'Bosenská marka',
      BRL: 'Brazilský real',
      BYN: 'Běloruský rubl',
      CAD: 'Kanadský dolar',
      CHF: 'Švýcarský frank',
      CLP: 'Chilské peso',
      COP: 'Kolumbijské peso',
      CZK: 'Česká koruna',
      DKK: 'Dánská koruna',
      GEL: 'Gruzínské lari',
      HUF: 'Maďarský forint',
      ILS: 'Izraelský šekel',
      INR: 'Indická rupie',
      ISK: 'Islandská koruna',
      JPY: 'Japonský jen',
      KGS: 'Kyrgyzský som',
      KRW: 'Jihokorejský won',
      KZT: 'Kazašské tenge',
      MDL: 'Moldavský lei',
      MXN: 'Mexické peso',
      NOK: 'Norská koruna',
      NZD: 'Novozélandský dolar',
      PEN: 'Peruánský sol',
      PLN: 'Polský zlotý',
      RON: 'Rumunský lei',
      RSD: 'Srbský dinár',
      RUB: 'Ruský rubl',
      SEK: 'Švédská koruna',
      SGD: 'Singapurský dolar',
      TRY: 'Turecká lira',
      UAH: 'Ukrajinská hřivna',
      UZS: 'Uzbecký sum',
      ZAR: 'Jihoafrický rand'
    },
    scenes: {
      japan: 'Japonsko',
      paris: 'Paříž',
      london: 'Londýn',
      italy: 'Itálie',
      newyork: 'New York',
      africa: 'Safari',
      egypt: 'Egypt',
      greece: 'Řecko',
      beach: 'Pláž',
      mountains: 'Hory',
      balloons: 'Kamkoli',
      birthday: 'Narozeniny',
      wedding: 'Svatba',
      party: 'Oslava',
      christmas: 'Vánoce',
      concert: 'Koncert',
      baby: 'Miminko',
      home: 'Nový domov',
      study: 'Promoce',
      race: 'Závod'
    },

    common: {
      close: 'Zavřít',
      save: 'Uložit',
      remove: 'Odebrat',
      delete: 'Smazat',
      edit: 'Upravit',
      day: 'Den',
      lifeArea: 'Oblast života',
      lifeAreas: 'Oblasti života',
      colour: 'Barva',
      view: 'Zobrazení',
      partOfTheDay: 'Část dne',
      untitled: 'Bez názvu',
      nothingHere: 'Zatím tu nic není',
      optionsFor: (name) => `Možnosti: ${name}`,
      addEvent: 'Přidat událost',
      addEventOn: (date) => `Přidat událost: ${date}`,
      addBook: 'Přidat knihu',
      dayOff: 'Den bez plánů',
      previous: { month: 'Předchozí měsíc', week: 'Předchozí týden', day: 'Předchozí den', entry: 'Předchozí zápis' },
      next: { month: 'Další měsíc', week: 'Další týden', day: 'Další den', entry: 'Další zápis' }
    },

    menu: {
      label: 'Diář',
      widen: 'Rozbalit menu',
      narrow: 'Sbalit menu',
      quickAdd: 'Zapsat',
      more: 'Víc',
      morePlaces: 'Další stránky',
    },

    quickAdd: {
      title: 'Rychle zapsat',
      label: 'Co se ti honí hlavou?',
      placeholder: (price) => `Zítra v 7 plavání, kafe ${price}, zavolat do banky`,
      hint: 'Odděluj čárkou. S časem z toho bude událost, s částkou výdaj. Poznámku začni slovem „poznámka“, návyk slovem „návyk“.',
      kinds: { task: 'Úkol', event: 'Událost', expense: 'Výdaj', note: 'Poznámka', habit: 'Návyk' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Přidat ${f.number(count)}` : 'Přidat')
    },

    timer: {
      label: (habit) => `Časovač: ${habit}`,
      pause: 'Pauza',
      goOn: 'Pokračovat',
      finish: 'Hotovo',
      cancel: 'Zrušit'
    },

    hero: {
      greetings: {
        anytime: (name) => (name ? `Ahoj, ${called(name)}` : 'Ahoj'),
        morning: (name) => (name ? `Ahoj, ${called(name)}` : 'Ahoj'),
        afternoon: (name) => (name ? `Krásné odpoledne, ${called(name)}` : 'Krásné odpoledne'),
        evening: (name) => (name ? `Klidný večer, ${called(name)}` : 'Klidný večer'),
        night: (name) => (name ? `Dobrou noc, ${called(name)}` : 'Dobrou noc')
      },
      next: (title, time) => `Potom: ${title}*, ${time}*`,
      now: (title, time) => `Teď: ${title}*, do ${time}*`,
      today: (title) => `Dnes: ${title}`,
      tomorrow: (title, time) => `Zítra: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Zítra: ${title}`,
      over: 'To je pro dnešek všechno',
      sunrise: 'Východ slunce',
      sunset: 'Západ slunce',
      byHour: 'Počasí po hodinách',
      timeOfDay: 'Denní doba'
    },

    habits: {
      title: 'Každý den trošku',
      done: (done, all) => `Dnes ${done} z ${all}`,
      filters: { all: 'Vše', Morning: 'Ráno', Day: 'Den', Evening: 'Večer' },
      add: 'Přidat návyk',
      less: 'Míň',
      more: 'Víc',
      resetToday: 'Vynulovat dnešek',
      gone: (name) => `Smazáno: ${name}`,
      start: (name) => `Začít: ${name}`,
      lastSeven: (count) => `${days(count)} z posledních sedmi`,
      streak: (count) => `${days(count)} v řadě`
    },

    habitForm: {
      newTitle: 'Přidat návyk',
      editTitle: 'Upravit návyk',
      name: 'Název',
      howMuch: 'Kolik denně',
      unit: 'Jednotka',
      /** In a list beside any number: „1 × denně“ and „5 × denně“ are both right. */
      units: { '': '× denně', min: 'minuty', pages: 'strany', glasses: 'sklenice', steps: 'kroky', hours: 'hodiny' },
      parts: { Morning: 'Ráno', Day: 'Přes den', Evening: 'Večer' },
      flower: 'Vzhled',
      colours: texts('Korál', 'Meruňka', 'Med', 'Louka', 'Šalvěj', 'Nebe', 'Borůvka', 'Šeřík', 'Růže', 'Hlína'),
      icon: 'Ikona',
      icons: {
        flower: 'Květina',
        sprout: 'Klíček',
        person: 'Postava',
        pen: 'Pero',
        target: 'Terč',
        message: 'Zpráva',
        cook: 'Hrnec',
        dumbbell: 'Činka',
        droplets: 'Kapky',
        moon: 'Měsíc',
        leaf: 'List',
        book: 'Kniha',
        laptop: 'Notebook',
        sparkles: 'Jiskřičky',
        piggy: 'Prasátko na peníze',
        phone: 'Telefon',
        activity: 'Tep',
        notebook: 'Sešit',
        languages: 'Jazyky',
        footprints: 'Stopy',
        heart: 'Srdce',
        music: 'Hudba',
        home: 'Dům'
      },
      plant: 'Přidat'
    },

    water: {
      title: 'Voda',
      label: (glasses, goal) => `${glasses} z ${ofGlasses(goal)}`,
      today: (glasses, goal) => `Dnes *${glasses}* z ${ofGlasses(goal)}`,
      less: 'O jednu míň',
      pour: 'Dolít',
      changeGoal: 'Změnit denní cíl',
      lower: 'Snížit cíl',
      raise: 'Zvýšit cíl',
      aDayLabel: 'Sklenice denně',
      aDay: (count) => f.count(count, { one: 'sklenice denně', few: 'sklenice denně', many: 'sklenice denně', other: 'sklenic denně' })
    },

    mood: { title: 'Jak ti je?' },

    schedule: {
      title: 'Od rána do večera',
      noon: 'Poledne',
      more: (count) => `Ještě ${count}`,
      seeWeek: 'Celý týden',
      tapToAdd: 'Ťukni na kteroukoli hodinu a přidej první plán',
      drag: 'Přetažením změníš čas',
      /** Not „v“: before some hours it is „ve“. */
      moved: { title: (title, time) => `${title}, nově ${time}`, text: (time) => `Předtím ${time}` }
    },

    eventForm: {
      newTitle: 'Nová událost',
      editTitle: 'Upravit událost',
      what: 'Co se chystá?',
      from: 'Od',
      until: 'Do',
      allDay: 'Celý den',
      removed: 'Odebráno z kalendáře'
    },

    tasks: {
      title: 'Jen tyhle tři',
      allDone: 'Pro dnešek hotovo. To byl dobrý den.',
      left: (count) => `Ještě ${count} a máš volno`,
      moveUp: 'Posunout výš',
      moveDown: 'Posunout níž',
      doLater: 'Nechat na později',
      task: 'Úkol',
      add: 'Něco, na čem záleží',
      later: 'Později',
      makeRoom: 'Dokonči nebo odlož jeden z těch tří a bude místo.',
      done: (task) => `Hotovo: ${task}`,
      toToday: 'Vzít na dnešek',
      toTodayLabel: (task) => `Vzít na dnešek: ${task}`,
      removeLabel: (task) => `Odebrat: ${task}`,
      addLater: 'Přidat na později'
    },

    sleep: {
      title: 'Spánek',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0h ${minutes}\u00a0min` : `${hours}\u00a0h`),
      ofSleep: 'spánku',
      notAdded: 'Zatím nezapsáno',
      notAddedOn: (weekday) => `${weekday}, zatím nezapsáno`,
      nights: 'Posledních sedm nocí',
      night: (weekday, from, to) => `${weekday}, od ${from} do ${to}`,
      bedtime: 'Usínám',
      wakeUp: 'Vstávám',
      addThese: 'Ťukni, jestli to sedí, nebo časy posuň',
      addMore: 'Zapiš pár nocí a uvidíš, jak spíš.',
      steady: (minutes) => `Usínáš skoro ve stejnou dobu, plus minus ${minutes}\u00a0min.`,
      wanders: (minutes) => `Usínáš jednou dřív, jednou později, plus minus ${minutes}\u00a0min.`
    },

    books: {
      title: 'Knihovnička',
      readThisYear: (count) => `${count}\u00a0letos`,
      openLibrary: 'Všechny knihy',
      alsoReading: 'Taky čtu',
      pageOf: (page, pages) => `Strana ${page} z ${pages}`,
      of: (pages) => `z ${pages}`,
      shelves: { now: 'Právě čtu', want: 'Chci číst', done: 'Přečtené' },
      shelf: 'Polička',
      page: 'Strana',
      pages: 'Počet stran',
      stars: 'Hvězdičky',
      star: (stars) => f.count(stars, { one: '# hvězdička', few: '# hvězdičky', many: '# hvězdičky', other: '# hvězdiček' }),
      remove: 'Sundat z poličky',
      removed: 'Z poličky je pryč',
      bookTitle: 'Název',
      author: 'Kdo ji napsal',
      cover: 'Obrázek na obálce',
      pictures: { waves: 'Vlny', sun: 'Slunce', hill: 'Kopce', dot: 'Puntíky', arch: 'Oblouk' },
      colours: texts('Modrá', 'Medová', 'Malinová', 'Petrolejová', 'Červená', 'Zelená', 'Noční', 'Šeříková', 'Krémová'),
      add: 'Přidat knihu'
    },

    breathe: {
      title: 'Nadechni se',
      secondsLeft: (seconds) => `${seconds}\u00a0s`,
      start: 'Start',
      startLabel: 'Začít dýchat',
      stop: 'Skončit',
      phases: { In: 'Nádech', Hold: 'Pauza', Out: 'Výdech' },
      pattern: 'Rytmus',
      patterns: { Calm: 'Klid', Focus: 'Soustředění', Sleep: 'Spánek' }
    },

    balance: {
      title: 'Co plní tvůj týden',
      label: 'Posledních sedm dní podle oblastí života',
      nothing: (area) => `${area}: zatím nic`,
      share: (area, share) => `${area}: tento týden ${f.percent(share)}`
    },

    inARow: { days, offSavedUp },

    daysCounted: {
      title: 'Den za dnem',
      label: (count) => f.count(count, { one: '# den, kdy se něco povedlo', few: '# dny, kdy se něco povedlo', many: '# dne, kdy se něco povedlo', other: '# dní, kdy se něco povedlo' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Poznámky', all: 'Všechny poznámky', write: 'Napsat' },
    boardPeek: { title: 'Jednou určitě' },

    countdown: {
      title: 'Na co se těšíš?',
      /** Days, not nights: „Kjóto, 94 nocí“ would be how long the trip is. */
      sleeps: (count) => f.count(count, { one: 'den', few: 'dny', many: 'dne', other: 'dní' }),
      today: 'Dnes je ten den',
      change: (title) => `Upravit: ${title}`,
      add: 'Přidej něco, na co se těšíš',
      placeholder: 'Paříž, svatba, koncert…',
      what: 'Na co se těšíš?',
      date: 'Datum',
      picture: 'Obrázek'
    },

    calendar: {
      today: 'Dnes',
      views: { Month: 'Měsíc', Week: 'Týden', Day: 'Den', Agenda: 'Seznam' },
      add: 'Událost',
      addShort: 'Přidat',
      allDay: 'Celý den',
      allDayRow: 'celý den',
      addAllDayOn: (date) => `Přidat celodenní událost: ${date}`,
      keys: 'Šipkami událost posuneš, se Shiftem změníš její délku.',
      hours: 'Hodiny',
      clearWeek: 'Týden bez plánů',
      weekDays: 'Dny tohoto týdne',
      withEvents: (date, events) => `${date}, ${f.count(events, { one: '# událost', few: '# události', many: '# události', other: '# událostí' })}`,
      more: (count) => `+${count}`
    },

    goals: {
      title: 'Pomalu, ale jistě',
      sub: (goals, reached) => `${f.count(goals, { one: '# cíl', few: '# cíle', many: '# cíle', other: '# cílů' })}, splněno: ${f.number(reached)}`,
      views: { cards: 'Všechny', areas: 'Podle oblastí' },
      add: 'Cíl',
      empty: 'Zatím žádné cíle',
      plant: 'Nový cíl',
      noArea: 'Bez oblasti',
      /** A calendar is drawn beside it. No „do“: it would need the genitive, and people write dates of their own. */
      by: (date) => date,
      quoted: (why) => `„${why}“`,
      addStep: 'Přidat krok',
      addStepTo: (goal) => `Přidat krok k cíli: ${goal}`,
      rest: (count) => `Ještě ${f.number(count)}`,
      /** Not „z“: the unit would need another form, „z 2 písniček“. */
      progress: (done, all) => `*${done}* / ${all}`,
      less: (goal) => `Míň: ${goal}`,
      more: (goal) => `Víc: ${goal}`
    },

    journal: {
      title: 'Jaký byl dnešek?',
      written: (count) => `${days(count)} v deníku.`,
      lookingBack: 'Jak to bylo',
      today: 'Dnes',
      date: (weekday, date) => `${weekday}, ${date}`,
      feels: 'Nálada dneska',
      remember: 'Stojí za zapamatování',
      prompts: texts('Co se povedlo, klidně maličkost', 'Komu chceš poděkovat', 'Co můžeš pustit z hlavy'),
      rest: 'Všechno ostatní',
      start: 'Začni klidně uprostřed',
      save: 'Uložit',
      saved: { title: 'Dobře schováno', text: 'Bude to tu na tebe čekat, až se ohlédneš.' },
      back: 'Zpátky na dnešek',
      recent: 'Poslední zápisy',
      onlyMood: 'Jen nálada',
      month: 'Měsíc v náladách',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'je tu zápis',
      entries: 'Zápisy',
      average: 'Průměr',
      lovely: 'Krásné dny'
    },

    library: {
      title: 'Oblíbená polička',
      sub: (read, waiting, pages) => `Přečtené: ${read}, čekají: ${waiting}. Zatím ${f.count(pages, { one: '# strana', few: '# strany', many: '# strany', other: '# stran' })}.`,
      add: 'Kniha',
      open: 'Právě rozečtené',
      read: (count) => `Přečtené: ${count}`,
      someday: (count) => `Čekají: ${count}`,
      choose: 'Vyber za mě',
      empty: 'Polička čeká'
    },

    money: {
      title: 'Peníze',
      quietDays: (count) => f.count(count, { one: '# klidný den tento měsíc', few: '# klidné dny tento měsíc', many: '# klidného dne tento měsíc', other: '# klidných dní tento měsíc' }),
      add: 'Výdaj',
      ask: 'Kolik můžeš tento měsíc utratit?',
      canSpend: (month) => `Ještě můžeš utratit v ${IN_MONTH[month] ?? month}`,
      over: 'přes rozpočet',
      /** The month comes in the nominative. „Za“ takes the accusative, which looks the same for all twelve; „v“ would need „prosinci“. */
      leftIn: (month) => `zbylo za ${month}`,
      overIn: (month) => `přes rozpočet za ${month}`,
      toGo: (count) => `Ještě ${days(count)}`,
      spentOf: (spent, budget) => `Utraceno ${spent} z *${budget}*`,
      change: (amount) => `Změnit: ${amount}`,
      moreThanOnHand: 'To je víc, než teď máš.',
      aDay: (amount) => `${amount} na den`,
      split: 'Rozdělit do kategorií',
      forMonth: (month) => `za ${month}`,
      spentIn: (month) => `Útrata za ${month}`,
      byDay: (month) => `Útrata za ${month}, den po dni`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Rozpočty',
      budgetOf: (category) => `Měsíční rozpočet: ${category}`,
      findPicture: 'Najít ikonu',
      newCategory: 'Nová kategorie',
      noCategory: 'Bez kategorie',
      limitsTogether: 'Limity celkem',
      limit: 'Limit na měsíc',
      setLimit: 'Nastavit rozpočet',
      quiet: 'Klidné dny, bez útraty',
      /** Stands right behind a large number: a second one may not follow at once. */
      quietStreak: (count) => `teď v řadě: ${count}`,
      quietKinds: { quiet: 'bez útraty', spent: 's útratou', unknown: 'nezapsáno' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Posledních 6 měsíců',
      down: (share) => `O *${f.percent(share)}* míň než touto dobou minulý měsíc`,
      up: (share) => `O *${f.percent(share)}* víc než touto dobou minulý měsíc`,
      search: 'Hledat ve všech výdajích',
      found: 'Nalezeno',
      notFound: 'Nic se nenašlo.',
      latest: 'Výdaje',
      remove: (name) => `Smazat: ${name}`,
      removed: 'Výdaj smazán',
      nothing: 'Zatím bez útraty.',
      showAll: (count) => `Zobrazit všechny (${count})`
    },

    accounts: {
      title: 'Moje peníze',
      onHand: 'po ruce',
      checked: (date) => `ověřeno ${date}`,
      add: 'Přidat účet',
      why: 'a uvidíš, kolik máš celkem',
      more: (count) => `Dalších ${count}`,
      fewer: 'Zobrazit méně',
      aside: (names) => `Stranou: ${names}`,
      noRate: (names) => `Mimo součet, chybí kurz: ${names}`,
      ratesFrom: (date) => `Podle kurzu z ${date}`,
      kinds: { cash: 'Hotovost', card: 'Karta', savings: 'Úspory', invest: 'Investice' },
      newTitle: 'Nový účet',
      name: 'Název',
      kind: 'Druh',
      currency: 'Měna',
      howMuch: 'Kolik tam je teď?',
      setAside: 'Stranou, ne na utrácení',
      fillIn: 'Doplnit zůstatek',
      correct: 'Opravit zůstatek',
      transfer: 'Převést',
      transferTitle: 'Převod peněz',
      from: 'Odkud',
      to: 'Kam',
      leaves: 'Kolik',
      arrives: 'Kolik dorazí',
      bothAmounts: 'Pro tyhle měny není kurz. Napiš obě částky.',
      opening: 'Na začátku',
      unwritten: 'Nezapsáno',
      income: 'Příjem',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Vlastní kurz',
      rateHint: 'Prázdné pole: kurz bank',
      removed: 'Účet je odebraný',
      closed: 'Účet uzavřen',
      reopen: 'Znovu otevřít'
    },

    expenseForm: {
      title: 'Nový výdaj',
      amount: 'Částka',
      what: 'Za co to bylo?',
      kind: 'Kategorie',
      save: 'Přidat výdaj',
      saved: (amount) => `Zapsáno: ${amount}`,
      nameless: 'Výdaj',
      newIncome: 'Nový příjem',
      source: 'Odkud?',
      addIncome: 'Přidat příjem',
      inMain: (sign) => `Totéž v ${sign}`
    },

    board: {
      title: 'Jednou určitě',
      howPhone: 'Podržením přesuneš, ťuknutím popíšeš.',
      how: 'Přesouvej, dokud to nebude podle tebe. Dvojklikem popíšeš.',
      words: 'Text',
      photo: 'Fotka',
      choosePhoto: 'Vybrat fotku',
      refused: { title: 'Tenhle obrázek nejde otevřít', text: 'Zkus JPEG nebo PNG.' },
      removed: 'Sundáno z nástěnky',
      empty: 'Prázdná zeď',
      pinPhoto: 'Připnout fotku',
      yourWords: 'Tvoje slova',
      caption: 'Napiš popisek',
      wordsLabel: (text) => `Text: ${text}`,
      pictureLabel: (text) => `Obrázek: ${text}`,
      turn: 'Otočit',
      resize: 'Změnit velikost',
      write: 'Napsat'
    },

    notes: {
      title: 'Co tě napadne',
      sub: 'Všechno, co nechceš zapomenout.',
      add: 'Poznámka',
      search: 'Hledat v poznámkách',
      all: 'Všechny',
      pinned: 'Připnuté',
      pin: (title) => `Připnout: ${title}`,
      notFound: 'Tohle v žádné poznámce není.',
      noneHere: 'Zatím tu nejsou žádné poznámky.',
      empty: 'Zatím tu není ani řádek',
      write: 'Napsat poznámku',
      justNow: 'před chvilkou',
      minutesAgo: (minutes) => f.count(minutes, { one: 'před # minutou', few: 'před # minutami', many: 'před # minuty', other: 'před # minutami' }),
      hoursAgo: (hours) => f.count(hours, { one: 'před # hodinou', few: 'před # hodinami', many: 'před # hodiny', other: 'před # hodinami' }),
      daysAgo: (count) => f.count(count, { one: 'včera', few: 'před # dny', many: 'před # dne', other: 'před # dny' })
    },

    checkIn: {
      eyebrow: (week) => `Ohlédnutí za týdnem, ${week}`,
      title: 'Ukliď si v hlavě',
      sub: 'Čtvrthodinka v klidu, jednou týdně.',
      steps: texts('Vysyp to z hlavy', 'Ohlédni se', 'Co roste', 'Nový týden', 'Jedna věta'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `Krok ${step} z ${steps}`,
      back: 'Zpět',
      next: 'Dál',
      finish: 'Uložit týden na poličku',
      emptied: (things) => f.count(things, { one: 'O jednu věc v hlavě míň', few: 'O # věci v hlavě míň', many: 'O # věci v hlavě míň', other: 'O # věcí v hlavě míň' }),
      pockets: 'Všechno, co se ti ještě honí hlavou. Z každého řádku bude úkol.',
      pocketsLabel: 'Všechno, co se ti ještě honí hlavou',
      pocketsExample: 'Odepsat Aničce\nObjednat se k zubaři\nTen divný zvuk z lednice',
      ofHabits: 'návyků',
      days: 'dní',
      tasks: (count) => f.count(count, { one: 'úkol', few: 'úkoly', many: 'úkolu', other: 'úkolů' }),
      daysOf: (done, all) => `${done} z ${all}`,
      noHabits: 'Zatím žádné návyky.',
      plantHabit: 'Přidat návyk',
      remember: 'Co si chceš zapamatovat?',
      rememberExample: 'Světlo v úterý ráno, ta polévka, ten telefonát',
      focus: 'Na nový týden',
      focusOn: (goal) => `Vzít do nového týdne: ${goal}`,
      inFocus: 'V novém týdnu',
      noGoals: 'Zatím žádné cíle.',
      steer: 'Jedna myšlenka na celý týden',
      steerLine: 'Jedna myšlenka na celý týden.',
      steerExample: 'Skončit dřív'
    },

    trophies: {
      eyebrow: 'Poklady',
      title: 'Polička malých vítězství',
      sub: (won, all) => `Nasbíráno: ${won} z ${all}`,
      inARow: 'V řadě',
      days: (count) => f.count(count, { one: 'den', few: 'dny', many: 'dne', other: 'dní' }),
      covers: 'Vynecháš den? Zaskočí za něj volný den.',
      daysOff: (count) => (count ? offSavedUp(count) : 'Žádný volný den v zásobě'),
      earn: 'Jeden za každých sedm dní v řadě.',
      medals: { bronze: 'Bronz', silver: 'Stříbro', gold: 'Zlato' },
      medalCount: (medal, won, all) => `${medal} ${won}/${all}`
    },

    area: {
      sub: (habits, goals) =>
        [
          f.count(habits, { one: '# návyk', few: '# návyky', many: '# návyku', other: '# návyků' }),
          f.count(goals, { one: '# cíl', few: '# cíle', many: '# cíle', other: '# cílů' })
        ].join(', '),
      plant: 'Přidat návyk'
    },

    settings: {
      title: 'Tvoje místo, tvoje pravidla',
      notSaved: 'Tady se nic neukládá.',
      name: 'Tvoje jméno',
      colours: 'Barvy',
      language: 'Jazyk',
      money: 'Peníze',
      currency: 'Měna',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Nebe',
      followTime: 'Nebe jako za oknem',
      skyText: 'Když to vypneš, bude v údolí pořád jasné ráno. Plán dne se hodin drží tak i tak.',
      startOver: 'Začít znovu',
      clears: 'Smaže všechno, i na tvých ostatních zařízeních.',
      clearsDemo: 'Vrátí ukázku a smaže tvoje změny.',
      reset: 'Smazat všechno',
      sure: 'Smazat všechno?',
      reallySure: 'Určitě? Tohle už vrátit nepůjde.',
      keep: 'Nechat, jak to je',
      yes: 'Ano, začít znovu',
      clear: 'Smazat',
      sampleBack: 'Ukázka je zpátky',
      fresh: 'Čistý list',
      seeFilled: 'Ukázat vyplněný diář'
    }
  };
};
