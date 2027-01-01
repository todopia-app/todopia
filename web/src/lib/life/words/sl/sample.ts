import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Both are declined: Arie, z Ario; Thea, s Theom. */
export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Poslati predlog delavnice', 'Vrniti knjige v knjižnico', 'Skicirati novo spletno stran'),
  trip: 'Kjoto',

  habits: {
    water: 'Piti vodo',
    stretch: 'Jutranje raztezanje',
    pages: 'Jutranje strani',
    plants: 'Zaliti rože',
    move: 'Trening',
    focus: 'Delo v miru',
    walk: 'Sprehod',
    friend: 'Pisati svojim',
    cook: 'Kuhati doma',
    guitar: 'Igrati kitaro',
    read: 'Brati',
    phone: 'Noč brez mobija'
  },

  events: {
    swim: 'Plavanje',
    kickOff: 'Začetek tedna',
    pottery: 'Lončarstvo',
    workshop: 'Delavnica s stranko',
    groceries: 'Nakupi',
    coffee: 'Kava s Theom',
    shoot: 'Fotkanje',
    print: 'Prevzeti plakat',
    dinner: 'Večerja pri mami',
    sprint: 'Oblikovanje',
    budget: 'Ura za proračun',
    studio: 'Dan v ateljeju',
    jazz: 'Jazz večer',
    fleaMarket: 'Bolšji sejem',
    climbing: 'Plezanje',
    riverWalk: 'Dolg sprehod ob reki',
    review: 'Pregled tedna',
    birthday: 'Theov rojstni dan'
  },

  wins: texts('Osnutek je poslan', '1 km v bazenu', 'En prijazen „ne“', 'Prebrano poglavje'),
  thanks: texts('Theo', 'Topel kruh', 'Sedež ob oknu', 'Moja sestra'),

  expenses: {
    rent: 'Moj del najemnine',
    market: 'Tržnica',
    electricity: 'Elektrika',
    jazz: 'Jazz večer',
    bakery: 'Pekarna',
    tram: 'Mesečna za bus',
    groceries: 'Nakupi',
    socks: 'Tople nogavice',
    pottery: 'Lončarstvo',
    dumplings: 'Žlikrofi',
    haircut: 'Frizer',
    coat: 'Vintage plašč',
    train: 'Vlak do mame',
    cheese: 'Sir za Thea',
    game: 'Namizna igra',
    dinner: 'Večerja zunaj',
    cinema: 'Kino',
    clothes: 'Oblačila'
  },

  accounts: { main: 'Glavna kartica', dollars: 'Dolarska kartica', euros: 'Gotovina, evri', lei: 'Gotovina, leji', savings: 'Depozit', shares: 'Delnice', salary: 'Plača' },

  books: {
    garden: { title: 'Skrivni vrt', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Middlemarch', author: 'George Eliot' },
    odyssey: { title: 'Odiseja', author: 'Homer' },
    cranford: { title: 'Deseti brat', author: 'Josip Jurčič' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Otok zakladov', author: 'R. L. Stevenson' },
    meditations: { title: 'Dnevnik', author: 'Mark Avrelij' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Alamut', author: 'Vladimir Bartol' },
    time: { title: 'Martin Krpan', author: 'Fran Levstik' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Pomladni dan', author: 'Ciril Kosmač' }
  },

  board: {
    sea: 'Mesec na morju',
    peaks: 'Jutra nad oblaki',
    town: 'Brez načrta',
    desk: 'Soba za ustvarjanje',
    words: 'lažje, več zunaj',
    plant: 'Nekaj zelenega',
    race: 'Tudi počasni kilometri štejejo',
    cabin: 'Prvi sneg, brez signala',
    scrolling: 'manj telefona'
  }
});
