import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'sr'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Puna dolina', how: 'Sve navike u jednom danu, bar tri' },
      daydreamer: { name: 'Glava u oblacima', how: 'Okači pet želja na tablu' },
      'eyes-open': { name: 'Oštro oko', how: 'Zapiši deset troškova' },
      'quiet-wallet': { name: 'Miran novčanik', how: 'Tri dana zaredom bez troškova' },
      'first-pot': { name: 'Prva saksija', how: 'Prvi put štikliraj neku naviku' },
      uphill: { name: 'Uzbrdo', how: 'Stigni na pola puta do cilja' },
      'off-the-list': { name: 'Precrtano', how: 'Završi deset zadataka' },
      'soft-heart': { name: 'Meko srce', how: 'Zahvali nekome u dnevniku sedam različitih dana' },
      'long-letters': { name: 'Dugo pismo', how: 'Napiši 150 reči za jedan dan' },
      'inky-fingers': { name: 'Mastiljavi prsti', how: 'Piši dnevnik pet dana' },
      'slow-breath': { name: 'Spor dah', how: 'Deset puta odvoji minut da mirno dišeš' },
      'last-page': { name: 'Poslednja strana', how: 'Pročitaj knjigu do kraja' },
      bookish: { name: 'Knjiški moljac', how: 'Pročitaj osam knjiga' },
      'morning-person': { name: 'Rana ptica', how: 'Štikliraj jutarnju naviku pre devet' },
      'eight-glasses': { name: 'Osam čaša', how: 'Popij osam čaša vode za jedan dan' },
      'three-weeks': { name: 'Tri sedmice', how: '21 dan zaredom' },
      'a-hundred': { name: 'Stotka', how: '100 dana zaredom' },
      'full-shelf': { name: 'Puna polica', how: 'Pročitaj 24 knjige' },
      harvest: { name: 'Na cilju', how: 'Ostvari cilj' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'strana', few: 'strane', other: 'strana' }),
      glasses: (count) => f.count(count, { one: 'čaša', few: 'čaše', other: 'čaša' }),
      steps: (count) => f.count(count, { one: 'korak', few: 'koraka', other: 'koraka' }),
      hours: (count) => f.count(count, { one: 'sat', few: 'sata', other: 'sati' }),
      times: (count) => f.count(count, { one: 'put', few: 'puta', other: 'puta' }),
      songs: (count) => f.count(count, { one: 'pesma', few: 'pesme', other: 'pesama' })
    },

    progress: {
      done: 'Gotovo',
      open: 'U pupoljku',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Vrati',
      removed: 'Sklonjeno',
      keepsake: { title: (name) => `Nova uspomena: ${name}`, text: 'Već te čeka na polici.' },
      keepsakes: { title: (count) => f.count(count, { one: '# nova uspomena', few: '# nove uspomene', other: '# novih uspomena' }), text: 'Već te čekaju na polici.' },
      mood: { title: 'Zapisano, hvala ti' },
      harvest: 'Cilj ostvaren',
      book: { title: 'Još jedna pročitana', text: (title) => `„${title}”, od korica do korica.` },
      breath: { title: 'Minut mira' },
      checkIn: { title: 'Sedmica je zaokružena', text: 'Vidimo se u novoj.' },
      jotted: (count) => (count === 1 ? 'Našlo je svoje mesto' : f.count(count, { one: '# stvar na svom mestu', few: '# stvari na svom mestu', other: '# stvari na svom mestu' })),
      photoStays: { title: 'Ova slika ostaje samo na ovom uređaju', text: 'Na tvom nalogu više nema mesta za slike.' },
      tooLong: { title: 'Ovaj zapis je predugačak', text: 'Ostaje samo na ovom uređaju.' }
    }
  };
};
