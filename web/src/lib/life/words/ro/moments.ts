import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'ro'>): MomentTexts => {
  /** From twenty on a `de` stands between the number and the thing: `20 de petale`. */
  const counted = (count: number, one: string, more: string) => f.count(count, { one: `# ${one}`, few: `# ${more}`, other: `# de ${more}` });
  /** Behind a number that stands apart, `5 / 25 pagini`: there nobody says `de`. */
  const unit = (count: number, one: string, more: string) => f.count(count, { one, few: more, other: more });
  return {

    keepsakes: {
      'full-valley': { name: 'Valea plină', how: 'Toate obiceiurile într-o zi, cel puțin trei' },
      daydreamer: { name: 'Cu capul în nori', how: 'Prinzi cinci lucruri pe panou' },
      'eyes-open': { name: 'Ochii deschiși', how: 'Notezi zece cheltuieli' },
      'quiet-wallet': { name: 'Portofel cuminte', how: 'Trei zile la rând fără cheltuieli' },
      'first-pot': { name: 'Primul ghiveci', how: 'Bifezi primul obicei' },
      uphill: { name: 'La deal', how: 'Ajungi la jumătatea unui obiectiv' },
      'off-the-list': { name: 'Tăiate de pe listă', how: 'Termini zece treburi' },
      'soft-heart': { name: 'Inimă bună', how: 'Mulțumești cuiva în jurnal în șapte zile' },
      'long-letters': { name: 'Scrisori lungi', how: 'Scrii 150 de cuvinte într-o zi' },
      'inky-fingers': { name: 'Cerneală pe degete', how: 'Scrii în jurnal în cinci zile' },
      'slow-breath': { name: 'Respirație lungă', how: 'Respiri un minut, de zece ori' },
      'last-page': { name: 'Ultima pagină', how: 'Termini o carte' },
      bookish: { name: 'Șoarece de bibliotecă', how: 'Termini opt cărți' },
      'morning-person': { name: 'Cu noaptea-n cap', how: 'Un obicei de dimineață înainte de nouă' },
      'eight-glasses': { name: 'Opt pahare', how: 'Bei opt pahare într-o zi' },
      'three-weeks': { name: 'Trei săptămâni', how: '21 de zile la rând' },
      'a-hundred': { name: 'O sută', how: '100 de zile la rând' },
      'full-shelf': { name: 'Raft plin', how: 'Termini 24 de cărți' },
      harvest: { name: 'La final', how: 'Atingi un obiectiv' }
    },

    units: {
      pages: (count) => unit(count, 'pagină', 'pagini'),
      glasses: (count) => unit(count, 'pahar', 'pahare'),
      steps: (count) => unit(count, 'pas', 'pași'),
      hours: (count) => unit(count, 'oră', 'ore'),
      times: (count) => unit(count, 'dată', 'ori'),
      songs: (count) => unit(count, 'cântec', 'cântece')
    },

    progress: {
      done: 'Gata',
      open: 'Urmează',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Anulează',
      removed: 'Scos',
      keepsake: { title: (name) => `O comoară: ${name}`, text: 'E pe raftul tău.' },
      keepsakes: { title: (count) => counted(count, 'comoară nouă', 'comori noi'), text: 'Sunt pe raftul tău.' },
      mood: { title: 'Notat, mulțumesc' },
      harvest: 'Obiectiv atins',
      book: { title: 'Încă o carte citită', text: (title) => `„${title}” trece la cele citite.` },
      breath: { title: 'Un minut de liniște' },
      checkIn: { title: 'Săptămâna e la locul ei', text: 'Ne vedem în cea nouă.' },
      jotted: (count) => f.count(count, { one: 'Și-a găsit locul', few: '# lucruri și-au găsit locul', other: '# de lucruri și-au găsit locul' }),
      photoStays: { title: 'Poza asta rămâne doar pe acest dispozitiv', text: 'Online nu mai e loc pentru poze.' },
      tooLong: { title: 'Prea lung pentru sincronizare', text: 'Rămâne doar pe acest dispozitiv.' }
    }
  };
};
