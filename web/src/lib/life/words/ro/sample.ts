import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Trimit oferta pentru atelier', 'Duc înapoi cărțile', 'Schițez noul site'),
  trip: 'Kyoto',

  habits: {
    water: 'Beau apă',
    stretch: 'Întinderi dimineața',
    pages: 'Pagini matinale',
    plants: 'Ud plantele',
    move: 'Sport',
    focus: 'Lucru fără telefon',
    walk: 'Ies la plimbare',
    friend: 'Scriu unui om drag',
    cook: 'Gătesc acasă',
    guitar: 'Exersez la chitară',
    read: 'Citesc',
    phone: 'Pat fără telefon'
  },

  events: {
    swim: 'Înot',
    kickOff: 'Ședința de luni',
    pottery: 'Curs de ceramică',
    workshop: 'Atelier cu clienta',
    groceries: 'Cumpărături',
    coffee: 'Cafea cu Teo',
    shoot: 'Ședință foto',
    print: 'Iau tabloul înrămat',
    dinner: 'Cină la mama',
    sprint: 'Sprint de design',
    budget: 'Ora de buget',
    studio: 'O zi la atelier',
    jazz: 'Seară de jazz',
    fleaMarket: 'Talcioc',
    climbing: 'Escaladă',
    riverWalk: 'Plimbare pe malul râului',
    review: 'Bilanțul săptămânii',
    birthday: 'Ziua lui Teo'
  },

  wins: texts('Schița e trimisă', 'Am înotat 1 km', 'Am spus nu, frumos', 'Am terminat capitolul'),
  thanks: texts('Teo', 'Pâine caldă', 'Un tren liniștit', 'Sora mea'),

  expenses: {
    rent: 'Partea mea de chirie',
    market: 'Piața de sâmbătă',
    electricity: 'Curent',
    jazz: 'Seară de jazz',
    bakery: 'Brutărie',
    tram: 'Abonament tramvai',
    groceries: 'Cumpărături',
    socks: 'Șosete de lână',
    pottery: 'Curs de ceramică',
    dumplings: 'Colțunași',
    haircut: 'Tuns',
    coat: 'Palton vintage',
    train: 'Tren spre mama',
    cheese: 'Brânză pentru Teo',
    game: 'Joc de societate',
    dinner: 'Cină în oraș',
    cinema: 'Cinema',
    clothes: 'Haine'
  },

  accounts: { main: 'Cardul principal', dollars: 'Card în dolari', euros: 'Numerar, euro', lei: 'Numerar, lei', savings: 'Depozit', shares: 'Acțiuni', salary: 'Salariu' },

  books: {
    garden: { title: 'Grădina secretă', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'La Medeleni', author: 'Ionel Teodoreanu' },
    odyssey: { title: 'Odiseea', author: 'Homer' },
    cranford: { title: 'Mara', author: 'Ioan Slavici' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Heidi', author: 'Johanna Spyri' },
    meditations: { title: 'Poezii', author: 'Mihai Eminescu' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Dracula', author: 'Bram Stoker' },
    time: { title: 'Adela', author: 'Garabet Ibrăileanu' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Ion', author: 'Liviu Rebreanu' }
  },

  board: {
    sea: 'O lună la mare',
    peaks: 'Peste nori',
    town: 'Străzi fără hartă',
    desk: 'O cameră de meșterit',
    words: 'mai mult afară',
    plant: 'Ceva verde',
    race: 'Și încet se pune',
    cabin: 'Prima zăpadă, fără semnal',
    scrolling: 'mai puțin scroll'
  }
});
