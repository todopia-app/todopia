import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/** The month's name as it stands in “in January”: `Intl` gives the nominative. */
const IN_MONTH: Readonly<Record<string, string>> = { januar: 'januaru', februar: 'februaru', mart: 'martu', april: 'aprilu', maj: 'maju', jun: 'junu', jul: 'julu', avgust: 'avgustu', septembar: 'septembru', oktobar: 'oktobru', novembar: 'novembru', decembar: 'decembru' };

/** „Nedelja” is also Sunday, so a week is „sedmica” everywhere. */
export const planner = (f: FormatsIn<'sr'>): PlannerTexts => {
  const days = (count: number) => f.count(count, { one: '# dan', few: '# dana', other: '# dana' });
  /** After „od” 1 and 21 take the genitive singular. */
  const ofGlasses = (count: number) => f.count(count, { one: '# čaše', few: '# čaše', other: '# čaša' });
  const offSavedUp = (count: number) => f.count(count, { one: '# slobodan dan u rezervi', few: '# slobodna dana u rezervi', other: '# slobodnih dana u rezervi' });

  return {
    areas: { body: 'Telo', mind: 'Um', work: 'Posao', money: 'Novac', home: 'Dom', social: 'Ljudi', growth: 'Hobi' },
    places: {
      today: 'Danas',
      calendar: 'Kalendar',
      goals: 'Ciljevi',
      journal: 'Dnevnik',
      library: 'Knjige',
      money: 'Novac',
      vision: 'Želje',
      notes: 'Beleške',
      reset: 'Osvrt',
      settings: 'Podešavanja',
      trophies: 'Uspomene'
    },
    /** They answer „Kako si danas?” and go on after „Danas mi je”, and say nothing about who is asked. */
    moods: texts('Užasno', 'Tužno', 'Onako', 'Lepo', 'Divno'),
    themes: { sakura: 'Sakura', dew: 'Rosa', apricot: 'Kajsija', pistachio: 'Pistać', plum: 'Veče' },
    categories: { home: 'Stan', food: 'Hrana', fun: 'Za dušu', travel: 'Prevoz', style: 'Odeća', care: 'Za mene' },
    starters: {
      water: 'Piti vodu',
      stretch: 'Jutarnje istezanje',
      walk: 'Šetnja napolju',
      read: 'Deset strana knjige',
      pages: 'Napisati par redova',
      tidy: '10 minuta sređivanja',
      cook: 'Kuvati kod kuće',
      friend: 'Javiti se nekome',
      move: 'Malo se razmrdati',
      plants: 'Zaliti cveće',
      practise: 'Vežbati ono što učim',
      phone: 'San bez telefona'
    },
    currencies: {
      USD: 'Američki dolar',
      EUR: 'Evro',
      GBP: 'Britanska funta',
      AED: 'Dirham UAE',
      AMD: 'Jermenski dram',
      ARS: 'Argentinski pezo',
      AUD: 'Australijski dolar',
      AZN: 'Azerbejdžanski manat',
      BAM: 'Bosanska marka',
      BRL: 'Brazilski real',
      BYN: 'Beloruska rublja',
      CAD: 'Kanadski dolar',
      CHF: 'Švajcarski franak',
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
      KRW: 'Južnokorejski von',
      KZT: 'Kazahstanski tenge',
      MDL: 'Moldavski lej',
      MXN: 'Meksički pezo',
      NOK: 'Norveška kruna',
      NZD: 'Novozelandski dolar',
      PEN: 'Peruanski sol',
      PLN: 'Poljski zlot',
      RON: 'Rumunski lej',
      RSD: 'Srpski dinar',
      RUB: 'Ruska rublja',
      SEK: 'Švedska kruna',
      SGD: 'Singapurski dolar',
      TRY: 'Turska lira',
      UAH: 'Ukrajinska grivna',
      UZS: 'Uzbečki som',
      ZAR: 'Južnoafrički rand'
    },
    scenes: {
      japan: 'Japan',
      paris: 'Pariz',
      london: 'London',
      italy: 'Italija',
      newyork: 'Njujork',
      africa: 'Safari',
      egypt: 'Egipat',
      greece: 'Grčka',
      beach: 'Plaža',
      mountains: 'Planina',
      balloons: 'Bilo gde',
      birthday: 'Rođendan',
      wedding: 'Svadba',
      party: 'Slavlje',
      christmas: 'Božić',
      concert: 'Koncert',
      baby: 'Beba',
      home: 'Novi dom',
      study: 'Diploma',
      race: 'Trka'
    },

    common: {
      close: 'Zatvori',
      save: 'Sačuvaj',
      remove: 'Skloni',
      delete: 'Obriši',
      edit: 'Izmeni',
      day: 'Dan',
      lifeArea: 'Oblast života',
      lifeAreas: 'Oblasti života',
      colour: 'Boja',
      view: 'Prikaz',
      partOfTheDay: 'Doba dana',
      untitled: 'Bez naslova',
      nothingHere: 'Ovde još nema ničega',
      optionsFor: (name) => `Opcije: ${name}`,
      addEvent: 'Dodaj događaj',
      addEventOn: (date) => `Dodaj događaj: ${date}`,
      addBook: 'Dodaj knjigu',
      dayOff: 'Dan bez planova',
      previous: { month: 'Prethodni mesec', week: 'Prethodna sedmica', day: 'Prethodni dan', entry: 'Prethodni zapis' },
      next: { month: 'Sledeći mesec', week: 'Sledeća sedmica', day: 'Sledeći dan', entry: 'Sledeći zapis' }
    },

    menu: {
      label: 'Planer',
      widen: 'Raširi meni',
      narrow: 'Skupi meni',
      quickAdd: 'Zapiši',
      more: 'Još',
      morePlaces: 'Još stranica',
    },

    quickAdd: {
      title: 'Zapiši usput',
      label: 'Šta ti se mota po glavi?',
      placeholder: (price) => `Sutra u 7 plivanje, kafa ${price}, zvati banku`,
      hint: 'Razdvajaj zarezima. Ako dodaš vreme, biće događaj, a ako dodaš iznos, biće trošak. Belešku počni rečju „beleška”, naviku rečju „navika”.',
      kinds: { task: 'Zadatak', event: 'Događaj', expense: 'Trošak', note: 'Beleška', habit: 'Navika' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Dodaj ${f.number(count)}` : 'Dodaj')
    },

    timer: {
      label: (habit) => `Tajmer: ${habit}`,
      pause: 'Pauza',
      goOn: 'Nastavi',
      finish: 'Gotovo',
      cancel: 'Otkaži'
    },

    hero: {
      greetings: {
        anytime: (name) => (name ? `Ćao, ${name}` : 'Ćao'),
        morning: (name) => (name ? `Ćao, ${name}` : 'Ćao'),
        afternoon: (name) => (name ? `Zdravo, ${name}` : 'Zdravo'),
        evening: (name) => (name ? `Dobro veče, ${name}` : 'Dobro veče'),
        night: (name) => (name ? `Laku noć, ${name}` : 'Laku noć')
      },
      next: (title, time) => `Posle: ${title}*, ${time}*`,
      now: (title, time) => `Sada: ${title}*, do ${time}*`,
      today: (title) => `Danas: ${title}`,
      tomorrow: (title, time) => `Sutra: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Sutra: ${title}`,
      over: 'To je sve za danas',
      sunrise: 'Izlazak sunca',
      sunset: 'Zalazak sunca',
      byHour: 'Vreme po satima',
      timeOfDay: 'Doba dana'
    },

    habits: {
      title: 'Svaki dan pomalo',
      done: (done, all) => `Danas ${done} od ${all}`,
      filters: { all: 'Sve', Morning: 'Jutro', Day: 'Dan', Evening: 'Veče' },
      add: 'Dodaj naviku',
      less: 'Manje',
      more: 'Više',
      resetToday: 'Poništi za danas',
      gone: (name) => `Sklonjeno: ${name}`,
      start: (name) => `Počni: ${name}`,
      lastSeven: (count) => `${days(count)} od poslednjih sedam`,
      streak: (count) => (count === 1 ? 'Prvi dan' : `${days(count)} zaredom`)
    },

    habitForm: {
      newTitle: 'Dodaj naviku',
      editTitle: 'Izmeni naviku',
      name: 'Naziv',
      howMuch: 'Koliko dnevno',
      unit: 'Mera',
      /** In a list beside any number: „1 × dnevno” and „5 × dnevno” are both right. */
      units: { '': '× dnevno', min: 'min', pages: 'strana', glasses: 'čaša', steps: 'koraka', hours: 'h' },
      parts: { Morning: 'Ujutru', Day: 'Preko dana', Evening: 'Uveče' },
      flower: 'Izgled',
      colours: texts('Koral', 'Kajsija', 'Med', 'Livada', 'Žalfija', 'Nebo', 'Borovnica', 'Jorgovan', 'Ruža', 'Glina'),
      icon: 'Ikonica',
      icons: {
        flower: 'Cvet',
        sprout: 'Klica',
        person: 'Osoba',
        pen: 'Olovka',
        target: 'Meta',
        message: 'Poruka',
        cook: 'Šerpa',
        dumbbell: 'Teg',
        droplets: 'Kapi',
        moon: 'Mesec',
        leaf: 'List',
        book: 'Knjiga',
        laptop: 'Laptop',
        sparkles: 'Iskrice',
        piggy: 'Kasica prasica',
        phone: 'Telefon',
        activity: 'Puls',
        notebook: 'Sveska',
        languages: 'Jezici',
        footprints: 'Stope',
        heart: 'Srce',
        music: 'Muzika',
        home: 'Kuća'
      },
      plant: 'Dodaj'
    },

    water: {
      title: 'Voda',
      label: (glasses, goal) => `${glasses} od ${ofGlasses(goal)}`,
      today: (glasses, goal) => `Danas *${glasses}* od ${ofGlasses(goal)}`,
      less: 'Jedna manje',
      pour: 'Dospi',
      changeGoal: 'Promeni dnevni cilj',
      lower: 'Smanji cilj',
      raise: 'Povećaj cilj',
      aDayLabel: 'Čaše dnevno',
      aDay: (count) => f.count(count, { one: 'čaša dnevno', few: 'čaše dnevno', other: 'čaša dnevno' })
    },

    mood: { title: 'Kako si danas?' },

    schedule: {
      title: 'Od jutra do večeri',
      noon: 'Podne',
      more: (count) => `Još ${count}`,
      seeWeek: 'Cela sedmica',
      tapToAdd: 'Dodirni bilo koji sat i upiši šta te čeka',
      drag: 'Prevuci i promeni vreme',
      moved: { title: (title, time) => `${title}, sada u ${time}`, text: (time) => `Bilo je u ${time}` }
    },

    eventForm: {
      newTitle: 'Novi događaj',
      editTitle: 'Izmeni događaj',
      what: 'Šta se sprema?',
      from: 'Od',
      until: 'Do',
      allDay: 'Ceo dan',
      removed: 'Sklonjeno iz kalendara'
    },

    tasks: {
      title: 'Samo ova tri',
      allDone: 'Za danas je dosta. Ostatak dana je tvoj.',
      left: (count) => `Još ${count} pa odmor`,
      moveUp: 'Pomeri gore',
      moveDown: 'Pomeri dole',
      doLater: 'Ostavi za kasnije',
      task: 'Zadatak',
      add: 'Nešto važno',
      later: 'Kasnije',
      makeRoom: 'Završi ili odloži jedan od tri pa će biti mesta.',
      done: (task) => `Gotovo: ${task}`,
      toToday: 'Stavi za danas',
      toTodayLabel: (task) => `Stavi za danas: ${task}`,
      removeLabel: (task) => `Skloni: ${task}`,
      addLater: 'Dodaj za kasnije'
    },

    sleep: {
      title: 'San',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0h ${minutes}\u00a0min` : `${hours}\u00a0h`),
      ofSleep: 'sna',
      notAdded: 'Još nije upisano',
      notAddedOn: (weekday) => `${weekday}, još nije upisano`,
      nights: 'Poslednjih sedam noći',
      night: (weekday, from, to) => `${weekday}, od ${from} do ${to}`,
      bedtime: 'Idem na spavanje',
      wakeUp: 'Budim se',
      addThese: 'Ako je bilo ovako, dodirni. Ako nije, pomeri vreme',
      addMore: 'Upiši nekoliko noći pa ćeš videti kako spavaš.',
      steady: (minutes) => `Na spavanje ideš skoro uvek u isto vreme, plus-minus ${minutes}\u00a0min.`,
      wanders: (minutes) => `Na spavanje ideš čas ranije, čas kasnije, plus-minus ${minutes}\u00a0min.`
    },

    books: {
      title: 'Polica s knjigama',
      readThisYear: (count) => `${count}\u00a0ove\u00a0godine`,
      openLibrary: 'Sve knjige',
      alsoReading: 'Čitam i',
      pageOf: (page, pages) => `Strana ${page} od ${pages}`,
      of: (pages) => `od ${pages}`,
      shelves: { now: 'Čitam', want: 'Za čitanje', done: 'Pročitano' },
      shelf: 'Polica',
      page: 'Strana',
      pages: 'Broj strana',
      stars: 'Zvezdice',
      star: (stars) => f.count(stars, { one: '# zvezdica', few: '# zvezdice', other: '# zvezdica' }),
      remove: 'Skini s police',
      removed: 'Skinuto s police',
      bookTitle: 'Naslov',
      author: 'Ko je napisao',
      cover: 'Slika na koricama',
      pictures: { waves: 'Talasi', sun: 'Sunce', hill: 'Brda', dot: 'Tufne', arch: 'Luk' },
      colours: texts('Plava', 'Medena', 'Malina', 'Tirkizna', 'Crvena', 'Zelena', 'Noćna', 'Lila', 'Krem'),
      add: 'Dodaj knjigu'
    },

    breathe: {
      title: 'Predahni',
      secondsLeft: (seconds) => `${seconds}\u00a0s`,
      start: 'Kreni',
      startLabel: 'Počni vežbu disanja',
      stop: 'Dosta',
      phases: { In: 'Udahni', Hold: 'Zadrži', Out: 'Izdahni' },
      pattern: 'Ritam',
      patterns: { Calm: 'Mir', Focus: 'Fokus', Sleep: 'San' }
    },

    balance: {
      title: 'Na šta ti ide sedmica',
      label: 'Poslednjih sedam dana po oblastima života',
      nothing: (area) => `${area}: još ništa`,
      share: (area, share) => `${area}: ove sedmice ${f.percent(share)}`
    },

    inARow: { days, offSavedUp },

    daysCounted: {
      title: 'Dan po dan',
      label: (count) => f.count(count, { one: '# dan u kom je nešto uspelo', few: '# dana u kojima je nešto uspelo', other: '# dana u kojima je nešto uspelo' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Beleške', all: 'Sve beleške', write: 'Napiši' },
    boardPeek: { title: 'Jednog lepog dana' },

    countdown: {
      title: 'Čemu se raduješ?',
      /** Days, not nights: „Kjoto, 94 noći” would be how long the trip is. */
      sleeps: (count) => f.count(count, { one: 'dan', few: 'dana', other: 'dana' }),
      today: 'Danas je taj dan',
      change: (title) => `Izmeni: ${title}`,
      add: 'Dodaj nešto čemu se raduješ',
      placeholder: 'Pariz, svadba, koncert…',
      what: 'Čemu se raduješ?',
      date: 'Datum',
      picture: 'Slika'
    },

    calendar: {
      today: 'Danas',
      views: { Month: 'Mesec', Week: 'Sedmica', Day: 'Dan', Agenda: 'Spisak' },
      add: 'Događaj',
      addShort: 'Dodaj',
      allDay: 'Ceo dan',
      allDayRow: 'ceo dan',
      addAllDayOn: (date) => `Dodaj celodnevni događaj: ${date}`,
      keys: 'Strelicama pomeraš događaj, a uz Shift mu menjaš trajanje.',
      hours: 'Sati',
      clearWeek: 'Sedmica bez planova',
      weekDays: 'Dani ove sedmice',
      withEvents: (date, events) => `${date}, ${f.count(events, { one: '# događaj', few: '# događaja', other: '# događaja' })}`,
      more: (count) => `+${count}`
    },

    goals: {
      /** The proverb goes on „…, kamen po kamen, palata”. */
      title: 'Zrno po zrno, pogača',
      sub: (goals, reached) => `${f.count(goals, { one: '# cilj', few: '# cilja', other: '# ciljeva' })}, ostvareno: ${f.number(reached)}`,
      views: { cards: 'Svi', areas: 'Po oblastima' },
      add: 'Cilj',
      empty: 'Još nema ciljeva',
      plant: 'Novi cilj',
      noArea: 'Bez oblasti',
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
      prompts: texts('Šta je uspelo, makar i sitnica', 'Ko ili šta ti je ulepšalo dan', 'Šta možeš da ostaviš iza sebe'),
      rest: 'Sve ostalo',
      start: 'Slobodno počni od sredine',
      save: 'Sačuvaj',
      saved: { title: 'Na sigurnom', text: 'Čekaće te ovde kad poželiš da se osvrneš.' },
      back: 'Nazad na današnji dan',
      recent: 'Poslednji zapisi',
      onlyMood: 'Samo raspoloženje',
      month: 'Raspoloženje kroz mesec',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'ima zapis',
      entries: 'Zapisi',
      average: 'Prosek',
      lovely: 'Divni dani'
    },

    library: {
      title: 'Omiljena polica',
      sub: (read, waiting, pages) => `Pročitano: ${read}, čeka: ${waiting}. Do sada ${f.count(pages, { one: '# strana', few: '# strane', other: '# strana' })}.`,
      add: 'Knjiga',
      open: 'Trenutno čitam',
      read: (count) => `Pročitano: ${count}`,
      someday: (count) => `Čeka: ${count}`,
      choose: 'Izaberi umesto mene',
      empty: 'Polica čeka'
    },

    money: {
      title: 'Novac',
      quietDays: (count) => f.count(count, { one: '# miran dan ovog meseca', few: '# mirna dana ovog meseca', other: '# mirnih dana ovog meseca' }),
      add: 'Trošak',
      ask: 'Koliko možeš da potrošiš ovog meseca?',
      canSpend: (month) => `Još možeš da potrošiš u ${IN_MONTH[month] ?? month}`,
      over: 'preko budžeta',
      /** The month comes in the nominative. „Za” takes the accusative, which looks the same for all twelve. */
      leftIn: (month) => `ostalo od budžeta za ${month}`,
      overIn: (month) => `preko budžeta za ${month}`,
      toGo: (count) => `Još ${days(count)}`,
      spentOf: (spent, budget) => `Potrošeno ${spent} od *${budget}*`,
      change: (amount) => `Promeni: ${amount}`,
      moreThanOnHand: 'To je više nego što sada imaš.',
      aDay: (amount) => `${amount} dnevno`,
      split: 'Podeli po kategorijama',
      forMonth: (month) => `za ${month}`,
      spentIn: (month) => `Troškovi za ${month}`,
      byDay: (month) => `Troškovi za ${month}, dan po dan`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Budžeti',
      budgetOf: (category) => `Mesečni budžet: ${category}`,
      findPicture: 'Nađi ikonu',
      newCategory: 'Nova kategorija',
      noCategory: 'Bez kategorije',
      limitsTogether: 'Limiti ukupno',
      limit: 'Limit za mesec',
      setLimit: 'Postavi budžet',
      quiet: 'Mirni dani, bez troškova',
      /** Stands right behind a large number: a second one may not follow at once. */
      quietStreak: (count) => `sada zaredom: ${count}`,
      quietKinds: { quiet: 'bez troškova', spent: 's troškovima', unknown: 'nije upisano' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Poslednjih 6 meseci',
      down: (share) => `*${f.percent(share)}* manje nego prošlog meseca do istog dana`,
      up: (share) => `*${f.percent(share)}* više nego prošlog meseca do istog dana`,
      search: 'Traži u svim troškovima',
      found: 'Pronađeno',
      notFound: 'Ništa nije pronađeno.',
      latest: 'Troškovi',
      remove: (name) => `Obriši: ${name}`,
      removed: 'Trošak je obrisan',
      nothing: 'Još bez troškova.',
      showAll: (count) => `Prikaži sve (${count})`
    },

    accounts: {
      title: 'Moj novac',
      onHand: 'pri ruci',
      checked: (date) => `provereno ${date}`,
      add: 'Dodaj račun',
      why: 'i vidi koliko novca imaš ukupno',
      more: (count) => `Još ${count}`,
      fewer: 'Prikaži manje',
      aside: (names) => `Sa strane: ${names}`,
      noRate: (names) => `Nije u zbiru, nema kursa: ${names}`,
      ratesFrom: (date) => `Po kursu od ${date}`,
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
      from: 'Sa računa',
      to: 'Na račun',
      leaves: 'Koliko',
      arrives: 'Koliko stiže',
      bothAmounts: 'Za te valute nema kursa. Upiši oba iznosa.',
      opening: 'Na početku',
      unwritten: 'Nije zapisano',
      income: 'Prihod',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Tvoj kurs',
      rateHint: 'Prazno polje: kurs banaka',
      removed: 'Račun je uklonjen',
      closed: 'Račun zatvoren',
      reopen: 'Otvori ponovo'
    },

    expenseForm: {
      title: 'Novi trošak',
      amount: 'Iznos',
      what: 'Na šta je otišlo?',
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
      title: 'Jednog lepog dana',
      howPhone: 'Drži pa pomeri, dodirni pa piši.',
      how: 'Premeštaj dok ne bude po tvom. Klikni dvaput i piši.',
      words: 'Reči',
      photo: 'Slika',
      choosePhoto: 'Izaberi sliku',
      refused: { title: 'Ova slika ne može da se otvori', text: 'Probaj JPEG ili PNG.' },
      removed: 'Skinuto s table',
      empty: 'Prazna tabla',
      pinPhoto: 'Okači sliku',
      yourWords: 'Tvoje reči',
      caption: 'Dodaj natpis',
      wordsLabel: (text) => `Reči: ${text}`,
      pictureLabel: (text) => `Slika: ${text}`,
      turn: 'Okreni',
      resize: 'Promeni veličinu',
      write: 'Napiši'
    },

    notes: {
      title: 'Šta ti padne na pamet',
      sub: 'Sve što ne želiš da zaboraviš.',
      add: 'Beleška',
      search: 'Traži po beleškama',
      all: 'Sve',
      pinned: 'Zakačene',
      pin: (title) => `Zakači: ${title}`,
      notFound: 'Toga nema ni u jednoj belešci.',
      noneHere: 'Ovde još nema beleški.',
      empty: 'Još nijedan red',
      write: 'Napiši belešku',
      justNow: 'upravo sada',
      minutesAgo: (minutes) => (minutes === 1 ? 'pre minut' : f.count(minutes, { one: 'pre # minut', few: 'pre # minuta', other: 'pre # minuta' })),
      hoursAgo: (hours) => (hours === 1 ? 'pre sat vremena' : f.count(hours, { one: 'pre # sat', few: 'pre # sata', other: 'pre # sati' })),
      daysAgo: (count) => (count === 1 ? 'pre jedan dan' : f.count(count, { one: 'pre # dan', few: 'pre # dana', other: 'pre # dana' }))
    },

    checkIn: {
      eyebrow: (week) => `Osvrt na sedmicu, ${week}`,
      title: 'Sredi misli',
      sub: 'Petnaest mirnih minuta, jednom sedmično.',
      steps: texts('Isprazni glavu', 'Osvrni se', 'Šta raste', 'Nova sedmica', 'Jedna rečenica'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `Korak ${step} od ${steps}`,
      back: 'Nazad',
      next: 'Dalje',
      finish: 'Zaokruži sedmicu',
      emptied: (things) => f.count(things, { one: '# stvar manje u glavi', few: '# stvari manje u glavi', other: '# stvari manje u glavi' }),
      pockets: 'Sve što ti se još mota po glavi. Svaki red postaje zadatak.',
      pocketsLabel: 'Sve što ti se još mota po glavi',
      pocketsExample: 'Odgovoriti Ani\nZakazati zubara\nOnaj čudni zvuk iz frižidera',
      ofHabits: 'navika',
      days: 'dana',
      tasks: (count) => f.count(count, { one: 'zadatak', few: 'zadatka', other: 'zadataka' }),
      daysOf: (done, all) => `${done} od ${all}`,
      noHabits: 'Još nema navika.',
      plantHabit: 'Dodaj naviku',
      remember: 'Šta želiš da zapamtiš?',
      rememberExample: 'Svetlo u utorak, ona supa, onaj razgovor',
      focus: 'Za novu sedmicu',
      focusOn: (goal) => `Uzmi za novu sedmicu: ${goal}`,
      inFocus: 'U novoj sedmici',
      noGoals: 'Još nema ciljeva.',
      steer: 'Jedna misao za celu sedmicu',
      steerLine: 'Jedna misao za celu sedmicu.',
      steerExample: 'Ranije kući'
    },

    trophies: {
      eyebrow: 'Uspomene',
      title: 'Polica malih pobeda',
      sub: (won, all) => `Skupljeno: ${won} od ${all}`,
      inARow: 'Zaredom',
      days: (count) => f.count(count, { one: 'dan', few: 'dana', other: 'dana' }),
      covers: 'Preskočiš dan? Uskače slobodan dan iz rezerve.',
      daysOff: (count) => (count ? offSavedUp(count) : 'Nema slobodnih dana u rezervi'),
      earn: 'Jedan za svakih sedam dana zaredom.',
      medals: { bronze: 'Bronza', silver: 'Srebro', gold: 'Zlato' },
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
      notSaved: 'Ovde se ništa ne čuva.',
      name: 'Tvoje ime',
      colours: 'Boje',
      language: 'Jezik',
      money: 'Novac',
      currency: 'Valuta',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Nebo',
      followTime: 'Nebo kao napolju',
      skyText: 'Kad ovo isključiš, u dolini je uvek vedro jutro. Raspored i dalje prati pravo vreme.',
      startOver: 'Kreni iz početka',
      clears: 'Briše sve, i na tvojim drugim uređajima.',
      clearsDemo: 'Vraća primer planera i briše tvoje izmene.',
      reset: 'Obriši sve',
      sure: 'Da obrišemo sve?',
      reallySure: 'Stvarno? Ovo ne može da se vrati.',
      keep: 'Ostavi kako jeste',
      yes: 'Da, iz početka',
      clear: 'Obriši',
      sampleBack: 'Primer planera je opet tu',
      fresh: 'Nov početak',
      seeFilled: 'Pogledaj popunjen planer'
    }
  };
};
