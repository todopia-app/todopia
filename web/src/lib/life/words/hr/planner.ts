import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/** „Za prosinac“: only „veljača“ changes behind it. */
const inAccusative = (month: string) => String(month).replace(/a$/, 'u');

/** The month's name as it stands in “in January”: `Intl` gives the nominative. */
const IN_MONTH: Readonly<Record<string, string>> = { siječanj: 'siječnju', veljača: 'veljači', ožujak: 'ožujku', travanj: 'travnju', svibanj: 'svibnju', lipanj: 'lipnju', srpanj: 'srpnju', kolovoz: 'kolovozu', rujan: 'rujnu', listopad: 'listopadu', studeni: 'studenom', prosinac: 'prosincu' };

export const planner = (f: FormatsIn<'hr'>): PlannerTexts => {
  const days = (count: number) => f.count(count, { one: '# dan', few: '# dana', other: '# dana' });
  /** After „od“ 1 and 21 take the genitive singular. */
  const ofGlasses = (count: number) => f.count(count, { one: '# čaše', few: '# čaše', other: '# čaša' });
  const offSavedUp = (count: number) => f.count(count, { one: '# slobodan dan u zalihi', few: '# slobodna dana u zalihi', other: '# slobodnih dana u zalihi' });

  return {
    areas: { body: 'Tijelo', mind: 'Um', work: 'Posao', money: 'Novac', home: 'Dom', social: 'Ljudi', growth: 'Hobi' },
    places: {
      today: 'Danas',
      calendar: 'Kalendar',
      goals: 'Ciljevi',
      journal: 'Dnevnik',
      library: 'Knjige',
      money: 'Novac',
      vision: 'Želje',
      notes: 'Bilješke',
      reset: 'Osvrt',
      settings: 'Postavke',
      trophies: 'Uspomene'
    },
    /** They answer „Kako ti je danas?” and go on after „Danas mi je”, and say nothing about who is asked. */
    moods: texts('Grozno', 'Tužno', 'Okej', 'Lijepo', 'Divno'),
    themes: { sakura: 'Sakura', dew: 'Rosa', apricot: 'Marelica', pistachio: 'Pistacija', plum: 'Večer' },
    categories: { home: 'Stan', food: 'Hrana', fun: 'Za gušt', travel: 'Prijevoz', style: 'Odjeća', care: 'Briga o sebi' },
    starters: {
      water: 'Piti vodu',
      stretch: 'Jutarnje istezanje',
      walk: 'Izaći u šetnju',
      read: 'Deset stranica knjige',
      pages: 'Napisati par redaka',
      tidy: 'Pospremati 10 minuta',
      cook: 'Kuhati doma',
      friend: 'Javiti se nekome',
      move: 'Malo se razgibati',
      plants: 'Zaliti biljke',
      practise: 'Vježbati što učim',
      phone: 'San bez mobitela'
    },
    currencies: {
      USD: 'Američki dolar',
      EUR: 'Euro',
      GBP: 'Britanska funta',
      AED: 'Dirham UAE-a',
      AMD: 'Armenski dram',
      ARS: 'Argentinski pezo',
      AUD: 'Australski dolar',
      AZN: 'Azerbajdžanski manat',
      BAM: 'Bosanskohercegovačka marka',
      BRL: 'Brazilski real',
      BYN: 'Bjeloruski rubalj',
      CAD: 'Kanadski dolar',
      CHF: 'Švicarski franak',
      CLP: 'Čileanski pezo',
      COP: 'Kolumbijski pezo',
      CZK: 'Češka kruna',
      DKK: 'Danska kruna',
      GEL: 'Gruzijski lari',
      HUF: 'Mađarska forinta',
      ILS: 'Izraelski šekel',
      INR: 'Indijska rupija',
      ISK: 'Islandska kruna',
      JPY: 'Japanski jen',
      KGS: 'Kirgiski som',
      KRW: 'Južnokorejski won',
      KZT: 'Kazahstanska tenga',
      MDL: 'Moldavski leu',
      MXN: 'Meksički pezo',
      NOK: 'Norveška kruna',
      NZD: 'Novozelandski dolar',
      PEN: 'Peruanski sol',
      PLN: 'Poljska zlota',
      RON: 'Rumunjski leu',
      RSD: 'Srpski dinar',
      RUB: 'Ruski rubalj',
      SEK: 'Švedska kruna',
      SGD: 'Singapurski dolar',
      TRY: 'Turska lira',
      UAH: 'Ukrajinska hrivnja',
      UZS: 'Uzbečki som',
      ZAR: 'Južnoafrički rand'
    },
    scenes: {
      japan: 'Japan',
      paris: 'Pariz',
      london: 'London',
      italy: 'Italija',
      newyork: 'New York',
      africa: 'Safari',
      egypt: 'Egipat',
      greece: 'Grčka',
      beach: 'Plaža',
      mountains: 'Planine',
      balloons: 'Bilo kamo',
      birthday: 'Rođendan',
      wedding: 'Vjenčanje',
      party: 'Slavlje',
      christmas: 'Božić',
      concert: 'Koncert',
      baby: 'Beba',
      home: 'Novi dom',
      study: 'Diploma',
      race: 'Utrka'
    },

    common: {
      close: 'Zatvori',
      save: 'Spremi',
      remove: 'Makni',
      delete: 'Izbriši',
      edit: 'Uredi',
      day: 'Dan',
      lifeArea: 'Područje života',
      lifeAreas: 'Područja života',
      colour: 'Boja',
      view: 'Prikaz',
      partOfTheDay: 'Doba dana',
      untitled: 'Bez naslova',
      nothingHere: 'Ovdje još nema ničega',
      optionsFor: (name) => `Opcije: ${name}`,
      addEvent: 'Dodaj događaj',
      addEventOn: (date) => `Dodaj događaj: ${date}`,
      addBook: 'Dodaj knjigu',
      dayOff: 'Dan bez planova',
      previous: { month: 'Prethodni mjesec', week: 'Prethodni tjedan', day: 'Prethodni dan', entry: 'Prethodni zapis' },
      next: { month: 'Sljedeći mjesec', week: 'Sljedeći tjedan', day: 'Sljedeći dan', entry: 'Sljedeći zapis' }
    },

    menu: {
      label: 'Planer',
      widen: 'Proširi izbornik',
      narrow: 'Suzi izbornik',
      quickAdd: 'Zapiši',
      more: 'Više',
      morePlaces: 'Još stranica',
    },

    quickAdd: {
      title: 'Zapiši u hodu',
      label: 'Što ti je na pameti?',
      placeholder: (price) => `Sutra u 7 plivanje, kava ${price}, nazvati banku`,
      hint: 'Odvajaj zarezom. Dodaš li vrijeme, bit će to događaj, a dodaš li iznos, trošak. Bilješku počni riječju „bilješka”, naviku riječju „navika”.',
      kinds: { task: 'Zadatak', event: 'Događaj', expense: 'Trošak', note: 'Bilješka', habit: 'Navika' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Dodaj ${f.number(count)}` : 'Dodaj')
    },

    timer: {
      label: (habit) => `Mjerač vremena: ${habit}`,
      pause: 'Pauza',
      goOn: 'Nastavi',
      finish: 'Gotovo',
      cancel: 'Odustani'
    },

    hero: {
      greetings: {
        anytime: (name) => (name ? `Bok, ${name}` : 'Bok'),
        morning: (name) => (name ? `Bok, ${name}` : 'Bok'),
        afternoon: (name) => (name ? `Dobar dan, ${name}` : 'Dobar dan'),
        evening: (name) => (name ? `Dobra večer, ${name}` : 'Dobra večer'),
        night: (name) => (name ? `Laku noć, ${name}` : 'Laku noć')
      },
      next: (title, time) => `Zatim: ${title}*, ${time}*`,
      now: (title, time) => `Sada: ${title}*, do ${time}*`,
      today: (title) => `Danas: ${title}`,
      tomorrow: (title, time) => `Sutra: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Sutra: ${title}`,
      over: 'To je sve za danas',
      sunrise: 'Izlazak sunca',
      sunset: 'Zalazak sunca',
      byHour: 'Vrijeme po satima',
      timeOfDay: 'Doba dana'
    },

    habits: {
      title: 'Svaki dan pomalo',
      done: (done, all) => `Danas ${done} od ${all}`,
      filters: { all: 'Sve', Morning: 'Jutro', Day: 'Dan', Evening: 'Večer' },
      add: 'Dodaj naviku',
      less: 'Manje',
      more: 'Više',
      resetToday: 'Poništi za danas',
      gone: (name) => `Maknuto: ${name}`,
      start: (name) => `Počni: ${name}`,
      lastSeven: (count) => `${days(count)} od zadnjih sedam`,
      streak: (count) => (count === 1 ? 'Prvi dan' : `${days(count)} zaredom`)
    },

    habitForm: {
      newTitle: 'Dodaj naviku',
      editTitle: 'Uredi naviku',
      name: 'Naziv',
      howMuch: 'Koliko na dan',
      unit: 'Mjera',
      /** In a list beside any number: „1 × na dan” and „5 × na dan” are both right. */
      units: { '': '× na dan', min: 'min', pages: 'stranica', glasses: 'čaša', steps: 'koraka', hours: 'h' },
      parts: { Morning: 'Ujutro', Day: 'Preko dana', Evening: 'Navečer' },
      flower: 'Izgled',
      colours: texts('Koralj', 'Marelica', 'Med', 'Livada', 'Kadulja', 'Nebo', 'Borovnica', 'Jorgovan', 'Ruža', 'Glina'),
      icon: 'Ikona',
      icons: {
        flower: 'Cvijet',
        sprout: 'Klica',
        person: 'Osoba',
        pen: 'Olovka',
        target: 'Meta',
        message: 'Poruka',
        cook: 'Lonac',
        dumbbell: 'Bučica',
        droplets: 'Kapi',
        moon: 'Mjesec',
        leaf: 'List',
        book: 'Knjiga',
        laptop: 'Laptop',
        sparkles: 'Iskrice',
        piggy: 'Kasica prasica',
        phone: 'Mobitel',
        activity: 'Puls',
        notebook: 'Bilježnica',
        languages: 'Jezici',
        footprints: 'Tragovi stopala',
        heart: 'Srce',
        music: 'Glazba',
        home: 'Kuća'
      },
      plant: 'Dodaj'
    },

    water: {
      title: 'Voda',
      label: (glasses, goal) => `${glasses} od ${ofGlasses(goal)}`,
      today: (glasses, goal) => `Danas *${glasses}* od ${ofGlasses(goal)}`,
      less: 'Jedna manje',
      pour: 'Dolij',
      changeGoal: 'Promijeni dnevni cilj',
      lower: 'Smanji cilj',
      raise: 'Povećaj cilj',
      aDayLabel: 'Čaše na dan',
      aDay: (count) => f.count(count, { one: 'čaša na dan', few: 'čaše na dan', other: 'čaša na dan' })
    },

    mood: { title: 'Kako ti je danas?' },

    schedule: {
      title: 'Od jutra do večeri',
      noon: 'Podne',
      more: (count) => `Još ${count}`,
      seeWeek: 'Cijeli tjedan',
      tapToAdd: 'Dodirni bilo koji sat i upiši što te čeka',
      drag: 'Povuci i promijeni vrijeme',
      moved: { title: (title, time) => `${title}, sada u ${time}`, text: (time) => `Bilo je u ${time}` }
    },

    eventForm: {
      newTitle: 'Novi događaj',
      editTitle: 'Uredi događaj',
      what: 'Što se sprema?',
      from: 'Od',
      until: 'Do',
      allDay: 'Cijeli dan',
      removed: 'Maknuto iz kalendara'
    },

    tasks: {
      title: 'Samo ova tri',
      allDone: 'Za danas gotovo. Bio je to dobar dan.',
      left: (count) => `Još ${count} pa odmor`,
      moveUp: 'Pomakni gore',
      moveDown: 'Pomakni dolje',
      doLater: 'Ostavi za poslije',
      task: 'Zadatak',
      add: 'Nešto važno',
      later: 'Poslije',
      makeRoom: 'Završi ili odgodi jedan od tri pa će biti mjesta.',
      done: (task) => `Gotovo: ${task}`,
      toToday: 'Stavi na danas',
      toTodayLabel: (task) => `Stavi na danas: ${task}`,
      removeLabel: (task) => `Makni: ${task}`,
      addLater: 'Dodaj za poslije'
    },

    sleep: {
      title: 'San',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0h ${minutes}\u00a0min` : `${hours}\u00a0h`),
      ofSleep: 'sna',
      notAdded: 'Još nije upisano',
      notAddedOn: (weekday) => `${weekday}, još nije upisano`,
      nights: 'Zadnjih sedam noći',
      night: (weekday, from, to) => `${weekday}, od ${from} do ${to}`,
      bedtime: 'Idem spavati',
      wakeUp: 'Budim se',
      addThese: 'Dodirni ako je tako bilo ili pomakni sate',
      addMore: 'Upiši nekoliko noći pa ćeš vidjeti kako spavaš.',
      steady: (minutes) => `Na spavanje ideš skoro uvijek u isto vrijeme, plus-minus ${minutes}\u00a0min.`,
      wanders: (minutes) => `Na spavanje ideš čas ranije, čas kasnije, plus-minus ${minutes}\u00a0min.`
    },

    books: {
      title: 'Polica s knjigama',
      readThisYear: (count) => `${count}\u00a0ove\u00a0godine`,
      openLibrary: 'Sve knjige',
      alsoReading: 'Čitam i',
      pageOf: (page, pages) => `Stranica ${page} od ${pages}`,
      of: (pages) => `od ${pages}`,
      shelves: { now: 'Čitam', want: 'Za čitanje', done: 'Pročitano' },
      shelf: 'Polica',
      page: 'Stranica',
      pages: 'Broj stranica',
      stars: 'Zvjezdice',
      star: (stars) => f.count(stars, { one: '# zvjezdica', few: '# zvjezdice', other: '# zvjezdica' }),
      remove: 'Skini s police',
      removed: 'Skinuto s police',
      bookTitle: 'Naslov',
      author: 'Tko je napisao',
      cover: 'Slika na koricama',
      pictures: { waves: 'Valovi', sun: 'Sunce', hill: 'Brda', dot: 'Točkice', arch: 'Luk' },
      colours: texts('Plava', 'Medena', 'Malina', 'Tirkizna', 'Crvena', 'Zelena', 'Noćna', 'Lila', 'Krem'),
      add: 'Dodaj knjigu'
    },

    breathe: {
      title: 'Predahni',
      secondsLeft: (seconds) => `${seconds}\u00a0s`,
      start: 'Kreni',
      startLabel: 'Počni s vježbom disanja',
      stop: 'Dosta',
      phases: { In: 'Udahni', Hold: 'Zadrži', Out: 'Izdahni' },
      pattern: 'Ritam',
      patterns: { Calm: 'Mir', Focus: 'Fokus', Sleep: 'San' }
    },

    balance: {
      title: 'Čime se puni tjedan',
      label: 'Zadnjih sedam dana po područjima života',
      nothing: (area) => `${area}: još ništa`,
      share: (area, share) => `${area}: ovaj tjedan ${f.percent(share)}`
    },

    inARow: { days, offSavedUp },

    daysCounted: {
      title: 'Dan po dan',
      label: (count) => f.count(count, { one: '# dan u kojem je nešto uspjelo', few: '# dana u kojima je nešto uspjelo', other: '# dana u kojima je nešto uspjelo' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Bilješke', all: 'Sve bilješke', write: 'Napiši' },
    boardPeek: { title: 'Jednog lijepog dana' },

    countdown: {
      title: 'Čemu se veseliš?',
      /** Days, not nights: „Kyoto, 94 noći” would be how long the trip is. */
      sleeps: (count) => f.count(count, { one: 'dan', few: 'dana', other: 'dana' }),
      today: 'Danas je taj dan',
      change: (title) => `Uredi: ${title}`,
      add: 'Dodaj nešto čemu se veseliš',
      placeholder: 'Pariz, vjenčanje, koncert…',
      what: 'Čemu se veseliš?',
      date: 'Datum',
      picture: 'Slika'
    },

    calendar: {
      today: 'Danas',
      views: { Month: 'Mjesec', Week: 'Tjedan', Day: 'Dan', Agenda: 'Popis' },
      add: 'Događaj',
      addShort: 'Dodaj',
      allDay: 'Cijeli dan',
      allDayRow: 'cijeli dan',
      addAllDayOn: (date) => `Dodaj cjelodnevni događaj: ${date}`,
      keys: 'Strelicama pomičeš događaj, a uz Shift mijenjaš koliko traje.',
      hours: 'Sati',
      clearWeek: 'Tjedan bez planova',
      weekDays: 'Dani ovog tjedna',
      withEvents: (date, events) => `${date}, ${f.count(events, { one: '# događaj', few: '# događaja', other: '# događaja' })}`,
      more: (count) => `+${count}`
    },

    goals: {
      /** The proverb goes on „…, kamen do kamena palača”. */
      title: 'Zrno do zrna pogača',
      sub: (goals, reached) => `${f.count(goals, { one: '# cilj', few: '# cilja', other: '# ciljeva' })}, ostvareno: ${f.number(reached)}`,
      views: { cards: 'Svi', areas: 'Po područjima' },
      add: 'Cilj',
      empty: 'Još nema ciljeva',
      plant: 'Novi cilj',
      noArea: 'Bez područja',
      /** A calendar is drawn beside it. No „do”: it would need the genitive, and people write dates of their own. */
      by: (date) => date,
      quoted: (why) => `„${why}”`,
      addStep: 'Dodaj korak',
      addStepTo: (goal) => `Dodaj korak do cilja: ${goal}`,
      rest: (count) => `Još ${f.number(count)}`,
      /** Not „od”: the unit would need another form. */
      progress: (done, all) => `*${done}* / ${all}`,
      less: (goal) => `Manje: ${goal}`,
      more: (goal) => `Više: ${goal}`
    },

    journal: {
      title: 'Kako je prošao dan?',
      written: (count) => `${days(count)} u dnevniku.`,
      lookingBack: 'Kako je bilo',
      today: 'Danas',
      date: (weekday, date) => `${weekday}, ${date}`,
      feels: 'Danas mi je',
      remember: 'Za pamćenje',
      prompts: texts('Što je uspjelo, makar i sitnica', 'Tko ili što ti je uljepšalo dan', 'Što možeš ostaviti iza sebe'),
      rest: 'Sve ostalo',
      start: 'Slobodno počni od sredine',
      save: 'Spremi',
      saved: { title: 'Na sigurnom', text: 'Čekat će te ovdje kad se poželiš osvrnuti.' },
      back: 'Natrag na danas',
      recent: 'Zadnji zapisi',
      onlyMood: 'Samo raspoloženje',
      month: 'Mjesec u raspoloženjima',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'ima zapis',
      entries: 'Zapisi',
      average: 'Prosjek',
      lovely: 'Divni dani'
    },

    library: {
      title: 'Najdraža polica',
      sub: (read, waiting, pages) => `Pročitano: ${read}, čeka: ${waiting}. Dosad ${f.count(pages, { one: '# stranica', few: '# stranice', other: '# stranica' })}.`,
      add: 'Knjiga',
      open: 'Upravo čitam',
      read: (count) => `Pročitano: ${count}`,
      someday: (count) => `Čeka: ${count}`,
      choose: 'Izaberi umjesto mene',
      empty: 'Polica čeka'
    },

    money: {
      title: 'Novac',
      quietDays: (count) => f.count(count, { one: '# miran dan ovaj mjesec', few: '# mirna dana ovaj mjesec', other: '# mirnih dana ovaj mjesec' }),
      add: 'Trošak',
      ask: 'Koliko možeš potrošiti ovaj mjesec?',
      canSpend: (month) => `Još možeš potrošiti u ${IN_MONTH[month] ?? month}`,
      over: 'preko budžeta',
      leftIn: (month) => `ostalo za ${inAccusative(month)}`,
      overIn: (month) => `preko budžeta za ${inAccusative(month)}`,
      toGo: (count) => `Još ${days(count)}`,
      spentOf: (spent, budget) => `Potrošeno ${spent} od *${budget}*`,
      change: (amount) => `Promijeni: ${amount}`,
      moreThanOnHand: 'To je više nego što sada imaš.',
      aDay: (amount) => `${amount} na dan`,
      split: 'Podijeli po kategorijama',
      forMonth: (month) => `za ${inAccusative(month)}`,
      spentIn: (month) => `Troškovi za ${inAccusative(month)}`,
      byDay: (month) => `Troškovi za ${inAccusative(month)}, dan po dan`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Budžeti',
      budgetOf: (category) => `Mjesečni budžet: ${category}`,
      findPicture: 'Nađi ikonu',
      newCategory: 'Nova kategorija',
      noCategory: 'Bez kategorije',
      limitsTogether: 'Limiti ukupno',
      limit: 'Limit za mjesec',
      setLimit: 'Postavi budžet',
      quiet: 'Mirni dani, bez troškova',
      /** Stands right behind a large number: a second one may not follow at once. */
      quietStreak: (count) => `sada zaredom: ${count}`,
      quietKinds: { quiet: 'bez troškova', spent: 's troškovima', unknown: 'nije upisano' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Zadnjih 6 mjeseci',
      down: (share) => `*${f.percent(share)}* manje nego prošli mjesec do istog dana`,
      up: (share) => `*${f.percent(share)}* više nego prošli mjesec do istog dana`,
      search: 'Traži u svim troškovima',
      found: 'Pronađeno',
      notFound: 'Ništa nije pronađeno.',
      latest: 'Troškovi',
      remove: (name) => `Izbriši: ${name}`,
      removed: 'Trošak je izbrisan',
      nothing: 'Još bez troškova.',
      showAll: (count) => `Prikaži sve (${count})`
    },

    accounts: {
      title: 'Moj novac',
      onHand: 'pri ruci',
      checked: (date) => `provjereno ${date}`,
      add: 'Dodaj račun',
      why: 'i vidi koliko novca imaš ukupno',
      more: (count) => `Još ${count}`,
      fewer: 'Prikaži manje',
      aside: (names) => `Sa strane: ${names}`,
      noRate: (names) => `Nije u zbroju, nema tečaja: ${names}`,
      ratesFrom: (date) => `Po tečaju od ${date}`,
      kinds: { cash: 'Gotovina', card: 'Kartica', savings: 'Štednja', invest: 'Ulaganja' },
      newTitle: 'Novi račun',
      name: 'Naziv',
      kind: 'Vrsta',
      currency: 'Valuta',
      howMuch: 'Koliko je tamo sada?',
      setAside: 'Sa strane, nije za trošenje',
      fillIn: 'Upiši stanje',
      correct: 'Ispravi stanje',
      transfer: 'Prebaci',
      transferTitle: 'Prebaci novac',
      from: 'S računa',
      to: 'Na račun',
      leaves: 'Koliko',
      arrives: 'Koliko stiže',
      bothAmounts: 'Za te valute nema tečaja. Upiši oba iznosa.',
      opening: 'Na početku',
      unwritten: 'Nije zapisano',
      income: 'Prihod',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Tvoj tečaj',
      rateHint: 'Prazno polje: tečaj banaka',
      removed: 'Račun je uklonjen',
      closed: 'Račun zatvoren',
      reopen: 'Otvori ponovno'
    },

    expenseForm: {
      title: 'Novi trošak',
      amount: 'Iznos',
      what: 'Na što je otišlo?',
      kind: 'Kategorija',
      save: 'Dodaj trošak',
      saved: (amount) => `Zapisano: ${amount}`,
      nameless: 'Trošak',
      newIncome: 'Novi prihod',
      source: 'Odakle?',
      addIncome: 'Dodaj prihod',
      inMain: (sign) => `Isto u ${sign}`
    },

    board: {
      title: 'Jednog lijepog dana',
      howPhone: 'Drži pa pomakni, dodirni pa piši.',
      how: 'Premještaj dok ne bude po tvom. Klikni dvaput i piši.',
      words: 'Riječi',
      photo: 'Fotka',
      choosePhoto: 'Izaberi fotku',
      refused: { title: 'Ova se slika ne može otvoriti', text: 'Probaj s JPEG-om ili PNG-om.' },
      removed: 'Skinuto s ploče',
      empty: 'Prazna ploča',
      pinPhoto: 'Stavi fotku',
      yourWords: 'Tvoje riječi',
      caption: 'Napiši opis',
      wordsLabel: (text) => `Riječi: ${text}`,
      pictureLabel: (text) => `Slika: ${text}`,
      turn: 'Zakreni',
      resize: 'Promijeni veličinu',
      write: 'Napiši'
    },

    notes: {
      title: 'Što ti padne na pamet',
      sub: 'Sve što ne želiš zaboraviti.',
      add: 'Bilješka',
      search: 'Traži u bilješkama',
      all: 'Sve',
      pinned: 'Prikvačene',
      pin: (title) => `Prikvači: ${title}`,
      notFound: 'Toga nema ni u jednoj bilješci.',
      noneHere: 'Ovdje još nema bilješki.',
      empty: 'Još nijedan redak',
      write: 'Napiši bilješku',
      justNow: 'upravo sada',
      minutesAgo: (minutes) => f.count(minutes, { one: 'prije # minutu', few: 'prije # minute', other: 'prije # minuta' }),
      hoursAgo: (hours) => f.count(hours, { one: 'prije # sat', few: 'prije # sata', other: 'prije # sati' }),
      daysAgo: (count) => f.count(count, { one: 'prije # dan', few: 'prije # dana', other: 'prije # dana' })
    },

    checkIn: {
      eyebrow: (week) => `Osvrt na tjedan, ${week}`,
      title: 'Posloži tjedan',
      sub: 'Petnaest mirnih minuta, jednom tjedno.',
      steps: texts('Isprazni glavu', 'Osvrni se', 'Što raste', 'Novi tjedan', 'Jedna rečenica'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `Korak ${step} od ${steps}`,
      back: 'Natrag',
      next: 'Dalje',
      finish: 'Spremi tjedan',
      emptied: (things) => f.count(things, { one: '# stvar manje u glavi', few: '# stvari manje u glavi', other: '# stvari manje u glavi' }),
      pockets: 'Sve što ti se još mota po glavi. Svaki redak postaje zadatak.',
      pocketsLabel: 'Sve što ti se još mota po glavi',
      pocketsExample: 'Odgovoriti Ani\nNaručiti se kod zubara\nOnaj čudni zvuk iz hladnjaka',
      ofHabits: 'navika',
      days: 'dana',
      tasks: (count) => f.count(count, { one: 'zadatak', few: 'zadatka', other: 'zadataka' }),
      daysOf: (done, all) => `${done} od ${all}`,
      noHabits: 'Još nema navika.',
      plantHabit: 'Dodaj naviku',
      remember: 'Što želiš zapamtiti?',
      rememberExample: 'Svjetlo u utorak, ona juha, onaj telefonski poziv',
      focus: 'Za novi tjedan',
      focusOn: (goal) => `Uzmi za novi tjedan: ${goal}`,
      inFocus: 'U novom tjednu',
      noGoals: 'Još nema ciljeva.',
      steer: 'Jedna misao za cijeli tjedan',
      steerLine: 'Jedna misao za cijeli tjedan.',
      steerExample: 'Ranije kući'
    },

    trophies: {
      eyebrow: 'Uspomene',
      title: 'Polica malih pobjeda',
      sub: (won, all) => `Skupljeno: ${won} od ${all}`,
      inARow: 'Zaredom',
      days: (count) => f.count(count, { one: 'dan', few: 'dana', other: 'dana' }),
      covers: 'Preskočiš dan? Uskače slobodan dan.',
      daysOff: (count) => (count ? offSavedUp(count) : 'Nema slobodnih dana u zalihi'),
      earn: 'Jedan za svakih sedam dana zaredom.',
      medals: { bronze: 'Bronca', silver: 'Srebro', gold: 'Zlato' },
      medalCount: (medal, won, all) => `${medal} ${won}/${all}`
    },

    area: {
      sub: (habits, goals) =>
        [
          f.count(habits, { one: '# navika', few: '# navike', other: '# navika' }),
          f.count(goals, { one: '# cilj', few: '# cilja', other: '# ciljeva' })
        ].join(', '),
      plant: 'Dodaj naviku'
    },

    settings: {
      title: 'Tvoj kutak, tvoja pravila',
      notSaved: 'Ovdje se ništa ne sprema.',
      name: 'Tvoje ime',
      colours: 'Boje',
      language: 'Jezik',
      money: 'Novac',
      currency: 'Valuta',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Nebo',
      followTime: 'Nebo kao kroz prozor',
      skyText: 'Kad ovo isključiš, u dolini je uvijek vedro jutro. Raspored i dalje prati pravo vrijeme.',
      startOver: 'Kreni ispočetka',
      clears: 'Briše sve, i na tvojim drugim uređajima.',
      clearsDemo: 'Vraća primjer i briše tvoje promjene.',
      reset: 'Izbriši sve',
      sure: 'Izbrisati sve?',
      reallySure: 'Stvarno? Ovo se ne može vratiti.',
      keep: 'Ostavi kako je',
      yes: 'Da, ispočetka',
      clear: 'Izbriši',
      sampleBack: 'Primjer je opet tu',
      fresh: 'Čist početak',
      seeFilled: 'Pogledaj ispunjen planer'
    }
  };
};
