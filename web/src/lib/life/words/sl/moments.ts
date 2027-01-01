import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

/** Slovene counts one, two, three and four, and five or more: `one`, `two`, `few`, `other`. */
export const moments = (f: FormatsIn<'sl'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Polna dolina', how: 'Vse navade v enem dnevu, vsaj tri' },
      daydreamer: { name: 'Glava v oblakih', how: 'Pripni na tablo pet želja' },
      'eyes-open': { name: 'Odprte oči', how: 'Zapiši deset stroškov' },
      'quiet-wallet': { name: 'Mirna denarnica', how: 'Trije dnevi zapored brez stroškov' },
      'first-pot': { name: 'Prvi lonček', how: 'Prvič odkljukaj kakšno navado' },
      uphill: { name: 'V hrib', how: 'Pridi na pol poti do cilja' },
      'off-the-list': { name: 'Prečrtano', how: 'Dokončaj deset nalog' },
      'soft-heart': { name: 'Mehko srce', how: 'Sedem dni se v dnevniku komu zahvali' },
      'long-letters': { name: 'Dolgo pismo', how: 'V enem dnevu napiši 150 besed' },
      'inky-fingers': { name: 'Črnilo na prstih', how: 'Piši dnevnik pet dni' },
      'slow-breath': { name: 'Počasen dih', how: 'Desetkrat si vzemi minuto za mirno dihanje' },
      'last-page': { name: 'Zadnja stran', how: 'Preberi knjigo do konca' },
      bookish: { name: 'Knjižni molj', how: 'Preberi osem knjig' },
      'morning-person': { name: 'Zgodnja ptica', how: 'Odkljukaj jutranjo navado pred deveto' },
      'eight-glasses': { name: 'Osem kozarcev', how: 'V enem dnevu spij osem kozarcev vode' },
      'three-weeks': { name: 'Trije tedni', how: '21 dni zapored' },
      'a-hundred': { name: 'Stotica', how: '100 dni zapored' },
      'full-shelf': { name: 'Polna polica', how: 'Preberi 24 knjig' },
      harvest: { name: 'Na cilju', how: 'Doseži cilj' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'stran', two: 'strani', few: 'strani', other: 'strani' }),
      glasses: (count) => f.count(count, { one: 'kozarec', two: 'kozarca', few: 'kozarci', other: 'kozarcev' }),
      steps: (count) => f.count(count, { one: 'korak', two: 'koraka', few: 'koraki', other: 'korakov' }),
      hours: (count) => f.count(count, { one: 'ura', two: 'uri', few: 'ure', other: 'ur' }),
      times: () => 'krat',
      songs: (count) => f.count(count, { one: 'pesem', two: 'pesmi', few: 'pesmi', other: 'pesmi' })
    },

    progress: {
      done: 'Opravljeno',
      open: 'Brsti',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Vrni',
      removed: 'Odstranjeno',
      keepsake: { title: (name) => `Nov spominek: ${name}`, text: 'Že je na tvoji polici.' },
      keepsakes: { title: (count) => f.count(count, { one: '# nov spominek', two: '# nova spominka', few: '# novi spominki', other: '# novih spominkov' }), text: 'Že čakajo na tvoji polici.' },
      mood: { title: 'Zapisano, hvala' },
      harvest: 'Cilj dosežen',
      book: { title: 'Še ena prebrana', text: (title) => `„${title}“, od platnice do platnice.` },
      breath: { title: 'Mirna minuta' },
      checkIn: { title: 'Teden je pospravljen', text: 'Se vidiva v novem.' },
      jotted: (count) => (count === 1 ? 'Že ima svoje mesto' : f.count(count, { one: '# stvar na svojem mestu', two: '# stvari na svojem mestu', few: '# stvari na svojem mestu', other: '# stvari na svojem mestu' })),
      photoStays: { title: 'Ta fotka ostane samo na tej napravi', text: 'Na tvojem računu ni več prostora za fotke.' },
      tooLong: { title: 'Ta zapis je predolg', text: 'Ostane samo na tej napravi.' }
    }
  };
};
