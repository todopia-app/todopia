import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'nl'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'De hele vallei', how: 'Alle gewoontes op één dag, minstens drie' },
      daydreamer: { name: 'Hoofd in de wolken', how: 'Prik vijf dromen op je prikbord' },
      'eyes-open': { name: 'Ogen open', how: 'Schrijf tien uitgaven op' },
      'quiet-wallet': { name: 'Rustige portemonnee', how: 'Drie rustige dagen op rij' },
      'first-pot': { name: 'Eerste bloem', how: 'Vink je eerste gewoonte af' },
      uphill: { name: 'Bergop', how: 'Kom halverwege een doel' },
      'off-the-list': { name: 'Afgevinkt', how: 'Rond tien taken af' },
      'soft-heart': { name: 'Zacht hart', how: 'Bedank iemand in je dagboek, zeven dagen' },
      'long-letters': { name: 'Lange brief', how: 'Schrijf 150 woorden op één dag' },
      'inky-fingers': { name: 'Inktvingers', how: 'Schrijf vijf dagen in je dagboek' },
      'slow-breath': { name: 'Lange adem', how: 'Adem tien keer een minuut rustig door' },
      'last-page': { name: 'Laatste bladzijde', how: 'Lees een boek uit' },
      bookish: { name: 'Boekenwurm', how: 'Lees acht boeken uit' },
      'morning-person': { name: 'Ochtendmens', how: 'Een ochtendgewoonte vóór negenen' },
      'eight-glasses': { name: 'Acht glazen', how: 'Drink acht glazen op één dag' },
      'three-weeks': { name: 'Drie weken', how: '21 dagen op rij' },
      'a-hundred': { name: 'Honderd', how: '100 dagen op rij' },
      'full-shelf': { name: 'Volle plank', how: 'Lees 24 boeken uit' },
      harvest: { name: 'Aan de finish', how: 'Bereik een doel' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'pagina', other: 'pagina’s' }),
      glasses: (count) => f.count(count, { one: 'glas', other: 'glazen' }),
      steps: (count) => f.count(count, { one: 'stap', other: 'stappen' }),
      hours: () => 'uur',
      times: () => 'keer',
      songs: (count) => f.count(count, { one: 'liedje', other: 'liedjes' })
    },

    progress: {
      done: 'Gedaan',
      open: 'In de knop',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0u${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Zet terug',
      removed: 'Weggehaald',
      keepsake: { title: (name) => `Een aandenken: ${name}`, text: 'Het staat op je plank.' },
      keepsakes: { title: (count) => f.count(count, { one: '# nieuw aandenken', other: '# nieuwe aandenkens' }), text: 'Ze staan op je plank.' },
      mood: { title: 'Genoteerd, dank je' },
      harvest: 'Doel bereikt',
      book: { title: 'Weer een boek uit', text: (title) => `‘${title}’, van kaft tot kaft.` },
      breath: { title: 'Een rustige minuut' },
      checkIn: { title: 'De week is opgeborgen', text: 'Tot volgende week.' },
      jotted: (count) => f.count(count, { one: 'Staat op zijn plek', other: '# dingen staan op hun plek' }),
      photoStays: { title: 'Deze foto blijft op dit apparaat', text: 'Online is er geen plek meer voor foto’s.' },
      tooLong: { title: 'Te lang om te synchroniseren', text: 'Het blijft op dit apparaat staan.' }
    }
  };
};
