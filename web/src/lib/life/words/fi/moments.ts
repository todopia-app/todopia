import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'fi'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Koko laakso', how: 'Kaikki rutiinit yhtenä päivänä, vähintään kolme' },
      daydreamer: { name: 'Pää pilvissä', how: 'Kiinnitä tauluun viisi asiaa' },
      'eyes-open': { name: 'Silmät auki', how: 'Merkitse kymmenen kulua' },
      'quiet-wallet': { name: 'Lompakko lepää', how: 'Kolme päivää putkeen ilman kuluja' },
      'first-pot': { name: 'Ensimmäinen ruukku', how: 'Tee ensimmäinen rutiinisi' },
      uphill: { name: 'Puolivälissä', how: 'Pääse jossakin tavoitteessa puoliväliin' },
      'off-the-list': { name: 'Pois listalta', how: 'Tee kymmenen tehtävää' },
      'soft-heart': { name: 'Lämmin sydän', how: 'Kiitä jotakuta päiväkirjassa seitsemänä päivänä' },
      'long-letters': { name: 'Pitkä kirje', how: 'Kirjoita 150 sanaa yhdessä päivässä' },
      'inky-fingers': { name: 'Mustetta sormissa', how: 'Kirjoita päiväkirjaa viitenä päivänä' },
      'slow-breath': { name: 'Syvä hengitys', how: 'Hengitä rauhassa minuutti, kymmenen kertaa' },
      'last-page': { name: 'Viimeinen sivu', how: 'Lue kirja loppuun' },
      bookish: { name: 'Lukutoukka', how: 'Lue kahdeksan kirjaa' },
      'morning-person': { name: 'Aamuvirkku', how: 'Tee aamurutiini ennen yhdeksää' },
      'eight-glasses': { name: 'Kahdeksan lasia', how: 'Juo kahdeksan lasia vettä päivässä' },
      'three-weeks': { name: 'Kolme viikkoa', how: '21 päivää putkeen' },
      'a-hundred': { name: 'Sata', how: '100 päivää putkeen' },
      'full-shelf': { name: 'Täysi hylly', how: 'Lue 24 kirjaa' },
      harvest: { name: 'Perillä', how: 'Saavuta tavoite' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'sivu', other: 'sivua' }),
      glasses: (count) => f.count(count, { one: 'lasi', other: 'lasia' }),
      steps: (count) => f.count(count, { one: 'askel', other: 'askelta' }),
      hours: (count) => f.count(count, { one: 'tunti', other: 'tuntia' }),
      times: (count) => f.count(count, { one: 'kerta', other: 'kertaa' }),
      songs: (count) => f.count(count, { one: 'laulu', other: 'laulua' })
    },

    progress: {
      done: 'Tehty',
      open: 'Vielä ehtii',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0t${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Kumoa',
      removed: 'Poistettu',
      keepsake: { title: (name) => `Uusi aarre: ${name}`, text: 'Se on hyllylläsi.' },
      keepsakes: { title: (count) => f.count(count, { one: '# uusi aarre', other: '# uutta aarretta' }), text: 'Ne ovat hyllylläsi.' },
      mood: { title: 'Merkitty, kiitos' },
      harvest: 'Tavoite saavutettu',
      book: { title: 'Taas yksi luettu', text: (title) => `Luit loppuun kirjan ”${title}”.` },
      breath: { title: 'Rauhallinen minuutti' },
      checkIn: { title: 'Viikko on paketissa', text: 'Nähdään ensi viikolla.' },
      jotted: (count) => f.count(count, { one: 'Löysi paikkansa', other: '# asiaa löysi paikkansa' }),
      photoStays: { title: 'Kuva on vain tällä laitteella', text: 'Tililläsi ei ole enää tilaa kuville.' },
      tooLong: { title: 'Liian pitkä synkronoitavaksi', text: 'Se on vain tällä laitteella.' }
    }
  };
};
