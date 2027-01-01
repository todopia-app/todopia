import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'nb'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Hele dalen', how: 'Alle vanene på én dag, minst tre' },
      daydreamer: { name: 'Dagdrøm', how: 'Heng opp fem ting på tavla' },
      'eyes-open': { name: 'Åpne øyne', how: 'Skriv ned ti utgifter' },
      'quiet-wallet': { name: 'Lommeboka tar fri', how: 'Tre dager på rad uten pengebruk' },
      'first-pot': { name: 'Første potte', how: 'Kryss av din første vane' },
      uphill: { name: 'Halvveis oppe', how: 'Kom halvveis med et mål' },
      'off-the-list': { name: 'Krysset av', how: 'Gjør ferdig ti gjøremål' },
      'soft-heart': { name: 'Varmt hjerte', how: 'Takk noen i dagboka på sju ulike dager' },
      'long-letters': { name: 'Lange brev', how: 'Skriv 150 ord på én dag' },
      'inky-fingers': { name: 'Blekk på fingrene', how: 'Skriv dagbok fem dager' },
      'slow-breath': { name: 'Dype åndedrag', how: 'Pust rolig i ett minutt, ti ganger' },
      'last-page': { name: 'Siste side', how: 'Les ut en bok' },
      bookish: { name: 'Lesehest', how: 'Les ut åtte bøker' },
      'morning-person': { name: 'Morgenfugl', how: 'En morgenvane før klokka ni' },
      'eight-glasses': { name: 'Åtte glass', how: 'Drikk åtte glass vann på én dag' },
      'three-weeks': { name: 'Tre uker', how: '21 dager på rad' },
      'a-hundred': { name: 'Hundre', how: '100 dager på rad' },
      'full-shelf': { name: 'Full hylle', how: 'Les ut 24 bøker' },
      harvest: { name: 'I mål', how: 'Fullfør et mål' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'side', other: 'sider' }),
      glasses: () => 'glass',
      steps: () => 'skritt',
      hours: (count) => f.count(count, { one: 'time', other: 'timer' }),
      times: (count) => f.count(count, { one: 'gang', other: 'ganger' }),
      songs: (count) => f.count(count, { one: 'sang', other: 'sanger' })
    },

    progress: {
      done: 'Gjort',
      open: 'Snart',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0t${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Angre',
      removed: 'Fjernet',
      keepsake: { title: (name) => `En ny småseier: ${name}`, text: 'Den står på hylla di.' },
      keepsakes: { title: (count) => f.count(count, { one: '# ny småseier', other: '# nye småseire' }), text: 'De står på hylla di.' },
      mood: { title: 'Notert, takk' },
      harvest: 'Mål nådd',
      book: { title: 'Enda en bok lest', text: (title) => `Du er ferdig med «${title}».` },
      breath: { title: 'Et rolig minutt' },
      checkIn: { title: 'Uka er i boks', text: 'Vi ses neste uke.' },
      jotted: (count) => f.count(count, { one: 'Havnet på rett plass', other: '# ting havnet på rett plass' }),
      photoStays: { title: 'Bildet finnes bare på denne enheten', text: 'Det er ikke plass til flere bilder på nett.' },
      tooLong: { title: 'For langt til å synkroniseres', text: 'Det finnes bare på denne enheten.' }
    }
  };
};
