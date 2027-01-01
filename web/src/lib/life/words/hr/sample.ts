import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Both are declined: Arije, s Arijom; Tea, s Teom. */
export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Poslati prijedlog radionice', 'Vratiti knjige u knjižnicu', 'Skicirati novu naslovnicu'),
  trip: 'Kyoto',

  habits: {
    water: 'Piti vodu',
    stretch: 'Jutarnje istezanje',
    pages: 'Jutarnje stranice',
    plants: 'Zaliti biljke',
    move: 'Trening',
    focus: 'Rad u miru',
    walk: 'Izaći u šetnju',
    friend: 'Javiti se nekome',
    cook: 'Kuhati doma',
    guitar: 'Svirati gitaru',
    read: 'Čitati',
    phone: 'San bez mobitela'
  },

  events: {
    swim: 'Plivanje',
    kickOff: 'Početak tjedna',
    pottery: 'Keramika',
    workshop: 'Radionica s klijentom',
    groceries: 'Kupovina',
    coffee: 'Kava s Teom',
    shoot: 'Fotkanje',
    print: 'Pokupiti plakat',
    dinner: 'Večera kod mame',
    sprint: 'Dizajniranje',
    budget: 'Sat za budžet',
    studio: 'Dan u ateljeu',
    jazz: 'Večer jazza',
    fleaMarket: 'Buvljak',
    climbing: 'Penjanje',
    riverWalk: 'Duga šetnja uz rijeku',
    review: 'Osvrt na tjedan',
    birthday: 'Teov rođendan'
  },

  wins: texts('Skica je poslana', '1 km u bazenu', 'Jedno ljubazno „ne”', 'Pročitano poglavlje'),
  thanks: texts('Teo', 'Topli kruh', 'Mjesto do prozora', 'Moja sestra'),

  expenses: {
    rent: 'Moj dio najma',
    market: 'Plac',
    electricity: 'Struja',
    jazz: 'Večer jazza',
    bakery: 'Pekara',
    tram: 'Pokaz za tramvaj',
    groceries: 'Kupovina',
    socks: 'Vunene čarape',
    pottery: 'Keramika',
    dumplings: 'Burek i jogurt',
    haircut: 'Frizer',
    coat: 'Vintage kaput',
    train: 'Vlak do mame',
    cheese: 'Sir za Tea',
    game: 'Društvena igra',
    dinner: 'Večera vani',
    cinema: 'Kino',
    clothes: 'Odjeća'
  },

  accounts: { main: 'Glavna kartica', dollars: 'Dolarska kartica', euros: 'Gotovina, euri', lei: 'Gotovina, leji', savings: 'Oročena štednja', shares: 'Dionice', salary: 'Plaća' },

  books: {
    garden: { title: 'Tajni vrt', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Middlemarch', author: 'George Eliot' },
    odyssey: { title: 'Odiseja', author: 'Homer' },
    cranford: { title: 'Zlatarovo zlato', author: 'August Šenoa' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Otok s blagom', author: 'R. L. Stevenson' },
    meditations: { title: 'Samome sebi', author: 'Marko Aurelije' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Kiklop', author: 'Ranko Marinković' },
    time: { title: 'Dundo Maroje', author: 'Marin Držić' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Soba s pogledom', author: 'E. M. Forster' }
  },

  board: {
    sea: 'Mjesec na moru',
    peaks: 'Iznad oblaka',
    town: 'Uličice bez karte',
    desk: 'Soba za stvaranje',
    words: 'lakše, više vani',
    plant: 'Nešto zeleno',
    race: 'I spori kilometri se broje',
    cabin: 'Prvi snijeg, bez signala',
    scrolling: 'manje mobitela'
  }
});
