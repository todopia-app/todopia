import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/** `στη 1 μ.μ.`, but `στις 7 μ.μ.` */
const isOne = (time: string): boolean => /^1(\D|$)/.test(time);
const at = (time: string): string => `${isOne(time) ? 'στη' : 'στις'} ${time}`;
const until = (time: string): string => `ως ${isOne(time) ? 'τη' : 'τις'} ${time}`;

/** As they stand after `τον`. Browsers hand them over as `Ιουνίου`, `Ιούνιος` or `Ιουν`. */
const MONTHS = ['Ιανουάριο', 'Φεβρουάριο', 'Μάρτιο', 'Απρίλιο', 'Μάιο', 'Ιούνιο', 'Ιούλιο', 'Αύγουστο', 'Σεπτέμβριο', 'Οκτώβριο', 'Νοέμβριο', 'Δεκέμβριο'];
const plain = (word: string): string => word.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const monthIn = (word: string): string | undefined => (word.length > 2 ? MONTHS.find((month) => plain(month).startsWith(plain(word).slice(0, 4))) : undefined);
const inMonth = (month: string): string => `τον ${monthIn(month) ?? month}`;

/** A man is called without his last letter, `Κώστα`, `Γιάννη`; `Νίκος` and `Αλέξανδρος` go different ways, so they are greeted without a name. */
const called = (name: string): string => (/[οό]ς$/iu.test(name) ? '' : /[αάηήέού]ς$/iu.test(name) ? name.slice(0, -1) : name);

