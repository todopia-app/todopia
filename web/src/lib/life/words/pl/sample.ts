import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Theo is Teo, who is never declined. Aria is: Arii, Arię, Arią. */
export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Wysłać plan warsztatów', 'Oddać książki do biblioteki', 'Naszkicować stronę główną'),
  trip: 'Kioto',

  habits: {
    water: 'Pić wodę',
    stretch: 'Poranne rozciąganie',
    pages: 'Poranne strony',
    plants: 'Podlać kwiaty',
    move: 'Trening',
    focus: 'Praca w ciszy',
    walk: 'Wyjść na spacer',
    friend: 'Napisać do bliskich',
    cook: 'Gotować w domu',
    guitar: 'Gitara',
    read: 'Czytanie',
    phone: 'Łóżko bez telefonu'
  },

  events: {
    swim: 'Basen',
    kickOff: 'Start tygodnia',
    pottery: 'Ceramika',
    workshop: 'Warsztat z klientem',
    groceries: 'Zakupy',
    coffee: 'Kawa z Teo',
    shoot: 'Sesja zdjęciowa',
    print: 'Odebrać plakat',
    dinner: 'Kolacja u mamy',
    sprint: 'Projektowanie',
    budget: 'Godzina na budżet',
    studio: 'Dzień w pracowni',
    jazz: 'Wieczór jazzowy',
    fleaMarket: 'Pchli targ',
    climbing: 'Ścianka',
    riverWalk: 'Długi spacer nad rzeką',
    review: 'Przegląd tygodnia',
    birthday: 'Urodziny Teo'
  },

  wins: texts('Szkic wysłany', '1 km na basenie', 'Spokojne „nie”', 'Rozdział skończony'),
  thanks: texts('Teo', 'Ciepły chleb', 'Miejsce przy oknie', 'Siostra'),

  expenses: {
    rent: 'Moja część czynszu',
    market: 'Zakupy na targu',
    electricity: 'Prąd',
    jazz: 'Wieczór jazzowy',
    bakery: 'Piekarnia',
    tram: 'Bilet miesięczny',
    groceries: 'Zakupy',
    socks: 'Wełniane skarpety',
    pottery: 'Ceramika',
    dumplings: 'Pierogi',
    haircut: 'Fryzjer',
    coat: 'Płaszcz vintage',
    train: 'Pociąg do mamy',
    cheese: 'Ser dla Teo',
    game: 'Planszówka',
    dinner: 'Kolacja na mieście',
    cinema: 'Kino',
    clothes: 'Ubrania'
  },

  accounts: { main: 'Główna karta', dollars: 'Karta dolarowa', euros: 'Gotówka, euro', lei: 'Gotówka, leje', savings: 'Lokata', shares: 'Akcje', salary: 'Pensja' },

  books: {
    garden: { title: 'Tajemniczy ogród', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Lalka', author: 'Bolesław Prus' },
    odyssey: { title: 'Odyseja', author: 'Homer' },
    cranford: { title: 'Cudzoziemka', author: 'Maria Kuncewiczowa' },
    kokoro: { title: 'Sedno rzeczy', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Granica', author: 'Zofia Nałkowska' },
    meditations: { title: 'Rozmyślania', author: 'Marek Aureliusz' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Quo vadis', author: 'Henryk Sienkiewicz' },
    time: { title: 'Balladyna', author: 'Juliusz Słowacki' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Solaris', author: 'Stanisław Lem' }
  },

  board: {
    sea: 'Byle nad morze',
    peaks: 'Ponad chmurami',
    town: 'Uliczki bez mapy',
    desk: 'Własna pracownia',
    words: 'lżej, odważniej, bliżej lasu',
    plant: 'Coś zielonego',
    race: 'Powoli, ale biegnę',
    cabin: 'Pierwszy śnieg, zero zasięgu',
    scrolling: 'mniej telefonu'
  }
});
