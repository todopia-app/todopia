import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Ария',
  tasks: texts('Да пратя плана за уъркшопа', 'Да върна книгите в библиотеката', 'Да скицирам новия сайт'),
  trip: 'Киото',

  habits: {
    water: 'Пия вода',
    stretch: 'Йога сутрин',
    pages: 'Пиша сутрин',
    plants: 'Поливам цветята',
    move: 'Спорт',
    focus: 'Работа в тишина',
    walk: 'Разходка навън',
    friend: 'Пиша на близки',
    cook: 'Готвя вкъщи',
    guitar: 'Свиря на китара',
    read: 'Чета',
    phone: 'Сън без телефон'
  },

  events: {
    swim: 'Плуване',
    kickOff: 'Старт на седмицата',
    pottery: 'Керамика',
    workshop: 'Уъркшоп с клиент',
    groceries: 'Пазар',
    coffee: 'Кафе с Тео',
    shoot: 'Фотосесия',
    print: 'За плаката',
    dinner: 'Вечеря при мама',
    sprint: 'Работа по дизайна',
    budget: 'Час за бюджета',
    studio: 'Ден в ателието',
    jazz: 'Джаз вечер',
    fleaMarket: 'Битпазар',
    climbing: 'Катерене',
    riverWalk: 'Разходка край реката',
    review: 'Равносметка',
    birthday: 'Рожденият ден на Тео'
  },

  wins: texts('Пратих черновата', '1 км в басейна', 'Едно любезно „не“', 'Дочетох главата'),
  thanks: texts('Тео', 'Топлият хляб', 'Мястото до прозореца', 'Сестра ми'),

  expenses: {
    rent: 'Моята част от наема',
    market: 'Пазар на открито',
    electricity: 'Ток',
    jazz: 'Джаз вечер',
    bakery: 'Пекарна',
    tram: 'Карта за трамвая',
    groceries: 'Пазар',
    socks: 'Вълнени чорапи',
    pottery: 'Керамика',
    dumplings: 'Баница и айран',
    haircut: 'Фризьор',
    coat: 'Винтидж палто',
    train: 'Влак до мама',
    cheese: 'Сирене за Тео',
    game: 'Настолна игра',
    dinner: 'Вечеря навън',
    cinema: 'Кино',
    clothes: 'Дрехи'
  },

  accounts: { main: 'Основна карта', dollars: 'Доларова карта', euros: 'В брой, евро', lei: 'В брой, леи', savings: 'Депозит', shares: 'Акции', salary: 'Заплата' },

  books: {
    garden: { title: 'Хобит', author: 'Дж. Р. Р. Толкин' },
    walden: { title: 'Уолдън', author: 'Хенри Дейвид Торо' },
    middlemarch: { title: 'Тютюн', author: 'Димитър Димов' },
    odyssey: { title: 'Одисея', author: 'Омир' },
    cranford: { title: 'Диви разкази', author: 'Николай Хайтов' },
    kokoro: { title: 'Кокоро', author: 'Нацуме Сосеки' },
    emma: { title: 'Ема', author: 'Джейн Остин' },
    treasure: { title: 'Осъдени души', author: 'Димитър Димов' },
    meditations: { title: 'Към себе си', author: 'Марк Аврелий' },
    jane: { title: 'Джейн Еър', author: 'Шарлот Бронте' },
    women: { title: 'Под игото', author: 'Иван Вазов' },
    time: { title: 'Бай Ганьо', author: 'Алеко Константинов' },
    frankenstein: { title: 'Франкенщайн', author: 'Мери Шели' },
    room: { title: 'Стая с изглед', author: 'Е. М. Форстър' }
  },

  board: {
    sea: 'Месец на море',
    peaks: 'Над облаците',
    town: 'Улички без план',
    desk: 'Стая, в която да майсторя',
    words: 'леко и смело',
    plant: 'Нещо зелено',
    race: 'И бавните километри се броят',
    cabin: 'Първи сняг, без обхват',
    scrolling: 'по-малко скролване'
  }
});
