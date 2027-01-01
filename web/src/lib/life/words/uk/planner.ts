import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/**
 * People are called in the vocative: «Привіт, Олено», «Наталю», «Маріє», «Андрію». Only endings that leave no doubt: one word in
 * Ukrainian letters that ends in -а, -я or -ій. «Олег», «Anna» and two names stay as they were written.
 */
function called(name: string): string {
  if (!/^[абвгґдеєжзиіїйклмнопрстуфхцчшщьюя’'ʼ]{3,}$/iu.test(name)) return name;
  if (/^ілля$/iu.test(name)) return name.replace(/я$/u, 'е');
  return name
    .replace(/([аеєиіїоуюя’'ʼ])я$/u, '$1є')
    .replace(/я$/u, 'ю')
    .replace(/а$/u, 'о')
    .replace(/ій$/u, 'ію');
}

/** The month's name as it stands in “in January”: `Intl` gives the nominative. */
const IN_MONTH: Readonly<Record<string, string>> = { січень: 'січні', лютий: 'лютому', березень: 'березні', квітень: 'квітні', травень: 'травні', червень: 'червні', липень: 'липні', серпень: 'серпні', вересень: 'вересні', жовтень: 'жовтні', листопад: 'листопаді', грудень: 'грудні' };

export const planner = (f: FormatsIn<'uk'>): PlannerTexts => {
  const days = (count: number) => f.count(count, { one: '# день', few: '# дні', many: '# днів', other: '# дня' });
  /** After «з» every number but 1, 21, 31… takes the genitive plural: «з 2 склянок». */
  const ofGlasses = (count: number) => f.count(count, { one: '# склянки', few: '# склянок', many: '# склянок', other: '# склянки' });
  const offSavedUp = (count: number) => f.count(count, { one: '# вихідний у запасі', few: '# вихідні в запасі', many: '# вихідних у запасі', other: '# вихідного в запасі' });

  return {
    areas: { body: 'Тіло', mind: 'Душа', work: 'Робота', money: 'Гроші', home: 'Дім', social: 'Близькі', growth: 'Хобі' },
    places: {
      today: 'Сьогодні',
      calendar: 'Календар',
      goals: 'Цілі',
      journal: 'Щоденник',
      library: 'Книжки',
      money: 'Гроші',
      vision: 'Дошка мрій',
      notes: 'Нотатки',
      reset: 'Підсумки',
      settings: 'Налаштування',
      trophies: 'Скарби'
    },
    /** They answer «Як ти?» and go on after «Сьогодні мені», and say nothing about who is asked. */
    moods: texts('Жахливо', 'Сумно', 'Нормально', 'Добре', 'Чудово'),
    themes: { sakura: 'Сакура', dew: 'Роса', apricot: 'Абрикос', pistachio: 'Фісташка', plum: 'Вечір' },
    categories: { home: 'Дім', food: 'Їжа', fun: 'Радощі', travel: 'Дорога', style: 'Одяг', care: 'Для себе' },
    starters: {
      water: 'Пити воду',
      stretch: 'Ранкова розтяжка',
      walk: 'Вийти надвір',
      read: 'Десять сторінок книги',
      pages: 'Написати кілька рядків',
      tidy: 'Прибирати 10 хвилин',
      cook: 'Готувати вдома',
      friend: 'Написати близьким',
      move: 'Порухатися',
      plants: 'Полити квіти',
      practise: 'Вчитися нового',
      phone: 'Спати без телефона'
    },
    currencies: {
      USD: 'Долар США',
      EUR: 'Євро',
      GBP: 'Фунт стерлінгів',
      AED: 'Дирхам ОАЕ',
      AMD: 'Вірменський драм',
      ARS: 'Аргентинське песо',
      AUD: 'Австралійський долар',
      AZN: 'Азербайджанський манат',
      BAM: 'Боснійська марка',
      BRL: 'Бразильський реал',
      BYN: 'Білоруський рубль',
      CAD: 'Канадський долар',
      CHF: 'Швейцарський франк',
      CLP: 'Чилійське песо',
      COP: 'Колумбійське песо',
      CZK: 'Чеська крона',
      DKK: 'Данська крона',
      GEL: 'Грузинський ларі',
      HUF: 'Угорський форинт',
      ILS: 'Ізраїльський шекель',
      INR: 'Індійська рупія',
      ISK: 'Ісландська крона',
      JPY: 'Японська єна',
      KGS: 'Киргизький сом',
      KRW: 'Південнокорейська вона',
      KZT: 'Казахстанський теньге',
      MDL: 'Молдовський лей',
      MXN: 'Мексиканське песо',
      NOK: 'Норвезька крона',
      NZD: 'Новозеландський долар',
      PEN: 'Перуанський соль',
      PLN: 'Польський злотий',
      RON: 'Румунський лей',
      RSD: 'Сербський динар',
      RUB: 'Російський рубль',
      SEK: 'Шведська крона',
      SGD: 'Сінгапурський долар',
      TRY: 'Турецька ліра',
      UAH: 'Українська гривня',
      UZS: 'Узбецький сум',
      ZAR: 'Південноафриканський ранд'
    },
    scenes: {
      japan: 'Японія',
      paris: 'Париж',
      london: 'Лондон',
      italy: 'Італія',
      newyork: 'Нью-Йорк',
      africa: 'Сафарі',
      egypt: 'Єгипет',
      greece: 'Греція',
      beach: 'Пляж',
      mountains: 'Гори',
      balloons: 'Будь-куди',
      birthday: 'День народження',
      wedding: 'Весілля',
      party: 'Свято',
      christmas: 'Різдво',
      concert: 'Концерт',
      baby: 'Малюк',
      home: 'Нова оселя',
      study: 'Випускний',
      race: 'Забіг'
    },

    common: {
      close: 'Закрити',
      save: 'Зберегти',
      remove: 'Прибрати',
      delete: 'Стерти',
      edit: 'Змінити',
      day: 'День',
      lifeArea: 'Сфера життя',
      lifeAreas: 'Сфери життя',
      colour: 'Колір',
      view: 'Вигляд',
      partOfTheDay: 'Частина дня',
      untitled: 'Без назви',
      nothingHere: 'Тут поки порожньо',
      optionsFor: (name) => `Дії: ${name}`,
      addEvent: 'Додати подію',
      addEventOn: (date) => `Додати подію: ${date}`,
      addBook: 'Додати книжку',
      dayOff: 'День без планів',
      previous: { month: 'Попередній місяць', week: 'Попередній тиждень', day: 'Попередній день', entry: 'Попередній запис' },
      next: { month: 'Наступний місяць', week: 'Наступний тиждень', day: 'Наступний день', entry: 'Наступний запис' }
    },

    menu: {
      label: 'Планер',
      widen: 'Розгорнути меню',
      narrow: 'Згорнути меню',
      quickAdd: 'Занотувати',
      more: 'Ще',
      morePlaces: 'Інші сторінки',
    },

    quickAdd: {
      title: 'Занотувати на льоту',
      label: 'Що в тебе на думці?',
      placeholder: (price) => `Завтра о 7 басейн, кава ${price}, подзвонити в банк`,
      hint: 'Пиши через кому. З часом вийде подія, із сумою — витрата. Нотатку почни словом «нотатка», звичку — словом «звичка».',
      kinds: { task: 'Справа', event: 'Подія', expense: 'Витрата', note: 'Нотатка', habit: 'Звичка' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Додати ${f.number(count)}` : 'Додати')
    },

    timer: {
      label: (habit) => `Таймер: ${habit}`,
      pause: 'Пауза',
      goOn: 'Далі',
      finish: 'Готово',
      cancel: 'Скасувати'
    },

    hero: {
      greetings: {
        anytime: (name) => (name ? `Привіт, ${called(name)}` : 'Привіт'),
        morning: (name) => (name ? `Привіт, ${called(name)}` : 'Привіт'),
        afternoon: (name) => (name ? `Добрий день, ${called(name)}` : 'Добрий день'),
        evening: (name) => (name ? `Добрий вечір, ${called(name)}` : 'Добрий вечір'),
        night: (name) => (name ? `На добраніч, ${called(name)}` : 'На добраніч')
      },
      next: (title, time) => `Далі: ${title}*, ${time}*`,
      now: (title, time) => `Зараз: ${title}*, до ${time}*`,
      today: (title) => `Сьогодні: ${title}`,
      tomorrow: (title, time) => `Завтра: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Завтра: ${title}`,
      over: 'На сьогодні це все',
      sunrise: 'Схід сонця',
      sunset: 'Захід сонця',
      byHour: 'Погода за годинами',
      timeOfDay: 'Час доби'
    },

    habits: {
      title: 'Щодня потроху',
      done: (done, all) => `${done} з ${all} сьогодні`,
      filters: { all: 'Усі', Morning: 'Ранок', Day: 'День', Evening: 'Вечір' },
      add: 'Додати звичку',
      less: 'Менше',
      more: 'Більше',
      resetToday: 'Скинути за сьогодні',
      gone: (name) => `Прибрано: ${name}`,
      start: (name) => `Почати: ${name}`,
      lastSeven: (count) => `${days(count)} з останніх семи`,
      streak: (count) => `${days(count)} поспіль`
    },

    habitForm: {
      newTitle: 'Додати звичку',
      editTitle: 'Змінити звичку',
      name: 'Назва',
      howMuch: 'Скільки на день',
      unit: 'Чого',
      /** In a list beside any number: the nominative is the only form that never says «1 хвилин». */
      units: { '': 'раз на день', min: 'хвилини', pages: 'сторінки', glasses: 'склянки', steps: 'кроки', hours: 'години' },
      parts: { Morning: 'Уранці', Day: 'Удень', Evening: 'Увечері' },
      flower: 'Вигляд',
      colours: texts('Корал', 'Абрикос', 'Мед', 'Лука', 'Шавлія', 'Небо', 'Чорниця', 'Бузок', 'Троянда', 'Глина'),
      icon: 'Значок',
      icons: {
        flower: 'Квітка',
        sprout: 'Паросток',
        person: 'Людина',
        pen: 'Ручка',
        target: 'Мішень',
        message: 'Повідомлення',
        cook: 'Каструля',
        dumbbell: 'Гантеля',
        droplets: 'Краплі',
        moon: 'Місяць',
        leaf: 'Листок',
        book: 'Книжка',
        laptop: 'Ноутбук',
        sparkles: 'Іскри',
        piggy: 'Скарбничка',
        phone: 'Телефон',
        activity: 'Пульс',
        notebook: 'Зошит',
        languages: 'Мови',
        footprints: 'Сліди',
        heart: 'Серце',
        music: 'Музика',
        home: 'Дім'
      },
      plant: 'Додати'
    },

    water: {
      title: 'Вода',
      label: (glasses, goal) => `${glasses} з ${ofGlasses(goal)}`,
      today: (glasses, goal) => `*${glasses}* з ${ofGlasses(goal)} сьогодні`,
      less: 'На одну менше',
      pour: 'Долити',
      changeGoal: 'Змінити ціль на день',
      lower: 'Зменшити ціль',
      raise: 'Збільшити ціль',
      aDayLabel: 'Склянок на день',
      aDay: (count) => f.count(count, { one: 'склянка на день', few: 'склянки на день', many: 'склянок на день', other: 'склянки на день' })
    },

    mood: { title: 'Як ти?' },

    schedule: {
      title: 'Упродовж дня',
      noon: 'Полудень',
      more: (count) => `Ще ${count}`,
      seeWeek: 'Тиждень',
      tapToAdd: 'Торкнися будь-якої години й запиши перший план',
      drag: 'Потягни, щоб змінити час',
      /** No «о»: before 11 it would have to be «об». */
      moved: { title: (title, time) => `${title}, тепер ${time}`, text: (time) => `Було ${time}` }
    },

    eventForm: {
      newTitle: 'Нова подія',
      editTitle: 'Змінити подію',
      what: 'Що планується?',
      from: 'Початок',
      until: 'Кінець',
      allDay: 'Увесь день',
      removed: 'Прибрано з календаря'
    },

    tasks: {
      title: 'Лише ці три',
      allDone: 'На сьогодні все. Гарний був день.',
      left: (count) => `Ще ${count}, і можна відпочивати`,
      moveUp: 'Вище',
      moveDown: 'Нижче',
      doLater: 'Відкласти',
      task: 'Справа',
      add: 'Щось важливе',
      later: 'Потім',
      makeRoom: 'Заверши або відклади одну з трьох, і місце з’явиться.',
      done: (task) => `Зроблено: ${task}`,
      toToday: 'Узяти на сьогодні',
      toTodayLabel: (task) => `Узяти на сьогодні: ${task}`,
      removeLabel: (task) => `Прибрати: ${task}`,
      addLater: 'Записати на потім'
    },

    sleep: {
      title: 'Сон',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0год ${minutes}\u00a0хв` : `${hours}\u00a0год`),
      ofSleep: 'сну',
      notAdded: 'Ще не записано',
      notAddedOn: (weekday) => `${weekday}, ще не записано`,
      nights: 'Останні сім ночей',
      night: (weekday, from, to) => `${weekday}, з ${from} до ${to}`,
      bedtime: 'Коли лягаю',
      wakeUp: 'Коли встаю',
      addThese: 'Натисни, якщо так і було, або посунь',
      addMore: 'Запиши кілька ночей, і буде видно, як тобі спиться.',
      steady: (minutes) => `Лягаєш майже в той самий час, плюс-мінус ${minutes}\u00a0хв.`,
      wanders: (minutes) => `Лягаєш то раніше, то пізніше, плюс-мінус ${minutes}\u00a0хв.`
    },

    books: {
      title: 'Книжкова полиця',
      readThisYear: (count) => `${count}\u00a0за\u00a0рік`,
      openLibrary: 'Відкрити всі книжки',
      alsoReading: 'Ще читаю',
      pageOf: (page, pages) => `Сторінка ${page} з ${pages}`,
      of: (pages) => `з ${pages}`,
      shelves: { now: 'Читаю', want: 'На черзі', done: 'Прочитано' },
      shelf: 'Полиця',
      page: 'Сторінка',
      pages: 'Сторінок',
      stars: 'Зірки',
      star: (stars) => f.count(stars, { one: '# зірка', few: '# зірки', many: '# зірок', other: '# зірки' }),
      remove: 'Прибрати з полиці',
      removed: 'Прибрано з полиці',
      bookTitle: 'Назва',
      author: 'Хто написав',
      cover: 'Малюнок на обкладинці',
      pictures: { waves: 'Хвилі', sun: 'Сонце', hill: 'Пагорби', dot: 'Цятки', arch: 'Арка' },
      colours: texts('Синій', 'Медовий', 'Малиновий', 'Бірюзовий', 'Червоний', 'Зелений', 'Нічний', 'Бузковий', 'Кремовий'),
      add: 'Додати книжку'
    },

    breathe: {
      title: 'Подихай',
      secondsLeft: (seconds) => `${seconds}\u00a0с`,
      start: 'Старт',
      startLabel: 'Почати дихати',
      stop: 'Зупинити',
      phases: { In: 'Вдих', Hold: 'Пауза', Out: 'Видих' },
      pattern: 'Ритм',
      patterns: { Calm: 'Спокій', Focus: 'Фокус', Sleep: 'Сон' }
    },

    balance: {
      title: 'З чого склався тиждень',
      label: 'Останні сім днів за сферами життя',
      nothing: (area) => `${area}: тут поки порожньо`,
      share: (area, share) => `${area}: ${f.percent(share)} за тиждень`
    },

    inARow: { days, offSavedUp },

    daysCounted: {
      title: 'День за днем',
      label: (count) => f.count(count, { one: '# день, коли щось зроблено', few: '# дні, коли щось зроблено', many: '# днів, коли щось зроблено', other: '# дня, коли щось зроблено' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Нотатки', all: 'Усі нотатки', write: 'Написати' },
    boardPeek: { title: 'Колись, але вже скоро' },

    countdown: {
      title: 'Що попереду?',
      /** Days, not nights: «Кіото, 94 ночі» would be how long the trip is. */
      sleeps: (count) => f.count(count, { one: 'день', few: 'дні', many: 'днів', other: 'дня' }),
      today: 'Сьогодні',
      change: (title) => `Змінити: ${title}`,
      add: 'Додай те, на що чекаєш',
      placeholder: 'Париж, весілля, концерт…',
      what: 'На що чекаєш?',
      date: 'Дата',
      picture: 'Малюнок'
    },

    calendar: {
      today: 'Сьогодні',
      views: { Month: 'Місяць', Week: 'Тиждень', Day: 'День', Agenda: 'Список' },
      add: 'Подія',
      addShort: 'Додати',
      allDay: 'Увесь день',
      allDayRow: 'увесь день',
      addAllDayOn: (date) => `Додати подію на весь день: ${date}`,
      keys: 'Стрілки рухають подію, а разом із Shift змінюють її тривалість.',
      hours: 'Години',
      clearWeek: 'Тиждень без планів',
      weekDays: 'Дні цього тижня',
      withEvents: (date, events) => `${date}, ${f.count(events, { one: '# подія', few: '# події', many: '# подій', other: '# події' })}`,
      more: (count) => `ще ${count}`
    },

    goals: {
      title: 'Поспішай поволі',
      sub: (goals, reached) => `${f.count(goals, { one: '# ціль', few: '# цілі', many: '# цілей', other: '# цілі' })}, ${f.number(reached)} досягнуто`,
      views: { cards: 'Усі', areas: 'За сферами' },
      add: 'Ціль',
      empty: 'Цілей поки немає',
      plant: 'Нова ціль',
      noArea: 'Без сфери',
      /** A calendar is drawn beside it. No «до»: the month comes in the nominative, and people write dates of their own. */
      by: (date) => date,
      quoted: (why) => `«${why}»`,
      addStep: 'Додати крок',
      addStepTo: (goal) => `Додати крок до цілі: ${goal}`,
      rest: (count) => `Ще ${f.number(count)}`,
      /** Not «з»: the unit would need the genitive, «з 21 пісні». */
      progress: (done, all) => `*${done}* / ${all}`,
      less: (goal) => `Менше: ${goal}`,
      more: (goal) => `Більше: ${goal}`
    },

    journal: {
      title: 'Як минув день?',
      written: (count) => f.count(count, { one: '# день у щоденнику.', few: '# дні в щоденнику.', many: '# днів у щоденнику.', other: '# дня в щоденнику.' }),
      lookingBack: 'Як це було',
      today: 'Сьогодні',
      date: (weekday, date) => `${weekday}, ${date}`,
      feels: 'Сьогодні мені',
      remember: 'Варто запам’ятати',
      prompts: texts('Перемога, хай навіть крихітна', 'Кому хочеться подякувати', 'Що можна відпустити'),
      rest: 'Усе інше',
      start: 'Почни з середини',
      save: 'Зберегти запис',
      saved: { title: 'Тепер не загубиться', text: 'Захочеш пригадати — усе буде тут.' },
      back: 'До сьогоднішнього запису',
      recent: 'Недавні записи',
      onlyMood: 'Лише настрій',
      month: 'Настрій за місяць',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'є запис',
      entries: 'Записи',
      average: 'У середньому',
      lovely: 'Чудові дні'
    },

    library: {
      title: 'Улюблена полиця',
      sub: (read, waiting, pages) => `${read} прочитано, ${waiting} на черзі, ${f.count(pages, { one: '# сторінка', few: '# сторінки', many: '# сторінок', other: '# сторінки' })} позаду.`,
      add: 'Книжка',
      open: 'Зараз розгорнуто',
      read: (count) => `Прочитано ${count}`,
      someday: (count) => `На черзі ${count}`,
      choose: 'Обери за мене',
      empty: 'Полиця чекає'
    },

    money: {
      title: 'Гроші',
      quietDays: (count) => f.count(count, { one: '# тихий день цього місяця', few: '# тихі дні цього місяця', many: '# тихих днів цього місяця', other: '# тихого дня цього місяця' }),
      add: 'Витрата',
      ask: 'Скільки можна витратити цього місяця?',
      canSpend: (month) => `Ще можна витратити в ${IN_MONTH[month] ?? month}`,
      over: 'понад план',
      /** The month comes in the nominative. «За» takes the accusative, which looks the same for all twelve; «у» would need «грудні». */
      leftIn: (month) => `не витрачено за ${month}`,
      overIn: (month) => `понад план за ${month}`,
      toGo: (count) => `Попереду ${days(count)}`,
      spentOf: (spent, budget) => `Витрачено ${spent} з *${budget}*`,
      change: (amount) => `Змінити: ${amount}`,
      moreThanOnHand: 'Це більше, ніж у тебе зараз є.',
      aDay: (amount) => `по ${amount} на день`,
      split: 'Розкласти за категоріями',
      forMonth: (month) => `за ${month}`,
      spentIn: (month) => `Витрачено за ${month}`,
      byDay: (month) => `Витрати за ${month}, день за днем`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Бюджети',
      budgetOf: (category) => `Бюджет на місяць: ${category}`,
      findPicture: 'Знайти значок',
      newCategory: 'Нова категорія',
      noCategory: 'Без категорії',
      limitsTogether: 'Усі ліміти',
      limit: 'Ліміт на місяць',
      setLimit: 'Задати ліміт',
      quiet: 'Тихі дні, без витрат',
      /** Stands right behind a large number: a second one may not follow at once. */
      quietStreak: (count) => `зараз поспіль: ${count}`,
      quietKinds: { quiet: 'без витрат', spent: 'були витрати', unknown: 'невідомо' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Останні 6 місяців',
      down: (share) => `На *${f.percent(share)}* менше, ніж минулого місяця на цей день`,
      up: (share) => `На *${f.percent(share)}* більше, ніж минулого місяця на цей день`,
      search: 'Шукати в усіх витратах',
      found: 'Знайдено',
      notFound: 'Нічого не знайдено.',
      latest: 'Витрати',
      remove: (name) => `Стерти: ${name}`,
      removed: 'Витрату прибрано',
      nothing: 'Витрат поки немає.',
      showAll: (count) => `Показати всі ${count}`
    },

    accounts: {
      title: 'Мої гроші',
      onHand: 'під рукою',
      checked: (date) => `перевірено ${date}`,
      add: 'Додати рахунок',
      why: 'і бачити, скільки всього грошей',
      more: (count) => `Ще ${count}`,
      fewer: 'Згорнути',
      aside: (names) => `Відкладено: ${names}`,
      noRate: (names) => `Не входить у суму, немає курсу: ${names}`,
      ratesFrom: (date) => `За курсом на ${date}`,
      kinds: { cash: 'Готівка', card: 'Картка', savings: 'Заощадження', invest: 'Інвестиції' },
      newTitle: 'Новий рахунок',
      name: 'Назва',
      kind: 'Вид',
      currency: 'Валюта',
      howMuch: 'Скільки там зараз?',
      setAside: 'Відкладено, не на витрати',
      fillIn: 'Вписати залишок',
      correct: 'Виправити залишок',
      transfer: 'Переказати',
      transferTitle: 'Переказати гроші',
      from: 'Звідки',
      to: 'Куди',
      leaves: 'Скільки',
      arrives: 'Скільки надійде',
      bothAmounts: 'Для цих валют немає курсу. Впиши обидві суми.',
      opening: 'Спочатку',
      unwritten: 'Не записано',
      income: 'Дохід',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Свій курс',
      rateHint: 'Порожнє поле: курс банків',
      removed: 'Рахунок прибрано',
      closed: 'Рахунок закрито',
      reopen: 'Відкрити знову'
    },

    expenseForm: {
      title: 'Нова витрата',
      amount: 'Сума',
      what: 'На що?',
      kind: 'Категорія',
      save: 'Записати',
      saved: (amount) => `Записано: ${amount}`,
      nameless: 'Витрата',
      newIncome: 'Новий дохід',
      source: 'Звідки?',
      addIncome: 'Записати дохід',
      inMain: (sign) => `Те саме в ${sign}`
    },

    board: {
      title: 'Колись, але вже скоро',
      howPhone: 'Утримуй, щоб посунути. Торкнися, щоб підписати.',
      how: 'Пересувай, доки не відчуєш, що це твоє. Двічі клацни, щоб підписати.',
      words: 'Слова',
      photo: 'Фото',
      choosePhoto: 'Обрати фото',
      refused: { title: 'Картинка не відкрилася', text: 'Спробуй JPEG або PNG.' },
      removed: 'Знято з дошки',
      empty: 'Дошка поки порожня',
      pinPhoto: 'Почепити фото',
      yourWords: 'Твої слова',
      caption: 'Підпиши',
      wordsLabel: (text) => `Слова: ${text}`,
      pictureLabel: (text) => `Картинка: ${text}`,
      turn: 'Нахилити',
      resize: 'Змінити розмір',
      write: 'Написати'
    },

    notes: {
      title: 'Думки врозсип',
      sub: 'Усе, що не хочеться забути.',
      add: 'Нотатка',
      search: 'Шукати в нотатках',
      all: 'Усі',
      pinned: 'Закріплені',
      pin: (title) => `Закріпити: ${title}`,
      notFound: 'Такого в нотатках немає.',
      noneHere: 'Тут поки немає нотаток.',
      empty: 'Поки жодної нотатки',
      write: 'Написати нотатку',
      justNow: 'щойно',
      minutesAgo: (minutes) => f.count(minutes, { one: '# хвилину тому', few: '# хвилини тому', many: '# хвилин тому', other: '# хвилини тому' }),
      hoursAgo: (hours) => f.count(hours, { one: '# годину тому', few: '# години тому', many: '# годин тому', other: '# години тому' }),
      daysAgo: (count) => `${days(count)} тому`
    },

    checkIn: {
      eyebrow: (week) => `Підсумки тижня, ${week}`,
      title: 'Дай тижню лад',
      sub: 'Чверть години без поспіху, раз на тиждень.',
      steps: texts('Розвантаж голову', 'Озирнися', 'Що росте', 'Новий тиждень', 'Один рядок'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `Крок ${step} з ${steps}`,
      back: 'Назад',
      next: 'Далі',
      finish: 'Відпустити тиждень',
      emptied: (things) => f.count(things, { one: 'Голові легше на # справу', few: 'Голові легше на # справи', many: 'Голові легше на # справ', other: 'Голові легше на # справи' }),
      pockets: 'Усе, що досі крутиться в голові. Кожен рядок стане справою.',
      pocketsLabel: 'Усе, що досі крутиться в голові',
      pocketsExample: 'Відповісти Ані\nЗаписатися до стоматолога\nТой дивний звук у холодильнику',
      ofHabits: 'звичок',
      days: 'днів',
      tasks: (count) => f.count(count, { one: 'справа', few: 'справи', many: 'справ', other: 'справи' }),
      daysOf: (done, all) => `${done} з ${all}`,
      noHabits: 'Звичок поки немає.',
      plantHabit: 'Додати звичку',
      remember: 'Що хочеться запам’ятати?',
      rememberExample: 'Світло у вівторок, той суп, та розмова',
      focus: 'На тиждень',
      focusOn: (goal) => `Узяти в новий тиждень: ${goal}`,
      inFocus: 'У планах на тиждень',
      noGoals: 'Цілей поки немає.',
      steer: 'Одна думка на весь тиждень',
      steerLine: 'Одна думка на весь тиждень.',
      steerExample: 'Два тихі вечори'
    },

    trophies: {
      eyebrow: 'Скарби',
      title: 'Полиця маленьких перемог',
      sub: (won, all) => `Зібрано ${won} з ${all}`,
      inARow: 'Поспіль',
      days: (count) => f.count(count, { one: 'день', few: 'дні', many: 'днів', other: 'дня' }),
      covers: 'Пропустиш день — його прикриє вихідний.',
      daysOff: (count) => (count ? offSavedUp(count) : 'Вихідних у запасі немає'),
      earn: 'По одному за кожні сім днів поспіль.',
      medals: { bronze: 'Бронза', silver: 'Срібло', gold: 'Золото' },
      medalCount: (medal, won, all) => `${medal} ${won}/${all}`
    },

    area: {
      sub: (habits, goals) =>
        [
          f.count(habits, { one: '# звичка', few: '# звички', many: '# звичок', other: '# звички' }),
          f.count(goals, { one: '# ціль', few: '# цілі', many: '# цілей', other: '# цілі' })
        ].join(', '),
      plant: 'Додати звичку'
    },

    settings: {
      title: 'Твій дім, твої правила',
      notSaved: 'Тут нічого не зберігається.',
      name: 'Твоє ім’я',
      colours: 'Кольори',
      language: 'Мова',
      money: 'Гроші',
      currency: 'Валюта',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Небо',
      followTime: 'Небо як зараз за вікном',
      skyText: 'Якщо вимкнути, у долині завжди буде ясний ранок. На план дня це не впливає.',
      startOver: 'Почати спочатку',
      clears: 'Зітре все, і на інших твоїх пристроях теж.',
      clearsDemo: 'Поверне приклад і зітре твої зміни.',
      reset: 'Скинути все',
      sure: 'Стерти все?',
      reallySure: 'Точно? Повернути вже не вийде.',
      keep: 'Лишити як є',
      yes: 'Так, почати спочатку',
      clear: 'Стерти все',
      sampleBack: 'Приклад знову на місці',
      fresh: 'З чистого аркуша',
      seeFilled: 'Переглянути заповнений планер'
    }
  };
};
