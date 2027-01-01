import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Mandare la proposta', 'Riportare i libri', 'Abbozzare la nuova homepage'),
  trip: 'Kyoto',

  habits: {
    water: 'Bere acqua',
    stretch: 'Stretching',
    pages: 'Pagine del mattino',
    plants: 'Annaffiare le piante',
    move: 'Palestra',
    focus: 'Focus',
    walk: 'Due passi',
    friend: 'Sentire gli amici',
    cook: 'Cucinare a casa',
    guitar: 'Suonare la chitarra',
    read: 'Leggere',
    phone: 'Letto senza telefono'
  },

  events: {
    swim: 'Nuoto',
    kickOff: 'Riunione di team',
    pottery: 'Corso di ceramica',
    workshop: 'Workshop col cliente',
    groceries: 'Fare la spesa',
    coffee: 'Caffè con Teo',
    shoot: 'Shooting',
    print: 'Ritiro quadro',
    dinner: 'Cena da mamma',
    sprint: 'Design sprint',
    budget: 'Conti di casa',
    studio: 'Giornata in studio',
    jazz: 'Serata jazz',
    fleaMarket: 'Mercatino',
    climbing: 'Arrampicata',
    riverWalk: 'Passeggiata al fiume',
    review: 'Fare il punto',
    birthday: 'Compleanno di Teo'
  },

  wins: texts('Ho consegnato la bozza', 'Ho nuotato 1 km', 'Un no detto con garbo', 'Ho finito il capitolo'),
  thanks: texts('Teo', 'Il pane caldo', 'Un treno silenzioso', 'Mia sorella'),

  expenses: {
    rent: 'Affitto',
    market: 'Mercato',
    electricity: 'Luce',
    jazz: 'Serata jazz',
    bakery: 'Forno',
    tram: 'Abbonamento',
    groceries: 'Supermercato',
    socks: 'Calze di lana',
    pottery: 'Ceramica',
    dumplings: 'Ravioli',
    haircut: 'Parrucchiere',
    coat: 'Cappotto vintage',
    train: 'Treno da mamma',
    cheese: 'Formaggio',
    game: 'Gioco da tavolo',
    dinner: 'Cena fuori',
    cinema: 'Cinema',
    clothes: 'Vestiti'
  },

  accounts: { main: 'Carta principale', dollars: 'Carta in dollari', euros: 'Contanti, euro', lei: 'Contanti, lei', savings: 'Deposito', shares: 'Azioni', salary: 'Stipendio' },

  /** Short titles on the spines, and roughly the pages that `core/sample-state.ts` gives them. */
  books: {
    garden: { title: 'Il giardino segreto', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'I Viceré', author: 'Federico De Roberto' },
    odyssey: { title: 'Odissea', author: 'Omero' },
    cranford: { title: 'Senilità', author: 'Italo Svevo' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'I Malavoglia', author: 'Giovanni Verga' },
    meditations: { title: 'Pensieri', author: 'Marco Aurelio' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Dracula', author: 'Bram Stoker' },
    time: { title: 'Candido', author: 'Voltaire' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Cenere', author: 'Grazia Deledda' }
  },

  board: {
    sea: 'Un mese al mare',
    peaks: 'Mattine sopra le nuvole',
    town: 'Vicoli senza mappa',
    desk: 'Una stanza per creare',
    words: 'più calma, più aria aperta',
    plant: 'Qualcosa di verde',
    race: 'Anche piano vale',
    cabin: 'Prima neve, niente campo',
    scrolling: 'meno schermo'
  }
});
