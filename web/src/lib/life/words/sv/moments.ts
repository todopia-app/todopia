import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'sv'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Hela dalen', how: 'Alla vanor på en dag, minst tre' },
      daydreamer: { name: 'Dagdröm', how: 'Nåla upp fem saker på tavlan' },
      'eyes-open': { name: 'Öppna ögon', how: 'Skriv upp tio utgifter' },
      'quiet-wallet': { name: 'Plånboken vilar', how: 'Tre köpfria dagar i rad' },
      'first-pot': { name: 'Första krukan', how: 'Klara din första vana' },
      uphill: { name: 'Halvvägs upp', how: 'Kom halvvägs till ett mål' },
      'off-the-list': { name: 'Avbockat', how: 'Gör klart tio saker på listan' },
      'soft-heart': { name: 'Mjukt hjärta', how: 'Tacka någon i dagboken sju olika dagar' },
      'long-letters': { name: 'Långa brev', how: 'Skriv 150 ord på en dag' },
      'inky-fingers': { name: 'Bläck på fingrarna', how: 'Skriv dagbok fem dagar' },
      'slow-breath': { name: 'Djupa andetag', how: 'Andas lugnt i en minut, tio gånger' },
      'last-page': { name: 'Sista sidan', how: 'Läs ut en bok' },
      bookish: { name: 'Bokmal', how: 'Läs ut åtta böcker' },
      'morning-person': { name: 'Uppe med tuppen', how: 'Klara en morgonvana före nio' },
      'eight-glasses': { name: 'Åtta glas', how: 'Drick åtta glas vatten på en dag' },
      'three-weeks': { name: 'Tre veckor', how: '21 dagar i rad' },
      'a-hundred': { name: 'Hundra', how: '100 dagar i rad' },
      'full-shelf': { name: 'Full hylla', how: 'Läs ut 24 böcker' },
      harvest: { name: 'I mål', how: 'Nå ett mål' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'sida', other: 'sidor' }),
      glasses: () => 'glas',
      steps: () => 'steg',
      hours: (count) => f.count(count, { one: 'timme', other: 'timmar' }),
      times: (count) => f.count(count, { one: 'gång', other: 'gånger' }),
      songs: (count) => f.count(count, { one: 'låt', other: 'låtar' })
    },

    progress: {
      done: 'Klart',
      open: 'Snart',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Ångra',
      removed: 'Borttaget',
      keepsake: { title: (name) => `Ny klenod: ${name}`, text: 'Den står på din hylla.' },
      keepsakes: { title: (count) => f.count(count, { one: '# ny klenod', other: '# nya klenoder' }), text: 'De står på din hylla.' },
      mood: { title: 'Noterat, tack' },
      harvest: 'Målet nått',
      book: { title: 'En till utläst', text: (title) => `Du har läst ut ”${title}”.` },
      breath: { title: 'En lugnare minut' },
      checkIn: { title: 'Veckan är i hamn', text: 'Vi ses i nästa.' },
      jotted: (count) => f.count(count, { one: 'Hamnade på rätt plats', other: '# saker hamnade på rätt plats' }),
      photoStays: { title: 'Fotot finns bara på den här enheten', text: 'Det finns inte plats för fler foton online.' },
      tooLong: { title: 'För långt för att synkas', text: 'Det finns bara på den här enheten.' }
    }
  };
};
