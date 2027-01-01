import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

/** In Lithuanian `one` is also 21, `few` is 2 to 9 and 22 to 29, `other` is 10 to 20 and 30; `many` is only for fractions. */
export const moments = (f: FormatsIn<'lt'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Pilnas slėnis', how: 'Visi įpročiai per vieną dieną, bent trys' },
      daydreamer: { name: 'Galva debesyse', how: 'Prisek prie lentos penkias svajones' },
      'eyes-open': { name: 'Atmerktos akys', how: 'Užsirašyk dešimt išlaidų' },
      'quiet-wallet': { name: 'Rami piniginė', how: 'Trys dienos iš eilės be išlaidų' },
      'first-pot': { name: 'Pirmas vazonėlis', how: 'Pirmą kartą pažymėk įprotį' },
      uphill: { name: 'Į kalną', how: 'Nueik pusę kelio iki tikslo' },
      'off-the-list': { name: 'Išbraukta', how: 'Užbaik dešimt užduočių' },
      'soft-heart': { name: 'Gera širdis', how: 'Septynias dienas padėkok kam nors dienoraštyje' },
      'long-letters': { name: 'Ilgas laiškas', how: 'Per dieną parašyk 150 žodžių' },
      'inky-fingers': { name: 'Rašaluoti pirštai', how: 'Rašyk dienoraštį penkias dienas' },
      'slow-breath': { name: 'Lėtas kvėpavimas', how: 'Dešimt kartų skirk minutę ramiai pakvėpuoti' },
      'last-page': { name: 'Paskutinis puslapis', how: 'Perskaityk knygą iki galo' },
      bookish: { name: 'Knygų žiurkė', how: 'Perskaityk aštuonias knygas' },
      'morning-person': { name: 'Vyturys', how: 'Pažymėk rytinį įprotį iki devynių' },
      'eight-glasses': { name: 'Aštuonios stiklinės', how: 'Per dieną išgerk aštuonias stiklines vandens' },
      'three-weeks': { name: 'Trys savaitės', how: '21 diena iš eilės' },
      'a-hundred': { name: 'Šimtukas', how: '100 dienų iš eilės' },
      'full-shelf': { name: 'Pilna lentyna', how: 'Perskaityk 24 knygas' },
      harvest: { name: 'Prie tikslo', how: 'Pasiek tikslą' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'puslapis', few: 'puslapiai', many: 'puslapio', other: 'puslapių' }),
      glasses: (count) => f.count(count, { one: 'stiklinė', few: 'stiklinės', many: 'stiklinės', other: 'stiklinių' }),
      steps: (count) => f.count(count, { one: 'žingsnis', few: 'žingsniai', many: 'žingsnio', other: 'žingsnių' }),
      hours: (count) => f.count(count, { one: 'valanda', few: 'valandos', many: 'valandos', other: 'valandų' }),
      times: (count) => f.count(count, { one: 'kartas', few: 'kartai', many: 'karto', other: 'kartų' }),
      songs: (count) => f.count(count, { one: 'daina', few: 'dainos', many: 'dainos', other: 'dainų' })
    },

    progress: {
      done: 'Padaryta',
      open: 'Dar pumpuras',
      minutes: (minutes) => `${minutes}\u00a0min.`,
      hours: (hours, minutes) => `${hours}\u00a0val.${minutes ? ` ${minutes}\u00a0min.` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Grąžinti',
      removed: 'Pašalinta',
      keepsake: { title: (name) => `Naujas lobis: ${name}`, text: 'Jau laukia tavo lentynoje.' },
      keepsakes: { title: (count) => f.count(count, { one: '# naujas lobis', few: '# nauji lobiai', many: '# naujo lobio', other: '# naujų lobių' }), text: 'Jau laukia tavo lentynoje.' },
      mood: { title: 'Užrašyta, ačiū' },
      harvest: 'Tikslas pasiektas',
      book: { title: 'Dar viena perskaityta', text: (title) => `„${title}“, nuo viršelio iki viršelio.` },
      breath: { title: 'Ramesnė minutė' },
      checkIn: { title: 'Savaitė užversta', text: 'Iki susitikimo naujoje.' },
      jotted: (count) =>
        count === 1 ? 'Jau savo vietoje' : f.count(count, { one: '# dalykas savo vietoje', few: '# dalykai savo vietose', many: '# dalyko savo vietose', other: '# dalykų savo vietose' }),
      photoStays: { title: 'Ši nuotrauka lieka tik šiame įrenginyje', text: 'Tavo paskyroje nuotraukoms vietos nebėra.' },
      tooLong: { title: 'Šis įrašas per ilgas', text: 'Jis lieka tik šiame įrenginyje.' }
    }
  };
};
