import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/** „Čau, Jāni“, „Čau, Robert“: men lose their -s when they are called, women's names stay as they are. */
const called = (name: string): string =>
  String(name)
    .replace(/([iuy])s$/, '$1')
    .replace(/([^aeiouyāēīū\d])[sš]$/, '$1');

/** „Decembrī“: the month comes in the nominative, and all twelve follow the same rule. */
const inMonth = (month: string): string => String(month).replace(/is$/, 'ī').replace(/s$/, 'ā');

export const planner = (f: FormatsIn<'lv'>): PlannerTexts => {
  const days = (count: number) => f.count(count, { zero: '# dienu', one: '# diena', other: '# dienas' });
  /** After „no“ 1 and 21 take the genitive, all others the dative plural. */
  const ofGlasses = (count: number) => f.count(count, { zero: '# glāzēm', one: '# glāzes', other: '# glāzēm' });
  const offSavedUp = (count: number) => f.count(count, { zero: '# brīvdienu krājumā', one: '# brīvdiena krājumā', other: '# brīvdienas krājumā' });

  return {
    areas: { body: 'Ķermenis', mind: 'Prāts', work: 'Darbs', money: 'Nauda', home: 'Mājas', social: 'Cilvēki', growth: 'Hobiji' },
    places: {
      today: 'Šodien',
      calendar: 'Kalendārs',
      goals: 'Mērķi',
      journal: 'Dienasgrāmata',
      library: 'Grāmatas',
      money: 'Nauda',
      vision: 'Sapņi',
      notes: 'Piezīmes',
      reset: 'Nedēļas atskats',
      settings: 'Iestatījumi',
      trophies: 'Dārgumi'
    },
    /** They answer „Kā jūties?“ and go on after „Šodien jūtos“, and say nothing about who is asked. */
    moods: texts('Briesmīgi', 'Skumji', 'Normāli', 'Labi', 'Brīnišķīgi'),
    themes: { sakura: 'Sakura', dew: 'Rasa', apricot: 'Aprikoze', pistachio: 'Pistācija', plum: 'Vakars' },
    categories: { home: 'Mājoklis', food: 'Ēdiens', fun: 'Priekam', travel: 'Transports', style: 'Apģērbs', care: 'Sev' },
    starters: {
      water: 'Dzert ūdeni',
      stretch: 'Rīta rosme',
      walk: 'Pastaiga ārā',
      read: 'Desmit lappuses',
      pages: 'Uzrakstīt pāris rindu',
      tidy: '10 minūtes pakārtot',
      cook: 'Gatavot mājās',
      friend: 'Uzrakstīt draugiem',
      move: 'Mazliet izkustēties',
      plants: 'Apliet puķes',
      practise: 'Mācīties ko jaunu',
      phone: 'Gulēt bez telefona'
    },
    currencies: {
      USD: 'ASV dolārs',
      EUR: 'Eiro',
      GBP: 'Lielbritānijas mārciņa',
      AED: 'AAE dirhēms',
      AMD: 'Armēnijas drams',
      ARS: 'Argentīnas peso',
      AUD: 'Austrālijas dolārs',
      AZN: 'Azerbaidžānas manats',
      BAM: 'Bosnijas marka',
      BRL: 'Brazīlijas reāls',
      BYN: 'Baltkrievijas rubelis',
      CAD: 'Kanādas dolārs',
      CHF: 'Šveices franks',
      CLP: 'Čīles peso',
      COP: 'Kolumbijas peso',
      CZK: 'Čehijas krona',
      DKK: 'Dānijas krona',
      GEL: 'Gruzijas lari',
      HUF: 'Ungārijas forints',
      ILS: 'Izraēlas šekelis',
      INR: 'Indijas rūpija',
      ISK: 'Islandes krona',
      JPY: 'Japānas jena',
      KGS: 'Kirgizstānas soms',
      KRW: 'Dienvidkorejas vona',
      KZT: 'Kazahstānas tenge',
      MDL: 'Moldovas leja',
      MXN: 'Meksikas peso',
      NOK: 'Norvēģijas krona',
      NZD: 'Jaunzēlandes dolārs',
      PEN: 'Peru sols',
      PLN: 'Polijas zlots',
      RON: 'Rumānijas leja',
      RSD: 'Serbijas dinārs',
      RUB: 'Krievijas rublis',
      SEK: 'Zviedrijas krona',
      SGD: 'Singapūras dolārs',
      TRY: 'Turcijas lira',
      UAH: 'Ukrainas grivna',
      UZS: 'Uzbekistānas sums',
      ZAR: 'Dienvidāfrikas rends'
    },
    scenes: {
      japan: 'Japāna',
      paris: 'Parīze',
      london: 'Londona',
      italy: 'Itālija',
      newyork: 'Ņujorka',
      africa: 'Safari',
      egypt: 'Ēģipte',
      greece: 'Grieķija',
      beach: 'Pludmale',
      mountains: 'Kalni',
      balloons: 'Jebkur',
      birthday: 'Dzimšanas diena',
      wedding: 'Kāzas',
      party: 'Svinības',
      christmas: 'Ziemassvētki',
      concert: 'Koncerts',
      baby: 'Mazulis',
      home: 'Jaunas mājas',
      study: 'Izlaidums',
      race: 'Skrējiens'
    },

    common: {
      close: 'Aizvērt',
      save: 'Saglabāt',
      remove: 'Izdzēst',
      delete: 'Dzēst',
      edit: 'Mainīt',
      day: 'Diena',
      lifeArea: 'Dzīves joma',
      lifeAreas: 'Dzīves jomas',
      colour: 'Krāsa',
      view: 'Skats',
      partOfTheDay: 'Diennakts daļa',
      untitled: 'Bez nosaukuma',
      nothingHere: 'Te vēl nekā nav',
      optionsFor: (name) => `Iespējas: ${name}`,
      addEvent: 'Pievienot notikumu',
      addEventOn: (date) => `Pievienot notikumu: ${date}`,
      addBook: 'Pievienot grāmatu',
      dayOff: 'Diena bez plāniem',
      previous: { month: 'Iepriekšējais mēnesis', week: 'Iepriekšējā nedēļa', day: 'Iepriekšējā diena', entry: 'Iepriekšējais ieraksts' },
      next: { month: 'Nākamais mēnesis', week: 'Nākamā nedēļa', day: 'Nākamā diena', entry: 'Nākamais ieraksts' }
    },

    menu: {
      label: 'Plānotājs',
      widen: 'Izvērst izvēlni',
      narrow: 'Sakļaut izvēlni',
      quickAdd: 'Pierakstīt',
      more: 'Vairāk',
      morePlaces: 'Citas lapas',
    },

    quickAdd: {
      title: 'Ātri pieraksti',
      label: 'Kas tev prātā?',
      placeholder: (price) => `Rīt plkst. 7 peldēšana, kafija ${price}, piezvanīt uz banku`,
      hint: 'Atdali ar komatiem. Ja ierakstīsi pulksteņa laiku, sanāks notikums, ja summu, tad tēriņš. Piezīmi sāc ar vārdu „piezīme”, ieradumu ar vārdu „ieradums”.',
      kinds: { task: 'Uzdevums', event: 'Notikums', expense: 'Tēriņš', note: 'Piezīme', habit: 'Ieradums' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Pievienot ${f.number(count)}` : 'Pievienot')
    },

    timer: {
      label: (habit) => `Taimeris: ${habit}`,
      pause: 'Pauze',
      goOn: 'Turpināt',
      finish: 'Pabeigt',
      cancel: 'Atcelt'
    },

    hero: {
      greetings: {
        anytime: (name) => (name ? `Čau, ${called(name)}` : 'Čau'),
        morning: (name) => (name ? `Čau, ${called(name)}` : 'Čau'),
        afternoon: (name) => (name ? `Labdien, ${called(name)}` : 'Labdien'),
        evening: (name) => (name ? `Labvakar, ${called(name)}` : 'Labvakar'),
        night: (name) => (name ? `Ar labu nakti, ${called(name)}` : 'Ar labu nakti')
      },
      next: (title, time) => `Nākamais: ${title}*, ${time}*`,
      now: (title, time) => `Tagad: ${title}*, līdz ${time}*`,
      today: (title) => `Šodien: ${title}`,
      tomorrow: (title, time) => `Rīt: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Rīt: ${title}`,
      over: 'Šodienai tas ir viss',
      sunrise: 'Saullēkts',
      sunset: 'Saulriets',
      byHour: 'Laikapstākļi pa stundām',
      timeOfDay: 'Diennakts laiks'
    },

    habits: {
      title: 'Katru dienu pa druskai',
      done: (done, all) => `Šodien ${done} no ${all}`,
      filters: { all: 'Visi', Morning: 'Rīts', Day: 'Diena', Evening: 'Vakars' },
      add: 'Pievienot ieradumu',
      less: 'Mazāk',
      more: 'Vairāk',
      resetToday: 'Sākt šodienu no jauna',
      gone: (name) => `Izdzēsts: ${name}`,
      start: (name) => `Sākt: ${name}`,
      lastSeven: (count) => `${days(count)} no pēdējām septiņām`,
      streak: (count) => (count === 1 ? 'Pirmā diena' : `${days(count)} pēc kārtas`)
    },

    habitForm: {
      newTitle: 'Pievienot ieradumu',
      editTitle: 'Mainīt ieradumu',
      name: 'Nosaukums',
      howMuch: 'Cik dienā',
      unit: 'Mērvienība',
      /** In a list beside any number: „1 × dienā“ and „5 × dienā“ are both right. */
      units: { '': '× dienā', min: 'min', pages: 'lpp.', glasses: 'glāzes', steps: 'soļi', hours: 'h' },
      parts: { Morning: 'No rīta', Day: 'Pa dienu', Evening: 'Vakarā' },
      flower: 'Izskats',
      colours: texts('Koraļļi', 'Aprikoze', 'Medus', 'Pļava', 'Salvija', 'Debesis', 'Mellene', 'Ceriņi', 'Roze', 'Māls'),
      icon: 'Ikona',
      icons: {
        flower: 'Zieds',
        sprout: 'Asniņš',
        person: 'Cilvēks',
        pen: 'Pildspalva',
        target: 'Mērķis',
        message: 'Ziņa',
        cook: 'Katls',
        dumbbell: 'Hantele',
        droplets: 'Pilieni',
        moon: 'Mēness',
        leaf: 'Lapa',
        book: 'Grāmata',
        laptop: 'Dators',
        sparkles: 'Dzirksteles',
        piggy: 'Krājkasīte',
        phone: 'Telefons',
        activity: 'Pulss',
        notebook: 'Klade',
        languages: 'Valodas',
        footprints: 'Pēdas',
        heart: 'Sirds',
        music: 'Mūzika',
        home: 'Māja'
      },
      plant: 'Pievienot'
    },

    water: {
      title: 'Ūdens',
      label: (glasses, goal) => `${glasses} no ${ofGlasses(goal)}`,
      today: (glasses, goal) => `Šodien *${glasses}* no ${ofGlasses(goal)}`,
      less: 'Par vienu mazāk',
      pour: 'Pieliet',
      changeGoal: 'Mainīt dienas mērķi',
      lower: 'Samazināt mērķi',
      raise: 'Palielināt mērķi',
      aDayLabel: 'Glāzes dienā',
      aDay: (count) => f.count(count, { zero: 'glāžu dienā', one: 'glāze dienā', other: 'glāzes dienā' })
    },

    mood: { title: 'Kā jūties?' },

    schedule: {
      title: 'No rīta līdz vakaram',
      noon: 'Pusdienlaiks',
      more: (count) => `Vēl ${count}`,
      seeWeek: 'Visa nedēļa',
      tapToAdd: 'Pieskaries jebkurai stundai un ieraksti, kas gaidāms',
      drag: 'Pavelc un mainīsi laiku',
      moved: { title: (title, time) => `${title}, tagad plkst. ${time}`, text: (time) => `Bija plkst. ${time}` }
    },

    eventForm: {
      newTitle: 'Jauns notikums',
      editTitle: 'Mainīt notikumu',
      what: 'Kas gaidāms?',
      from: 'No',
      until: 'Līdz',
      allDay: 'Visu dienu',
      removed: 'Kalendārā tā vairs nav'
    },

    tasks: {
      title: 'Tikai šie trīs',
      allDone: 'Šodienai pietiek. Pārējā diena ir tava.',
      left: (count) => `Vēl ${count}, un var atpūsties`,
      moveUp: 'Pārvietot augstāk',
      moveDown: 'Pārvietot zemāk',
      doLater: 'Atlikt',
      task: 'Uzdevums',
      add: 'Kaut kas svarīgs',
      later: 'Vēlāk',
      makeRoom: 'Pabeidz vai atliec vienu no trim, un vieta būs.',
      done: (task) => `Izdarīts: ${task}`,
      toToday: 'Pārcelt uz šodienu',
      toTodayLabel: (task) => `Pārcelt uz šodienu: ${task}`,
      removeLabel: (task) => `Izdzēst: ${task}`,
      addLater: 'Pievienot pie „Vēlāk”'
    },

    sleep: {
      title: 'Miegs',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0h ${minutes}\u00a0min` : `${hours}\u00a0h`),
      ofSleep: 'miega',
      notAdded: 'Vēl nav ierakstīts',
      notAddedOn: (weekday) => `${weekday}, vēl nav ierakstīts`,
      nights: 'Pēdējās septiņas naktis',
      night: (weekday, from, to) => `${weekday}, no ${from} līdz ${to}`,
      bedtime: 'Eju gulēt',
      wakeUp: 'Ceļos',
      addThese: 'Ja tā arī bija, pieskaries. Ja ne, pabīdi laiku.',
      addMore: 'Ieraksti dažas naktis un redzēsi, kā tu guli.',
      steady: (minutes) => `Gulēt ej gandrīz vienā un tajā pašā laikā, plus mīnus ${minutes}\u00a0min.`,
      wanders: (minutes) => `Gulēt ej te agrāk, te vēlāk, plus mīnus ${minutes}\u00a0min.`
    },

    books: {
      title: 'Grāmatplaukts',
      readThisYear: (count) => `šogad\u00a0${count}`,
      openLibrary: 'Visas grāmatas',
      alsoReading: 'Lasu arī',
      pageOf: (page, pages) => `${page}. lappuse no ${pages}`,
      of: (pages) => `no ${pages}`,
      shelves: { now: 'Lasu', want: 'Izlasīšu', done: 'Izlasītas' },
      shelf: 'Plaukts',
      page: 'Lappuse',
      pages: 'Cik lappušu',
      stars: 'Zvaigznes',
      star: (stars) => f.count(stars, { zero: '# zvaigžņu', one: '# zvaigzne', other: '# zvaigznes' }),
      remove: 'Noņemt no plaukta',
      removed: 'Noņemta no plaukta',
      bookTitle: 'Kā sauc',
      author: 'Kas rakstīja',
      cover: 'Vāka attēls',
      pictures: { waves: 'Viļņi', sun: 'Saule', hill: 'Pakalni', dot: 'Punktiņi', arch: 'Arka' },
      colours: texts('Zila', 'Medus', 'Aveņu', 'Zilganzaļa', 'Sarkana', 'Zaļa', 'Nakts', 'Ceriņu', 'Krēmkrāsas'),
      add: 'Pievienot grāmatu'
    },

    breathe: {
      title: 'Atvelc elpu',
      secondsLeft: (seconds) => `${seconds}\u00a0s`,
      start: 'Sākt',
      startLabel: 'Sākt elpošanas vingrinājumu',
      stop: 'Beigt',
      phases: { In: 'Ieelpo', Hold: 'Aizturi', Out: 'Izelpo' },
      pattern: 'Ritms',
      patterns: { Calm: 'Miers', Focus: 'Fokuss', Sleep: 'Miegs' }
    },

    balance: {
      title: 'Kam aiziet nedēļa',
      label: 'Pēdējās septiņas dienas pa dzīves jomām',
      nothing: (area) => `${area}: vēl nekā`,
      share: (area, share) => `${area}: šonedēļ ${f.percent(share)}`
    },

    inARow: { days, offSavedUp },

    daysCounted: {
      title: 'Diena pēc dienas',
      label: (count) => f.count(count, { zero: '# dienu, kad kaut kas izdevās', one: '# diena, kad kaut kas izdevās', other: '# dienas, kad kaut kas izdevās' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Piezīmes', all: 'Visas piezīmes', write: 'Uzrakstīt' },
    boardPeek: { title: 'Kādu jauku dienu' },

    countdown: {
      title: 'Ko gaidi ar nepacietību?',
      /** Days, not nights: „Kioto, 94 naktis“ would be how long the trip is. */
      sleeps: (count) => f.count(count, { zero: 'dienu', one: 'diena', other: 'dienas' }),
      today: 'Šodien ir tā diena',
      change: (title) => `Mainīt: ${title}`,
      add: 'Pievieno to, ko gaidi',
      placeholder: 'Parīze, kāzas, koncerts…',
      what: 'Ko gaidi ar nepacietību?',
      date: 'Datums',
      picture: 'Attēls'
    },

    calendar: {
      today: 'Šodien',
      views: { Month: 'Mēnesis', Week: 'Nedēļa', Day: 'Diena', Agenda: 'Saraksts' },
      add: 'Notikums',
      addShort: 'Pievienot',
      allDay: 'Visu dienu',
      allDayRow: 'visu dienu',
      addAllDayOn: (date) => `Pievienot visas dienas notikumu: ${date}`,
      keys: 'Ar bultiņām notikumu pārvietosi, ar Shift mainīsi tā garumu.',
      hours: 'Stundas',
      clearWeek: 'Nedēļa bez plāniem',
      weekDays: 'Šīs nedēļas dienas',
      withEvents: (date, events) => `${date}, ${f.count(events, { zero: '# notikumu', one: '# notikums', other: '# notikumi' })}`,
      more: (count) => `+${count}`
    },

    goals: {
      /** What people say when somebody hurries: slowly over the bridge. */
      title: 'Lēnām pār tiltu',
      sub: (goals, reached) => `${f.count(goals, { zero: '# mērķu', one: '# mērķis', other: '# mērķi' })}, sasniegti: ${f.number(reached)}`,
      views: { cards: 'Visi', areas: 'Pa jomām' },
      add: 'Mērķis',
      empty: 'Mērķu vēl nav',
      plant: 'Jauns mērķis',
      noArea: 'Bez jomas',
      /** People write dates of their own, and „līdz“ would need the dative: the date alone, a calendar is drawn beside it. */
      by: (date) => date,
      quoted: (why) => `„${why}”`,
      addStep: 'Pievienot soli',
      addStepTo: (goal) => `Pievienot soli mērķim: ${goal}`,
      rest: (count) => `Vēl ${f.number(count)}`,
      /** Not „no“: the unit would need another form. */
      progress: (done, all) => `*${done}* / ${all}`,
      less: (goal) => `Mazāk: ${goal}`,
      more: (goal) => `Vairāk: ${goal}`
    },

    journal: {
      title: 'Kā pagāja diena?',
      written: (count) => `${days(count)} dienasgrāmatā.`,
      lookingBack: 'Kā toreiz bija',
      today: 'Šodien',
      date: (weekday, date) => `${weekday}, ${date}`,
      feels: 'Šodien jūtos',
      remember: 'Vērts atcerēties',
      prompts: texts('Kas izdevās, kaut vai sīkums', 'Kam gribi pateikt paldies', 'Ko vari palaist vaļā'),
      rest: 'Viss pārējais',
      start: 'Vari sākt no vidus',
      save: 'Saglabāt',
      saved: { title: 'Droši noglabāts', text: 'Gaidīs te, kad gribēsi atcerēties.' },
      back: 'Atpakaļ uz šodienu',
      recent: 'Jaunākie ieraksti',
      onlyMood: 'Tikai noskaņojums',
      month: 'Mēneša noskaņojums',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'ir ieraksts',
      entries: 'Ieraksti',
      average: 'Vidēji',
      lovely: 'Brīnišķīgas dienas'
    },

    library: {
      title: 'Mīļākais plaukts',
      sub: (read, waiting, pages) => `Izlasītas: ${read}, gaida: ${waiting}. Līdz šim ${f.count(pages, { zero: '# lappušu', one: '# lappuse', other: '# lappuses' })}.`,
      add: 'Grāmata',
      open: 'Tagad lasu',
      read: (count) => `Izlasītas: ${count}`,
      someday: (count) => `Gaida: ${count}`,
      choose: 'Izvēlies manā vietā',
      empty: 'Plaukts gaida'
    },

    money: {
      title: 'Nauda',
      quietDays: (count) => f.count(count, { zero: 'Šomēnes # mierīgu dienu', one: 'Šomēnes # mierīga diena', other: 'Šomēnes # mierīgas dienas' }),
      add: 'Tēriņš',
      ask: 'Cik šomēnes vari iztērēt?',
      canSpend: (month) => `Vēl vari iztērēt ${inMonth(month)}`,
      over: 'virs budžeta',
      leftIn: (month) => `atlika ${inMonth(month)}`,
      overIn: (month) => `virs budžeta ${inMonth(month)}`,
      toGo: (count) => `Vēl ${days(count)}`,
      spentOf: (spent, budget) => `Iztērēts ${spent} no *${budget}*`,
      change: (amount) => `Mainīt: ${amount}`,
      moreThanOnHand: 'Tas ir vairāk, nekā tev tagad ir.',
      aDay: (amount) => `${amount} dienā`,
      split: 'Sadalīt pa kategorijām',
      forMonth: (month) => inMonth(month),
      spentIn: (month) => `Tēriņi ${inMonth(month)}`,
      byDay: (month) => `Tēriņi ${inMonth(month)}, diena pēc dienas`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Budžeti',
      budgetOf: (category) => `Mēneša budžets: ${category}`,
      findPicture: 'Meklēt ikonu',
      newCategory: 'Jauna kategorija',
      noCategory: 'Bez kategorijas',
      limitsTogether: 'Limiti kopā',
      limit: 'Limits mēnesim',
      setLimit: 'Noteikt budžetu',
      quiet: 'Mierīgas dienas, bez tēriņiem',
      /** Stands right behind a large number: a second one may not follow at once. */
      quietStreak: (count) => `tagad pēc kārtas: ${count}`,
      quietKinds: { quiet: 'bez tēriņiem', spent: 'ar tēriņiem', unknown: 'nav pierakstīts' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Pēdējie 6 mēneši',
      down: (share) => `Par *${f.percent(share)}* mazāk nekā pagājušajā mēnesī līdz šim datumam`,
      up: (share) => `Par *${f.percent(share)}* vairāk nekā pagājušajā mēnesī līdz šim datumam`,
      search: 'Meklēt visos izdevumos',
      found: 'Atrasts',
      notFound: 'Nekas nav atrasts.',
      latest: 'Izdevumi',
      remove: (name) => `Izdzēst: ${name}`,
      removed: 'Tēriņš izdzēsts',
      nothing: 'Tēriņu vēl nav.',
      showAll: (count) => `Rādīt visus (${count})`
    },

    accounts: {
      title: 'Mana nauda',
      onHand: 'pa rokai',
      checked: (date) => `pārbaudīts ${date}`,
      add: 'Pievienot kontu',
      why: 'un redzēt, cik naudas ir kopā',
      more: (count) => `Vēl ${count}`,
      fewer: 'Rādīt mazāk',
      aside: (names) => `Nolikts malā: ${names}`,
      noRate: (names) => `Nav summā, trūkst kursa: ${names}`,
      ratesFrom: (date) => `Pēc kursa: ${date}`,
      kinds: { cash: 'Skaidra nauda', card: 'Karte', savings: 'Uzkrājumi', invest: 'Ieguldījumi' },
      newTitle: 'Jauns konts',
      name: 'Nosaukums',
      kind: 'Veids',
      currency: 'Valūta',
      howMuch: 'Cik tur ir tagad?',
      setAside: 'Nolikts malā, nav tēriņiem',
      fillIn: 'Ierakstīt atlikumu',
      correct: 'Labot atlikumu',
      transfer: 'Pārskaitīt',
      transferTitle: 'Pārskaitīt naudu',
      from: 'No kurienes',
      to: 'Uz kurieni',
      leaves: 'Cik',
      arrives: 'Cik pienāk',
      bothAmounts: 'Šīm valūtām nav kursa. Ieraksti abas summas.',
      opening: 'Sākumā',
      unwritten: 'Nav pierakstīts',
      income: 'Ienākums',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Tavs kurss',
      rateHint: 'Tukšs lauks: banku kurss',
      removed: 'Konts noņemts',
      closed: 'Konts slēgts',
      reopen: 'Atvērt atkal'
    },

    expenseForm: {
      title: 'Jauns tēriņš',
      amount: 'Summa',
      what: 'Par ko samaksāji?',
      kind: 'Kategorija',
      save: 'Pievienot tēriņu',
      saved: (amount) => `Pierakstīts: ${amount}`,
      nameless: 'Tēriņš',
      newIncome: 'Jauns ienākums',
      source: 'No kurienes?',
      addIncome: 'Pievienot ienākumu',
      inMain: (sign) => `Tas pats, ${sign}`
    },

    board: {
      title: 'Kādu jauku dienu',
      howPhone: 'Pieturi un pārvieto, pieskaries un raksti.',
      how: 'Pārbīdi, līdz ir pa prātam. Noklikšķini divreiz un raksti.',
      words: 'Vārdi',
      photo: 'Bilde',
      choosePhoto: 'Izvēlēties bildi',
      refused: { title: 'Šo bildi neizdevās atvērt', text: 'Pamēģini JPEG vai PNG.' },
      removed: 'Noņemts no dēļa',
      empty: 'Tukšs dēlis',
      pinPhoto: 'Piespraust bildi',
      yourWords: 'Tavi vārdi',
      caption: 'Pievienot parakstu',
      wordsLabel: (text) => `Vārdi: ${text}`,
      pictureLabel: (text) => `Bilde: ${text}`,
      turn: 'Pagriezt',
      resize: 'Mainīt izmēru',
      write: 'Rakstīt'
    },

    notes: {
      title: 'Kas ienāk prātā',
      sub: 'Viss, ko negribi aizmirst.',
      add: 'Piezīme',
      search: 'Meklēt piezīmēs',
      all: 'Visas',
      pinned: 'Piespraustās',
      pin: (title) => `Piespraust: ${title}`,
      notFound: 'Nevienā piezīmē tā nav.',
      noneHere: 'Te vēl nav piezīmju.',
      empty: 'Vēl nevienas rindiņas',
      write: 'Uzrakstīt piezīmi',
      justNow: 'tikko',
      minutesAgo: (minutes) => `pirms ${minutes}\u00a0min`,
      hoursAgo: (hours) => `pirms ${hours}\u00a0h`,
      daysAgo: (count) => f.count(count, { zero: 'pirms # dienām', one: 'pirms # dienas', other: 'pirms # dienām' })
    },

    checkIn: {
      eyebrow: (week) => `Nedēļas atskats, ${week}`,
      title: 'Visu pa plauktiņiem',
      sub: 'Mierīga stundas ceturtdaļa reizi nedēļā.',
      steps: texts('Iztukšo galvu', 'Paskaties atpakaļ', 'Kas aug', 'Jaunā nedēļa', 'Viens teikums'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `${step}. solis no ${steps}`,
      back: 'Atpakaļ',
      next: 'Tālāk',
      finish: 'Nolikt nedēļu plauktā',
      emptied: (things) => f.count(things, { zero: 'Par # lietām mazāk galvā', one: 'Par # lietu mazāk galvā', other: 'Par # lietām mazāk galvā' }),
      pockets: 'Viss, kas vēl grozās pa galvu. Katra rindiņa kļūs par uzdevumu.',
      pocketsLabel: 'Viss, kas vēl grozās pa galvu',
      pocketsExample: 'Atbildēt Annai\nPierakstīties pie zobārsta\nTā dīvainā skaņa ledusskapī',
      ofHabits: 'ieradumu',
      days: 'dienām',
      tasks: (count) => f.count(count, { zero: 'uzdevumu', one: 'uzdevums', other: 'uzdevumi' }),
      daysOf: (done, all) => `${done} no ${all}`,
      noHabits: 'Ieradumu vēl nav.',
      plantHabit: 'Pievienot ieradumu',
      remember: 'Ko gribi atcerēties?',
      rememberExample: 'Gaisma otrdienas rītā, tā zupa, tā saruna',
      focus: 'Jaunajai nedēļai',
      focusOn: (goal) => `Ņemt līdzi jaunajā nedēļā: ${goal}`,
      inFocus: 'Jaunajā nedēļā',
      noGoals: 'Mērķu vēl nav.',
      steer: 'Viena doma visai nedēļai',
      steerLine: 'Viena doma visai nedēļai.',
      steerExample: 'Agrāk mājās'
    },

    trophies: {
      eyebrow: 'Dārgumi',
      title: 'Mazo uzvaru plaukts',
      sub: (won, all) => `Savākti: ${won} no ${all}`,
      inARow: 'Pēc kārtas',
      days: (count) => f.count(count, { zero: 'dienu', one: 'diena', other: 'dienas' }),
      covers: 'Izlaidīsi dienu? To aizvietos brīvdiena no krājuma.',
      daysOff: (count) => (count ? offSavedUp(count) : 'Krājumā brīvdienu nav'),
      earn: 'Pa vienai par katrām septiņām dienām pēc kārtas.',
      medals: { bronze: 'Bronza', silver: 'Sudrabs', gold: 'Zelts' },
      medalCount: (medal, won, all) => `${medal} ${won}/${all}`
    },

    area: {
      sub: (habits, goals) =>
        [
          f.count(habits, { zero: '# ieradumu', one: '# ieradums', other: '# ieradumi' }),
          f.count(goals, { zero: '# mērķu', one: '# mērķis', other: '# mērķi' })
        ].join(', '),
      plant: 'Pievienot ieradumu'
    },

    settings: {
      title: 'Tavs stūrītis, tavi noteikumi',
      notSaved: 'Te nekas netiek saglabāts.',
      name: 'Tavs vārds',
      colours: 'Krāsas',
      language: 'Valoda',
      money: 'Nauda',
      currency: 'Valūta',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Debesis',
      followTime: 'Debesis kā aiz loga',
      skyText: 'Ja to izslēgsi, ielejā vienmēr būs skaidrs rīts. Dienas plāns tāpat ies pēc īstā pulksteņa.',
      startOver: 'Sākt no jauna',
      clears: 'Izdzēš visu, arī tavās pārējās ierīcēs.',
      clearsDemo: 'Atgriež paraugu un izdzēš tavas izmaiņas.',
      reset: 'Izdzēst visu',
      sure: 'Izdzēst visu?',
      reallySure: 'Tiešām? To vairs nevarēs atsaukt.',
      keep: 'Atstāt, kā ir',
      yes: 'Jā, izdzēst',
      clear: 'Izdzēst',
      sampleBack: 'Paraugs ir atpakaļ',
      fresh: 'Balta lapa',
      seeFilled: 'Apskatīt aizpildītu plānotāju'
    }
  };
};
