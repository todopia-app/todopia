import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'pl'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Cała dolina', how: 'Wszystkie nawyki jednego dnia, co najmniej trzy' },
      daydreamer: { name: 'Głowa w chmurach', how: 'Przypnij do tablicy pięć marzeń' },
      'eyes-open': { name: 'Bystre oko', how: 'Zapisz dziesięć wydatków' },
      'quiet-wallet': { name: 'Spokojny portfel', how: 'Trzy spokojne dni z rzędu' },
      'first-pot': { name: 'Pierwszy kwiatek', how: 'Odhacz pierwszy nawyk' },
      uphill: { name: 'Pod górę', how: 'Dojdź do połowy celu' },
      'off-the-list': { name: 'Odhaczone', how: 'Skończ dziesięć zadań' },
      'soft-heart': { name: 'Miękkie serce', how: 'Siedem dni z podziękowaniem w dzienniku' },
      'long-letters': { name: 'Długi list', how: 'Napisz 150 słów jednego dnia' },
      'inky-fingers': { name: 'Palce w atramencie', how: 'Pięć dni z dziennikiem' },
      'slow-breath': { name: 'Spokojny oddech', how: 'Dziesięć razy pooddychaj przez minutę' },
      'last-page': { name: 'Ostatnia strona', how: 'Przeczytaj książkę do końca' },
      bookish: { name: 'Mól książkowy', how: 'Przeczytaj osiem książek' },
      'morning-person': { name: 'Ranny ptaszek', how: 'Poranny nawyk przed dziewiątą' },
      'eight-glasses': { name: 'Osiem szklanek', how: 'Wypij osiem szklanek jednego dnia' },
      'three-weeks': { name: 'Trzy tygodnie', how: '21 dni z rzędu' },
      'a-hundred': { name: 'Setka', how: '100 dni z rzędu' },
      'full-shelf': { name: 'Pełna półka', how: 'Przeczytaj 24 książki' },
      harvest: { name: 'U celu', how: 'Dojdź do celu' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'strona', few: 'strony', many: 'stron', other: 'strony' }),
      glasses: (count) => f.count(count, { one: 'szklanka', few: 'szklanki', many: 'szklanek', other: 'szklanki' }),
      steps: (count) => f.count(count, { one: 'krok', few: 'kroki', many: 'kroków', other: 'kroku' }),
      hours: (count) => f.count(count, { one: 'godzina', few: 'godziny', many: 'godzin', other: 'godziny' }),
      times: (count) => f.count(count, { one: 'raz', few: 'razy', many: 'razy', other: 'raza' }),
      songs: (count) => f.count(count, { one: 'piosenka', few: 'piosenki', many: 'piosenek', other: 'piosenki' })
    },

    progress: {
      done: 'Zrobione',
      open: 'W pąku',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Cofnij',
      removed: 'Usunięto',
      keepsake: { title: (name) => `Nowa pamiątka: ${name}`, text: 'Stoi już na twojej półce.' },
      keepsakes: { title: (count) => f.count(count, { one: '# nowa pamiątka', few: '# nowe pamiątki', many: '# nowych pamiątek', other: '# nowej pamiątki' }), text: 'Stoją już na twojej półce.' },
      mood: { title: 'Zapisane, dziękuję' },
      harvest: 'Cel osiągnięty',
      book: { title: 'Kolejna przeczytana', text: (title) => `„${title}”, od deski do deski.` },
      breath: { title: 'Spokojna minuta' },
      checkIn: { title: 'Tydzień już na półce', text: 'Do zobaczenia w nowym.' },
      jotted: (count) => f.count(count, { one: 'Już na swoim miejscu', few: '# rzeczy na swoim miejscu', many: '# rzeczy na swoim miejscu', other: '# rzeczy na swoim miejscu' }),
      photoStays: { title: 'To zdjęcie zostaje na tym urządzeniu', text: 'W chmurze nie ma już miejsca na zdjęcia.' },
      tooLong: { title: 'Ten wpis jest za długi', text: 'Zostaje tylko na tym urządzeniu.' }
    }
  };
};
