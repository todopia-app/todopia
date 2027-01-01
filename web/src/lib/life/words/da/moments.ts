import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'da'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Hele dalen', how: 'Alle vaner på én dag, mindst tre' },
      daydreamer: { name: 'Dagdrøm', how: 'Sæt fem ting op på tavlen' },
      'eyes-open': { name: 'Åbne øjne', how: 'Skriv ti udgifter ned' },
      'quiet-wallet': { name: 'Tegnebogen holder fri', how: 'Tre dage i træk uden forbrug' },
      'first-pot': { name: 'Første potte', how: 'Kryds din første vane af' },
      uphill: { name: 'Halvvejs oppe', how: 'Nå halvvejs med et mål' },
      'off-the-list': { name: 'Streget ud', how: 'Gør ti opgaver færdige' },
      'soft-heart': { name: 'Blødt hjerte', how: 'Tak nogen i dagbogen på syv forskellige dage' },
      'long-letters': { name: 'Lange breve', how: 'Skriv 150 ord på én dag' },
      'inky-fingers': { name: 'Blæk på fingrene', how: 'Skriv dagbog på fem dage' },
      'slow-breath': { name: 'Dybe åndedrag', how: 'Træk vejret roligt i et minut, ti gange' },
      'last-page': { name: 'Sidste side', how: 'Læs en bog færdig' },
      bookish: { name: 'Læsehest', how: 'Læs otte bøger færdige' },
      'morning-person': { name: 'Morgenmenneske', how: 'En morgenvane før klokken ni' },
      'eight-glasses': { name: 'Otte glas', how: 'Drik otte glas vand på én dag' },
      'three-weeks': { name: 'Tre uger', how: '21 dage i træk' },
      'a-hundred': { name: 'Hundrede', how: '100 dage i træk' },
      'full-shelf': { name: 'Fuld hylde', how: 'Læs 24 bøger færdige' },
      harvest: { name: 'I mål', how: 'Nå et mål' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'side', other: 'sider' }),
      glasses: () => 'glas',
      steps: () => 'skridt',
      hours: (count) => f.count(count, { one: 'time', other: 'timer' }),
      times: (count) => f.count(count, { one: 'gang', other: 'gange' }),
      songs: (count) => f.count(count, { one: 'sang', other: 'sange' })
    },

    progress: {
      done: 'Klaret',
      open: 'Snart',
      minutes: (minutes) => `${minutes}\u00a0min.`,
      hours: (hours, minutes) => `${hours}\u00a0t.${minutes ? ` ${minutes}\u00a0min.` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Fortryd',
      removed: 'Fjernet',
      keepsake: { title: (name) => `Nyt klenodie: ${name}`, text: 'Det står på din hylde.' },
      keepsakes: { title: (count) => f.count(count, { one: '# nyt klenodie', other: '# nye klenodier' }), text: 'De står på din hylde.' },
      mood: { title: 'Noteret, tak' },
      harvest: 'Mål nået',
      book: { title: 'Endnu en bog læst', text: (title) => `Du er færdig med »${title}«.` },
      breath: { title: 'Et roligere minut' },
      checkIn: { title: 'Ugen er i hus', text: 'Vi ses i den næste.' },
      jotted: (count) => f.count(count, { one: 'Kom på plads', other: '# ting kom på plads' }),
      photoStays: { title: 'Fotoet er kun på denne enhed', text: 'Der er ikke plads til flere fotos online.' },
      tooLong: { title: 'For langt til at synkronisere', text: 'Det er kun på denne enhed.' }
    }
  };
};
