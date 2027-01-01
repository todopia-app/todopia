import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/** „Labas, Egle“, „Labas, Jonai“: Lithuanians always bend a name they call, and the rule has no exceptions among common ones. */
const called = (name: string): string =>
  String(name)
    .replace(/ė$/, 'e')
    .replace(/as$/, 'ai')
    .replace(/is$/, 'i')
    .replace(/ys$/, 'y')
    .replace(/us$/, 'au');

const OF_MONTH: Readonly<Record<string, string>> = {
  sausis: 'sausio',
  vasaris: 'vasario',
  kovas: 'kovo',
  balandis: 'balandžio',
  gegužė: 'gegužės',
  birželis: 'birželio',
  liepa: 'liepos',
  rugpjūtis: 'rugpjūčio',
  rugsėjis: 'rugsėjo',
  spalis: 'spalio',
  lapkritis: 'lapkričio',
  gruodis: 'gruodžio'
};
/** „Gruodžio išlaidos“: the month comes in the nominative. */
const of = (month: string): string => OF_MONTH[month] ?? month;

/** The month's name as it stands in “in January”: `Intl` gives the nominative. */
const IN_MONTH: Readonly<Record<string, string>> = { sausis: 'sausį', vasaris: 'vasarį', kovas: 'kovą', balandis: 'balandį', gegužė: 'gegužę', birželis: 'birželį', liepa: 'liepą', rugpjūtis: 'rugpjūtį', rugsėjis: 'rugsėjį', spalis: 'spalį', lapkritis: 'lapkritį', gruodis: 'gruodį' };

