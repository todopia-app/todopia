import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

/** In Slovak `many` is only for fractions, 2,5; five and more are `other`. */
export const moments = (f: FormatsIn<'sk'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Plné údolie', how: 'Všetky návyky za jeden deň, aspoň tri' },
      daydreamer: { name: 'Hlava v oblakoch', how: 'Pripni na nástenku päť snov' },
      'eyes-open': { name: 'Oči otvorené', how: 'Zapíš desať výdavkov' },
      'quiet-wallet': { name: 'Pokojná peňaženka', how: 'Tri pokojné dni za sebou' },
      'first-pot': { name: 'Prvý kvietok', how: 'Splň prvý návyk' },
      uphill: { name: 'Do kopca', how: 'Dostaň sa do polovice cesty k cieľu' },
      'off-the-list': { name: 'Odškrtnuté', how: 'Dokonči desať úloh' },
      'soft-heart': { name: 'Mäkké srdce', how: 'Sedem dní s poďakovaním v denníku' },
      'long-letters': { name: 'Dlhý list', how: 'Napíš za deň 150 slov' },
      'inky-fingers': { name: 'Prsty od atramentu', how: 'Päť dní s denníkom' },
      'slow-breath': { name: 'Pomalý dych', how: 'Desaťkrát si dopraj minútu pokojného dýchania' },
      'last-page': { name: 'Posledná strana', how: 'Dočítaj knihu' },
      bookish: { name: 'Knihomoľ', how: 'Dočítaj osem kníh' },
      'morning-person': { name: 'Ranné vtáča', how: 'Splň ranný návyk pred deviatou' },
      'eight-glasses': { name: 'Osem pohárov', how: 'Vypi za deň osem pohárov vody' },
      'three-weeks': { name: 'Tri týždne', how: '21 dní za sebou' },
      'a-hundred': { name: 'Stovka', how: '100 dní za sebou' },
      'full-shelf': { name: 'Plná polička', how: 'Dočítaj 24 kníh' },
      harvest: { name: 'V cieli', how: 'Dosiahni cieľ' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'strana', few: 'strany', many: 'strany', other: 'strán' }),
      glasses: (count) => f.count(count, { one: 'pohár', few: 'poháre', many: 'pohára', other: 'pohárov' }),
      steps: (count) => f.count(count, { one: 'krok', few: 'kroky', many: 'kroku', other: 'krokov' }),
      hours: (count) => f.count(count, { one: 'hodina', few: 'hodiny', many: 'hodiny', other: 'hodín' }),
      times: () => 'krát',
      songs: (count) => f.count(count, { one: 'pesnička', few: 'pesničky', many: 'pesničky', other: 'pesničiek' })
    },

    progress: {
      done: 'Hotovo',
      open: 'V púčiku',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Vrátiť späť',
      removed: 'Odstránené',
      keepsake: { title: (name) => `Nový poklad: ${name}`, text: 'Už stojí na poličke.' },
      keepsakes: { title: (count) => f.count(count, { one: '# nový poklad', few: '# nové poklady', many: '# nového pokladu', other: '# nových pokladov' }), text: 'Už stoja na poličke.' },
      mood: { title: 'Zapísané, vďaka' },
      harvest: 'Cieľ splnený',
      book: { title: 'Ďalšia prečítaná', text: (title) => `„${title}“, od začiatku do konca.` },
      breath: { title: 'Pokojnejšia minúta' },
      checkIn: { title: 'Týždeň je na poličke', text: 'Vidíme sa v ďalšom.' },
      jotted: (count) => f.count(count, { one: 'Už to má svoje miesto', few: '# veci na svojom mieste', many: '# veci na svojom mieste', other: '# vecí na svojom mieste' }),
      photoStays: { title: 'Táto fotka ostane len v tomto zariadení', text: 'Na ďalšie fotky už online nie je miesto.' },
      tooLong: { title: 'Tento zápis je pridlhý', text: 'Ostane len v tomto zariadení.' }
    }
  };
};
