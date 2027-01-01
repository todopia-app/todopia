import type { PlannerTexts } from '../en/planner';
import type { FormatsIn } from '../planned';
import { texts } from '../texts';

/** The month's name as it stands in “in January”: `Intl` gives the nominative. */
const IN_MONTH: Readonly<Record<string, string>> = { январь: 'январе', февраль: 'феврале', март: 'марте', апрель: 'апреле', май: 'мае', июнь: 'июне', июль: 'июле', август: 'августе', сентябрь: 'сентябре', октябрь: 'октябре', ноябрь: 'ноябре', декабрь: 'декабре' };

export const planner = (f: FormatsIn<'ru'>): PlannerTexts => {
  const days = (count: number) => f.count(count, { one: '# день', few: '# дня', many: '# дней', other: '# дня' });
  /** After «из» every number but 1, 21, 31… takes the genitive plural: «из 2 стаканов». */
  const ofGlasses = (count: number) => f.count(count, { one: '# стакана', few: '# стаканов', many: '# стаканов', other: '# стакана' });

  return {
    areas: { body: 'Тело', mind: 'Душа', work: 'Работа', money: 'Деньги', home: 'Дом', social: 'Близкие', growth: 'Хобби' },
    places: {
      today: 'Сегодня',
      calendar: 'Календарь',
      goals: 'Цели',
      journal: 'Дневник',
      library: 'Книги',
      money: 'Деньги',
      vision: 'Доска желаний',
      notes: 'Заметки',
      reset: 'Итоги недели',
      settings: 'Настройки',
      trophies: 'Награды'
    },
    /** They answer «Как ты?» and go on after «Сегодня мне», and say nothing about who is asked: no «грустная», no «счастлив». */
    moods: texts('Ужасно', 'Грустно', 'Нормально', 'Хорошо', 'Чудесно'),
    themes: { sakura: 'Сакура', dew: 'Роса', apricot: 'Абрикос', pistachio: 'Фисташка', plum: 'Вечер' },
    categories: { home: 'Дом', food: 'Еда', fun: 'Радости', travel: 'Дорога', style: 'Одежда', care: 'Забота о себе' },
    starters: {
      water: 'Пить воду',
      stretch: 'Утренняя растяжка',
      walk: 'Прогулка',
      read: 'Десять страниц книги',
      pages: 'Написать пару строк',
      tidy: 'Десять минут уборки',
      cook: 'Готовить дома',
      friend: 'Написать близким',
      move: 'Подвигаться',
      plants: 'Полить цветы',
      practise: 'Учиться новому',
      phone: 'Спать без телефона'
    },
    currencies: {
      USD: 'Доллар США',
      EUR: 'Евро',
      GBP: 'Фунт стерлингов',
      AED: 'Дирхам ОАЭ',
      AMD: 'Армянский драм',
      ARS: 'Аргентинское песо',
      AUD: 'Австралийский доллар',
      AZN: 'Азербайджанский манат',
      BAM: 'Боснийская марка',
      BRL: 'Бразильский реал',
      BYN: 'Белорусский рубль',
      CAD: 'Канадский доллар',
      CHF: 'Швейцарский франк',
      CLP: 'Чилийское песо',
      COP: 'Колумбийское песо',
      CZK: 'Чешская крона',
      DKK: 'Датская крона',
      GEL: 'Грузинский лари',
      HUF: 'Венгерский форинт',
      ILS: 'Израильский шекель',
      INR: 'Индийская рупия',
      ISK: 'Исландская крона',
      JPY: 'Японская иена',
      KGS: 'Киргизский сом',
      KRW: 'Южнокорейская вона',
      KZT: 'Казахстанский тенге',
      MDL: 'Молдавский лей',
      MXN: 'Мексиканское песо',
      NOK: 'Норвежская крона',
      NZD: 'Новозеландский доллар',
      PEN: 'Перуанский соль',
      PLN: 'Польский злотый',
      RON: 'Румынский лей',
      RSD: 'Сербский динар',
      RUB: 'Российский рубль',
      SEK: 'Шведская крона',
      SGD: 'Сингапурский доллар',
      TRY: 'Турецкая лира',
      UAH: 'Украинская гривна',
      UZS: 'Узбекский сум',
      ZAR: 'Южноафриканский рэнд'
    },
    scenes: {
      japan: 'Япония',
      paris: 'Париж',
      london: 'Лондон',
      italy: 'Италия',
      newyork: 'Нью-Йорк',
      africa: 'Сафари',
      egypt: 'Египет',
      greece: 'Греция',
      beach: 'Пляж',
      mountains: 'Горы',
      balloons: 'Куда угодно',
      birthday: 'День рождения',
      wedding: 'Свадьба',
      party: 'Праздник',
      christmas: 'Рождество',
      concert: 'Концерт',
      baby: 'Малыш',
      home: 'Новый дом',
      study: 'Выпускной',
      race: 'Забег'
    },

    common: {
      close: 'Закрыть',
      save: 'Сохранить',
      remove: 'Убрать',
      delete: 'Удалить',
      edit: 'Изменить',
      day: 'День',
      lifeArea: 'Сфера жизни',
      lifeAreas: 'Сферы жизни',
      colour: 'Цвет',
      view: 'Вид',
      partOfTheDay: 'Время дня',
      untitled: 'Без названия',
      nothingHere: 'Здесь пока пусто',
      optionsFor: (name) => `Действия: ${name}`,
      addEvent: 'Добавить событие',
      addEventOn: (date) => `Добавить событие: ${date}`,
      addBook: 'Добавить книгу',
      dayOff: 'День без планов',
      previous: { month: 'Предыдущий месяц', week: 'Предыдущая неделя', day: 'Предыдущий день', entry: 'Предыдущая запись' },
      next: { month: 'Следующий месяц', week: 'Следующая неделя', day: 'Следующий день', entry: 'Следующая запись' }
    },

    menu: {
      label: 'Планер',
      widen: 'Развернуть меню',
      narrow: 'Свернуть меню',
      quickAdd: 'Записать',
      more: 'Ещё',
      morePlaces: 'Другие страницы',
    },

    quickAdd: {
      title: 'Записать на лету',
      label: 'Что записать?',
      placeholder: (price) => `Завтра в 7 бассейн, кофе ${price}, позвонить в банк`,
      hint: 'Пиши через запятую. Где время, там событие, где сумма, там трата. Заметку начни со слова «заметка», привычку со слова «привычка».',
      kinds: { task: 'Дело', event: 'Событие', expense: 'Трата', note: 'Заметка', habit: 'Привычка' },
      when: (day, time) => `${day}, ${time}`,
      add: (count) => (count > 1 ? `Добавить ${f.number(count)}` : 'Добавить')
    },

    timer: {
      label: (habit) => `Таймер: ${habit}`,
      pause: 'Пауза',
      goOn: 'Дальше',
      finish: 'Готово',
      cancel: 'Отмена'
    },

    hero: {
      greetings: {
        anytime: (name) => (name ? `Привет, ${name}` : 'Привет'),
        morning: (name) => (name ? `Привет, ${name}` : 'Привет'),
        afternoon: (name) => (name ? `Добрый день, ${name}` : 'Добрый день'),
        evening: (name) => (name ? `Тихого вечера, ${name}` : 'Тихого вечера'),
        night: (name) => (name ? `Тихой ночи, ${name}` : 'Тихой ночи')
      },
      next: (title, time) => `Дальше: ${title}*, ${time}*`,
      now: (title, time) => `Сейчас: ${title}*, до ${time}*`,
      today: (title) => `Сегодня: ${title}`,
      tomorrow: (title, time) => `Завтра: ${title}*, ${time}*`,
      tomorrowAllDay: (title) => `Завтра: ${title}`,
      over: 'На сегодня это всё',
      sunrise: 'Восход',
      sunset: 'Закат',
      byHour: 'Погода по часам',
      timeOfDay: 'Время суток'
    },

    habits: {
      title: 'Каждый день понемногу',
      done: (done, all) => `${done} из ${all} сегодня`,
      filters: { all: 'Все', Morning: 'Утро', Day: 'День', Evening: 'Вечер' },
      add: 'Добавить привычку',
      less: 'Меньше',
      more: 'Больше',
      resetToday: 'Сбросить за сегодня',
      gone: (name) => `Убрано: ${name}`,
      start: (name) => `Начать: ${name}`,
      lastSeven: (count) => `${days(count)} из последних семи`,
      streak: (count) => `${days(count)} подряд`
    },

    habitForm: {
      newTitle: 'Добавить привычку',
      editTitle: 'Изменить привычку',
      name: 'Название',
      howMuch: 'Сколько в день',
      unit: 'Чего',
      /** In a list beside any number: the nominative is the only form that never says «2 раз» or «1 минут». */
      units: { '': 'раз в день', min: 'минуты', pages: 'страницы', glasses: 'стаканы', steps: 'шаги', hours: 'часы' },
      parts: { Morning: 'Утром', Day: 'Днём', Evening: 'Вечером' },
      flower: 'Вид',
      colours: texts('Коралл', 'Абрикос', 'Мёд', 'Луг', 'Шалфей', 'Небо', 'Черника', 'Сирень', 'Роза', 'Глина'),
      icon: 'Значок',
      icons: {
        flower: 'Цветок',
        sprout: 'Росток',
        person: 'Человек',
        pen: 'Ручка',
        target: 'Мишень',
        message: 'Сообщение',
        cook: 'Кастрюля',
        dumbbell: 'Гантель',
        droplets: 'Капли',
        moon: 'Луна',
        leaf: 'Листок',
        book: 'Книга',
        laptop: 'Ноутбук',
        sparkles: 'Искры',
        piggy: 'Копилка',
        phone: 'Телефон',
        activity: 'Пульс',
        notebook: 'Тетрадь',
        languages: 'Языки',
        footprints: 'Следы',
        heart: 'Сердце',
        music: 'Музыка',
        home: 'Дом'
      },
      plant: 'Добавить'
    },

    water: {
      title: 'Вода',
      label: (glasses, goal) => `${glasses} из ${ofGlasses(goal)}`,
      today: (glasses, goal) => `*${glasses}* из ${ofGlasses(goal)} сегодня`,
      less: 'На один меньше',
      pour: 'Подлить',
      changeGoal: 'Изменить цель на день',
      lower: 'Уменьшить цель',
      raise: 'Увеличить цель',
      aDayLabel: 'Стаканов в день',
      aDay: (count) => f.count(count, { one: 'стакан в день', few: 'стакана в день', many: 'стаканов в день', other: 'стакана в день' })
    },

    mood: { title: 'Как ты?' },

    schedule: {
      title: 'По ходу дня',
      noon: 'Полдень',
      more: (count) => `Ещё ${count}`,
      seeWeek: 'Вся неделя',
      tapToAdd: 'Нажми на любой час и впиши, что намечается',
      drag: 'Потяни, чтобы сменить время',
      moved: { title: (title, time) => `${title}, теперь в ${time}`, text: (time) => `Было в ${time}` }
    },

    eventForm: {
      newTitle: 'Новое событие',
      editTitle: 'Изменить событие',
      what: 'Что намечается?',
      from: 'Начало',
      until: 'Конец',
      allDay: 'Весь день',
      removed: 'Убрано из календаря'
    },

    tasks: {
      title: 'Только эти три',
      allDone: 'На сегодня всё. Хороший день.',
      left: (count) => `Ещё ${count}, и можно отдыхать`,
      moveUp: 'Выше',
      moveDown: 'Ниже',
      doLater: 'Отложить',
      task: 'Дело',
      add: 'Что-то важное',
      later: 'Потом',
      makeRoom: 'Закончи или отложи одно из трёх, и место появится.',
      done: (task) => `Сделано: ${task}`,
      toToday: 'Взять на сегодня',
      toTodayLabel: (task) => `Взять на сегодня: ${task}`,
      removeLabel: (task) => `Убрать: ${task}`,
      addLater: 'Записать на потом'
    },

    sleep: {
      title: 'Сон',
      length: (hours, minutes) => (minutes ? `${hours}\u00a0ч ${minutes}\u00a0мин` : `${hours}\u00a0ч`),
      ofSleep: 'сна',
      notAdded: 'Пока не отмечено',
      notAddedOn: (weekday) => `${weekday}, пока не отмечено`,
      nights: 'Последние семь ночей',
      night: (weekday, from, to) => `${weekday}, с ${from} до ${to}`,
      bedtime: 'Когда ложусь',
      wakeUp: 'Когда встаю',
      addThese: 'Нажми, если так и было, или сдвинь',
      addMore: 'Отметь несколько ночей, и станет видно, как тебе спится.',
      steady: (minutes) => `Ложишься почти в одно время, плюс-минус ${minutes}\u00a0мин.`,
      wanders: (minutes) => `Ложишься то рано, то поздно, плюс-минус ${minutes}\u00a0мин.`
    },

    books: {
      title: 'Книжная полка',
      readThisYear: (count) => `${count}\u00a0за\u00a0год`,
      openLibrary: 'Открыть все книги',
      alsoReading: 'Ещё читаю',
      pageOf: (page, pages) => `Страница ${page} из ${pages}`,
      of: (pages) => `из ${pages}`,
      shelves: { now: 'Читаю', want: 'В очереди', done: 'Прочитано' },
      shelf: 'Полка',
      page: 'Страница',
      pages: 'Страниц',
      stars: 'Звёзды',
      star: (stars) => f.count(stars, { one: '# звезда', few: '# звезды', many: '# звёзд', other: '# звезды' }),
      remove: 'Убрать с полки',
      removed: 'Убрано с полки',
      bookTitle: 'Название',
      author: 'Автор',
      cover: 'Рисунок на обложке',
      pictures: { waves: 'Волны', sun: 'Солнце', hill: 'Холмы', dot: 'Точки', arch: 'Арка' },
      colours: texts('Синий', 'Медовый', 'Малиновый', 'Бирюзовый', 'Красный', 'Зелёный', 'Ночной', 'Сиреневый', 'Кремовый'),
      add: 'Добавить книгу'
    },

    breathe: {
      title: 'Подыши',
      secondsLeft: (seconds) => `${seconds}\u00a0с`,
      start: 'Старт',
      startLabel: 'Начать упражнение',
      stop: 'Остановить',
      phases: { In: 'Вдох', Hold: 'Пауза', Out: 'Выдох' },
      pattern: 'Ритм',
      patterns: { Calm: 'Покой', Focus: 'Фокус', Sleep: 'Сон' }
    },

    balance: {
      title: 'Из чего сложилась неделя',
      label: 'Последние семь дней по сферам жизни',
      nothing: (area) => `${area}: здесь пока пусто`,
      share: (area, share) => `${area}: ${f.percent(share)} за неделю`
    },

    inARow: {
      days,
      offSavedUp: (count) => f.count(count, { one: '# выходной в запасе', few: '# выходных в запасе', many: '# выходных в запасе', other: '# выходного в запасе' })
    },

    daysCounted: {
      title: 'День за днём',
      label: (count) => f.count(count, { one: '# день, когда что-то сделано', few: '# дня, когда что-то сделано', many: '# дней, когда что-то сделано', other: '# дня, когда что-то сделано' }),
      day: (date, share) => `${date}: ${f.percent(share)}`
    },

    notesPeek: { title: 'Заметки', all: 'Все заметки', write: 'Написать' },
    boardPeek: { title: 'Когда-нибудь, но скоро' },

    countdown: {
      title: 'Что впереди?',
      /** Days, not nights: «Киото, 94 ночи» would be how long the trip is. */
      sleeps: (count) => f.count(count, { one: 'день', few: 'дня', many: 'дней', other: 'дня' }),
      today: 'Сегодня',
      change: (title) => `Изменить: ${title}`,
      add: 'Добавь то, чего ждёшь',
      placeholder: 'Париж, свадьба, концерт…',
      what: 'Чего ты ждёшь?',
      date: 'Дата',
      picture: 'Картинка'
    },

    calendar: {
      today: 'Сегодня',
      views: { Month: 'Месяц', Week: 'Неделя', Day: 'День', Agenda: 'Список' },
      add: 'Событие',
      addShort: 'Добавить',
      allDay: 'Весь день',
      allDayRow: 'весь день',
      addAllDayOn: (date) => `Добавить событие на весь день: ${date}`,
      keys: 'Стрелки двигают событие, вместе с Shift меняют его длину.',
      hours: 'Часы',
      clearWeek: 'Неделя без планов',
      weekDays: 'Дни этой недели',
      withEvents: (date, events) => `${date}, ${f.count(events, { one: '# событие', few: '# события', many: '# событий', other: '# события' })}`,
      more: (count) => `ещё ${count}`
    },

    goals: {
      title: 'Тише едешь — дальше будешь',
      sub: (goals, reached) => `${f.count(goals, { one: '# цель', few: '# цели', many: '# целей', other: '# цели' })}, ${f.number(reached)} достигнуто`,
      views: { cards: 'Все', areas: 'По сферам' },
      add: 'Цель',
      empty: 'Целей пока нет',
      plant: 'Новая цель',
      noArea: 'Без сферы',
      /** A calendar is drawn beside it. No «к»: the month comes in the nominative, and people write dates of their own. */
      by: (date) => date,
      quoted: (why) => `«${why}»`,
      addStep: 'Добавить шаг',
      addStepTo: (goal) => `Добавить шаг к цели: ${goal}`,
      rest: (count) => `Ещё ${f.number(count)}`,
      /** Not «из»: the unit would need the genitive, «из 21 песни». */
      progress: (done, all) => `*${done}* / ${all}`,
      less: (goal) => `Меньше: ${goal}`,
      more: (goal) => `Больше: ${goal}`
    },

    journal: {
      title: 'Как прошёл день?',
      written: (count) => `${days(count)} в дневнике.`,
      lookingBack: 'Как это было',
      today: 'Сегодня',
      date: (weekday, date) => `${weekday}, ${date}`,
      feels: 'Сегодня мне',
      remember: 'Коротко о главном',
      prompts: texts('Победа, хотя бы крошечная', 'Кому хочется сказать спасибо', 'Что можно отпустить'),
      rest: 'Всё остальное',
      start: 'Начни с середины',
      save: 'Сохранить',
      saved: { title: 'Теперь не потеряется', text: 'Захочешь вспомнить — всё будет здесь.' },
      back: 'К сегодняшней записи',
      recent: 'Недавние записи',
      onlyMood: 'Только настроение',
      month: 'Настроение за месяц',
      dayLabel: (date, mood) => `${date}: ${mood}`,
      writtenDown: 'есть запись',
      entries: 'Записи',
      average: 'В среднем',
      lovely: 'Чудесные дни'
    },

    library: {
      title: 'Любимая полка',
      sub: (read, waiting, pages) => `${read} прочитано, ${waiting} в очереди, ${f.count(pages, { one: '# страница', few: '# страницы', many: '# страниц', other: '# страницы' })} позади.`,
      add: 'Книга',
      open: 'Сейчас открыто',
      read: (count) => `Прочитано ${count}`,
      someday: (count) => `В очереди ${count}`,
      choose: 'Выбери за меня',
      empty: 'Полка ждёт'
    },

    money: {
      title: 'Деньги',
      quietDays: (count) => f.count(count, { one: '# тихий день в этом месяце', few: '# тихих дня в этом месяце', many: '# тихих дней в этом месяце', other: '# тихого дня в этом месяце' }),
      add: 'Трата',
      ask: 'Сколько можно потратить в этом месяце?',
      canSpend: (month) => `Можно ещё потратить в ${IN_MONTH[month] ?? month}`,
      over: 'сверх плана',
      /** The month comes in the nominative. «За» takes the accusative, which looks the same for all twelve; «в» would need «декабре». */
      leftIn: (month) => `не потрачено за ${month}`,
      overIn: (month) => `сверх плана за ${month}`,
      toGo: (count) => f.count(count, { one: 'Впереди # день', few: 'Впереди # дня', many: 'Впереди # дней', other: 'Впереди # дня' }),
      spentOf: (spent, budget) => `Потрачено ${spent} из *${budget}*`,
      change: (amount) => `Изменить: ${amount}`,
      /** Under what may still be spent. */
      moreThanOnHand: 'Это больше, чем сейчас под рукой.',
      aDay: (amount) => `по ${amount} в день`,
      split: 'Разложить по категориям',
      forMonth: (month) => `за ${month}`,
      spentIn: (month) => `Потрачено за ${month}`,
      byDay: (month) => `Траты по дням за ${month}`,
      onDay: (date, amount) => `${date}: ${amount}`,
      budgets: 'Бюджеты',
      budgetOf: (category) => `Бюджет на месяц: ${category}`,
      findPicture: 'Найти значок',
      newCategory: 'Новая категория',
      noCategory: 'Без категории',
      limitsTogether: 'Все лимиты',
      limit: 'Лимит на месяц',
      setLimit: 'Задать лимит',
      quiet: 'Тихие дни, без трат',
      /** Stands right behind a large number: a second one may not follow at once. */
      quietStreak: (count) => `сейчас подряд: ${count}`,
      quietKinds: { quiet: 'без трат', spent: 'были траты', unknown: 'неизвестно' },
      quietDay: (day, kind) => `${day}: ${kind}`,
      lastMonths: 'Последние 6 месяцев',
      down: (share) => `На *${f.percent(share)}* меньше, чем к этому дню в прошлом месяце`,
      up: (share) => `На *${f.percent(share)}* больше, чем к этому дню в прошлом месяце`,
      search: 'Искать во всех тратах',
      found: 'Нашлось',
      notFound: 'Ничего не нашлось.',
      latest: 'Траты',
      remove: (name) => `Удалить: ${name}`,
      removed: 'Трата убрана',
      nothing: 'Трат пока нет.',
      showAll: (count) => `Показать все ${count}`
    },

    accounts: {
      title: 'Мои деньги',
      onHand: 'под рукой',
      checked: (date) => `проверено ${date}`,
      add: 'Добавить счёт',
      why: 'и видеть, сколько денег всего',
      more: (count) => `Ещё ${count}`,
      fewer: 'Свернуть',
      aside: (names) => `Отложено: ${names}`,
      noRate: (names) => `Не вошло в сумму, нет курса: ${names}`,
      ratesFrom: (date) => `По курсу на ${date}`,
      kinds: { cash: 'Наличные', card: 'Карта', savings: 'Сбережения', invest: 'Инвестиции' },
      newTitle: 'Новый счёт',
      name: 'Название',
      kind: 'Вид',
      currency: 'Валюта',
      howMuch: 'Сколько там сейчас?',
      setAside: 'Отложено, не для трат',
      /** On an account of an earlier month that nobody counted then. */
      fillIn: 'Вписать остаток',
      correct: 'Поправить остаток',
      transfer: 'Перевести',
      transferTitle: 'Перевести деньги',
      from: 'Откуда',
      to: 'Куда',
      leaves: 'Сколько',
      arrives: 'Сколько придёт',
      bothAmounts: 'Для этих валют нет курса. Впиши обе суммы.',
      opening: 'В начале',
      unwritten: 'Не записано',
      income: 'Доход',
      into: (name) => `→ ${name}`,
      outOf: (name) => `← ${name}`,
      rate: 'Свой курс',
      rateHint: 'Пустое поле: курс банков',
      removed: 'Счёт убран',
      closed: 'Счёт закрыт',
      reopen: 'Открыть снова'
    },

    expenseForm: {
      title: 'Новая трата',
      amount: 'Сумма',
      what: 'На что?',
      kind: 'Категория',
      save: 'Записать',
      saved: (amount) => `Записано: ${amount}`,
      nameless: 'Трата',
      newIncome: 'Новый доход',
      source: 'Откуда?',
      addIncome: 'Записать доход',
      inMain: (sign) => `То же в ${sign}`
    },

    board: {
      title: 'Когда-нибудь, но скоро',
      howPhone: 'Удержи, чтобы сдвинуть. Нажми, чтобы подписать.',
      how: 'Двигай, пока не понравится. Двойной клик, чтобы подписать.',
      words: 'Слова',
      photo: 'Фото',
      choosePhoto: 'Выбрать фото',
      refused: { title: 'Картинка не открылась', text: 'Попробуй JPEG или PNG.' },
      removed: 'Снято с доски',
      empty: 'Доска пока пустая',
      pinPhoto: 'Повесить фото',
      yourWords: 'Твои слова',
      caption: 'Подпиши',
      wordsLabel: (text) => `Слова: ${text}`,
      pictureLabel: (text) => `Картинка: ${text}`,
      turn: 'Повернуть',
      resize: 'Изменить размер',
      write: 'Написать'
    },

    notes: {
      title: 'Мысли россыпью',
      sub: 'Всё, что не хочется забыть.',
      add: 'Заметка',
      search: 'Искать в заметках',
      all: 'Все',
      pinned: 'Закреплённые',
      pin: (title) => `Закрепить: ${title}`,
      notFound: 'Такого в заметках нет.',
      noneHere: 'Здесь пока нет заметок.',
      empty: 'Пока ни одной заметки',
      write: 'Написать заметку',
      justNow: 'только что',
      minutesAgo: (minutes) => f.count(minutes, { one: '# минуту назад', few: '# минуты назад', many: '# минут назад', other: '# минуты назад' }),
      hoursAgo: (hours) => f.count(hours, { one: '# час назад', few: '# часа назад', many: '# часов назад', other: '# часа назад' }),
      daysAgo: (count) => `${days(count)} назад`
    },

    checkIn: {
      eyebrow: (week) => `Итоги недели, ${week}`,
      title: 'Неделя по полочкам',
      sub: 'Четверть часа без спешки, раз в неделю.',
      steps: texts('Разгрузи голову', 'Вспомни неделю', 'Что растёт', 'Новая неделя', 'Одна строчка'),
      stepName: (number, name) => `${number}. ${name}`,
      stepOf: (step, steps) => `Шаг ${step} из ${steps}`,
      back: 'Назад',
      next: 'Дальше',
      finish: 'Неделю на полку',
      emptied: (things) => f.count(things, { one: 'Голова легче на # дело', few: 'Голова легче на # дела', many: 'Голова легче на # дел', other: 'Голова легче на # дела' }),
      pockets: 'Всё, что ещё крутится в голове. Каждая строчка станет делом.',
      pocketsLabel: 'Всё, что ещё крутится в голове',
      pocketsExample: 'Ответить Ане\nЗаписаться к зубному\nСтранный звук в холодильнике',
      ofHabits: 'привычек',
      days: 'дней',
      tasks: (count) => f.count(count, { one: 'дело', few: 'дела', many: 'дел', other: 'дела' }),
      daysOf: (done, all) => `${done} из ${all}`,
      noHabits: 'Привычек пока нет.',
      plantHabit: 'Добавить привычку',
      remember: 'Что хочется запомнить?',
      rememberExample: 'Закат во вторник, тот суп, тот звонок',
      focus: 'Взять в неделю',
      focusOn: (goal) => `Взять в новую неделю: ${goal}`,
      inFocus: 'В планах на неделю',
      noGoals: 'Целей пока нет.',
      steer: 'Одна мысль на всю неделю',
      steerLine: 'Одна мысль на всю неделю.',
      steerExample: 'Два тихих вечера'
    },

    trophies: {
      eyebrow: 'Награды',
      title: 'Полка маленьких побед',
      sub: (won, all) => `Собрано ${won} из ${all}`,
      inARow: 'Подряд',
      days: (count) => f.count(count, { one: 'день', few: 'дня', many: 'дней', other: 'дня' }),
      covers: 'Пропустишь день, его закроет выходной.',
      daysOff: (count) =>
        count ? f.count(count, { one: '# выходной в запасе', few: '# выходных в запасе', many: '# выходных в запасе', other: '# выходного в запасе' }) : 'Выходных в запасе нет',
      earn: 'По одному за каждые семь дней подряд.',
      medals: { bronze: 'Бронза', silver: 'Серебро', gold: 'Золото' },
      medalCount: (medal, won, all) => `${medal} ${won}/${all}`
    },

    area: {
      sub: (habits, goals) =>
        [
          f.count(habits, { one: '# привычка', few: '# привычки', many: '# привычек', other: '# привычки' }),
          f.count(goals, { one: '# цель', few: '# цели', many: '# целей', other: '# цели' })
        ].join(', '),
      plant: 'Добавить привычку'
    },

    settings: {
      title: 'Твой дом, твои правила',
      notSaved: 'Здесь ничего не сохраняется.',
      name: 'Твоё имя',
      colours: 'Цвета',
      language: 'Язык',
      money: 'Деньги',
      currency: 'Валюта',
      currencyName: (name, sign) => `${name}, ${sign}`,
      sky: 'Небо',
      followTime: 'Небо как сейчас за окном',
      skyText: 'Если выключить, в долине всегда ясное утро. На план дня это не влияет.',
      startOver: 'Начать заново',
      clears: 'Сотрёт всё, и на других твоих устройствах тоже.',
      clearsDemo: 'Вернёт пример и сотрёт твои изменения.',
      reset: 'Сбросить всё',
      sure: 'Стереть всё?',
      reallySure: 'Точно? Вернуть будет нельзя.',
      keep: 'Оставить как есть',
      yes: 'Да, начать заново',
      clear: 'Стереть всё',
      sampleBack: 'Пример снова на месте',
      fresh: 'С чистого листа',
      seeFilled: 'Посмотреть заполненный планер'
    }
  };
};