export const planner = (f: FormatsIn<'lt'>): PlannerTexts => {
  const days = (count: number) => f.count(count, { one: '# diena', few: '# dienos', many: '# dienos', other: '# dienų' });
  /** After „iš“ 1 and 21 take the genitive singular, all others the plural. */
  const ofGlasses = (count: number) => f.count(count, { one: '# stiklinės', few: '# stiklinių', many: '# stiklinės', other: '# stiklinių' });
  const offSavedUp = (count: number) => f.count(count, { one: '# laisvadienis atsargai', few: '# laisvadieniai atsargai', many: '# laisvadienio atsargai', other: '# laisvadienių atsargai' });

  return {
    areas: { body: 'Kūnas', mind: 'Protas', work: 'Darbas', money: 'Pinigai', home: 'Namai', social: 'Žmonės', growth: 'Pomėgiai' },
    places: {
      today: 'Šiandien',
      calendar: 'Kalendorius',
      goals: 'Tikslai',
      journal: 'Dienoraštis',
      library: 'Knygos',
      money: 'Pinigai',
      vision: 'Svajonės',
      notes: 'Užrašai',
      reset: 'Savaitės apžvalga',
      settings: 'Nustatymai',
      trophies: 'Lobiai'
    },
    /** They answer „Kaip jautiesi?“ and go on after „Šiandien jaučiuosi“, and say nothing about who is asked. */
    moods: texts('Siaubingai', 'Liūdnai', 'Normaliai', 'Gerai', 'Nuostabiai'),
    themes: { sakura: 'Sakura', dew: 'Rasa', apricot: 'Abrikosas', pistachio: 'Pistacija', plum: 'Vakaras' },
    categories: { home: 'Namai', food: 'Maistas', fun: 'Malonumai', travel: 'Transportas', style: 'Drabužiai', care: 'Sau' },
    starters: {
      water: 'Gerti vandenį',
      stretch: 'Rytinė mankšta',
      walk: 'Išeiti į lauką',
      read: 'Dešimt puslapių',
      pages: 'Parašyti porą eilučių',
      tidy: 'Tvarkytis 10 minučių',
      cook: 'Gaminti namie',
      friend: 'Parašyti draugams',
      move: 'Pajudėti',
      plants: 'Palaistyti gėles',
      practise: 'Mokytis ko nors naujo',
      phone: 'Į lovą be telefono'
    },
    currencies: {
      USD: 'JAV doleris',
      EUR: 'Euras',
      GBP: 'Didžiosios Britanijos svaras',
      AED: 'JAE dirhamas',
      AMD: 'Armėnijos dramas',
      ARS: 'Argentinos pesas',
      AUD: 'Australijos doleris',
      AZN: 'Azerbaidžano manatas',
      BAM: 'Bosnijos markė',
      BRL: 'Brazilijos realas',
      BYN: 'Baltarusijos rublis',
      CAD: 'Kanados doleris',
      CHF: 'Šveicarijos frankas',
      CLP: 'Čilės pesas',
      COP: 'Kolumbijos pesas',
      CZK: 'Čekijos krona',
      DKK: 'Danijos krona',
      GEL: 'Gruzijos laris',
      HUF: 'Vengrijos forintas',
      ILS: 'Izraelio šekelis',
      INR: 'Indijos rupija',
      ISK: 'Islandijos krona',
      JPY: 'Japonijos jena',
      KGS: 'Kirgizijos somas',
      KRW: 'Pietų Korėjos vonas',
      KZT: 'Kazachstano tengė',
      MDL: 'Moldovos lėja',
      MXN: 'Meksikos pesas',
      NOK: 'Norvegijos krona',
      NZD: 'Naujosios Zelandijos doleris',
      PEN: 'Peru solis',
      PLN: 'Lenkijos zlotas',
      RON: 'Rumunijos lėja',
      RSD: 'Serbijos dinaras',
      RUB: 'Rusijos rublis',
      SEK: 'Švedijos krona',
      SGD: 'Singapūro doleris',
      TRY: 'Turkijos lira',
      UAH: 'Ukrainos grivina',
      UZS: 'Uzbekistano sumas',
      ZAR: 'Pietų Afrikos randas'
    },
    scenes: {
      japan: 'Japonija',
      paris: 'Paryžius',
      london: 'Londonas',
      italy: 'Italija',
      newyork: 'Niujorkas',
      africa: 'Safaris',
      egypt: 'Egiptas',
      greece: 'Graikija',
      beach: 'Paplūdimys',
      mountains: 'Kalnai',
      balloons: 'Bet kur',
      birthday: 'Gimtadienis',
      wedding: 'Vestuvės',
      party: 'Šventė',
      christmas: 'Kalėdos',
      concert: 'Koncertas',
      baby: 'Kūdikis',
      home: 'Nauji namai',
      study: 'Diplomas',
      race: 'Bėgimas'
    },

    common: {
      close: 'Uždaryti',
      save: 'Išsaugoti',
      remove: 'Pašalinti',
      delete: 'Ištrinti',
      edit: 'Keisti',
      day: 'Diena',
      lifeArea: 'Gyvenimo sritis',
      lifeAreas: 'Gyvenimo sritys',
      colour: 'Spalva',
      view: 'Rodinys',
      partOfTheDay: 'Paros metas',
      untitled: 'Be pavadinimo',
      nothingHere: 'Čia dar nieko nėra',
      optionsFor: (name) => `Parinktys: ${name}`,
      addEvent: 'Pridėti įvykį',
      addEventOn: (date) => `Pridėti įvykį: ${date}`,
      addBook: 'Pridėti knygą',
      dayOff: 'Diena be planų',
      previous: { month: 'Ankstesnis mėnuo', week: 'Ankstesnė savaitė', day: 'Ankstesnė diena', entry: 'Ankstesnis įrašas' },
      next: { month: 'Kitas mėnuo', week: 'Kita savaitė', day: 'Kita diena', entry: 'Kitas įrašas' }
    },

    menu: {
      label: 'Planuoklė',
      widen: 'Išskleisti meniu',
      narrow: 'Suskleisti meniu',
      quickAdd: 'Užsirašyti',
      more: 'Daugiau',
      morePlaces: 'Daugiau puslapių',
    },

    quickAdd: {
      title: 'Greitai užsirašyk',
      label: 'Kas sukasi galvoje?',
      placeholder: (price) => `Rytoj 7 val. baseinas, kava ${price}, paskambinti į banką`,
      hint: 'Atskirk kableliais. Jei yra laikas, bus įvykis, jei yra suma, bus išlaidos. Užrašą pradėk žodžiu „užrašas“, įprotį – žodžiu „įprotis“.',
      kinds: { task: 'Užduotis', event: 'Įvykis', expense: 'Išlaidos', note: 'Užrašas', habit: 'Įprotis' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Pridėti ${f.number(count)}` : 'Pridėti')
    },

    timer: {
      label: (habit) => `Laikmatis: ${habit}`,
      pause: 'Pauzė',
      goOn: 'Tęsti',
      finish: 'Baigta',
      cancel: 'Atšaukti'
    },

    hero: {
      greetings: {
        anytime: (name) => (name ? `Labas, ${called(name)}` : 'Labas'),
        morning: (name) => (name ? `Labas, ${called(name)}` : 'Labas'),
        afternoon: (name) => (name ? `Laba diena, ${called(name)}` : 'Laba diena'),
        evening: (name) => (name ? `Labas vakaras, ${called(name)}` : 'Labas vakaras'),
        night: (name) => (name ? `Labanakt, ${called(name)}` : 'Labanakt')
      },
      next: (title, time) => `Toliau: ${title}*, ${time}*`,
      now: (title, time) => `Dabar: ${title}*, iki ${time}*`,
      today: (title) => `Šiandien: ${title}`,
      tomorrow: (title, time) => `Rytoj: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Rytoj: ${title}`,
      over: 'Šiandienai viskas',
      sunrise: 'Saulėtekis',
      sunset: 'Saulėlydis',
      byHour: 'Orai pagal valandas',
      timeOfDay: 'Paros metas'
    },

    habits: {
      title: 'Kasdien po truputį',
      done: (done, all) => `Šiandien ${done} iš ${all}`,
      filters: { all: 'Visi', Morning: 'Rytas', Day: 'Diena', Evening: 'Vakaras' },
      add: 'Pridėti įprotį',
      less: 'Mažiau',
      more: 'Daugiau',
      resetToday: 'Pradėti šiandieną iš naujo',
      gone: (name) => `Pašalinta: ${name}`,
      start: (name) => `Pradėti: ${name}`,
      lastSeven: (count) => `${days(count)} iš pastarųjų septynių`,
      streak: (count) => (count === 1 ? 'Pirma diena' : `${days(count)} iš eilės`)
    },

    habitForm: {
      newTitle: 'Pridėti įprotį',
      editTitle: 'Pakeisti įprotį',
      name: 'Pavadinimas',
      howMuch: 'Kiek per dieną',
      unit: 'Vienetai',
      /** In a list beside any number: „1 per dieną“ and „5 per dieną“ are both right. */
      units: { '': 'per dieną', min: 'min.', pages: 'psl.', glasses: 'stikl.', steps: 'žingsn.', hours: 'val.' },
      parts: { Morning: 'Ryte', Day: 'Dieną', Evening: 'Vakare' },
      flower: 'Išvaizda',
      colours: texts('Koralas', 'Abrikosas', 'Medus', 'Pieva', 'Šalavijas', 'Dangus', 'Mėlynė', 'Alyva', 'Rožė', 'Molis'),
      icon: 'Piktograma',
      icons: {
        flower: 'Gėlė',
        sprout: 'Daigelis',
        person: 'Žmogus',
        pen: 'Rašiklis',
        target: 'Taikinys',
        message: 'Žinutė',
        cook: 'Puodas',
        dumbbell: 'Svarmuo',
        droplets: 'Lašai',
        moon: 'Mėnulis',
        leaf: 'Lapas',
        book: 'Knyga',
        laptop: 'Kompiuteris',
        sparkles: 'Žiburėliai',
        piggy: 'Taupyklė',
        phone: 'Telefonas',
        activity: 'Pulsas',
        notebook: 'Sąsiuvinis',
        languages: 'Kalbos',
        footprints: 'Pėdos',
        heart: 'Širdis',
        music: 'Muzika',
        home: 'Namas'
      },
      plant: 'Pridėti'
    },

    water: {
      title: 'Vanduo',
      label: (glasses, goal) => `${glasses} iš ${ofGlasses(goal)}`,
      today: (glasses, goal) => `Šiandien *${glasses}* iš ${ofGlasses(goal)}`,
      less: 'Viena mažiau',
      pour: 'Įpilti',
      changeGoal: 'Pakeisti dienos tikslą',
      lower: 'Sumažinti tikslą',
      raise: 'Padidinti tikslą',
      aDayLabel: 'Stiklinės per dieną',
      aDay: (count) => f.count(count, { one: 'stiklinė per dieną', few: 'stiklinės per dieną', many: 'stiklinės per dieną', other: 'stiklinių per dieną' })
    },

    mood: { title: 'Kaip jautiesi?' },

    schedule: {
      title: 'Nuo ryto iki vakaro',
      noon: 'Vidurdienis',
      more: (count) => `Dar ${count}`,
      seeWeek: 'Visa savaitė',
      tapToAdd: 'Bakstelėk bet kurią valandą ir įrašyk, kas laukia',
      drag: 'Nutempk ir pakeisi laiką',
      moved: { title: (title, time) => `${title}, dabar ${time}`, text: (time) => `Buvo ${time}` }
    },

    eventForm: {
      newTitle: 'Naujas įvykis',
      editTitle: 'Pakeisti įvykį',
      what: 'Kas laukia?',
      from: 'Nuo',
      until: 'Iki',
      allDay: 'Visą dieną',
      removed: 'Kalendoriuje to nebėra'
    },

    tasks: {
      title: 'Tik šios trys',
      allDone: 'Šiandienai užteks. Likusi diena tavo.',
      left: (count) => `Dar ${count}, ir metas ilsėtis`,
      moveUp: 'Perkelti aukštyn',
      moveDown: 'Perkelti žemyn',
      doLater: 'Atidėti',
      task: 'Užduotis',
      add: 'Kas nors svarbaus',
      later: 'Vėliau',
      makeRoom: 'Užbaik ar atidėk vieną iš trijų, ir atsiras vietos.',
      done: (task) => `Atlikta: ${task}`,
      toToday: 'Perkelti į šiandieną',
      toTodayLabel: (task) => `Perkelti į šiandieną: ${task}`,
      removeLabel: (task) => `Pašalinti: ${task}`,
      addLater: 'Pridėti vėlesniam laikui'
    },

    sleep: {
      title: 'Miegas',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0val. ${minutes}\u00a0min.` : `${hours}\u00a0val.`),
      ofSleep: 'miego',
      notAdded: 'Dar neįrašyta',
      notAddedOn: (weekday) => `${weekday}, dar neįrašyta`,
      nights: 'Pastarosios septynios naktys',
      night: (weekday, from, to) => `${weekday}, nuo ${from} iki ${to}`,
      bedtime: 'Einu miegoti',
      wakeUp: 'Keliuosi',
      addThese: 'Jei taip ir buvo, bakstelėk. Jei ne, pastumk laiką.',
      addMore: 'Įrašyk kelias naktis ir pamatysi, kaip miegi.',
      steady: (minutes) => `Miegoti eini beveik tuo pačiu metu, plius minus ${minutes}\u00a0min.`,
      wanders: (minutes) => `Miegoti eini tai anksčiau, tai vėliau, plius minus ${minutes}\u00a0min.`
    },

    books: {
      title: 'Knygų lentyna',
      readThisYear: (count) => `šiemet\u00a0${count}`,
      openLibrary: 'Visos knygos',
      alsoReading: 'Taip pat skaitau',
      pageOf: (page, pages) => `${page} puslapis iš ${pages}`,
      of: (pages) => `iš ${pages}`,
      shelves: { now: 'Skaitau', want: 'Skaitysiu', done: 'Perskaityta' },
      shelf: 'Lentyna',
      page: 'Puslapis',
      pages: 'Kiek puslapių',
      stars: 'Žvaigždutės',
      star: (stars) => f.count(stars, { one: '# žvaigždutė', few: '# žvaigždutės', many: '# žvaigždutės', other: '# žvaigždučių' }),
      remove: 'Nuimti nuo lentynos',
      removed: 'Nuimta nuo lentynos',
      bookTitle: 'Knyga',
      author: 'Kas parašė',
      cover: 'Viršelio paveikslėlis',
      pictures: { waves: 'Bangos', sun: 'Saulė', hill: 'Kalvos', dot: 'Taškeliai', arch: 'Arka' },
      colours: texts('Mėlyna', 'Medaus', 'Aviečių', 'Žalsvai mėlyna', 'Raudona', 'Žalia', 'Nakties', 'Alyvinė', 'Kreminė'),
      add: 'Pridėti knygą'
    },

    breathe: {
      title: 'Atsikvėpk',
      secondsLeft: (seconds) => `${seconds}\u00a0s`,
      start: 'Eime',
      startLabel: 'Pradėti kvėpavimo pratimą',
      stop: 'Baigti',
      phases: { In: 'Įkvėpk', Hold: 'Pauzė', Out: 'Iškvėpk' },
      pattern: 'Ritmas',
      patterns: { Calm: 'Ramybė', Focus: 'Dėmesys', Sleep: 'Miegas' }
    },

    balance: {
      title: 'Kam atitenka savaitė',
      label: 'Pastarosios septynios dienos pagal gyvenimo sritis',
      nothing: (area) => `${area}: dar nieko`,
      share: (area, share) => `${area}: šią savaitę ${f.percent(share)}`
    },

    inARow: { days, offSavedUp },

    daysCounted: {
      title: 'Diena po dienos',
      label: (count) => f.count(count, { one: '# diena, kai kas nors pavyko', few: '# dienos, kai kas nors pavyko', many: '# dienos, kai kas nors pavyko', other: '# dienų, kai kas nors pavyko' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Užrašai', all: 'Visi užrašai', write: 'Parašyti' },
    boardPeek: { title: 'Kada nors būtinai' },

    countdown: {
      title: 'Ko lauki?',
      /** Days, not nights: „Kiotas, 94 naktys“ would be how long the trip is. */
      sleeps: (count) => f.count(count, { one: 'diena', few: 'dienos', many: 'dienos', other: 'dienų' }),
      today: 'Tai šiandien',
      change: (title) => `Keisti: ${title}`,
      add: 'Pridėk tai, ko lauki',
      placeholder: 'Paryžius, vestuvės, koncertas…',
      what: 'Ko lauki?',
      date: 'Data',
      picture: 'Paveikslėlis'
    },

    calendar: {
      today: 'Šiandien',
      views: { Month: 'Mėnuo', Week: 'Savaitė', Day: 'Diena', Agenda: 'Sąrašas' },
      add: 'Įvykis',
      addShort: 'Pridėti',
      allDay: 'Visą dieną',
      allDayRow: 'visą dieną',
      addAllDayOn: (date) => `Pridėti visos dienos įvykį: ${date}`,
      keys: 'Rodyklėmis įvykį perkelsi, o su Shift pakeisi jo trukmę.',
      hours: 'Valandos',
      clearWeek: 'Savaitė be planų',
      weekDays: 'Šios savaitės dienos',
      withEvents: (date, events) => `${date}, ${f.count(events, { one: '# įvykis', few: '# įvykiai', many: '# įvykio', other: '# įvykių' })}`,
      more: (count) => `+${count}`
    },

    goals: {
      /** The proverb goes on „… ir akmenį pratašo“. */
      title: 'Lašas po lašo',
      sub: (goals, reached) => `${f.count(goals, { one: '# tikslas', few: '# tikslai', many: '# tikslo', other: '# tikslų' })}, pasiekta: ${f.number(reached)}`,
      views: { cards: 'Visi', areas: 'Pagal sritis' },
      add: 'Tikslas',
      empty: 'Tikslų dar nėra',
      plant: 'Naujas tikslas',
      noArea: 'Be srities',
      /** People write dates of their own, and „iki“ would need the genitive: the date alone, a calendar is drawn beside it. */
      by: (date) => date,
      quoted: (why) => `„${why}“`,
      addStep: 'Pridėti žingsnį',
      addStepTo: (goal) => `Pridėti žingsnį tikslui: ${goal}`,
      rest: (count) => `Dar ${f.number(count)}`,
      /** Not „iš“: the unit would need another form. */
      progress: (done, all) => `*${done}* / ${all}`,
      less: (goal) => `Mažiau: ${goal}`,
      more: (goal) => `Daugiau: ${goal}`
    },

    journal: {
      title: 'Kaip praėjo diena?',
      written: (count) => `${days(count)} dienoraštyje.`,
      lookingBack: 'Kaip buvo',
      today: 'Šiandien',
      date: (weekday, date) => `${weekday}, ${date}`,
      feels: 'Šiandien jaučiuosi',
      remember: 'Verta prisiminti',
      prompts: texts('Kas pavyko, kad ir mažmožis', 'Kam ar už ką nori padėkoti', 'Ką gali paleisti'),
      rest: 'Visa kita',
      start: 'Gali pradėti nuo vidurio',
      save: 'Išsaugoti',
      saved: { title: 'Saugiai padėta', text: 'Lauks čia, kai norėsi prisiminti.' },
      back: 'Grįžti į šiandieną',
      recent: 'Naujausi įrašai',
      onlyMood: 'Tik nuotaika',
      month: 'Mėnesio nuotaikos',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'yra įrašas',
      entries: 'Įrašai',
      average: 'Vidurkis',
      lovely: 'Nuostabios dienos'
    },

    library: {
      title: 'Mylimiausia lentyna',
      sub: (read, waiting, pages) => `Perskaityta: ${read}, laukia: ${waiting}. Iki šiol ${f.count(pages, { one: '# puslapis', few: '# puslapiai', many: '# puslapio', other: '# puslapių' })}.`,
      add: 'Knyga',
      open: 'Dabar skaitau',
      read: (count) => `Perskaityta: ${count}`,
      someday: (count) => `Laukia: ${count}`,
      choose: 'Išrink už mane',
      empty: 'Lentyna laukia'
    },

    money: {
      title: 'Pinigai',
      quietDays: (count) => f.count(count, { one: 'Šį mėnesį # rami diena', few: 'Šį mėnesį # ramios dienos', many: 'Šį mėnesį # ramios dienos', other: 'Šį mėnesį # ramių dienų' }),
      add: 'Išlaidos',
      ask: 'Kiek gali išleisti šį mėnesį?',
      canSpend: (month) => `Dar gali išleisti ${IN_MONTH[month] ?? month}`,
      over: 'viršytas biudžetas',
      leftIn: (month) => `liko iš ${of(month)} biudžeto`,
      overIn: (month) => `viršytas ${of(month)} biudžetas`,
      toGo: (count) => `Dar ${days(count)}`,
      spentOf: (spent, budget) => `Išleista ${spent} iš *${budget}*`,
      change: (amount) => `Keisti: ${amount}`,
      moreThanOnHand: 'Tai daugiau, nei dabar turi.',
      aDay: (amount) => `${amount} per dieną`,
      split: 'Paskirstyti pagal kategorijas',
      forMonth: (month) => `${of(month)} mėn.`,
      spentIn: (month) => `${of(month)} išlaidos`,
      byDay: (month) => `${of(month)} išlaidos, diena po dienos`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Biudžetai',
      budgetOf: (category) => `Mėnesio biudžetas: ${category}`,
      findPicture: 'Rasti piktogramą',
      newCategory: 'Nauja kategorija',
      noCategory: 'Be kategorijos',
      limitsTogether: 'Visi limitai',
      limit: 'Limitas mėnesiui',
      setLimit: 'Nustatyti biudžetą',
      quiet: 'Ramios dienos, be išlaidų',
      /** Stands right behind a large number: a second one may not follow at once. */
      quietStreak: (count) => `dabar iš eilės: ${count}`,
      quietKinds: { quiet: 'be išlaidų', spent: 'su išlaidomis', unknown: 'neįrašyta' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Pastarieji 6 mėnesiai',
      down: (share) => `*${f.percent(share)}* mažiau nei praėjusį mėnesį iki tos pačios dienos`,
      up: (share) => `*${f.percent(share)}* daugiau nei praėjusį mėnesį iki tos pačios dienos`,
      search: 'Ieškoti visose išlaidose',
      found: 'Rasta',
      notFound: 'Nieko nerasta.',
      latest: 'Išlaidos',
      remove: (name) => `Pašalinti: ${name}`,
      removed: 'Išlaidos pašalintos',
      nothing: 'Dar be išlaidų.',
      showAll: (count) => `Rodyti visas (${count})`
    },

    accounts: {
      title: 'Mano pinigai',
      onHand: 'po ranka',
      checked: (date) => `patikrinta ${date}`,
      add: 'Pridėti sąskaitą',
      why: 'ir matyti, kiek pinigų turi iš viso',
      more: (count) => `Dar ${count}`,
      fewer: 'Rodyti mažiau',
      aside: (names) => `Atidėta: ${names}`,
      noRate: (names) => `Neįskaičiuota, nėra kurso: ${names}`,
      ratesFrom: (date) => `Pagal ${date} kursą`,
      kinds: { cash: 'Grynieji', card: 'Kortelė', savings: 'Santaupos', invest: 'Investicijos' },
      newTitle: 'Nauja sąskaita',
      name: 'Pavadinimas',
      kind: 'Rūšis',
      currency: 'Valiuta',
      howMuch: 'Kiek ten yra dabar?',
      setAside: 'Atidėta, ne išlaidoms',
      fillIn: 'Įrašyti likutį',
      correct: 'Pataisyti likutį',
      transfer: 'Pervesti',
      transferTitle: 'Pervesti pinigus',
      from: 'Iš kur',
      to: 'Į kur',
      leaves: 'Kiek',
      arrives: 'Kiek ateina',
      bothAmounts: 'Šioms valiutoms nėra kurso. Įrašyk abi sumas.',
      opening: 'Pradžioje',
      unwritten: 'Neužrašyta',
      income: 'Pajamos',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Tavo kursas',
      rateHint: 'Tuščias laukas: bankų kursas',
      removed: 'Sąskaita pašalinta',
      closed: 'Sąskaita uždaryta',
      reopen: 'Atidaryti vėl'
    },

    expenseForm: {
      title: 'Naujos išlaidos',
      amount: 'Suma',
      what: 'Už ką mokėta?',
      kind: 'Kategorija',
      save: 'Pridėti išlaidas',
      saved: (amount) => `Užrašyta: ${amount}`,
      nameless: 'Išlaidos',
      newIncome: 'Naujos pajamos',
      source: 'Iš kur?',
      addIncome: 'Pridėti pajamas',
      inMain: (sign) => `Tas pats ${sign}`
    },

    board: {
      title: 'Kada nors būtinai',
      howPhone: 'Palaikyk ir perkelk, bakstelėk ir rašyk.',
      how: 'Dėliok, kol bus pagal tave. Spustelėk du kartus ir rašyk.',
      words: 'Žodžiai',
      photo: 'Nuotrauka',
      choosePhoto: 'Pasirinkti nuotrauką',
      refused: { title: 'Šio paveikslėlio nepavyko atverti', text: 'Pabandyk JPEG arba PNG.' },
      removed: 'Nuimta nuo lentos',
      empty: 'Tuščia lenta',
      pinPhoto: 'Prisegti nuotrauką',
      yourWords: 'Tavo žodžiai',
      caption: 'Pridėti užrašą',
      wordsLabel: (text) => `Žodžiai: ${text}`,
      pictureLabel: (text) => `Paveikslėlis: ${text}`,
      turn: 'Pasukti',
      resize: 'Pakeisti dydį',
      write: 'Parašyti'
    },

    notes: {
      title: 'Kas šauna į galvą',
      sub: 'Viskas, ko nenori pamiršti.',
      add: 'Užrašas',
      search: 'Ieškoti užrašuose',
      all: 'Visi',
      pinned: 'Prisegti',
      pin: (title) => `Prisegti: ${title}`,
      notFound: 'To nėra nė viename užraše.',
      noneHere: 'Čia dar nėra užrašų.',
      empty: 'Dar nė eilutės',
      write: 'Parašyti užrašą',
      justNow: 'ką tik',
      minutesAgo: (minutes) => `prieš ${minutes}\u00a0min.`,
      hoursAgo: (hours) => `prieš ${hours}\u00a0val.`,
      daysAgo: (count) => f.count(count, { one: 'prieš # dieną', few: 'prieš # dienas', many: 'prieš # dienos', other: 'prieš # dienų' })
    },

    checkIn: {
      eyebrow: (week) => `Savaitės apžvalga, ${week}`,
      title: 'Susidėliok mintis',
      sub: 'Ramus ketvirtis valandos, kartą per savaitę.',
      steps: texts('Viskas iš galvos', 'Pažvelk atgal', 'Kas auga', 'Nauja savaitė', 'Vienas sakinys'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `${step} žingsnis iš ${steps}`,
      back: 'Atgal',
      next: 'Toliau',
      finish: 'Užversti savaitę',
      emptied: (things) =>
        things === 1 ? 'Vienu dalyku galvoje mažiau' : f.count(things, { one: '# dalyku galvoje mažiau', few: '# dalykais galvoje mažiau', many: '# dalyko galvoje mažiau', other: '# dalykų galvoje mažiau' }),
      pockets: 'Viskas, kas dar sukasi galvoje. Kiekviena eilutė taps užduotimi.',
      pocketsLabel: 'Viskas, kas dar sukasi galvoje',
      pocketsExample: 'Atrašyti Onai\nUžsirašyti pas dantistą\nTas keistas garsas šaldytuve',
      ofHabits: 'įpročių',
      days: 'dienų',
      tasks: (count) => f.count(count, { one: 'užduotis', few: 'užduotys', many: 'užduoties', other: 'užduočių' }),
      daysOf: (done, all) => `${done} iš ${all}`,
      noHabits: 'Įpročių dar nėra.',
      plantHabit: 'Pridėti įprotį',
      remember: 'Ką nori prisiminti?',
      rememberExample: 'Antradienio šviesa, ta sriuba, tas pokalbis',
      focus: 'Naujai savaitei',
      focusOn: (goal) => `Imti naujai savaitei: ${goal}`,
      inFocus: 'Naujoje savaitėje',
      noGoals: 'Tikslų dar nėra.',
      steer: 'Viena mintis visai savaitei',
      steerLine: 'Viena mintis visai savaitei.',
      steerExample: 'Namo anksčiau'
    },

    trophies: {
      eyebrow: 'Lobiai',
      title: 'Mažų pergalių lentyna',
      sub: (won, all) => `Surinkta: ${won} iš ${all}`,
      inARow: 'Iš eilės',
      days: (count) => f.count(count, { one: 'diena', few: 'dienos', many: 'dienos', other: 'dienų' }),
      covers: 'Praleisi dieną? Ją pavaduos laisvadienis.',
      daysOff: (count) => (count ? offSavedUp(count) : 'Laisvadienių atsargoje nėra'),
      earn: 'Po vieną už kiekvienas septynias dienas iš eilės.',
      medals: { bronze: 'Bronza', silver: 'Sidabras', gold: 'Auksas' },
      medalCount: (medal, won, all) => `${medal} ${won}/${all}`
    },

    area: {
      sub: (habits, goals) =>
        [
          f.count(habits, { one: '# įprotis', few: '# įpročiai', many: '# įpročio', other: '# įpročių' }),
          f.count(goals, { one: '# tikslas', few: '# tikslai', many: '# tikslo', other: '# tikslų' })
        ].join(', '),
      plant: 'Pridėti įprotį'
    },

    settings: {
      title: 'Tavo kampelis, tavo taisyklės',
      notSaved: 'Čia niekas neišsaugoma.',
      name: 'Tavo vardas',
      colours: 'Spalvos',
      language: 'Kalba',
      money: 'Pinigai',
      currency: 'Valiuta',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Dangus',
      followTime: 'Dangus kaip už lango',
      skyText: 'Išjungsi, ir slėnyje visada bus giedras rytas. Dienotvarkė ir toliau eina pagal tikrą laiką.',
      startOver: 'Pradėti iš naujo',
      clears: 'Ištrina viską, ir kituose tavo įrenginiuose.',
      clearsDemo: 'Grąžina pavyzdį ir ištrina tavo pakeitimus.',
      reset: 'Ištrinti viską',
      sure: 'Ištrinti viską?',
      reallySure: 'Tikrai? To nebegalėsi atšaukti.',
      keep: 'Palikti, kaip yra',
      yes: 'Taip, ištrinti',
      clear: 'Ištrinti',
      sampleBack: 'Pavyzdys vėl čia',
      fresh: 'Švarus lapas',
      seeFilled: 'Žiūrėti užpildytą planuoklę'
    }
  };
};
