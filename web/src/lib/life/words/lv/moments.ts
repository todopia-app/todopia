import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

/** In Latvian `one` is also 21, `zero` is 0, 10 to 20 and every round ten, `other` is the rest. */
export const moments = (f: FormatsIn<'lv'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Pilna ieleja', how: 'Visi ieradumi vienā dienā, vismaz trīs' },
      daydreamer: { name: 'Galva mākoņos', how: 'Piespraud pie dēļa piecus sapņus' },
      'eyes-open': { name: 'Vērīga acs', how: 'Pieraksti desmit tēriņus' },
      'quiet-wallet': { name: 'Mierīgs maciņš', how: 'Trīs dienas pēc kārtas bez tēriņiem' },
      'first-pot': { name: 'Pirmais podiņš', how: 'Pirmoreiz atzīmē ieradumu' },
      uphill: { name: 'Pret kalnu', how: 'Tiec pusceļā līdz mērķim' },
      'off-the-list': { name: 'Izsvītrots', how: 'Pabeidz desmit uzdevumus' },
      'soft-heart': { name: 'Laba sirds', how: 'Septiņas dienas dienasgrāmatā pasaki kādam paldies' },
      'long-letters': { name: 'Gara vēstule', how: 'Uzraksti 150 vārdus vienā dienā' },
      'inky-fingers': { name: 'Tintaini pirksti', how: 'Raksti dienasgrāmatu piecas dienas' },
      'slow-breath': { name: 'Lēna elpa', how: 'Desmit reizes velti minūti mierīgai elpošanai' },
      'last-page': { name: 'Pēdējā lappuse', how: 'Izlasi grāmatu līdz galam' },
      bookish: { name: 'Grāmatu tārps', how: 'Izlasi astoņas grāmatas' },
      'morning-person': { name: 'Agrais putns', how: 'Atzīmē rīta ieradumu pirms deviņiem' },
      'eight-glasses': { name: 'Astoņas glāzes', how: 'Izdzer astoņas glāzes ūdens vienā dienā' },
      'three-weeks': { name: 'Trīs nedēļas', how: '21 diena pēc kārtas' },
      'a-hundred': { name: 'Simtnieks', how: '100 dienas pēc kārtas' },
      'full-shelf': { name: 'Pilns plaukts', how: 'Izlasi 24 grāmatas' },
      harvest: { name: 'Pie mērķa', how: 'Sasniedz mērķi' }
    },

    units: {
      pages: (count) => f.count(count, { zero: 'lappušu', one: 'lappuse', other: 'lappuses' }),
      glasses: (count) => f.count(count, { zero: 'glāžu', one: 'glāze', other: 'glāzes' }),
      steps: (count) => f.count(count, { zero: 'soļu', one: 'solis', other: 'soļi' }),
      hours: (count) => f.count(count, { zero: 'stundu', one: 'stunda', other: 'stundas' }),
      times: (count) => f.count(count, { zero: 'reižu', one: 'reize', other: 'reizes' }),
      songs: (count) => f.count(count, { zero: 'dziesmu', one: 'dziesma', other: 'dziesmas' })
    },

    progress: {
      done: 'Padarīts',
      open: 'Vēl pumpurā',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Atsaukt',
      removed: 'Izdzēsts',
      keepsake: { title: (name) => `Jauns dārgums: ${name}`, text: 'Jau gaida tavā plauktā.' },
      keepsakes: { title: (count) => f.count(count, { zero: '# jaunu dārgumu', one: '# jauns dārgums', other: '# jauni dārgumi' }), text: 'Jau gaida tavā plauktā.' },
      mood: { title: 'Pierakstīts, paldies' },
      harvest: 'Mērķis sasniegts',
      book: { title: 'Vēl viena izlasīta', text: (title) => `„${title}”, no vāka līdz vākam.` },
      breath: { title: 'Klusāka minūte' },
      checkIn: { title: 'Nedēļa ir plauktā', text: 'Tiekamies nākamajā.' },
      jotted: (count) => (count === 1 ? 'Jau savā vietā' : f.count(count, { zero: '# lietu savās vietās', one: '# lieta savā vietā', other: '# lietas savās vietās' })),
      photoStays: { title: 'Šī bilde paliek tikai šajā ierīcē', text: 'Tavā kontā bildēm vairs nav vietas.' },
      tooLong: { title: 'Šis ieraksts ir par garu', text: 'Tas paliek tikai šajā ierīcē.' }
    }
  };
};
