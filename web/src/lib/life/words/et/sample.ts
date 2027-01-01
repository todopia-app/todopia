import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Both take endings: Ariale, Theoga. */
export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Kliendile pakkumine saata', 'Raamatud raamatukokku viia', 'Uus koduleht visandada'),
  trip: 'Kyoto',

  habits: {
    water: 'Vett juua',
    stretch: 'Venitused',
    pages: 'Kolm rida',
    plants: 'Lilli kasta',
    move: 'Trenn',
    focus: 'Töö vaikuses',
    walk: 'Õues jalutada',
    friend: 'Sõbrale kirjutada',
    cook: 'Kodus süüa teha',
    guitar: 'Kitarri mängida',
    read: 'Lugeda',
    phone: 'Voodisse telefonita'
  },

  events: {
    swim: 'Ujumine',
    kickOff: 'Nädala algus',
    pottery: 'Keraamika',
    workshop: 'Töötuba kliendiga',
    groceries: 'Toidupood',
    coffee: 'Kohv Theoga',
    shoot: 'Pildistamine',
    print: 'Plakat ära tuua',
    dinner: 'Ema juures',
    sprint: 'Kujundamine',
    budget: 'Tund eelarvele',
    studio: 'Päev stuudios',
    jazz: 'Džässiõhtu',
    fleaMarket: 'Kirbuturg',
    climbing: 'Ronimine',
    riverWalk: 'Jõe äärde',
    review: 'Nädala kokkuvõte',
    birthday: 'Theo sünnipäev'
  },

  wins: texts('Mustand saadetud', '1 km basseinis', 'Üks sõbralik „ei“', 'Peatükk loetud'),
  thanks: texts('Theo', 'Soe leib', 'Koht akna all', 'Minu õde'),

  expenses: {
    rent: 'Minu osa üürist',
    market: 'Turg',
    electricity: 'Elekter',
    jazz: 'Džässiõhtu',
    bakery: 'Pagariäri',
    tram: 'Kuupilet',
    groceries: 'Toidupood',
    socks: 'Villased sokid',
    pottery: 'Keraamika',
    dumplings: 'Pelmeenid',
    haircut: 'Juuksur',
    coat: 'Vintage-mantel',
    train: 'Rongipilet',
    cheese: 'Juust Theole',
    game: 'Lauamäng',
    dinner: 'Õhtusöök linnas',
    cinema: 'Kino',
    clothes: 'Riided'
  },

  accounts: { main: 'Põhikaart', dollars: 'Dollarikaart', euros: 'Sularaha, eurod', lei: 'Sularaha, leud', savings: 'Hoius', shares: 'Aktsiad', salary: 'Palk' },

  books: {
    garden: { title: 'Salaaed', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Tõde ja õigus', author: 'A. H. Tammsaare' },
    odyssey: { title: 'Odüsseia', author: 'Homeros' },
    cranford: { title: 'Kevade', author: 'Oskar Luts' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Aarete saar', author: 'R. L. Stevenson' },
    meditations: { title: 'Iseendale', author: 'Marcus Aurelius' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Mahtra sõda', author: 'Eduard Vilde' },
    time: { title: 'Libahunt', author: 'August Kitzberg' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Ekke Moor', author: 'August Gailit' }
  },

  board: {
    sea: 'Mere ääres',
    peaks: 'Pilvede kohal',
    town: 'Ilma plaanita',
    desk: 'Oma tuba loomiseks',
    words: 'kergemalt, julgemalt',
    plant: 'Midagi rohelist',
    race: 'Ka aeglane kilomeeter on kilomeeter',
    cabin: 'Esimene lumi, levi pole',
    scrolling: 'vähem telefoni'
  }
});
