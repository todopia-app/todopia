import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Both are declined: Arie, s Ariou; Thea, s Theom. */
export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Poslať návrh workshopu', 'Vrátiť knihy do knižnice', 'Načrtnúť novú stránku'),
  trip: 'Kjóto',

  habits: {
    water: 'Piť vodu',
    stretch: 'Ranný strečing',
    pages: 'Ranné stránky',
    plants: 'Poliať kvety',
    move: 'Cvičenie',
    focus: 'Práca v tichu',
    walk: 'Prejsť sa vonku',
    friend: 'Napísať blízkym',
    cook: 'Navariť si doma',
    guitar: 'Hrať na gitare',
    read: 'Čítať',
    phone: 'Spať bez mobilu'
  },

  events: {
    swim: 'Plávanie',
    kickOff: 'Štart týždňa',
    pottery: 'Keramika',
    workshop: 'Workshop s klientom',
    groceries: 'Nákup',
    coffee: 'Káva s Theom',
    shoot: 'Fotenie portfólia',
    print: 'Vyzdvihnúť plagát',
    dinner: 'Večera u mamy',
    sprint: 'Navrhovanie',
    budget: 'Hodinka s rozpočtom',
    studio: 'Deň v ateliéri',
    jazz: 'Džezový večer',
    fleaMarket: 'Blší trh',
    climbing: 'Lezenie',
    riverWalk: 'Prechádzka pri Dunaji',
    review: 'Ohliadnutie za týždňom',
    birthday: 'Theo má narodeniny'
  },

  wins: texts('Návrh je odoslaný', '1 km v bazéne', 'Láskavé „nie“', 'Dočítaná kapitola'),
  thanks: texts('Theo', 'Teplý chlieb', 'Miesto pri okne', 'Moja sestra'),

  expenses: {
    rent: 'Moja časť nájmu',
    market: 'Nákup na trhu',
    electricity: 'Elektrina',
    jazz: 'Džezový večer',
    bakery: 'Pekáreň',
    tram: 'Električenka',
    groceries: 'Nákup',
    socks: 'Vlnené ponožky',
    pottery: 'Keramika',
    dumplings: 'Bryndzové pirohy',
    haircut: 'Kaderníctvo',
    coat: 'Kabát zo sekáča',
    train: 'Vlak k mame',
    cheese: 'Syr pre Thea',
    game: 'Spoločenská hra',
    dinner: 'Večera vonku',
    cinema: 'Kino',
    clothes: 'Oblečenie'
  },

  accounts: { main: 'Hlavná karta', dollars: 'Dolárová karta', euros: 'Hotovosť, eurá', lei: 'Hotovosť, lei', savings: 'Vklad', shares: 'Akcie', salary: 'Výplata' },

  books: {
    garden: { title: 'Tajná záhrada', author: 'Frances Hodgson Burnettová' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Middlemarch', author: 'George Eliotová' },
    odyssey: { title: 'Odysea', author: 'Homér' },
    cranford: { title: 'Živý bič', author: 'Milo Urban' },
    kokoro: { title: 'Kokoro', author: 'Nacume Sóseki' },
    emma: { title: 'Emma', author: 'Jane Austenová' },
    treasure: { title: 'Jozef Mak', author: 'Jozef Cíger-Hronský' },
    meditations: { title: 'Myšlienky', author: 'Marcus Aurelius' },
    jane: { title: 'Jana Eyrová', author: 'Charlotte Brontëová' },
    women: { title: 'Červené víno', author: 'František Hečko' },
    time: { title: 'Marína', author: 'Andrej Sládkovič' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelleyová' },
    room: { title: 'Pomocník', author: 'Ladislav Ballek' }
  },

  board: {
    sea: 'Mesiac pri mori',
    peaks: 'Nad mrakmi',
    town: 'Uličky bez mapy',
    desk: 'Miesto na tvorenie',
    words: 'ľahšie, viac vonku',
    plant: 'Niečo zelené',
    race: 'Rátajú sa aj pomalé kilometre',
    cabin: 'Prvý sneh, žiadny signál',
    scrolling: 'menej mobilu'
  }
});
