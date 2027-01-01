import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'hr'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Puna dolina', how: 'Sve navike u jednom danu, barem tri' },
      daydreamer: { name: 'Glava u oblacima', how: 'Stavi pet želja na ploču' },
      'eyes-open': { name: 'Otvorenih očiju', how: 'Zapiši deset troškova' },
      'quiet-wallet': { name: 'Miran novčanik', how: 'Tri dana zaredom bez troškova' },
      'first-pot': { name: 'Prvi lončić', how: 'Prvi put odradi neku naviku' },
      uphill: { name: 'Uzbrdo', how: 'Dođi na pola puta do cilja' },
      'off-the-list': { name: 'Prekriženo', how: 'Završi deset zadataka' },
      'soft-heart': { name: 'Meko srce', how: 'Zahvali nekome u dnevniku sedam različitih dana' },
      'long-letters': { name: 'Dugo pismo', how: 'Napiši 150 riječi u jednom danu' },
      'inky-fingers': { name: 'Prsti od tinte', how: 'Piši dnevnik pet dana' },
      'slow-breath': { name: 'Spori dah', how: 'Deset puta odvoji minutu za mirno disanje' },
      'last-page': { name: 'Zadnja stranica', how: 'Pročitaj knjigu do kraja' },
      bookish: { name: 'Knjiški moljac', how: 'Pročitaj osam knjiga' },
      'morning-person': { name: 'Rana ptica', how: 'Odradi jutarnju naviku prije devet' },
      'eight-glasses': { name: 'Osam čaša', how: 'Popij osam čaša vode u jednom danu' },
      'three-weeks': { name: 'Tri tjedna', how: '21 dan zaredom' },
      'a-hundred': { name: 'Stotka', how: '100 dana zaredom' },
      'full-shelf': { name: 'Puna polica', how: 'Pročitaj 24 knjige' },
      harvest: { name: 'Na cilju', how: 'Ostvari cilj' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'stranica', few: 'stranice', other: 'stranica' }),
      glasses: (count) => f.count(count, { one: 'čaša', few: 'čaše', other: 'čaša' }),
      steps: (count) => f.count(count, { one: 'korak', few: 'koraka', other: 'koraka' }),
      hours: (count) => f.count(count, { one: 'sat', few: 'sata', other: 'sati' }),
      times: (count) => f.count(count, { one: 'put', few: 'puta', other: 'puta' }),
      songs: (count) => f.count(count, { one: 'pjesma', few: 'pjesme', other: 'pjesama' })
    },

    progress: {
      done: 'Gotovo',
      open: 'Još pupoljak',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Vrati',
      removed: 'Maknuto',
      keepsake: { title: (name) => `Nova uspomena: ${name}`, text: 'Već je na tvojoj polici.' },
      keepsakes: { title: (count) => f.count(count, { one: '# nova uspomena', few: '# nove uspomene', other: '# novih uspomena' }), text: 'Već su na tvojoj polici.' },
      mood: { title: 'Zapisano, hvala' },
      harvest: 'Cilj ostvaren',
      book: { title: 'Još jedna pročitana', text: (title) => `„${title}”, od korica do korica.` },
      breath: { title: 'Minuta mira' },
      checkIn: { title: 'Tjedan je spremljen', text: 'Vidimo se u novom.' },
      jotted: (count) => (count === 1 ? 'Našlo je svoje mjesto' : f.count(count, { one: '# stvar na svom mjestu', few: '# stvari na svom mjestu', other: '# stvari na svom mjestu' })),
      photoStays: { title: 'Ova fotka ostaje samo na ovom uređaju', text: 'Na tvom računu više nema mjesta za fotke.' },
      tooLong: { title: 'Ovaj zapis je predug', text: 'Ostaje samo na ovom uređaju.' }
    }
  };
};
