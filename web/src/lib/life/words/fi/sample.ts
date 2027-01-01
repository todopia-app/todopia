import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Lähetä työpajatarjous', 'Palauta kirjaston kirjat', 'Luonnostele uusi etusivu'),
  trip: 'Kioto',

  habits: {
    water: 'Juo vettä',
    stretch: 'Venyttele aamulla',
    pages: 'Aamun sivut',
    plants: 'Kastele kasvit',
    move: 'Treeni',
    focus: 'Fokusaika',
    walk: 'Käy kävelyllä',
    friend: 'Viesti ystävälle',
    cook: 'Kokkaa kotona',
    guitar: 'Soita kitaraa',
    read: 'Lue',
    phone: 'Uni ilman puhelinta'
  },

  events: {
    swim: 'Uinti',
    kickOff: 'Viikkopalaveri',
    pottery: 'Keramiikkakurssi',
    workshop: 'Asiakastyöpaja',
    groceries: 'Ruokaostokset',
    coffee: 'Kahvit, Teo',
    shoot: 'Kuvauspäivä',
    print: 'Hae taulu',
    dinner: 'Illallinen äidillä',
    sprint: 'Suunnittelusprintti',
    budget: 'Budjettitunti',
    studio: 'Päivä ateljeessa',
    jazz: 'Jazzilta',
    fleaMarket: 'Kirpputori',
    climbing: 'Kiipeily',
    riverWalk: 'Pitkä kävely jokirannassa',
    review: 'Viikkokatsaus',
    birthday: 'Teon synttärit'
  },

  wins: texts('Sain luonnoksen lähetettyä', 'Uin kilometrin', 'Sanoin nätisti ei', 'Luin luvun loppuun'),
  thanks: texts('Teo', 'Lämmin leipä', 'Hiljainen juna', 'Siskoni'),

  expenses: {
    rent: 'Oma osuus vuokrasta',
    market: 'Toriostokset',
    electricity: 'Sähkö',
    jazz: 'Jazzilta',
    bakery: 'Leipomo',
    tram: 'Kuukausilippu',
    groceries: 'Ruokaostokset',
    socks: 'Villasukat',
    pottery: 'Keramiikkakurssi',
    dumplings: 'Dumplingit',
    haircut: 'Kampaaja',
    coat: 'Vintagetakki',
    train: 'Juna äidin luo',
    cheese: 'Juustoa Teolle',
    game: 'Lautapeli',
    dinner: 'Illallinen ulkona',
    cinema: 'Leffa',
    clothes: 'Vaatteet'
  },

  accounts: { main: 'Pääkortti', dollars: 'Dollarikortti', euros: 'Käteinen, eurot', lei: 'Käteinen, leut', savings: 'Talletus', shares: 'Osakkeet', salary: 'Palkka' },

  books: {
    garden: { title: 'Salainen puutarha', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Nummisuutarit', author: 'Aleksis Kivi' },
    odyssey: { title: 'Odysseia', author: 'Homeros' },
    cranford: { title: 'Rautatie', author: 'Juhani Aho' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Aarresaari', author: 'R. L. Stevenson' },
    meditations: { title: 'Kalevala', author: 'Elias Lönnrot' },
    jane: { title: 'Anna Liisa', author: 'Minna Canth' },
    women: { title: 'Pikku naisia', author: 'Louisa May Alcott' },
    time: { title: 'Aikakone', author: 'H. G. Wells' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Heidi', author: 'Johanna Spyri' }
  },

  board: {
    sea: 'Meren äärellä',
    peaks: 'Pilvien yllä',
    town: 'Ilman karttaa',
    desk: 'Huone käsillä tekemiseen',
    words: 'kevyemmin, rohkeammin',
    plant: 'Jotain vihreää',
    race: 'Hitaastikin pääsee perille',
    cabin: 'Ensilumi, ei kenttää',
    scrolling: 'vähemmän selaamista'
  }
});
