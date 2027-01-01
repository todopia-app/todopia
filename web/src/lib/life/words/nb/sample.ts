import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Sende tilbudet', 'Levere bibliotekbøkene', 'Skissere den nye forsiden'),
  trip: 'Kyoto',

  habits: {
    water: 'Drikke vann',
    stretch: 'Tøye ut',
    pages: 'Skrive tre sider',
    plants: 'Vanne plantene',
    move: 'Trene',
    focus: 'Fokustid',
    walk: 'Gå en tur',
    friend: 'Skrive til en venn',
    cook: 'Lage mat hjemme',
    guitar: 'Øve på gitar',
    read: 'Lese',
    phone: 'Sove uten mobil'
  },

  events: {
    swim: 'Svømming',
    kickOff: 'Mandagsmøte',
    pottery: 'Keramikkurs',
    workshop: 'Workshop med kunde',
    groceries: 'Storhandel',
    coffee: 'Kaffe med Theo',
    shoot: 'Fotografering',
    print: 'Hente bildet',
    dinner: 'Hos mamma',
    sprint: 'Designsprint',
    budget: 'Budsjettime',
    studio: 'Dag i atelieret',
    jazz: 'Jazzkveld',
    fleaMarket: 'Loppemarked',
    climbing: 'Klatring',
    riverWalk: 'Lang tur langs elva',
    review: 'Ukesjekk',
    birthday: 'Bursdagen til Theo'
  },

  wins: texts('Leverte utkastet', 'Svømte 1 km', 'Sa pent nei', 'Leste ferdig kapittelet'),
  thanks: texts('Theo', 'Ferskt brød', 'Et stille tog', 'Søsteren min'),

  expenses: {
    rent: 'Min del av husleia',
    market: 'Bondens marked',
    electricity: 'Strøm',
    jazz: 'Jazzkveld',
    bakery: 'Bakeriet',
    tram: 'Månedskort',
    groceries: 'Storhandel',
    socks: 'Ullsokker',
    pottery: 'Keramikkurs',
    dumplings: 'Dumplings',
    haircut: 'Frisør',
    coat: 'Vintagekåpe',
    train: 'Tog til mamma',
    cheese: 'Ost til Theo',
    game: 'Brettspill',
    dinner: 'Middag ute',
    cinema: 'Kino',
    clothes: 'Klær'
  },

  accounts: { main: 'Hovedkort', dollars: 'Dollarkort', euros: 'Kontanter, euro', lei: 'Kontanter, lei', savings: 'Sparekonto', shares: 'Aksjer', salary: 'Lønn' },

  books: {
    garden: { title: 'Den hemmelige hagen', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Victoria', author: 'Knut Hamsun' },
    odyssey: { title: 'Odysseen', author: 'Homer' },
    cranford: { title: 'Et dukkehjem', author: 'Henrik Ibsen' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Dracula', author: 'Bram Stoker' },
    meditations: { title: 'Pan', author: 'Knut Hamsun' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Jenny', author: 'Sigrid Undset' },
    time: { title: 'Peer Gynt', author: 'Henrik Ibsen' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Heidi', author: 'Johanna Spyri' }
  },

  board: {
    sea: 'Bare havet',
    peaks: 'Over skyene',
    town: 'Gå seg bort',
    desk: 'Et rom å skape ting i',
    words: 'lettere, modigere',
    plant: 'Noe grønt',
    race: 'Sakte teller også',
    cabin: 'Første snø, ingen dekning',
    scrolling: 'mindre skrolling'
  }
});
