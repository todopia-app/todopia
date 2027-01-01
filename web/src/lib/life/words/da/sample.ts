import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Sende tilbuddet', 'Aflevere biblioteksbøger', 'Skitsere den nye forside'),
  trip: 'Kyoto',

  habits: {
    water: 'Drikke vand',
    stretch: 'Strække ud',
    pages: 'Skrive tre sider',
    plants: 'Vande planterne',
    move: 'Træne',
    focus: 'Fokustid',
    walk: 'Gå en tur',
    friend: 'Skrive til en ven',
    cook: 'Lave mad hjemme',
    guitar: 'Øve guitar',
    read: 'Læse',
    phone: 'Mobilfri seng'
  },

  events: {
    swim: 'Svømning',
    kickOff: 'Mandagsmøde',
    pottery: 'Keramikhold',
    workshop: 'Workshop med kunde',
    groceries: 'Storindkøb',
    coffee: 'Kaffe med Theo',
    shoot: 'Fotografering',
    print: 'Hente billedet',
    dinner: 'Middag hos mor',
    sprint: 'Designsprint',
    budget: 'Budgettime',
    studio: 'Dag i atelieret',
    jazz: 'Jazzaften',
    fleaMarket: 'Loppemarked',
    climbing: 'Klatring',
    riverWalk: 'Lang tur langs åen',
    review: 'Ugetjek',
    birthday: 'Theos fødselsdag'
  },

  wins: texts('Afleverede udkastet', 'Svømmede 1 km', 'Sagde pænt nej', 'Læste kapitlet færdigt'),
  thanks: texts('Theo', 'Varmt brød', 'Et stille tog', 'Min søster'),

  expenses: {
    rent: 'Min del af huslejen',
    market: 'Grønt fra torvet',
    electricity: 'El',
    jazz: 'Jazzaften',
    bakery: 'Bageren',
    tram: 'Pendlerkort',
    groceries: 'Storindkøb',
    socks: 'Uldsokker',
    pottery: 'Keramikhold',
    dumplings: 'Dumplings',
    haircut: 'Frisør',
    coat: 'Vintagefrakke',
    train: 'Tog til mor',
    cheese: 'Ost til Theo',
    game: 'Brætspil',
    dinner: 'Middag ude',
    cinema: 'Biograf',
    clothes: 'Tøj'
  },

  accounts: { main: 'Hovedkort', dollars: 'Dollarkort', euros: 'Kontanter, euro', lei: 'Kontanter, lei', savings: 'Opsparingskonto', shares: 'Aktier', salary: 'Løn' },

  books: {
    garden: { title: 'Den hemmelige have', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Lykke-Per', author: 'Henrik Pontoppidan' },
    odyssey: { title: 'Odysseen', author: 'Homer' },
    cranford: { title: 'Ved Vejen', author: 'Herman Bang' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Dracula', author: 'Bram Stoker' },
    meditations: { title: 'Kongens Fald', author: 'Johannes V. Jensen' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Niels Lyhne', author: 'J.P. Jacobsen' },
    time: { title: 'Mogens', author: 'J.P. Jacobsen' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Heidi', author: 'Johanna Spyri' }
  },

  board: {
    sea: 'Bare havet',
    peaks: 'Over skyerne',
    town: 'Fare vild',
    desk: 'Et rum til at lave ting i',
    words: 'lettere, modigere',
    plant: 'Noget grønt',
    race: 'Langsomt tæller også',
    cabin: 'Den første sne, ingen dækning',
    scrolling: 'mindre scrolling'
  }
});