export const planner = (f: FormatsIn<'el'>): PlannerTexts => {
  const counted = (count: number, one: string, more: string) => f.count(count, { one: `# ${one}`, other: `# ${more}` });
  const word = (count: number, one: string, more: string) => f.count(count, { one, other: more });
  const days = (count: number) => counted(count, 'μέρα', 'μέρες');

  return {
    areas: { body: 'Σώμα', mind: 'Μυαλό', work: 'Δουλειά', money: 'Χρήματα', home: 'Σπίτι', social: 'Άνθρωποι', growth: 'Χόμπι' },
    places: {
      today: 'Αρχική',
      /** `Ημερολόγιο` is both a calendar and a diary; the diary keeps the word. */
      calendar: 'Πρόγραμμα',
      goals: 'Στόχοι',
      journal: 'Ημερολόγιο',
      library: 'Βιβλία',
      money: 'Χρήματα',
      vision: 'Πίνακας ονείρων',
      notes: 'Σημειώσεις',
      reset: 'Απολογισμός',
      settings: 'Ρυθμίσεις',
      trophies: 'Ενθύμια'
    },
    /** They answer `Πώς νιώθεις;` and go on after `Σήμερα νιώθω`. None of them has a gender. */
    moods: texts('Χάλια', 'Άσχημα', 'Μέτρια', 'Καλά', 'Υπέροχα'),
    themes: { sakura: 'Sakura', dew: 'Δροσιά', apricot: 'Βερίκοκο', pistachio: 'Φιστίκι', plum: 'Βράδυ' },
    categories: { home: 'Σπίτι', food: 'Φαγητό', fun: 'Διασκέδαση', travel: 'Μετακίνηση', style: 'Ντύσιμο', care: 'Φροντίδα' },
    starters: {
      water: 'Πίνω νερό',
      stretch: 'Πρωινές διατάσεις',
      walk: 'Βγαίνω βόλτα',
      read: 'Διαβάζω 10 σελίδες',
      pages: 'Γράφω δυο γραμμές',
      tidy: 'Συμμάζεμα 10 λεπτά',
      cook: 'Σπιτικό φαγητό',
      friend: 'Μήνυμα σε φίλους',
      move: 'Λίγη κίνηση',
      plants: 'Ποτίζω τα φυτά',
      practise: 'Εξάσκηση σε κάτι',
      phone: 'Κινητό μακριά'
    },
    currencies: {
      USD: 'Δολάριο ΗΠΑ',
      EUR: 'Ευρώ',
      GBP: 'Λίρα Αγγλίας',
      AED: 'Ντιράμ Εμιράτων',
      AMD: 'Ντραμ Αρμενίας',
      ARS: 'Πέσο Αργεντινής',
      AUD: 'Δολάριο Αυστραλίας',
      AZN: 'Μανάτ Αζερμπαϊτζάν',
      BAM: 'Μάρκο Βοσνίας',
      BRL: 'Ρεάλ Βραζιλίας',
      BYN: 'Ρούβλι Λευκορωσίας',
      CAD: 'Δολάριο Καναδά',
      CHF: 'Φράγκο Ελβετίας',
      CLP: 'Πέσο Χιλής',
      COP: 'Πέσο Κολομβίας',
      CZK: 'Κορόνα Τσεχίας',
      DKK: 'Κορόνα Δανίας',
      GEL: 'Λάρι Γεωργίας',
      HUF: 'Φιορίνι Ουγγαρίας',
      ILS: 'Σέκελ Ισραήλ',
      INR: 'Ρουπία Ινδίας',
      ISK: 'Κορόνα Ισλανδίας',
      JPY: 'Γεν Ιαπωνίας',
      KGS: 'Σομ Κιργιζίας',
      KRW: 'Γουόν Νότιας Κορέας',
      KZT: 'Τένγκε Καζακστάν',
      MDL: 'Λέου Μολδαβίας',
      MXN: 'Πέσο Μεξικού',
      NOK: 'Κορόνα Νορβηγίας',
      NZD: 'Δολάριο Νέας Ζηλανδίας',
      PEN: 'Σολ Περού',
      PLN: 'Ζλότι Πολωνίας',
      RON: 'Λέου Ρουμανίας',
      RSD: 'Δηνάριο Σερβίας',
      RUB: 'Ρούβλι Ρωσίας',
      SEK: 'Κορόνα Σουηδίας',
      SGD: 'Δολάριο Σιγκαπούρης',
      TRY: 'Λίρα Τουρκίας',
      UAH: 'Γρίβνα Ουκρανίας',
      UZS: 'Σομ Ουζμπεκιστάν',
      ZAR: 'Ραντ Νότιας Αφρικής'
    },
    scenes: {
      japan: 'Ιαπωνία',
      paris: 'Παρίσι',
      london: 'Λονδίνο',
      italy: 'Ιταλία',
      newyork: 'Νέα Υόρκη',
      africa: 'Σαφάρι',
      egypt: 'Αίγυπτος',
      greece: 'Νησιά',
      beach: 'Παραλία',
      mountains: 'Βουνό',
      balloons: 'Οπουδήποτε',
      birthday: 'Γενέθλια',
      wedding: 'Γάμος',
      party: 'Γιορτή',
      christmas: 'Χριστούγεννα',
      concert: 'Συναυλία',
      baby: 'Μωρό',
      home: 'Νέο σπίτι',
      study: 'Αποφοίτηση',
      race: 'Μέρα του αγώνα'
    },

    common: {
      close: 'Κλείσιμο',
      save: 'Αποθήκευση',
      remove: 'Αφαίρεση',
      delete: 'Διαγραφή',
      edit: 'Αλλαγή',
      day: 'Μέρα',
      lifeArea: 'Τομέας ζωής',
      lifeAreas: 'Τομείς ζωής',
      colour: 'Χρώμα',
      view: 'Προβολή',
      partOfTheDay: 'Ώρα της μέρας',
      untitled: 'Χωρίς τίτλο',
      nothingHere: 'Τίποτα εδώ ακόμα',
      optionsFor: (name) => `Επιλογές για «${name}»`,
      addEvent: 'Βάλε κάτι στο πρόγραμμα',
      addEventOn: (date) => `Βάλε κάτι στο πρόγραμμα: ${date}`,
      addBook: 'Πρόσθεσε βιβλίο',
      dayOff: 'Μια μέρα χωρίς σχέδια',
      previous: { month: 'Προηγούμενος μήνας', week: 'Προηγούμενη εβδομάδα', day: 'Προηγούμενη μέρα', entry: 'Προηγούμενη σελίδα' },
      next: { month: 'Επόμενος μήνας', week: 'Επόμενη εβδομάδα', day: 'Επόμενη μέρα', entry: 'Επόμενη σελίδα' }
    },

    menu: {
      label: 'Planner',
      widen: 'Άνοιγμα του μενού',
      narrow: 'Μάζεμα του μενού',
      quickAdd: 'Γράψε κάτι',
      more: 'Κι άλλα',
      morePlaces: 'Περισσότερες σελίδες',
    },

    quickAdd: {
      title: 'Στα πεταχτά',
      label: 'Τι έχεις στο μυαλό σου;',
      placeholder: (price) => `Κολύμπι αύριο στις 7 το πρωί, καφές ${price}, τηλέφωνο στην τράπεζα`,
      hint: 'Χώρισέ τα με κόμμα. Ό,τι έχει ώρα μπαίνει στο πρόγραμμα, ό,τι έχει ποσό στα έξοδα. Μια σημείωση αρχίζει με «σημείωση», μια συνήθεια με «συνήθεια».',
      kinds: { task: 'Να\u00a0γίνει', event: 'Πρόγραμμα', expense: 'Έξοδο', note: 'Σημείωση', habit: 'Συνήθεια' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Πρόσθεσε ${f.number(count)} πράγματα` : 'Πρόσθεσε')
    },

    timer: {
      label: (habit) => `Χρονόμετρο για «${habit}»`,
      pause: 'Παύση',
      goOn: 'Συνέχεια',
      finish: 'Τέλος',
      cancel: 'Άκυρο'
    },

    hero: {
      greetings: {
        anytime: (name) => (called(name) ? `Γεια σου, ${called(name)}` : 'Γεια σου'),
        morning: (name) => (called(name) ? `Καλημέρα, ${called(name)}` : 'Καλημέρα'),
        afternoon: (name) => (called(name) ? `Γεια σου, ${called(name)}` : 'Γεια σου'),
        evening: (name) => (called(name) ? `Καλησπέρα, ${called(name)}` : 'Καλησπέρα'),
        night: (name) => (called(name) ? `Ήσυχη νύχτα, ${called(name)}` : 'Ήσυχη νύχτα')
      },
      next: (title, time) => `Μετά: ${title}*, ${time}*`,
      now: (title, time) => `Τώρα: ${title}*, ${until(time)}*`,
      today: (title) => `Σήμερα: ${title}`,
      tomorrow: (title, time) => `Αύριο: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Αύριο: ${title}`,
      over: 'Αυτά για σήμερα',
      sunrise: 'Ανατολή',
      sunset: 'Δύση',
      byHour: 'Ο καιρός ανά ώρα',
      timeOfDay: 'Ώρα της μέρας'
    },

    habits: {
      title: 'Λίγο κάθε μέρα',
      done: (done, all) => `${done} από ${all} σήμερα`,
      filters: { all: 'Όλες', Morning: 'Πρωί', Day: 'Όποτε', Evening: 'Βράδυ' },
      add: 'Πρόσθεσε συνήθεια',
      less: 'Λιγότερο',
      more: 'Περισσότερο',
      resetToday: 'Μηδένισε το σήμερα',
      gone: (name) => `Αφαιρέθηκε: ${name}`,
      start: (name) => `Ξεκίνα το χρονόμετρο: ${name}`,
      lastSeven: (count) => f.count(count, { one: '# από τις τελευταίες επτά μέρες', other: '# από τις τελευταίες επτά μέρες' }),
      streak: (count) => `${days(count)} σερί`
    },

    habitForm: {
      newTitle: 'Πρόσθεσε συνήθεια',
      editTitle: 'Άλλαξε τη συνήθεια',
      name: 'Όνομα',
      howMuch: 'Πόσο τη μέρα',
      unit: 'Μονάδα',
      units: { '': 'φορές', min: 'λεπτά', pages: 'σελίδες', glasses: 'ποτήρια', steps: 'βήματα', hours: 'ώρες' },
      parts: { Morning: 'Πρωί', Day: 'Όποτε', Evening: 'Βράδυ' },
      flower: 'Εμφάνιση',
      colours: texts('Κοραλλί', 'Βερίκοκο', 'Μέλι', 'Λιβάδι', 'Φασκόμηλο', 'Ουρανός', 'Μύρτιλο', 'Πασχαλιά', 'Τριαντάφυλλο', 'Πηλός'),
      icon: 'Εικονίδιο',
      icons: {
        flower: 'Λουλούδι',
        sprout: 'Βλαστάρι',
        person: 'Άνθρωπος',
        pen: 'Πένα',
        target: 'Στόχος',
        message: 'Μήνυμα',
        cook: 'Κατσαρόλα',
        dumbbell: 'Βαράκι',
        droplets: 'Σταγόνες',
        moon: 'Φεγγάρι',
        leaf: 'Φύλλο',
        book: 'Βιβλίο',
        laptop: 'Λάπτοπ',
        sparkles: 'Λάμψη',
        piggy: 'Κουμπαράς',
        phone: 'Κινητό',
        activity: 'Παλμός',
        notebook: 'Τετράδιο',
        languages: 'Γλώσσες',
        footprints: 'Πατημασιές',
        heart: 'Καρδιά',
        music: 'Μουσική',
        home: 'Σπίτι'
      },
      plant: 'Πρόσθεσε'
    },

    water: {
      title: 'Πίνω νερό',
      label: (glasses, goal) => `${glasses} από ${counted(goal, 'ποτήρι', 'ποτήρια')}`,
      today: (glasses, goal) => `*${glasses}* από ${counted(goal, 'ποτήρι', 'ποτήρια')} σήμερα`,
      less: 'Ένα λιγότερο',
      pour: 'Ακόμα ένα ποτήρι',
      changeGoal: 'Άλλαξε τα ποτήρια της μέρας',
      lower: 'Λιγότερα τη μέρα',
      raise: 'Περισσότερα τη μέρα',
      aDayLabel: 'Ποτήρια τη μέρα',
      aDay: (count) => `${word(count, 'ποτήρι', 'ποτήρια')} τη μέρα`
    },

    mood: { title: 'Πώς νιώθεις;' },

    schedule: {
      title: 'Η μέρα σου',
      noon: 'Μεσημέρι',
      more: (count) => `+${count} ακόμα`,
      seeWeek: 'Όλη η εβδομάδα',
      tapToAdd: 'Πάτησε σε μια ώρα και βάλε κάτι στο πρόγραμμα',
      drag: 'Σύρε για να αλλάξεις την ώρα',
      moved: { title: (title, time) => `${title}, τώρα ${at(time)}`, text: (time) => `Ήταν ${at(time)}` }
    },

    eventForm: {
      newTitle: 'Κάτι νέο στο πρόγραμμα',
      editTitle: 'Αλλαγή στο πρόγραμμα',
      what: 'Τι έχεις κανονίσει;',
      from: 'Από',
      until: 'Ως',
      allDay: 'Όλη μέρα',
      removed: 'Βγήκε από το πρόγραμμα'
    },

    tasks: {
      title: 'Μόνο αυτά τα τρία',
      allDone: 'Αυτό ήταν για σήμερα. Ωραία δουλειά.',
      left: (count) => `Ακόμα ${count === 1 ? 'ένα' : count}, και η μέρα είναι δική σου`,
      moveUp: 'Πιο πάνω',
      moveDown: 'Πιο κάτω',
      doLater: 'Άσ’ το για αργότερα',
      task: 'Τι να γίνει',
      add: 'Κάτι που έχει σημασία',
      later: 'Αργότερα',
      makeRoom: 'Για να χωρέσει κι αυτό, ολοκλήρωσε ή μετακίνησε ένα από τα τρία.',
      done: (task) => `Έγινε: ${task}`,
      toToday: 'Φέρ’ το στο σήμερα',
      toTodayLabel: (task) => `Για σήμερα: ${task}`,
      removeLabel: (task) => `Αφαίρεση: ${task}`,
      addLater: 'Γράψε κάτι για αργότερα'
    },

    sleep: {
      title: 'Ύπνος',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0ώ. ${minutes}\u00a0λ.` : `${hours}\u00a0ώ.`),
      ofSleep: 'ύπνου',
      notAdded: 'Τίποτα ακόμα',
      notAddedOn: (weekday) => `${weekday}, τίποτα ακόμα`,
      nights: 'Οι τελευταίες επτά νύχτες',
      night: (weekday, from, to) => `${weekday}, ${from} – ${to}`,
      bedtime: 'Ύπνος',
      wakeUp: 'Ξύπνημα',
      addThese: 'Βάλε αυτές τις ώρες ή σύρε τες για να τις αλλάξεις',
      addMore: 'Γράψε μερικές νύχτες για να δεις την εβδομάδα σου.',
      steady: (minutes) => `Κοιμάσαι σχεδόν πάντα την ίδια ώρα, με διαφορά ως ${counted(minutes, 'λεπτό', 'λεπτά')}.`,
      wanders: (minutes) => `Κοιμάσαι πότε νωρίς, πότε αργά, με διαφορά ως ${counted(minutes, 'λεπτό', 'λεπτά')}.`
    },

    books: {
      title: 'Βιβλιοθήκη',
      readThisYear: (count) => `${count}\u00a0φέτος`,
      openLibrary: 'Άνοιξε τη βιβλιοθήκη',
      alsoReading: 'Διαβάζω και',
      pageOf: (page, pages) => `Σελίδα ${page} από ${pages}`,
      of: (pages) => `από ${pages}`,
      shelves: { now: 'Τώρα διαβάζω', want: 'Θέλω να διαβάσω', done: 'Διαβασμένα' },
      shelf: 'Ράφι',
      page: 'Σελίδα',
      pages: 'Σελίδες',
      stars: 'Αστέρια',
      star: (stars) => counted(stars, 'αστέρι', 'αστέρια'),
      remove: 'Βγάλ’ το από τη βιβλιοθήκη',
      removed: 'Βγήκε από το ράφι',
      bookTitle: 'Τίτλος',
      author: 'Ποιος το έγραψε',
      cover: 'Εικόνα στο εξώφυλλο',
      pictures: { waves: 'Κύματα', sun: 'Ήλιος', hill: 'Λόφοι', dot: 'Βούλες', arch: 'Καμάρα' },
      colours: texts('Μπλε', 'Μέλι', 'Βατόμουρο', 'Πετρόλ', 'Κόκκινο', 'Πράσινο', 'Νύχτα', 'Πασχαλιά', 'Κρεμ'),
      add: 'Πρόσθεσε το βιβλίο'
    },

    breathe: {
      title: 'Πάρε μια ανάσα',
      secondsLeft: (seconds) => `${seconds}\u00a0δευτ.`,
      start: 'Πάμε',
      startLabel: 'Ξεκίνα τις ανάσες',
      stop: 'Στοπ',
      phases: { In: 'Εισπνοή', Hold: 'Κράτα', Out: 'Εκπνοή' },
      pattern: 'Ρυθμός',
      patterns: { Calm: 'Ηρεμία', Focus: 'Συγκέντρωση', Sleep: 'Ύπνος' }
    },

    balance: {
      title: 'Πού πάει η εβδομάδα σου',
      label: 'Οι τελευταίες επτά μέρες ανά τομέα ζωής',
      nothing: (area) => `${area}: τίποτα ακόμα`,
      share: (area, share) => `${area}: ${f.percent(share)} αυτή την εβδομάδα`
    },

    inARow: {
      days,
      offSavedUp: (count) => `${f.number(count)} ρεπό στην άκρη`
    },

    daysCounted: {
      title: 'Μέρες που μέτρησαν',
      label: (count) => f.count(count, { one: '# μέρα που έκανες κάτι', other: '# μέρες που έκανες κάτι' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Σημειώσεις', all: 'Όλες οι σημειώσεις', write: 'Γράψε μία' },
    boardPeek: { title: 'Κάποια μέρα, σύντομα' },

    countdown: {
      title: 'Τι περιμένεις πώς και πώς;',
      /** Days, not nights: `Κιότο, 94 νύχτες` would be the length of the trip. */
      sleeps: (count) => word(count, 'μέρα', 'μέρες'),
      today: 'Σήμερα',
      change: (title) => `Αλλαγή: ${title}`,
      add: 'Γράψε κάτι που περιμένεις πώς και πώς',
      placeholder: 'Παρίσι, ένας γάμος, μια συναυλία…',
      what: 'Τι περιμένεις πώς και πώς;',
      date: 'Ημερομηνία',
      picture: 'Εικόνα'
    },

    calendar: {
      today: 'Σήμερα',
      views: { Month: 'Μήνας', Week: 'Εβδομάδα', Day: 'Μέρα', Agenda: 'Λίστα' },
      add: 'Νέο',
      addShort: 'Νέο',
      allDay: 'Όλη μέρα',
      allDayRow: 'όλη μέρα',
      addAllDayOn: (date) => `Βάλε κάτι για όλη τη μέρα: ${date}`,
      keys: 'Με τα βελάκια το μετακινείς, με Shift αλλάζεις τη διάρκεια.',
      hours: 'Ώρες',
      clearWeek: 'Μια εβδομάδα χωρίς σχέδια',
      weekDays: 'Οι μέρες αυτής της εβδομάδας',
      withEvents: (date, events) => `${date}, ${f.number(events)} στο πρόγραμμα`,
      more: (count) => `+${count}`
    },

    goals: {
      /** The beginning of a proverb everybody can finish: bean by bean, the sack fills up. */
      title: 'Φασούλι το φασούλι',
      sub: (goals, reached) => `${f.count(goals, { one: '# στόχος', other: '# στόχοι' })}, επιτεύχθηκαν: ${f.number(reached)}`,
      views: { cards: 'Όλοι', areas: 'Ανά τομέα' },
      add: 'Στόχος',
      empty: 'Δεν υπάρχουν στόχοι ακόμα',
      plant: 'Νέος στόχος',
      noArea: 'Χωρίς τομέα',
      /** Short, or it breaks the name of the area beside it. */
      by: (date) => `ως ${date}`,
      quoted: (why) => `«${why}»`,
      addStep: 'Πρόσθεσε ένα βήμα',
      addStepTo: (goal) => `Πρόσθεσε ένα βήμα: ${goal}`,
      rest: (count) => `Ακόμα ${f.number(count)}`,
      progress: (done, all) => `*${done}* / ${all}`,
      less: (goal) => `Λιγότερο: ${goal}`,
      more: (goal) => `Περισσότερο: ${goal}`
    },

    journal: {
      title: 'Πώς ήταν σήμερα;',
      written: (count) => `${days(count)} στο χαρτί.`,
      lookingBack: 'Κοιτώντας πίσω',
      today: 'Σήμερα',
      date: (weekday, date) => `${weekday}, ${date}`,
      feels: 'Σήμερα νιώθω',
      remember: 'Να το θυμάμαι',
      prompts: texts('Κάτι που πήγε καλά, έστω μικρό', 'Ένα ευχαριστώ σε κάποιον', 'Κάτι που θέλω να αφήσω πίσω'),
      rest: 'Όλα τα άλλα',
      start: 'Ξεκίνα απ’ όπου θες',
      save: 'Αποθήκευση',
      saved: { title: 'Φυλαγμένο', text: 'Θα είναι εδώ όταν κοιτάξεις πίσω.' },
      back: 'Πίσω στο σήμερα',
      recent: 'Τελευταίες σελίδες',
      onlyMood: 'Μόνο η διάθεση',
      month: 'Η διάθεσή σου αυτόν τον μήνα',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'έγραψες',
      entries: 'Σελίδες',
      average: 'Κατά μέσο όρο',
      lovely: 'Υπέροχες μέρες'
    },

    library: {
      title: 'Σε καλή παρέα',
      sub: (read, waiting, pages) => `${read} ${read === 1 ? 'διαβασμένο' : 'διαβασμένα'}, ${waiting} ${waiting === 1 ? 'περιμένει' : 'περιμένουν'}, ${counted(pages, 'σελίδα', 'σελίδες')}.`,
      add: 'Βιβλίο',
      open: 'Τώρα διαβάζω',
      read: (count) => `Διαβασμένα: ${count}`,
      someday: (count) => `Θέλω να διαβάσω: ${count}`,
      choose: 'Διάλεξε για μένα',
      empty: 'Το ράφι περιμένει'
    },

    money: {
      title: 'Χρήματα',
      quietDays: (count) => `${counted(count, 'ήσυχη μέρα', 'ήσυχες μέρες')} αυτόν τον μήνα`,
      add: 'Έξοδο',
      ask: 'Πόσα μπορείς να ξοδέψεις αυτόν τον μήνα;',
      canSpend: (month) => `Μπορείς να ξοδέψεις ακόμα ${inMonth(month)}`,
      over: 'παραπάνω αυτόν τον μήνα',
      leftIn: (month) => `έμειναν ${inMonth(month)}`,
      overIn: (month) => `παραπάνω ${inMonth(month)}`,
      toGo: (count) => `Ακόμα ${days(count)}`,
      spentOf: (spent, budget) => `Ξόδεψες ${spent} από *${budget}*`,
      change: (amount) => `Αλλαγή: ${amount}`,
      moreThanOnHand: 'Είναι περισσότερα απ’ όσα έχεις τώρα.',
      aDay: (amount) => `${amount} τη μέρα`,
      split: 'Μοίρασέ τα σε κατηγορίες',
      forMonth: (month) => inMonth(month),
      spentIn: (month) => `Έξοδα ${inMonth(month)}`,
      byDay: (month) => `Έξοδα ανά μέρα ${inMonth(month)}`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Όρια',
      budgetOf: (category) => `Όριο τον μήνα: ${category}`,
      findPicture: 'Βρες εικονίδιο',
      newCategory: 'Νέα κατηγορία',
      noCategory: 'Χωρίς κατηγορία',
      limitsTogether: 'Όλα τα όρια',
      limit: 'Όριο τον μήνα',
      setLimit: 'Βάλε όριο',
      quiet: 'Ήσυχες μέρες',
      quietStreak: (count) => `σερί τώρα: ${count}`,
      quietKinds: { quiet: 'χωρίς έξοδα', spent: 'με έξοδα', unknown: 'άγνωστο' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Τελευταίοι 6 μήνες',
      down: (share) => `*${f.percent(share)}* λιγότερα από τον περασμένο μήνα ως τέτοια μέρα`,
      up: (share) => `*${f.percent(share)}* περισσότερα από τον περασμένο μήνα ως τέτοια μέρα`,
      search: 'Αναζήτηση σε όλα τα έξοδα',
      found: 'Βρέθηκαν',
      notFound: 'Δεν βρέθηκε τίποτα.',
      latest: 'Έξοδα',
      remove: (name) => `Διαγραφή: ${name}`,
      removed: 'Το έξοδο διαγράφηκε',
      nothing: 'Κανένα έξοδο εδώ ακόμα.',
      showAll: (count) => `Δες και τα ${count}`
    },

    accounts: {
      title: 'Τα χρήματά μου',
      onHand: 'διαθέσιμα',
      checked: (date) => `έλεγχος ${date}`,
      add: 'Πρόσθεσε λογαριασμό',
      why: 'και δες πόσα χρήματα έχεις συνολικά',
      more: (count) => `Ακόμα ${count}`,
      fewer: 'Δείξε λιγότερα',
      aside: (names) => `Στην άκρη: ${names}`,
      noRate: (names) => `Εκτός αθροίσματος, δεν υπάρχει ισοτιμία: ${names}`,
      ratesFrom: (date) => `Με ισοτιμία από ${date}`,
      kinds: { cash: 'Μετρητά', card: 'Κάρτα', savings: 'Αποταμίευση', invest: 'Επενδύσεις' },
      newTitle: 'Νέος λογαριασμός',
      name: 'Όνομα',
      kind: 'Είδος',
      currency: 'Νόμισμα',
      howMuch: 'Πόσα έχει τώρα;',
      setAside: 'Στην άκρη, όχι για έξοδα',
      fillIn: 'Γράψε το υπόλοιπο',
      correct: 'Διόρθωσε το υπόλοιπο',
      transfer: 'Μεταφορά',
      transferTitle: 'Μεταφορά χρημάτων',
      from: 'Από',
      to: 'Προς',
      leaves: 'Πόσα',
      arrives: 'Πόσα φτάνουν',
      bothAmounts: 'Δεν υπάρχει ισοτιμία για αυτά τα νομίσματα. Γράψε και τα δύο ποσά.',
      opening: 'Στην αρχή',
      unwritten: 'Δεν σημειώθηκε',
      income: 'Έσοδο',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Δική σου ισοτιμία',
      rateHint: 'Κενό πεδίο: η ισοτιμία των τραπεζών',
      removed: 'Ο λογαριασμός αφαιρέθηκε',
      closed: 'Ο λογαριασμός έκλεισε',
      reopen: 'Άνοιγμα ξανά'
    },

    expenseForm: {
      title: 'Νέο έξοδο',
      amount: 'Ποσό',
      what: 'Τι ήταν;',
      kind: 'Κατηγορία',
      save: 'Πρόσθεσέ το',
      saved: (amount) => `Σημειώθηκε: ${amount}`,
      nameless: 'Έξοδο',
      newIncome: 'Νέο έσοδο',
      source: 'Από πού;',
      addIncome: 'Πρόσθεσε έσοδο',
      inMain: (sign) => `Το ίδιο σε ${sign}`
    },

    board: {
      title: 'Κάποια μέρα, σύντομα',
      howPhone: 'Κράτα για να μετακινήσεις, πάτησε για να γράψεις.',
      how: 'Μετακίνησέ τα ώσπου να σου αρέσει. Διπλό κλικ για να γράψεις.',
      words: 'Κείμενο',
      photo: 'Φωτογραφία',
      choosePhoto: 'Διάλεξε φωτογραφία',
      refused: { title: 'Αυτή η εικόνα δεν άνοιξε', text: 'Δοκίμασε JPEG ή PNG.' },
      removed: 'Κατέβηκε από τον πίνακα',
      empty: 'Ένας άδειος τοίχος',
      pinPhoto: 'Καρφίτσωσε μια φωτογραφία',
      yourWords: 'Τα δικά σου λόγια',
      caption: 'Γράψε μια λεζάντα',
      wordsLabel: (text) => `Κείμενο: ${text}`,
      pictureLabel: (text) => `Εικόνα: ${text}`,
      turn: 'Περιστροφή',
      resize: 'Άλλαξε μέγεθος',
      write: 'Γράψε'
    },

    notes: {
      title: 'Σκόρπιες σκέψεις, μαζεμένες',
      sub: 'Όλα όσα δεν ήθελες να ξεχάσεις.',
      add: 'Σημείωση',
      search: 'Ψάξε στις σημειώσεις',
      all: 'Όλες',
      pinned: 'Καρφιτσωμένες',
      pin: (title) => `Καρφίτσωμα: ${title}`,
      notFound: 'Καμία σημείωση δεν το λέει αυτό.',
      noneHere: 'Καμία σημείωση εδώ ακόμα.',
      empty: 'Καμία σκόρπια σκέψη ακόμα',
      write: 'Γράψε μια σημείωση',
      justNow: 'μόλις τώρα',
      minutesAgo: (minutes) => `πριν από ${counted(minutes, 'λεπτό', 'λεπτά')}`,
      hoursAgo: (hours) => `πριν από ${counted(hours, 'ώρα', 'ώρες')}`,
      daysAgo: (count) => `πριν από ${days(count)}`
    },

    checkIn: {
      eyebrow: (week) => `Απολογισμός εβδομάδας, ${week}`,
      title: 'Βάλε την εβδομάδα σε τάξη',
      sub: 'Ένα ήσυχο τέταρτο, μία φορά την εβδομάδα.',
      steps: texts('Άδειασε το μυαλό σου', 'Ρίξε μια ματιά πίσω', 'Τι μεγαλώνει', 'Η επόμενη εβδομάδα', 'Μία γραμμή'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `Βήμα ${step} από ${steps}`,
      back: 'Πίσω',
      next: 'Συνέχεια',
      finish: 'Κλείσε την εβδομάδα',
      emptied: (things) => f.count(things, { one: 'Ένα πράγμα λιγότερο στο μυαλό', other: '# πράγματα λιγότερα στο μυαλό' }),
      pockets: 'Ό,τι γυρίζει ακόμα στο μυαλό σου. Ένα σε κάθε γραμμή, και μπαίνει στη λίστα σου.',
      pocketsLabel: 'Ό,τι γυρίζει ακόμα στο μυαλό σου',
      pocketsExample: 'Απάντηση στην Άννα\nΡαντεβού με οδοντίατρο\nΕκείνος ο περίεργος θόρυβος του ψυγείου',
      ofHabits: 'των συνηθειών',
      days: 'μέρες',
      tasks: (count) => word(count, 'δουλειά', 'δουλειές'),
      daysOf: (done, all) => `${done} από ${all}`,
      noHabits: 'Καμία συνήθεια ακόμα.',
      plantHabit: 'Πρόσθεσε συνήθεια',
      remember: 'Τι θέλεις να θυμάσαι;',
      rememberExample: 'Το φως της Τρίτης, η σούπα, εκείνο το τηλεφώνημα',
      focus: 'Βάλ’ τον πρώτο',
      focusOn: (goal) => `Προτεραιότητα την επόμενη εβδομάδα: ${goal}`,
      inFocus: 'Προτεραιότητα',
      noGoals: 'Δεν υπάρχουν στόχοι ακόμα.',
      steer: 'Μια σκέψη για όλη την εβδομάδα',
      steerLine: 'Μια σκέψη για όλη την εβδομάδα.',
      steerExample: 'Να σχολάσω νωρίς δύο φορές'
    },

    trophies: {
      eyebrow: 'Ενθύμια',
      title: 'Ένα ράφι με μικρές νίκες',
      sub: (won, all) => `${won} από ${all} στη συλλογή`,
      inARow: 'Σερί',
      days: (count) => word(count, 'μέρα', 'μέρες'),
      covers: 'Αν χάσεις μια μέρα, ένα ρεπό σώζει το σερί σου.',
      daysOff: (count) => (count ? `${f.number(count)} ρεπό στην άκρη` : 'Κανένα ρεπό στην άκρη'),
      earn: 'Κερδίζεις ένα για κάθε γεμάτη εβδομάδα.',
      medals: { bronze: 'Χάλκινα', silver: 'Ασημένια', gold: 'Χρυσά' },
      medalCount: (medal, won, all) => `${medal} ${won}/${all}`
    },

    area: {
      sub: (habits, goals) => [counted(habits, 'συνήθεια', 'συνήθειες'), counted(goals, 'στόχος', 'στόχοι')].join(', '),
      plant: 'Πρόσθεσε συνήθεια'
    },

    settings: {
      title: 'Ο χώρος σου, οι κανόνες σου',
      notSaved: 'Εδώ δεν αποθηκεύεται τίποτα.',
      name: 'Το όνομά σου',
      colours: 'Χρώματα',
      language: 'Γλώσσα',
      money: 'Χρήματα',
      currency: 'Νόμισμα',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Ουρανός',
      followTime: 'Ο ουρανός ακολουθεί την ώρα',
      skyText: 'Αλλιώς, στην κοιλάδα είναι πάντα φωτεινό πρωί. Το πρόγραμμά σου πάει έτσι κι αλλιώς με την πραγματική ώρα.',
      startOver: 'Από την αρχή',
      clears: 'Σβήνει τα πάντα, και στις άλλες συσκευές σου.',
      clearsDemo: 'Φέρνει πίσω το παράδειγμα και σβήνει τις αλλαγές σου.',
      reset: 'Σβήσε τα πάντα',
      sure: 'Να σβηστούν όλα;',
      reallySure: 'Σίγουρα; Αυτό δεν αναιρείται.',
      keep: 'Κράτα τα όλα',
      yes: 'Ναι, από την αρχή',
      clear: 'Σβήσ’ τα όλα',
      sampleBack: 'Το παράδειγμα γύρισε',
      fresh: 'Μια νέα αρχή',
      seeFilled: 'Δες ένα συμπληρωμένο planner'
    }
  };
};
