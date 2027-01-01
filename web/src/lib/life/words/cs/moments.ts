import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

/** In Czech `many` is only for fractions, 2,5; five and more are `other`. */
export const moments = (f: FormatsIn<'cs'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Plné údolí', how: 'Všechny návyky za jeden den, aspoň tři' },
      daydreamer: { name: 'Hlava v oblacích', how: 'Připni na nástěnku pět přání' },
      'eyes-open': { name: 'Oči na stopkách', how: 'Zapiš deset výdajů' },
      'quiet-wallet': { name: 'Klidná peněženka', how: 'Tři klidné dny v řadě' },
      'first-pot': { name: 'První kytka', how: 'Splň první návyk' },
      uphill: { name: 'Do kopce', how: 'Dojdi na půl cesty k cíli' },
      'off-the-list': { name: 'Odškrtnuto', how: 'Dokonči deset úkolů' },
      'soft-heart': { name: 'Měkké srdce', how: 'Sedm dní s poděkováním v deníku' },
      'long-letters': { name: 'Dlouhý dopis', how: 'Napiš za jeden den 150 slov' },
      'inky-fingers': { name: 'Prsty od inkoustu', how: 'Pět dní s deníkem' },
      'slow-breath': { name: 'Pomalý dech', how: 'Dej si desetkrát minutu klidného dýchání' },
      'last-page': { name: 'Poslední stránka', how: 'Dočti knihu' },
      bookish: { name: 'Knihomol', how: 'Dočti osm knih' },
      'morning-person': { name: 'Ranní ptáče', how: 'Splň ranní návyk před devátou' },
      'eight-glasses': { name: 'Osm sklenic', how: 'Vypij za den osm sklenic' },
      'three-weeks': { name: 'Tři týdny', how: '21 dní v řadě' },
      'a-hundred': { name: 'Stovka', how: '100 dní v řadě' },
      'full-shelf': { name: 'Plná polička', how: 'Dočti 24 knih' },
      harvest: { name: 'V cíli', how: 'Dojdi k cíli' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'strana', few: 'strany', many: 'strany', other: 'stran' }),
      glasses: (count) => f.count(count, { one: 'sklenice', few: 'sklenice', many: 'sklenice', other: 'sklenic' }),
      steps: (count) => f.count(count, { one: 'krok', few: 'kroky', many: 'kroku', other: 'kroků' }),
      hours: (count) => f.count(count, { one: 'hodina', few: 'hodiny', many: 'hodiny', other: 'hodin' }),
      times: () => 'krát',
      songs: (count) => f.count(count, { one: 'písnička', few: 'písničky', many: 'písničky', other: 'písniček' })
    },

    progress: {
      done: 'Hotovo',
      open: 'V poupěti',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Vrátit',
      removed: 'Smazáno',
      keepsake: { title: (name) => `Nový poklad: ${name}`, text: 'Už stojí na poličce.' },
      keepsakes: { title: (count) => f.count(count, { one: '# nový poklad', few: '# nové poklady', many: '# nového pokladu', other: '# nových pokladů' }), text: 'Už stojí na poličce.' },
      mood: { title: 'Zapsáno, díky' },
      harvest: 'Cíl splněn',
      book: { title: 'Další přečtená', text: (title) => `„${title}“, od začátku do konce.` },
      breath: { title: 'Klidnější minuta' },
      checkIn: { title: 'Týden je na poličce', text: 'Uvidíme se v dalším.' },
      jotted: (count) => f.count(count, { one: 'Už to má svoje místo', few: '# věci na svém místě', many: '# věci na svém místě', other: '# věcí na svém místě' }),
      photoStays: { title: 'Tahle fotka zůstane jen v tomhle zařízení', text: 'Na další fotky už online není místo.' },
      tooLong: { title: 'Tenhle zápis je moc dlouhý', text: 'Zůstane jen v tomhle zařízení.' }
    }
  };
};
