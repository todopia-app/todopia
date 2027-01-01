import type { Formats } from '../formats';
import { texts } from '../texts';

/** The pages of the planner. A word between stars is set apart: bold, or a button (see `piecesOf`). */
export const planner = (f: Formats<'one' | 'other'>) => ({
  /* ---------- Names of things, by the id that is stored ---------- */

  /** `Craft` is work, `Play` what one does for fun: plain words are fine. */
  areas: { body: 'Body', mind: 'Mind', work: 'Craft', money: 'Money', home: 'Home', social: 'People', growth: 'Play' },
  places: {
    today: 'Home',
    calendar: 'Calendar',
    goals: 'Goals',
    journal: 'Journal',
    library: 'Books',
    money: 'Money',
    vision: 'Pinboard',
    notes: 'Notes',
    reset: 'Weekly check-in',
    settings: 'Settings',
    trophies: 'Keepsakes'
  },
  /** Awful to lovely. */
  moods: texts('Awful', 'Down', 'Fine', 'Happy', 'Lovely'),
  themes: { sakura: 'Sakura', dew: 'Dew', apricot: 'Apricot', pistachio: 'Pistachio', plum: 'Evening' },
  /** What money is spent on. */
  categories: { home: 'Home', food: 'Food', fun: 'Fun', travel: 'Getting around', style: 'Style', care: 'Care' },
  /** Habits the first steps offer. */
  starters: {
    water: 'Drink water',
    stretch: 'Morning stretch',
    walk: 'Walk outside',
    read: 'Read ten pages',
    pages: 'Write a few lines',
    tidy: 'Tidy for ten minutes',
    cook: 'Cook at home',
    friend: 'Message a friend',
    move: 'Move your body',
    plants: 'Water the plants',
    practise: 'Practise something',
    phone: 'No phone in bed'
  },
  currencies: {
    USD: 'US dollar',
    EUR: 'Euro',
    GBP: 'British pound',
    AED: 'UAE dirham',
    AMD: 'Armenian dram',
    ARS: 'Argentine peso',
    AUD: 'Australian dollar',
    AZN: 'Azerbaijani manat',
    BAM: 'Bosnian mark',
    BRL: 'Brazilian real',
    BYN: 'Belarusian ruble',
    CAD: 'Canadian dollar',
    CHF: 'Swiss franc',
    CLP: 'Chilean peso',
    COP: 'Colombian peso',
    CZK: 'Czech koruna',
    DKK: 'Danish krone',
    GEL: 'Georgian lari',
    HUF: 'Hungarian forint',
    ILS: 'Israeli shekel',
    INR: 'Indian rupee',
    ISK: 'Icelandic króna',
    JPY: 'Japanese yen',
    KGS: 'Kyrgyz som',
    KRW: 'South Korean won',
    KZT: 'Kazakh tenge',
    MDL: 'Moldovan leu',
    MXN: 'Mexican peso',
    NOK: 'Norwegian krone',
    NZD: 'New Zealand dollar',
    PEN: 'Peruvian sol',
    PLN: 'Polish zloty',
    RON: 'Romanian leu',
    RSD: 'Serbian dinar',
    RUB: 'Russian ruble',
    SEK: 'Swedish krona',
    SGD: 'Singapore dollar',
    TRY: 'Turkish lira',
    UAH: 'Ukrainian hryvnia',
    UZS: 'Uzbek som',
    ZAR: 'South African rand'
  },
  /** Pictures of a countdown. */
  scenes: {
    japan: 'Japan',
    paris: 'Paris',
    london: 'London',
    italy: 'Italy',
    newyork: 'New York',
    africa: 'Safari',
    egypt: 'Egypt',
    greece: 'Greece',
    beach: 'Beach',
    mountains: 'Mountains',
    balloons: 'Anywhere',
    birthday: 'Birthday',
    wedding: 'Wedding',
    party: 'Celebration',
    christmas: 'Christmas',
    concert: 'Concert',
    baby: 'Baby',
    home: 'New home',
    study: 'Graduation',
    race: 'Race day'
  },

  /* ---------- On many pages ---------- */

  common: {
    close: 'Close',
    save: 'Save',
    remove: 'Remove',
    delete: 'Delete',
    edit: 'Edit',
    day: 'Day',
    lifeArea: 'Life area',
    lifeAreas: 'Life areas',
    colour: 'Colour',
    view: 'View',
    partOfTheDay: 'Part of the day',
    untitled: 'Untitled',
    nothingHere: 'Nothing here yet',
    optionsFor: (name: string) => `Options for ${name}`,
    addEvent: 'Add an event',
    addEventOn: (date: string) => `Add an event on ${date}`,
    addBook: 'Add a book',
    /** Nothing is planned. Not the word for the days off that are saved up. */
    dayOff: 'A clear day',
    previous: { month: 'Previous month', week: 'Previous week', day: 'Previous day', entry: 'Previous entry' },
    next: { month: 'Next month', week: 'Next week', day: 'Next day', entry: 'Next entry' }
  },

  menu: {
    label: 'Planner',
    widen: 'Widen the menu',
    narrow: 'Narrow the menu',
    quickAdd: 'Quick add',
    more: 'More',
    morePlaces: 'More places',
  },

  quickAdd: {
    title: 'Jot it down',
    label: 'What’s on your mind?',
    /** `price` is what a coffee costs, in the planner’s own currency. The example has to work: `capture.test.ts` types it. */
    placeholder: (price: string) => `Swim tomorrow 7am, ${price} coffee, call the bank`,
    hint: 'Separate things with a comma. Times become events, prices become expenses. Start with “note” or “habit” for those.',
    kinds: { task: 'Task', event: 'Event', expense: 'Expense', note: 'Note', habit: 'Habit' },
    when: (day: string, time: string) => `${day}, ${time}`,
    /** Nothing written yet, or one thing: only `Add`. */
    add: (count: number) => (count > 1 ? `Add ${f.number(count)} things` : 'Add')
  },

  timer: {
    label: (habit: string) => `Timer for ${habit}`,
    pause: 'Pause',
    goOn: 'Go on',
    finish: 'Finish',
    cancel: 'Cancel'
  },

  /* ---------- Home ---------- */

  hero: {
    /** `name` is empty for somebody who gave none. */
    greetings: {
      /** Right at any hour, for the welcome of somebody new. */
      anytime: (name: string) => (name ? `Hello, ${name}` : 'Hello'),
      morning: (name: string) => (name ? `Hello, ${name}` : 'Hello'),
      afternoon: (name: string) => (name ? `Good afternoon, ${name}` : 'Good afternoon'),
      evening: (name: string) => (name ? `Easy evening, ${name}` : 'Easy evening'),
      night: (name: string) => (name ? `Sleep well, ${name}` : 'Sleep well')
    },
    /** One line about what comes next. A long title is cut at its end; what stands between the stars never is. */
    next: (title: string, time: string) => `Next: ${title}*, ${time}*`,
    now: (title: string, time: string) => `Now: ${title}*, until ${time}*`,
    today: (title: string) => `Today: ${title}`,
    tomorrow: (title: string, time: string) => `Tomorrow: ${title}*, ${time}*`,
    tomorrowAllDay: (title: string) => `Tomorrow: ${title}`,
    over: 'That’s everything for today',
    sunrise: 'Sunrise',
    sunset: 'Sunset',
    byHour: 'The weather by the hour',
    timeOfDay: 'Time of day'
  },

  habits: {
    title: 'Little things',
    done: (done: number, all: number) => `${done} of ${all} today`,
    /** `all`: all of them, whatever their part of the day. */
    filters: { all: 'All', Morning: 'Morning', Day: 'Day', Evening: 'Evening' },
    add: 'Add a habit',
    less: 'Less',
    more: 'More',
    resetToday: 'Reset today',
    gone: (name: string) => `${name} is gone`,
    start: (name: string) => `Start ${name}`,
    lastSeven: (days: number) => f.count(days, { one: '# day of the last seven', other: '# days of the last seven' }),
    streak: (days: number) => f.count(days, { one: '# day in a row', other: '# days in a row' })
  },

  habitForm: {
    newTitle: 'Add a habit',
    editTitle: 'Change this habit',
    name: 'Name',
    howMuch: 'How much a day',
    unit: 'Unit',
    /** Beside a field with any number. */
    units: { '': 'time a day', min: 'minutes', pages: 'pages', glasses: 'glasses', steps: 'steps', hours: 'hours' },
    parts: { Morning: 'Morning', Day: 'Any time', Evening: 'Evening' },
    flower: 'Look',
    /** In the order of the palette: red, orange, yellow, green, grey green, light blue, blue, violet, pink, brown. */
    colours: texts('Coral', 'Apricot', 'Honey', 'Meadow', 'Sage', 'Sky', 'Blueberry', 'Lilac', 'Rose', 'Clay'),
    icon: 'Icon',
    icons: {
      flower: 'Flower',
      sprout: 'Sprout',
      person: 'Person',
      pen: 'Pen',
      target: 'Target',
      message: 'Message',
      cook: 'Cooking pot',
      dumbbell: 'Dumbbell',
      droplets: 'Drops',
      moon: 'Moon',
      leaf: 'Leaf',
      book: 'Book',
      laptop: 'Laptop',
      sparkles: 'Sparkles',
      piggy: 'Piggy bank',
      phone: 'Phone',
      activity: 'Pulse',
      notebook: 'Notebook',
      languages: 'Languages',
      footprints: 'Footprints',
      heart: 'Heart',
      music: 'Music',
      home: 'House'
    },
    plant: 'Add'
  },

  water: {
    title: 'Drink water',
    label: (glasses: number, goal: number) => `${glasses} of ${goal} glasses`,
    today: (glasses: number, goal: number) => `*${glasses}* of ${f.count(goal, { one: '# glass', other: '# glasses' })} today`,
    less: 'One less',
    pour: 'Top it up',
    changeGoal: 'Change your daily goal',
    lower: 'Lower the goal',
    raise: 'Raise the goal',
    aDayLabel: 'Glasses a day',
    aDay: (_glasses: number) => 'glasses a day'
  },

  mood: { title: 'How do you feel?' },

  schedule: {
    title: 'Across the day',
    noon: 'Noon',
    more: (count: number) => `+${count} more`,
    seeWeek: 'See the week',
    tapToAdd: 'Tap any hour to add your first plan',
    drag: 'Drag to change the time',
    moved: { title: (title: string, time: string) => `${title} at ${time}`, text: (time: string) => `Was ${time}` }
  },

  eventForm: {
    newTitle: 'New event',
    editTitle: 'Edit event',
    what: 'What’s happening?',
    from: 'From',
    until: 'Until',
    allDay: 'All day',
    removed: 'Off your calendar'
  },

  tasks: {
    title: 'Just these three',
    allDone: 'That’s the day. Well done.',
    left: (count: number) => `${count} left, then you’re free`,
    moveUp: 'Move up',
    moveDown: 'Move down',
    doLater: 'Do it later',
    task: 'Task',
    add: 'Something that matters',
    later: 'Later',
    makeRoom: 'Finish or move one of the three to make room.',
    done: (task: string) => `Done: ${task}`,
    toToday: 'Move to today',
    toTodayLabel: (task: string) => `Move to today: ${task}`,
    removeLabel: (task: string) => `Remove: ${task}`,
    addLater: 'Add for later'
  },

  sleep: {
    title: 'Sleep',
    length: (hours: number, minutes: number) => (minutes ? `${hours} h ${minutes} min` : `${hours} h`),
    ofSleep: 'of sleep',
    notAdded: 'Not added yet',
    notAddedOn: (weekday: string) => `${weekday}, not added yet`,
    nights: 'The last seven nights',
    night: (weekday: string, from: string, to: string) => `${weekday}, ${from} to ${to}`,
    bedtime: 'Bedtime',
    wakeUp: 'Wake up',
    addThese: 'Add these hours, or drag to change them',
    addMore: 'Add a few nights to see your week.',
    steady: (minutes: number) => `Steady bedtime this week, give or take ${minutes} min.`,
    wanders: (minutes: number) => `Your bedtime wanders, give or take ${minutes} min.`
  },

  books: {
    title: 'Bookshelf',
    readThisYear: (count: number) => `${count} read this year`,
    openLibrary: 'Open library',
    alsoReading: 'Also reading',
    pageOf: (page: number, pages: number) => `Page ${page} of ${pages}`,
    /** Under the number of the page. */
    of: (pages: number) => `of ${pages}`,
    shelves: { now: 'Reading now', want: 'Want to read', done: 'Finished' },
    shelf: 'Shelf',
    page: 'Page',
    pages: 'Pages',
    stars: 'Stars',
    star: (stars: number) => f.count(stars, { one: '# star', other: '# stars' }),
    remove: 'Remove from library',
    removed: 'Off the shelf',
    bookTitle: 'Title',
    author: 'Author',
    cover: 'Cover picture',
    pictures: { waves: 'Waves', sun: 'Sun', hill: 'Hills', dot: 'Dots', arch: 'Arch' },
    /** In the order they are shown. */
    colours: texts('Blue', 'Honey', 'Raspberry', 'Teal', 'Red', 'Green', 'Night', 'Lilac', 'Cream'),
    add: 'Add book'
  },

  breathe: {
    title: 'Breathe',
    secondsLeft: (seconds: number) => `${seconds} s`,
    start: 'Start',
    startLabel: 'Start breathing',
    stop: 'Stop',
    phases: { In: 'In', Hold: 'Hold', Out: 'Out' },
    pattern: 'Pattern',
    patterns: { Calm: 'Calm', Focus: 'Focus', Sleep: 'Sleep' }
  },

  balance: {
    title: 'How life is spread',
    label: 'The last seven days by life area',
    nothing: (area: string) => `${area}: nothing here yet`,
    share: (area: string, share: number) => `${area}: ${f.percent(share)} this week`
  },

  inARow: {
    days: (days: number) => f.count(days, { one: '# day', other: '# days' }),
    offSavedUp: (days: number) => f.count(days, { one: '# day off saved up', other: '# days off saved up' })
  },

  daysCounted: {
    /** Days on which something was done; that they count is a pun, find one or do without. */
    title: 'Days that counted',
    label: (days: number) => f.count(days, { one: '# day with something done', other: '# days with something done' }),
    day: (date: string, share: number) => `${date}: ${f.percent(share)}`
  },

  notesPeek: { title: 'Notes', all: 'All notes', write: 'Write one' },
  boardPeek: { title: 'Someday, but soon' },

  countdown: {
    title: 'What’s next?',
    /** Behind a large number: the nights until then. Where that reads like the length of the trip, say days. */
    sleeps: (count: number) => f.count(count, { one: 'sleep', other: 'sleeps' }),
    today: 'Today!',
    change: (title: string) => `Change ${title}`,
    add: 'Add something to look forward to',
    placeholder: 'Paris, a wedding, a concert…',
    what: 'What are you looking forward to?',
    date: 'Date',
    picture: 'Picture'
  },

  /* ---------- Calendar ---------- */

  calendar: {
    today: 'Today',
    views: { Month: 'Month', Week: 'Week', Day: 'Day', Agenda: 'Agenda' },
    add: 'Event',
    addShort: 'Add',
    allDay: 'All day',
    allDayRow: 'all day',
    addAllDayOn: (date: string) => `Add an all-day event on ${date}`,
    keys: 'Arrow keys move it, with Shift they change its length.',
    hours: 'Hours',
    clearWeek: 'A clear week',
    weekDays: 'Days of this week',
    withEvents: (date: string, events: number) => `${date}, ${f.count(events, { one: '# event', other: '# events' })}`,
    more: (count: number) => `${count} more`
  },

  /* ---------- Goals ---------- */

  goals: {
    title: 'Slow and steady',
    sub: (goals: number, reached: number) => `${f.count(goals, { one: '# goal', other: '# goals' })}, ${f.number(reached)} reached`,
    views: { cards: 'All', areas: 'By area' },
    add: 'Goal',
    empty: 'No goals yet',
    plant: 'New goal',
    noArea: 'No area',
    /** Beside a small calendar. `date` is a month as it stands alone, `Jun 2027`, or whatever the person wrote; the date by itself is enough. */
    by: (date: string) => `by ${date}`,
    quoted: (why: string) => `“${why}”`,
    addStep: 'Add a step',
    addStepTo: (goal: string) => `Add a step to ${goal}`,
    rest: (count: number) => `${f.number(count)} more`,
    /** `38 of 100 km`, `$2,650 of $4,200`: only `all` has a unit, in the form that stands behind its number. */
    progress: (done: string, all: string) => `*${done}* of ${all}`,
    less: (goal: string) => `Less: ${goal}`,
    more: (goal: string) => `More: ${goal}`
  },

  /* ---------- Journal ---------- */

  journal: {
    title: 'How was today?',
    written: (days: number) => f.count(days, { one: '# day written down.', other: '# days written down.' }),
    lookingBack: 'Looking back',
    today: 'Today',
    date: (weekday: string, date: string) => `${weekday}, ${date}`,
    feels: 'Today feels',
    remember: 'Worth remembering',
    prompts: texts('A win, however small', 'A thank-you to someone', 'Something to let go of'),
    rest: 'Everything else',
    start: 'Start in the middle',
    save: 'Save entry',
    saved: { title: 'Kept safe', text: 'It will be here when you look back.' },
    back: 'Back to today',
    recent: 'Recent entries',
    onlyMood: 'Only a mood',
    month: 'Your month in moods',
    dayLabel: (date: string, mood: string) => `${date}: ${mood}`,
    writtenDown: 'written down',
    entries: 'Entries',
    average: 'Average',
    lovely: 'Lovely days'
  },

  /* ---------- Books ---------- */

  library: {
    title: 'The good shelf',
    sub: (read: number, waiting: number, pages: number) => `${read} read, ${waiting} waiting, ${f.number(pages)} pages so far.`,
    add: 'Book',
    open: 'Open right now',
    read: (count: number) => `Read ${count}`,
    someday: (count: number) => `Someday ${count}`,
    choose: 'Choose for me',
    empty: 'The shelf is waiting'
  },

  /* ---------- Money ---------- */

  money: {
    title: 'Money',
    quietDays: (days: number) => f.count(days, { one: '# quiet day this month', other: '# quiet days this month' }),
    add: 'Expense',
    ask: 'What can you spend this month?',
    /** Above a large amount. `month` is its name as it stands alone, `декабрь`: a language that bends it has its own table. */
    canSpend: (month: string) => `You can still spend in ${month}`,
    /** Behind a large amount. */
    over: 'over this month',
    leftIn: (month: string) => `left in ${month}`,
    overIn: (month: string) => `over in ${month}`,
    toGo: (days: number) => f.count(days, { one: '# day to go', other: '# days to go' }),
    spentOf: (spent: string, budget: string) => `${spent} of *${budget}* spent`,
    change: (amount: string) => `Change ${amount}`,
    /** Under what may still be spent. */
    moreThanOnHand: 'More than you have on hand.',
    aDay: (amount: string) => `${amount} a day`,
    split: 'Split into categories',
    /** Behind what came and went: `−$156 in January`. */
    forMonth: (month: string) => `in ${month}`,
    spentIn: (month: string) => `Spent in ${month}`,
    byDay: (month: string) => `Spending by day of ${month}`,
    /** `27 December: $5` */
    onDay: (date: string, amount: string) => `${date}: ${amount}`,
    budgets: 'Budgets',
    budgetOf: (category: string) => `${category} budget a month`,
    findPicture: 'Find a picture',
    newCategory: 'New category',
    noCategory: 'No category',
    /** Under the limits, before their sum. */
    limitsTogether: 'Limits in all',
    limit: 'Limit a month',
    setLimit: 'Set a limit',
    quiet: 'Quiet days',
    /** The days up to today. It stands right behind another, large number: `11` `2-day streak`. */
    quietStreak: (days: number) => `${days}-day streak`,
    quietKinds: { quiet: 'nothing spent', spent: 'spent something', unknown: 'not known' },
    quietDay: (day: number, kind: string) => `${day}: ${kind}`,
    lastMonths: 'Last 6 months',
    /** `share` is 0.12 for 12 %. */
    down: (share: number) => `Down *${f.percent(share)}* vs last month by this day`,
    up: (share: number) => `Up *${f.percent(share)}* vs last month by this day`,
    search: 'Search all spending',
    found: 'Found',
    notFound: 'Nothing found.',
    latest: 'Spending',
    remove: (name: string) => `Delete ${name}`,
    removed: 'Expense removed',
    nothing: 'Nothing spent here yet.',
    showAll: (count: number) => `Show all ${count}`
  },

  accounts: {
    title: 'My money',
    /** Behind the large sum: what can be spent at once. */
    onHand: 'on hand',
    /** When somebody last said how much there is. */
    checked: (date: string) => `checked ${date}`,
    add: 'Add an account',
    /** Goes on from `add`, which is a button: `Add an account` `and see …`. */
    why: 'and see how much money you have in all',
    more: (count: number) => `${count} more`,
    fewer: 'Show fewer',
    aside: (names: string) => `Set aside: ${names}`,
    noRate: (names: string) => `Not in the sum, there is no exchange rate: ${names}`,
    ratesFrom: (date: string) => `By the exchange rate of ${date}`,
    /** Also the name of an account nobody named. */
    kinds: { cash: 'Cash', card: 'Card', savings: 'Savings', invest: 'Investments' },
    newTitle: 'New account',
    name: 'Name',
    kind: 'Kind',
    currency: 'Currency',
    howMuch: 'How much is there now?',
    setAside: 'Set aside, not for spending',
    /** On an account of an earlier month that nobody counted then. */
    fillIn: 'Fill in',
    correct: 'Correct the balance',
    transfer: 'Transfer',
    transferTitle: 'Transfer money',
    from: 'From',
    to: 'To',
    leaves: 'How much',
    arrives: 'How much arrives',
    bothAmounts: 'There is no exchange rate for these currencies. Write both amounts.',
    /** Lines of an account's history: what was there when it was added, and what a check found missing. */
    opening: 'At the start',
    unwritten: 'Not written down',
    income: 'Income',
    /** A language that would bend the name has an arrow: `→ Наличные, леи`. */
    into: (name: string) => `To ${name}`,
    outOf: (name: string) => `From ${name}`,
    /** In place of the one of the banks. */
    rate: 'Your own rate',
    rateHint: 'Empty field: the rate of the banks',
    removed: 'Account removed',
    closed: 'Account closed',
    reopen: 'Open again'
  },

  expenseForm: {
    title: 'New expense',
    amount: 'Amount',
    what: 'What was it?',
    kind: 'Kind',
    save: 'Add expense',
    saved: (amount: string) => `${amount} written down`,
    /** An expense without a name in a category that is gone. */
    nameless: 'Expense',
    newIncome: 'New income',
    source: 'Where from?',
    addIncome: 'Add income',
    /** The second amount, where there is no exchange rate. */
    inMain: (sign: string) => `The same in ${sign}`
  },

  /* ---------- Pinboard ---------- */

  board: {
    title: 'Someday, but soon',
    howPhone: 'Hold to move, tap to write.',
    how: 'Move things around until it feels like you. Double-click to write.',
    words: 'Words',
    photo: 'Photo',
    choosePhoto: 'Choose a photo',
    refused: { title: 'That picture did not work', text: 'Try a JPEG or a PNG.' },
    removed: 'Taken down',
    empty: 'An empty wall',
    pinPhoto: 'Pin a photo',
    yourWords: 'Your words',
    caption: 'Write a caption',
    wordsLabel: (text: string) => `Words: ${text}`,
    pictureLabel: (text: string) => `Picture: ${text}`,
    turn: 'Turn',
    resize: 'Resize',
    write: 'Write'
  },

  /* ---------- Notes ---------- */

  notes: {
    title: 'Loose thoughts, kept',
    sub: 'Everything you didn’t want to forget.',
    add: 'Note',
    search: 'Search notes',
    all: 'All',
    pinned: 'Pinned',
    pin: (title: string) => `Pin ${title}`,
    notFound: 'No note says that.',
    noneHere: 'No notes here yet.',
    empty: 'No loose thoughts yet',
    write: 'Write a note',
    justNow: 'just now',
    minutesAgo: (minutes: number) => f.count(minutes, { one: '# minute ago', other: '# minutes ago' }),
    hoursAgo: (hours: number) => `${hours} h ago`,
    daysAgo: (days: number) => `${days} d ago`
  },

  /* ---------- Weekly check-in ---------- */

  checkIn: {
    eyebrow: (week: string) => `Weekly check-in, ${week}`,
    /** One picture runs through the page: tidy up, empty your pockets, put the week away. Choose one that your language has. */
    title: 'Tidy up the week',
    sub: 'A slow quarter of an hour, once a week.',
    steps: texts('Empty your pockets', 'Look around', 'What’s growing', 'Next week', 'One line'),
    stepName: (number: number, name: string) => `${number}. ${name}`,
    stepOf: (step: number, steps: number) => `Step ${step} of ${steps}`,
    back: 'Back',
    next: 'Next',
    finish: 'Put the week away',
    emptied: (things: number) => f.count(things, { one: 'One thing out of your head', other: '# things out of your head' }),
    pockets: 'Whatever is still rattling around. One per line, and it turns into tasks.',
    pocketsLabel: 'Whatever is still rattling around',
    pocketsExample: 'Reply to Ana\nBook the dentist\nThat weird noise the fridge makes',
    ofHabits: 'of habits',
    /** Under a number each. */
    days: 'days',
    tasks: (count: number) => f.count(count, { one: 'task', other: 'tasks' }),
    daysOf: (done: number, days: number) => `${done} of ${days}`,
    noHabits: 'No habits yet.',
    plantHabit: 'Add a habit',
    remember: 'What do you want to remember?',
    rememberExample: 'The light on Tuesday, the soup, that phone call',
    focus: 'Focus next week',
    focusOn: (goal: string) => `Focus next week: ${goal}`,
    inFocus: 'In focus',
    noGoals: 'No goals yet.',
    /** One thought for the whole week. */
    steer: 'Something to steer by',
    steerLine: 'Something to steer by.',
    steerExample: 'Finish early, twice'
  },

  /* ---------- Trophies ---------- */

  trophies: {
    eyebrow: 'Keepsakes',
    title: 'A shelf of small wins',
    sub: (won: number, all: number) => `${won} of ${all} collected`,
    inARow: 'In a row',
    /** Behind a large number. */
    days: (days: number) => f.count(days, { one: 'day', other: 'days' }),
    /** Without the day off the count of days would begin again. */
    covers: 'Miss a day and a day off keeps your streak.',
    daysOff: (days: number) => (days ? f.count(days, { one: '# day off in hand', other: '# days off in hand' }) : 'No days off in hand'),
    earn: 'You earn one for every full week.',
    medals: { bronze: 'Bronze', silver: 'Silver', gold: 'Gold' },
    medalCount: (medal: string, won: number, all: number) => `${medal} ${won}/${all}`
  },

  /* ---------- One life area ---------- */

  area: {
    sub: (habits: number, goals: number) =>
      `${f.count(habits, { one: '# habit', other: '# habits' })}, ${f.count(goals, { one: '# goal', other: '# goals' })}`,
    plant: 'Add a habit'
  },

  /* ---------- Settings ---------- */

  settings: {
    title: 'Your place, your rules',
    notSaved: 'Nothing here is saved.',
    name: 'Your name',
    colours: 'Colours',
    language: 'Language',
    money: 'Money',
    currency: 'Currency',
    currencyName: (name: string, sign: string) => `${name}, ${sign}`,
    sky: 'Sky',
    followTime: 'Follow the real time of day',
    skyText: 'When this is off, the valley always opens on a bright morning. Your schedule keeps real time either way.',
    startOver: 'Start over',
    clears: 'Clears everything, on your other devices too.',
    clearsDemo: 'Brings back the sample data and clears your changes.',
    reset: 'Reset everything',
    sure: 'Clear it all?',
    reallySure: 'Really? This can’t be undone.',
    keep: 'Keep my data',
    yes: 'Yes, start over',
    clear: 'Clear it all',
    sampleBack: 'The sample is back',
    fresh: 'A fresh start',
    seeFilled: 'See a filled planner'
  }
});

export type PlannerTexts = ReturnType<typeof planner>;
