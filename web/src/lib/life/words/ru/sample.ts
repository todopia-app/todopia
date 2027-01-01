import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Theo is Тео, who is never declined. Ария is: Арии, Арию, Арией. */
export const sample = (): SampleTexts => ({
  name: 'Ария',
  tasks: texts('Отправить план воркшопа', 'Вернуть книги в библиотеку', 'Набросать главную страницу'),
  trip: 'Киото',

  habits: {
    water: 'Пить воду',
    stretch: 'Утренняя растяжка',
    pages: 'Утренние страницы',
    plants: 'Полить цветы',
    move: 'Тренировка',
    focus: 'Работа в тишине',
    walk: 'Прогулка',
    friend: 'Написать близким',
    cook: 'Готовить дома',
    guitar: 'Гитара',
    read: 'Чтение',
    phone: 'Спать без телефона'
  },

  events: {
    swim: 'Бассейн',
    kickOff: 'Планёрка',
    pottery: 'Керамика',
    workshop: 'Воркшоп с клиентом',
    groceries: 'Продукты',
    coffee: 'Кофе с Тео',
    shoot: 'Фотосъёмка',
    print: 'Забрать постер',
    dinner: 'Ужин у мамы',
    sprint: 'Дизайн-спринт',
    budget: 'Час на бюджет',
    studio: 'День в студии',
    jazz: 'Джазовый вечер',
    fleaMarket: 'Блошиный рынок',
    climbing: 'Скалодром',
    riverWalk: 'Долго гулять у реки',
    review: 'Итоги недели',
    birthday: 'День рождения Тео'
  },

  wins: texts('Черновик отправлен', '1 км в бассейне', 'Спокойное «нет»', 'Глава дописана'),
  thanks: texts('Тео', 'Тёплый хлеб', 'Место у окна', 'Сестра'),

  expenses: {
    rent: 'Аренда, моя часть',
    market: 'Рынок',
    electricity: 'Электричество',
    jazz: 'Джазовый вечер',
    bakery: 'Пекарня',
    tram: 'Проездной',
    groceries: 'Продукты',
    socks: 'Шерстяные носки',
    pottery: 'Керамика',
    dumplings: 'Пельменная',
    haircut: 'Стрижка',
    coat: 'Винтажное пальто',
    train: 'Поезд к маме',
    cheese: 'Сыр для Тео',
    game: 'Настолка',
    dinner: 'Ужин в кафе',
    cinema: 'Кино',
    clothes: 'Одежда'
  },

  accounts: { main: 'Основная карта', dollars: 'Долларовая карта', euros: 'Наличные, евро', lei: 'Наличные, леи', savings: 'Вклад', shares: 'Акции', salary: 'Зарплата' },

  books: {
    garden: { title: 'Таинственный сад', author: 'Фрэнсис Бёрнетт' },
    walden: { title: 'Уолден', author: 'Генри Торо' },
    middlemarch: { title: 'Анна Каренина', author: 'Лев Толстой' },
    odyssey: { title: 'Одиссея', author: 'Гомер' },
    cranford: { title: 'Отцы и дети', author: 'Иван Тургенев' },
    kokoro: { title: 'Сердце', author: 'Нацумэ Сосэки' },
    emma: { title: 'Эмма', author: 'Джейн Остин' },
    treasure: { title: 'Аэлита', author: 'Алексей Толстой' },
    meditations: { title: 'Размышления', author: 'Марк Аврелий' },
    jane: { title: 'Джейн Эйр', author: 'Шарлотта Бронте' },
    women: { title: 'Обломов', author: 'Иван Гончаров' },
    time: { title: 'Пиковая дама', author: 'Александр Пушкин' },
    frankenstein: { title: 'Мы', author: 'Евгений Замятин' },
    room: { title: 'Игрок', author: 'Фёдор Достоевский' }
  },

  board: {
    sea: 'Месяц у моря',
    peaks: 'Утро выше облаков',
    town: 'Гулять без карты',
    desk: 'Своя мастерская',
    words: 'легче, смелее, чаще гулять',
    plant: 'Что-то зелёное',
    race: 'Тихонько, но бегу',
    cabin: 'Первый снег, и нет сети',
    scrolling: 'меньше листать ленту'
  }
});
