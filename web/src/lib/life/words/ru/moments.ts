import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'ru'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Вся долина', how: 'Все привычки за день, минимум три' },
      daydreamer: { name: 'В облаках', how: 'Повесь на доску пять желаний' },
      'eyes-open': { name: 'С открытыми глазами', how: 'Запиши десять трат' },
      'quiet-wallet': { name: 'Тихий кошелёк', how: 'Три тихих дня подряд' },
      'first-pot': { name: 'Первый цветок', how: 'Выполни первую привычку' },
      uphill: { name: 'В гору', how: 'Пройди полпути к цели' },
      'off-the-list': { name: 'Из списка вон', how: 'Закончи десять дел' },
      'soft-heart': { name: 'Доброе сердце', how: 'Семь дней со «спасибо» в дневнике' },
      'long-letters': { name: 'Длинное письмо', how: 'Напиши 150 слов за день' },
      'inky-fingers': { name: 'Пальцы в чернилах', how: 'Пять дней с дневником' },
      'slow-breath': { name: 'Ровное дыхание', how: 'Десять раз подыши по минуте' },
      'last-page': { name: 'Последняя страница', how: 'Дочитай книгу' },
      bookish: { name: 'Книжный червь', how: 'Дочитай восемь книг' },
      'morning-person': { name: 'Ранняя пташка', how: 'Утренняя привычка до девяти' },
      'eight-glasses': { name: 'Восемь стаканов', how: 'Выпей восемь стаканов за день' },
      'three-weeks': { name: 'Три недели', how: '21 день подряд' },
      'a-hundred': { name: 'Сотня', how: '100 дней подряд' },
      'full-shelf': { name: 'Полная полка', how: 'Дочитай 24 книги' },
      harvest: { name: 'У цели', how: 'Дойди до цели' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'страница', few: 'страницы', many: 'страниц', other: 'страницы' }),
      glasses: (count) => f.count(count, { one: 'стакан', few: 'стакана', many: 'стаканов', other: 'стакана' }),
      steps: (count) => f.count(count, { one: 'шаг', few: 'шага', many: 'шагов', other: 'шага' }),
      hours: (count) => f.count(count, { one: 'час', few: 'часа', many: 'часов', other: 'часа' }),
      times: (count) => f.count(count, { one: 'раз', few: 'раза', many: 'раз', other: 'раза' }),
      songs: (count) => f.count(count, { one: 'песня', few: 'песни', many: 'песен', other: 'песни' })
    },

    progress: {
      done: 'Сделано',
      open: 'Ещё впереди',
      minutes: (minutes) => `${minutes}\u00a0мин`,
      hours: (hours, minutes) => `${hours}\u00a0ч${minutes ? ` ${minutes}\u00a0мин` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Вернуть',
      removed: 'Убрано',
      keepsake: { title: (name) => `Новая награда: ${name}`, text: 'Она уже на твоей полке.' },
      keepsakes: { title: (count) => f.count(count, { one: '# новая награда', few: '# новые награды', many: '# новых наград', other: '# новой награды' }), text: 'Они уже на твоей полке.' },
      mood: { title: 'Записано, спасибо' },
      harvest: 'Цель достигнута',
      book: { title: 'Ещё одна прочитана', text: (title) => `«${title}», от корки до корки.` },
      breath: { title: 'Спокойная минута' },
      checkIn: { title: 'Неделя на полке', text: 'Увидимся в новой.' },
      /** `one` is also 21 and 31. */
      jotted: (count) =>
        count === 1 ? 'Уже на своём месте' : f.count(count, { one: '# запись уже на местах', few: '# записи уже на местах', many: '# записей уже на местах', other: '# записи уже на местах' }),
      photoStays: { title: 'Фото останется на этом устройстве', text: 'Онлайн для фото больше нет места.' },
      tooLong: { title: 'Слишком длинная запись', text: 'Она останется только на этом устройстве.' }
    }
  };
};
