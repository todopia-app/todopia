import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Both are declined: Arii, s Arií; Thea, s Theem, Theův. */
export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Poslat návrh workshopu', 'Vrátit knihy do knihovny', 'Načrtnout nový web'),
  trip: 'Kjóto',

  habits: {
    water: 'Pít vodu',
    stretch: 'Ranní protažení',
    pages: 'Ranní stránky',
    plants: 'Zalít kytky',
    move: 'Cvičení',
    focus: 'Práce v klidu',
    walk: 'Projít se venku',
    friend: 'Napsat blízkým',
    cook: 'Uvařit si doma',
    guitar: 'Hrát na kytaru',
    read: 'Číst',
    phone: 'Spát bez mobilu'
  },

  events: {
    swim: 'Plavání',
    kickOff: 'Start týdne',
    pottery: 'Keramika',
    workshop: 'Workshop s klientem',
    groceries: 'Nákup',
    coffee: 'Kafe s Theem',
    shoot: 'Focení portfolia',
    print: 'Vyzvednout plakát',
    dinner: 'Večeře u mámy',
    sprint: 'Navrhování',
    budget: 'Hodinka na rozpočet',
    studio: 'Den v ateliéru',
    jazz: 'Jazzový večer',
    fleaMarket: 'Bleší trh',
    climbing: 'Lezení',
    riverWalk: 'Procházka u řeky',
    review: 'Ohlédnutí za týdnem',
    birthday: 'Theo má narozeniny'
  },

  wins: texts('Návrh je odeslaný', '1 km v bazénu', 'Laskavé „ne“', 'Dočtená kapitola'),
  thanks: texts('Theo', 'Teplý chleba', 'Místo u okna', 'Moje ségra'),

  expenses: {
    rent: 'Moje část nájmu',
    market: 'Farmářský trh',
    electricity: 'Elektřina',
    jazz: 'Jazzový večer',
    bakery: 'Pekárna',
    tram: 'Tramvajenka',
    groceries: 'Nákup',
    socks: 'Vlněné ponožky',
    pottery: 'Keramika',
    dumplings: 'Vietnamské bistro',
    haircut: 'Kadeřnictví',
    coat: 'Kabát ze sekáče',
    train: 'Vlak k mámě',
    cheese: 'Sýr pro Thea',
    game: 'Desková hra',
    dinner: 'Večeře venku',
    cinema: 'Kino',
    clothes: 'Oblečení'
  },

  accounts: { main: 'Hlavní karta', dollars: 'Dolarová karta', euros: 'Hotovost, eura', lei: 'Hotovost, lei', savings: 'Vklad', shares: 'Akcie', salary: 'Výplata' },

  books: {
    garden: { title: 'Tajná zahrada', author: 'Frances Hodgson Burnettová' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Švejk', author: 'Jaroslav Hašek' },
    odyssey: { title: 'Odyssea', author: 'Homér' },
    cranford: { title: 'Babička', author: 'Božena Němcová' },
    kokoro: { title: 'Kokoro', author: 'Nacume Sóseki' },
    emma: { title: 'Emma', author: 'Jane Austenová' },
    treasure: { title: 'Krakatit', author: 'Karel Čapek' },
    meditations: { title: 'Hovory k sobě', author: 'Marcus Aurelius' },
    jane: { title: 'Jana Eyrová', author: 'Charlotte Brontëová' },
    women: { title: 'Malé ženy', author: 'Louisa May Alcottová' },
    time: { title: 'Kytice', author: 'Karel Jaromír Erben' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelleyová' },
    room: { title: 'Saturnin', author: 'Zdeněk Jirotka' }
  },

  board: {
    sea: 'Měsíc u moře',
    peaks: 'Rána nad mraky',
    town: 'Uličky bez mapy',
    desk: 'Místo na tvoření',
    words: 'lehčeji, víc venku',
    plant: 'Něco zeleného',
    race: 'I pomalé kilometry se počítají',
    cabin: 'První sníh, žádný signál',
    scrolling: 'míň mobilu'
  }
});
