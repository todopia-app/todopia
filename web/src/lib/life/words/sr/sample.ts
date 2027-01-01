import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Both are declined: Arije, s Arijom; Tea, s Teom. Foreign writers are written as they are said, as every Serbian edition does. */
export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Poslati predlog radionice', 'Vratiti knjige u biblioteku', 'Skicirati novi sajt'),
  trip: 'Kjoto',

  habits: {
    water: 'Piti vodu',
    stretch: 'Jutarnje istezanje',
    pages: 'Jutarnje stranice',
    plants: 'Zaliti cveće',
    move: 'Trening',
    focus: 'Rad u miru',
    walk: 'Šetnja napolju',
    friend: 'Javiti se nekome',
    cook: 'Kuvati kod kuće',
    guitar: 'Svirati gitaru',
    read: 'Čitanje',
    phone: 'San bez telefona'
  },

  events: {
    swim: 'Plivanje',
    kickOff: 'Početak sedmice',
    pottery: 'Grnčarija',
    workshop: 'Radionica s klijentom',
    groceries: 'Nabavka',
    coffee: 'Kafa s Teom',
    shoot: 'Fotkanje',
    print: 'Pokupiti poster',
    dinner: 'Večera kod mame',
    sprint: 'Rad na dizajnu',
    budget: 'Sat za budžet',
    studio: 'Dan u ateljeu',
    jazz: 'Džez veče',
    fleaMarket: 'Buvljak',
    climbing: 'Penjanje',
    riverWalk: 'Duga šetnja kejom',
    review: 'Osvrt na sedmicu',
    birthday: 'Teov rođendan'
  },

  wins: texts('Nacrt je poslat', '1 km u bazenu', 'Jedno ljubazno „ne”', 'Pročitano poglavlje'),
  thanks: texts('Teo', 'Topao hleb', 'Mesto do prozora', 'Moja sestra'),

  expenses: {
    rent: 'Moj deo kirije',
    market: 'Pijaca',
    electricity: 'Struja',
    jazz: 'Džez veče',
    bakery: 'Pekara',
    tram: 'Mesečna karta',
    groceries: 'Nabavka',
    socks: 'Čarape',
    pottery: 'Grnčarija',
    dumplings: 'Gibanica',
    haircut: 'Frizer',
    coat: 'Vintidž kaput',
    train: 'Voz kući',
    cheese: 'Sir za Tea',
    game: 'Domine',
    dinner: 'Večera u gradu',
    cinema: 'Bioskop',
    clothes: 'Odeća'
  },

  accounts: { main: 'Glavna kartica', dollars: 'Dolarska kartica', euros: 'Gotovina, evri', lei: 'Gotovina, leji', savings: 'Oročena štednja', shares: 'Akcije', salary: 'Plata' },

  books: {
    garden: { title: 'Tajni vrt', author: 'Frensis Hodžson Bernet' },
    walden: { title: 'Volden', author: 'Henri Dejvid Toro' },
    middlemarch: { title: 'Seobe', author: 'Miloš Crnjanski' },
    odyssey: { title: 'Odiseja', author: 'Homer' },
    cranford: { title: 'Nečista krv', author: 'Bora Stanković' },
    kokoro: { title: 'Kokoro', author: 'Nacume Soseki' },
    emma: { title: 'Ema', author: 'Džejn Ostin' },
    treasure: { title: 'Koreni', author: 'Dobrica Ćosić' },
    meditations: { title: 'Samome sebi', author: 'Marko Aurelije' },
    jane: { title: 'Džejn Ejr', author: 'Šarlot Bronte' },
    women: { title: 'Derviš i smrt', author: 'Meša Selimović' },
    time: { title: 'Prokleta avlija', author: 'Ivo Andrić' },
    frankenstein: { title: 'Frankenštajn', author: 'Meri Šeli' },
    room: { title: 'Peščanik', author: 'Danilo Kiš' }
  },

  board: {
    sea: 'Mesec na moru',
    peaks: 'Iznad oblaka',
    town: 'Ulice bez plana',
    desk: 'Soba za stvaranje',
    words: 'lakše, više napolju',
    plant: 'Nešto zeleno',
    race: 'I spori kilometri se računaju',
    cabin: 'Prvi sneg, bez signala',
    scrolling: 'manje telefona'
  }
});
