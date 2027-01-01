import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

/** Behind every number but 1 Estonian has the partitive singular: „5 õielehte“. */
export const moments = (f: FormatsIn<'et'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Org täis õisi', how: 'Kõik harjumused ühe päevaga, vähemalt kolm' },
      daydreamer: { name: 'Pea pilvedes', how: 'Kinnita tahvlile viis unistust' },
      'eyes-open': { name: 'Terav silm', how: 'Pane kirja kümme kulu' },
      'quiet-wallet': { name: 'Rahulik rahakott', how: 'Kolm päeva järjest ilma kuludeta' },
      'first-pot': { name: 'Esimene lillepott', how: 'Märgi esimene harjumus tehtuks' },
      uphill: { name: 'Ülesmäge', how: 'Jõua eesmärgiga poolele teele' },
      'off-the-list': { name: 'Maha tõmmatud', how: 'Tee kümme asja ära' },
      'soft-heart': { name: 'Hea süda', how: 'Kirjuta seitsmel päeval päevikusse, kellele oled tänulik' },
      'long-letters': { name: 'Pikk kiri', how: 'Kirjuta ühe päevaga 150 sõna' },
      'inky-fingers': { name: 'Tindised näpud', how: 'Kirjuta päevikut viiel päeval' },
      'slow-breath': { name: 'Aeglane hingetõmme', how: 'Hinga kümnel korral minut aega rahulikult' },
      'last-page': { name: 'Viimane lehekülg', how: 'Loe raamat lõpuni' },
      bookish: { name: 'Raamatukoi', how: 'Loe läbi kaheksa raamatut' },
      'morning-person': { name: 'Varane vares', how: 'Tee hommikune harjumus ära enne üheksat' },
      'eight-glasses': { name: 'Kaheksa klaasi', how: 'Joo päevas kaheksa klaasi vett' },
      'three-weeks': { name: 'Kolm nädalat', how: '21 päeva järjest' },
      'a-hundred': { name: 'Sada', how: '100 päeva järjest' },
      'full-shelf': { name: 'Täis riiul', how: 'Loe läbi 24 raamatut' },
      harvest: { name: 'Kohal', how: 'Jõua eesmärgini' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'lehekülg', other: 'lehekülge' }),
      glasses: (count) => f.count(count, { one: 'klaas', other: 'klaasi' }),
      steps: (count) => f.count(count, { one: 'samm', other: 'sammu' }),
      hours: (count) => f.count(count, { one: 'tund', other: 'tundi' }),
      times: (count) => f.count(count, { one: 'kord', other: 'korda' }),
      songs: (count) => f.count(count, { one: 'laul', other: 'laulu' })
    },

    progress: {
      done: 'Tehtud',
      open: 'Alles pungas',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0t${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Võta tagasi',
      removed: 'Eemaldatud',
      keepsake: { title: (name) => `Uus aare: ${name}`, text: 'Juba ootab su riiulil.' },
      keepsakes: { title: (count) => f.count(count, { one: '# uus aare', other: '# uut aaret' }), text: 'Juba ootavad su riiulil.' },
      mood: { title: 'Kirjas, aitäh' },
      harvest: 'Eesmärk täidetud',
      book: { title: 'Jälle üks loetud', text: (title) => `„${title}“, kaanest kaaneni.` },
      breath: { title: 'Vaiksem minut' },
      checkIn: { title: 'Nädal on riiulil', text: 'Näeme järgmises.' },
      jotted: (count) => f.count(count, { one: 'Juba omal kohal', other: '# asja omal kohal' }),
      photoStays: { title: 'See foto jääb ainult siia seadmesse', text: 'Su kontol pole fotodele enam ruumi.' },
      tooLong: { title: 'See kirje on liiga pikk', text: 'See jääb ainult siia seadmesse.' }
    }
  };
};
