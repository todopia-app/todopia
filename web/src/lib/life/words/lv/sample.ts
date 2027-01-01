import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Aria is declined: Arias, Ariai. Teo is not. Foreign writers are written as they are said, as every Latvian edition does. */
export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Aizsūtīt klientam piedāvājumu', 'Atdot grāmatas bibliotēkai', 'Uzskicēt jauno mājaslapu'),
  trip: 'Kioto',

  habits: {
    water: 'Dzert ūdeni',
    stretch: 'Rīta rosme',
    pages: 'Rīta rindas',
    plants: 'Apliet puķes',
    move: 'Treniņš',
    focus: 'Darbs klusumā',
    walk: 'Pastaiga ārā',
    friend: 'Uzrakstīt draugiem',
    cook: 'Gatavot mājās',
    guitar: 'Spēlēt ģitāru',
    read: 'Lasīt',
    phone: 'Gulēt bez telefona'
  },

  events: {
    swim: 'Peldēšana',
    kickOff: 'Nedēļas sākums',
    pottery: 'Keramika',
    workshop: 'Tikšanās ar klientu',
    groceries: 'Pārtikas iepirkumi',
    coffee: 'Kafija ar Teo',
    shoot: 'Fotosesija',
    print: 'Izņemt plakātu',
    dinner: 'Pie mammas',
    sprint: 'Dizaina darbi',
    budget: 'Stunda budžetam',
    studio: 'Diena studijā',
    jazz: 'Džeza vakars',
    fleaMarket: 'Krāmu tirgus',
    climbing: 'Klinšu kāpšana',
    riverWalk: 'Gar Daugavu',
    review: 'Nedēļas atskats',
    birthday: 'Teo dzimšanas diena'
  },

  wins: texts('Melnraksts aizsūtīts', '1 km baseinā', 'Viens laipns „nē”', 'Izlasīta nodaļa'),
  thanks: texts('Teo', 'Silta maize', 'Vieta pie loga', 'Mana māsa'),

  expenses: {
    rent: 'Mana īres daļa',
    market: 'Tirgus',
    electricity: 'Elektrība',
    jazz: 'Džeza vakars',
    bakery: 'Maiznīca',
    tram: 'Mēneša biļete',
    groceries: 'Pārtika',
    socks: 'Vilnas zeķes',
    pottery: 'Keramika',
    dumplings: 'Pelmeņi',
    haircut: 'Frizieris',
    coat: 'Vintāžas mētelis',
    train: 'Vilciens',
    cheese: 'Labs siers',
    game: 'Galda spēle',
    dinner: 'Vakariņas pilsētā',
    cinema: 'Kino',
    clothes: 'Apģērbs'
  },

  accounts: { main: 'Galvenā karte', dollars: 'Dolāru karte', euros: 'Skaidra nauda, eiro', lei: 'Skaidra nauda, lejas', savings: 'Noguldījums', shares: 'Akcijas', salary: 'Alga' },

  books: {
    garden: { title: 'Hobits', author: 'Dž. R. R. Tolkīns' },
    walden: { title: 'Voldena', author: 'Henrijs Deivids Toro' },
    middlemarch: { title: 'Dvēseļu putenis', author: 'Aleksandrs Grīns' },
    odyssey: { title: 'Odiseja', author: 'Homērs' },
    cranford: { title: 'Zvejnieka dēls', author: 'Vilis Lācis' },
    kokoro: { title: 'Kokoro', author: 'Nacume Sōseki' },
    emma: { title: 'Emma', author: 'Džeina Ostina' },
    treasure: { title: 'Bagātību sala', author: 'R. L. Stīvensons' },
    meditations: { title: 'Pašam sev', author: 'Marks Aurēlijs' },
    jane: { title: 'Džeina Eira', author: 'Šarlote Brontē' },
    women: { title: 'Mērnieku laiki', author: 'Reinis un Matīss Kaudzītes' },
    time: { title: 'Pūt, vējiņi', author: 'Rainis' },
    frankenstein: { title: 'Frankenšteins', author: 'Mērija Šellija' },
    room: { title: 'Straumēni', author: 'Edvarts Virza' }
  },

  board: {
    sea: 'Pie jūras',
    peaks: 'Virs mākoņiem',
    town: 'Ieliņas bez plāna',
    desk: 'Istaba idejām',
    words: 'vieglāk, vairāk ārā',
    plant: 'Kaut kas zaļš',
    race: 'Arī lēni kilometri ir kilometri',
    cabin: 'Pirmais sniegs, nekādas zonas',
    scrolling: 'mazāk telefona'
  }
});
