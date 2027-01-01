import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Elküldeni az ajánlatot', 'Visszavinni a könyveket', 'Felvázolni az új honlapot'),
  trip: 'Kiotó',

  habits: {
    water: 'Vízivás',
    stretch: 'Reggeli nyújtás',
    pages: 'Reggeli oldalak',
    plants: 'Növények öntözése',
    move: 'Edzés',
    focus: 'Fókuszidő',
    walk: 'Egy jó séta',
    friend: 'Írni egy barátnak',
    cook: 'Főzés otthon',
    guitar: 'Gitározás',
    read: 'Olvasás',
    phone: 'Ágy mobil nélkül'
  },

  events: {
    swim: 'Úszás',
    kickOff: 'Hétindító megbeszélés',
    pottery: 'Kerámiaóra',
    workshop: 'Workshop egy ügyfélnél',
    groceries: 'Bevásárlás',
    coffee: 'Kávé Teóval',
    shoot: 'Fotózás',
    print: 'Képért menni',
    dinner: 'Vacsora anyánál',
    sprint: 'Tervezősprint',
    budget: 'Pénzügyek órája',
    studio: 'Nap a műteremben',
    jazz: 'Jazzest',
    fleaMarket: 'Bolhapiac',
    climbing: 'Falmászás',
    riverWalk: 'Hosszú séta a folyónál',
    review: 'Heti visszatekintő',
    birthday: 'Teó születésnapja'
  },

  wins: texts('Leadtam a vázlatot', 'Úsztam 1 km-t', 'Kedvesen mondtam nemet', 'Befejeztem a fejezetet'),
  thanks: texts('Teó', 'Meleg kenyér', 'Egy csendes vonat', 'A húgom'),

  expenses: {
    rent: 'Az én részem a lakbérből',
    market: 'Piac',
    electricity: 'Villany',
    jazz: 'Jazzest',
    bakery: 'Pékség',
    tram: 'Bérlet',
    groceries: 'Bevásárlás',
    socks: 'Gyapjúzokni',
    pottery: 'Kerámiaóra',
    dumplings: 'Gombóc',
    haircut: 'Fodrász',
    coat: 'Kabát',
    train: 'Vonatjegy',
    cheese: 'Sajt Teónak',
    game: 'Társasjáték',
    dinner: 'Vacsora étteremben',
    cinema: 'Mozi',
    clothes: 'Ruha'
  },

  accounts: { main: 'Fő kártya', dollars: 'Dollárkártya', euros: 'Készpénz, euró', lei: 'Készpénz, lej', savings: 'Betét', shares: 'Részvények', salary: 'Fizetés' },

  books: {
    garden: { title: 'A titkos kert', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Anna Karenina', author: 'Lev Tolsztoj' },
    odyssey: { title: 'Odüsszeia', author: 'Homérosz' },
    cranford: { title: 'Édes Anna', author: 'Kosztolányi Dezső' },
    kokoro: { title: 'Kokoro', author: 'Nacume Szószeki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Drakula', author: 'Bram Stoker' },
    meditations: { title: 'Elmélkedések', author: 'Marcus Aurelius' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Kisasszonyok', author: 'Louisa May Alcott' },
    time: { title: 'Az időgép', author: 'H. G. Wells' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Szoba kilátással', author: 'E. M. Forster' }
  },

  board: {
    sea: 'A tengernél',
    peaks: 'Felhők fölött',
    town: 'Terv nélkül',
    desk: 'Egy szoba, ahol alkotni lehet',
    words: 'könnyebben, bátrabban',
    plant: 'Valami zöld',
    race: 'Lassan is odaérek',
    cabin: 'Első hó, semmi térerő',
    scrolling: 'kevesebb telefonozás'
  }
});
