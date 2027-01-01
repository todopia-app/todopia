import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Voorstel workshop sturen', 'Boeken terug naar de bieb', 'Nieuwe homepage schetsen'),
  trip: 'Kyoto',

  habits: {
    water: 'Water drinken',
    stretch: 'Ochtendstretch',
    pages: 'Drie pagina’s',
    plants: 'Planten gieten',
    move: 'Sporten',
    focus: 'Focusblok',
    walk: 'Even naar buiten',
    friend: 'Vrienden appen',
    cook: 'Thuis koken',
    guitar: 'Gitaar oefenen',
    read: 'Lezen',
    phone: 'Geen mobiel in bed'
  },

  events: {
    swim: 'Zwemmen',
    kickOff: 'Weekstart',
    pottery: 'Keramiekles',
    workshop: 'Workshop met klant',
    groceries: 'Boodschappen',
    coffee: 'Koffie met Theo',
    shoot: 'Fotoshoot',
    print: 'Print ophalen',
    dinner: 'Eten bij mama',
    sprint: 'Designsprint',
    budget: 'Geldzaken',
    studio: 'Dag in het atelier',
    jazz: 'Jazzavond',
    fleaMarket: 'Rommelmarkt',
    climbing: 'Klimmen',
    riverWalk: 'Lang langs de rivier',
    review: 'Weekterugblik',
    birthday: 'Theo is jarig'
  },

  wins: texts('Eerste versie verstuurd', '1 km gezwommen', 'Vriendelijk nee gezegd', 'Hoofdstuk af'),
  thanks: texts('Theo', 'Warm brood', 'Een stille trein', 'Mijn zus'),

  expenses: {
    rent: 'Mijn deel van de huur',
    market: 'Van de markt',
    electricity: 'Stroom',
    jazz: 'Jazzavond',
    bakery: 'Bakker',
    tram: 'Ov-abonnement',
    groceries: 'Boodschappen',
    socks: 'Wollen sokken',
    pottery: 'Keramiekles',
    dumplings: 'Dumplings',
    haircut: 'Kapper',
    coat: 'Vintage jas',
    train: 'Trein naar mama',
    cheese: 'Kaas voor Theo',
    game: 'Bordspel',
    dinner: 'Uit eten',
    cinema: 'Bioscoop',
    clothes: 'Kleren'
  },

  accounts: { main: 'Hoofdpas', dollars: 'Dollarpas', euros: 'Contant, euro’s', lei: 'Contant, lei', savings: 'Spaarrekening', shares: 'Aandelen', salary: 'Salaris' },

  books: {
    garden: { title: 'De geheime tuin', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Middlemarch', author: 'George Eliot' },
    odyssey: { title: 'Odyssee', author: 'Homerus' },
    cranford: { title: 'Max Havelaar', author: 'Multatuli' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Schateiland', author: 'R. L. Stevenson' },
    meditations: { title: 'Orlando', author: 'Virginia Woolf' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Eline Vere', author: 'Louis Couperus' },
    time: { title: 'Titaantjes', author: 'Nescio' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Heidi', author: 'Johanna Spyri' }
  },

  board: {
    sea: 'Maand aan zee',
    peaks: 'Boven de wolken',
    town: 'Zomaar dwalen',
    desk: 'Een eigen maakplek',
    words: 'lichter, vaker buiten',
    plant: 'Iets groens',
    race: 'Langzaam telt ook',
    cabin: 'Eerste sneeuw, geen bereik',
    scrolling: 'minder scrollen'
  }
});
