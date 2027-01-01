import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'bg'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Пълна долина', how: 'Всички навици в един ден, поне три' },
      daydreamer: { name: 'Глава в облаците', how: 'Закачи на таблото пет мечти' },
      'eyes-open': { name: 'Отворени очи', how: 'Запиши десет разхода' },
      'quiet-wallet': { name: 'Спокоен портфейл', how: 'Три дни поред без разходи' },
      'first-pot': { name: 'Първа саксия', how: 'Изпълни първия си навик' },
      uphill: { name: 'Нагоре по хълма', how: 'Измини половината път до някоя цел' },
      'off-the-list': { name: 'Отметнато', how: 'Свърши десет задачи' },
      'soft-heart': { name: 'Меко сърце', how: 'Благодари на някого в дневника си в седем различни дни' },
      'long-letters': { name: 'Дълго писмо', how: 'Напиши 150 думи за един ден' },
      'inky-fingers': { name: 'Мастилени пръсти', how: 'Пиши в дневника си пет дни' },
      'slow-breath': { name: 'Бавен дъх', how: 'Подишай спокойно една минута, десет пъти' },
      'last-page': { name: 'Последна страница', how: 'Дочети книга' },
      bookish: { name: 'Книжен молец', how: 'Дочети осем книги' },
      'morning-person': { name: 'Ранно пиле', how: 'Изпълни сутрешен навик преди девет' },
      'eight-glasses': { name: 'Осем чаши', how: 'Изпий осем чаши вода за един ден' },
      'three-weeks': { name: 'Три седмици', how: '21 дни поред' },
      'a-hundred': { name: 'Стотачка', how: '100 дни поред' },
      'full-shelf': { name: 'Пълна лавица', how: 'Дочети 24 книги' },
      harvest: { name: 'На финала', how: 'Постигни цел' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'страница', other: 'страници' }),
      glasses: (count) => f.count(count, { one: 'чаша', other: 'чаши' }),
      steps: (count) => f.count(count, { one: 'крачка', other: 'крачки' }),
      hours: (count) => f.count(count, { one: 'час', other: 'часа' }),
      times: (count) => f.count(count, { one: 'път', other: 'пъти' }),
      songs: (count) => f.count(count, { one: 'песен', other: 'песни' })
    },

    progress: {
      done: 'Готово',
      open: 'Напъпва',
      minutes: (minutes) => `${minutes}\u00a0мин`,
      hours: (hours, minutes) => `${hours}\u00a0ч${minutes ? ` ${minutes}\u00a0мин` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Върни',
      removed: 'Премахнато',
      keepsake: { title: (name) => `Нов спомен: ${name}`, text: 'Вече е на лавицата ти.' },
      keepsakes: { title: (count) => f.count(count, { one: '# нов спомен', other: '# нови спомена' }), text: 'Вече са на лавицата ти.' },
      mood: { title: 'Записано, благодаря' },
      harvest: 'Целта е постигната',
      book: { title: 'Още една прочетена', text: (title) => `„${title}“, от кора до кора.` },
      breath: { title: 'Една тиха минута' },
      checkIn: { title: 'Седмицата е на лавицата', text: 'Ще се видим в новата.' },
      jotted: (count) => f.count(count, { one: 'Намери си мястото', other: '# неща си намериха мястото' }),
      photoStays: { title: 'Тази снимка остава само на това устройство', text: 'Онлайн вече няма място за снимки.' },
      tooLong: { title: 'Този запис е твърде дълъг', text: 'Остава само на това устройство.' }
    }
  };
};
