import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'hu'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Az egész völgy', how: 'Minden szokás egy napon, legalább három' },
      daydreamer: { name: 'Fej a fellegekben', how: 'Tűzz ki öt dolgot a táblára' },
      'eyes-open': { name: 'Nyitott szem', how: 'Írj fel tíz kiadást' },
      'quiet-wallet': { name: 'Csendes pénztárca', how: 'Három nap egymás után kiadás nélkül' },
      'first-pot': { name: 'Első cserép', how: 'Csináld meg az első szokásodat' },
      uphill: { name: 'Félúton felfelé', how: 'Juss el egy cél feléig' },
      'off-the-list': { name: 'Kihúzva', how: 'Végezz tíz teendővel' },
      'soft-heart': { name: 'Jó szív', how: 'Írd le hét különböző napon, miért vagy hálás' },
      'long-letters': { name: 'Hosszú levél', how: 'Írj 150 szót egy nap alatt' },
      'inky-fingers': { name: 'Tintás ujjak', how: 'Írj a naplóba öt napon' },
      'slow-breath': { name: 'Mély levegő', how: 'Lélegezz mélyeket egy percig, tízszer' },
      'last-page': { name: 'Utolsó oldal', how: 'Olvass végig egy könyvet' },
      bookish: { name: 'Könyvmoly', how: 'Olvass végig nyolc könyvet' },
      'morning-person': { name: 'Korán kelő', how: 'Egy reggeli szokás kilenc előtt' },
      'eight-glasses': { name: 'Nyolc pohár', how: 'Igyál meg nyolc pohár vizet egy nap alatt' },
      'three-weeks': { name: 'Három hét', how: '21 nap egymás után' },
      'a-hundred': { name: 'Száz', how: '100 nap egymás után' },
      'full-shelf': { name: 'Tele polc', how: 'Olvass végig 24 könyvet' },
      harvest: { name: 'Célban', how: 'Érj el egy célt' }
    },

    units: {
      pages: () => 'oldal',
      glasses: () => 'pohár',
      steps: () => 'lépés',
      hours: () => 'óra',
      times: () => 'alkalom',
      songs: () => 'dal'
    },

    progress: {
      done: 'Kész',
      open: 'Még ráér',
      minutes: (minutes) => `${minutes}\u00a0perc`,
      hours: (hours, minutes) => `${hours}\u00a0ó${minutes ? ` ${minutes}\u00a0p` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Visszavonás',
      removed: 'Eltávolítva',
      keepsake: { title: (name) => `Új kincs: ${name}`, text: 'Ott van a polcodon.' },
      keepsakes: { title: (count) => `${f.number(count)} új kincs`, text: 'Ott vannak a polcodon.' },
      mood: { title: 'Felírva, köszönöm' },
      harvest: 'Cél elérve',
      book: { title: 'Megint kiolvastál egyet', text: (title) => `Elolvastad: „${title}”.` },
      breath: { title: 'Egy csendesebb perc' },
      checkIn: { title: 'Lezártad a hetet', text: 'Jövő héten találkozunk.' },
      jotted: (count) => (count === 1 ? 'A helyére került' : `${f.number(count)} dolog a helyére került`),
      photoStays: { title: 'Ez a fotó csak ezen az eszközön marad meg', text: 'Betelt a fotóidnak szánt online tárhely.' },
      tooLong: { title: 'Túl hosszú a szinkronizáláshoz', text: 'Csak ezen az eszközön marad meg.' }
    }
  };
};
