import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Theo is Тео, who is never declined. Арія is: Арії, Арію, Арією, and Аріє when she is called. */
export const sample = (): SampleTexts => ({
  name: 'Арія',
  tasks: texts('Надіслати план воркшопу', 'Віднести книжки в бібліотеку', 'Накидати головну сторінку'),
  trip: 'Кіото',

  habits: {
    water: 'Пити воду',
    stretch: 'Ранкова розтяжка',
    pages: 'Ранкові сторінки',
    plants: 'Полити квіти',
    move: 'Спорт',
    focus: 'Робота в тиші',
    walk: 'Вийти надвір',
    friend: 'Написати близьким',
    cook: 'Готувати вдома',
    guitar: 'Гітара',
    read: 'Читання',
    phone: 'Спати без телефона'
  },

  events: {
    swim: 'Басейн',
    kickOff: 'Старт тижня',
    pottery: 'Кераміка',
    workshop: 'Воркшоп із клієнтом',
    groceries: 'Продукти',
    coffee: 'Кава з Тео',
    shoot: 'Фотозйомка',
    print: 'Забрати постер',
    dinner: 'Вечеря в мами',
    sprint: 'Дизайн-спринт',
    budget: 'Година на бюджет',
    studio: 'День у студії',
    jazz: 'Джазовий вечір',
    fleaMarket: 'Блошиний ринок',
    climbing: 'Скеледром',
    riverWalk: 'Гуляти над річкою',
    review: 'Підсумки тижня',
    birthday: 'День народження Тео'
  },

  wins: texts('Чернетку надіслано', '1 км у басейні', 'Спокійне «ні»', 'Розділ дописано'),
  thanks: texts('Тео', 'Теплий хліб', 'Місце біля вікна', 'Сестра'),

  expenses: {
    rent: 'Оренда, моя частина',
    market: 'Базар',
    electricity: 'Світло',
    jazz: 'Джазовий вечір',
    bakery: 'Пекарня',
    tram: 'Проїзний',
    groceries: 'Продукти',
    socks: 'Шкарпетки',
    pottery: 'Кераміка',
    dumplings: 'Вареники',
    haircut: 'Стрижка',
    coat: 'Пальто',
    train: 'Потяг до мами',
    cheese: 'Сир для Тео',
    game: 'Настільна гра',
    dinner: 'Вечеря в кафе',
    cinema: 'Кіно',
    clothes: 'Одяг'
  },

  accounts: { main: 'Основна картка', dollars: 'Доларова картка', euros: 'Готівка, євро', lei: 'Готівка, леї', savings: 'Вклад', shares: 'Акції', salary: 'Зарплата' },

  books: {
    garden: { title: 'Таємничий сад', author: 'Френсіс Бернетт' },
    walden: { title: 'Волден', author: 'Генрі Торо' },
    middlemarch: { title: 'Волинь', author: 'Улас Самчук' },
    odyssey: { title: 'Одіссея', author: 'Гомер' },
    cranford: { title: 'Захар Беркут', author: 'Іван Франко' },
    kokoro: { title: 'Серце', author: 'Нацуме Сосекі' },
    emma: { title: 'Емма', author: 'Джейн Остін' },
    treasure: { title: 'Тигролови', author: 'Іван Багряний' },
    meditations: { title: 'Місто', author: 'Валер’ян Підмогильний' },
    jane: { title: 'Джейн Ейр', author: 'Шарлотта Бронте' },
    women: { title: 'Дракула', author: 'Брем Стокер' },
    time: { title: 'Машина часу', author: 'Герберт Веллс' },
    frankenstein: { title: 'Франкенштейн', author: 'Мері Шеллі' },
    room: { title: 'Земля', author: 'Ольга Кобилянська' }
  },

  board: {
    sea: 'Місяць на морі',
    peaks: 'Вище за хмари',
    town: 'Без мапи',
    desk: 'Своя майстерня',
    words: 'легше й сміливіше',
    plant: 'Щось зелене',
    race: 'Потихеньку, але біжу',
    cabin: 'Перший сніг, і немає зв’язку',
    scrolling: 'менше гортати стрічку'
  }
});
