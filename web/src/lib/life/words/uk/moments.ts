import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'uk'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Уся долина', how: 'Усі звички за день, щонайменше три' },
      daydreamer: { name: 'Голова в хмарах', how: 'Почепи на дошку п’ять мрій' },
      'eyes-open': { name: 'Пильне око', how: 'Запиши десять витрат' },
      'quiet-wallet': { name: 'Тихий гаманець', how: 'Три тихі дні поспіль' },
      'first-pot': { name: 'Перша квітка', how: 'Виконай першу звичку' },
      uphill: { name: 'Угору', how: 'Пройди пів дороги до цілі' },
      'off-the-list': { name: 'Викреслено', how: 'Заверши десять справ' },
      'soft-heart': { name: 'Добре серце', how: 'Сім днів із «дякую» в щоденнику' },
      'long-letters': { name: 'Довгий лист', how: 'Напиши 150 слів за день' },
      'inky-fingers': { name: 'Пальці в чорнилі', how: 'П’ять днів зі щоденником' },
      'slow-breath': { name: 'Рівний подих', how: 'Десять разів подихай по хвилині' },
      'last-page': { name: 'Остання сторінка', how: 'Дочитай книжку' },
      bookish: { name: 'Книжкова душа', how: 'Дочитай вісім книжок' },
      'morning-person': { name: 'Рання пташка', how: 'Ранкова звичка до дев’ятої' },
      'eight-glasses': { name: 'Вісім склянок', how: 'Випий вісім склянок за день' },
      'three-weeks': { name: 'Три тижні', how: '21 день поспіль' },
      'a-hundred': { name: 'Сотня', how: '100 днів поспіль' },
      'full-shelf': { name: 'Повна полиця', how: 'Дочитай 24 книжки' },
      harvest: { name: 'Біля цілі', how: 'Дійди до цілі' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'сторінка', few: 'сторінки', many: 'сторінок', other: 'сторінки' }),
      glasses: (count) => f.count(count, { one: 'склянка', few: 'склянки', many: 'склянок', other: 'склянки' }),
      steps: (count) => f.count(count, { one: 'крок', few: 'кроки', many: 'кроків', other: 'кроку' }),
      hours: (count) => f.count(count, { one: 'година', few: 'години', many: 'годин', other: 'години' }),
      times: (count) => f.count(count, { one: 'раз', few: 'рази', many: 'разів', other: 'раза' }),
      songs: (count) => f.count(count, { one: 'пісня', few: 'пісні', many: 'пісень', other: 'пісні' })
    },

    progress: {
      done: 'Зроблено',
      open: 'У пуп’янку',
      minutes: (minutes) => `${minutes}\u00a0хв`,
      hours: (hours, minutes) => `${hours}\u00a0год${minutes ? ` ${minutes}\u00a0хв` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Повернути',
      removed: 'Прибрано',
      keepsake: { title: (name) => `Новий скарб: ${name}`, text: 'Він уже на твоїй полиці.' },
      keepsakes: { title: (count) => f.count(count, { one: '# новий скарб', few: '# нові скарби', many: '# нових скарбів', other: '# нового скарбу' }), text: 'Вони вже на твоїй полиці.' },
      mood: { title: 'Занотовано, дякую' },
      harvest: 'Ціль досягнуто',
      book: { title: 'Ще одну прочитано', text: (title) => `«${title}», від палітурки до палітурки.` },
      breath: { title: 'Спокійна хвилина' },
      checkIn: { title: 'У тижні лад', text: 'До зустрічі в новому.' },
      /** `one` is also 21 and 31. */
      jotted: (count) =>
        count === 1 ? 'Уже на своєму місці' : f.count(count, { one: '# запис уже на місці', few: '# записи вже на місцях', many: '# записів уже на місцях', other: '# запису вже на місцях' }),
      photoStays: { title: 'Фото залишиться на цьому пристрої', text: 'Онлайн для фото більше немає місця.' },
      tooLong: { title: 'Задовгий запис', text: 'Він залишиться лише на цьому пристрої.' }
    }
  };
};
