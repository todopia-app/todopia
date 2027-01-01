import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Skicka offerten', 'Lämna tillbaka böckerna', 'Skissa på nya hemsidan'),
  trip: 'Kyoto',

  habits: {
    water: 'Dricka vatten',
    stretch: 'Morgonstretch',
    pages: 'Skriva tre sidor',
    plants: 'Vattna växter',
    move: 'Träna',
    focus: 'Fokustid',
    walk: 'Ta en promenad',
    friend: 'Skriva till en vän',
    cook: 'Laga mat hemma',
    guitar: 'Öva gitarr',
    read: 'Läsa',
    phone: 'Sova utan mobil'
  },

  events: {
    swim: 'Simning',
    kickOff: 'Veckostart med teamet',
    pottery: 'Keramikkurs',
    workshop: 'Workshop med kund',
    groceries: 'Storhandla',
    coffee: 'Fika med Theo',
    shoot: 'Fotografering',
    print: 'Hämta tavlan',
    dinner: 'Hos mamma',
    sprint: 'Designsprint',
    budget: 'Budgettimme',
    studio: 'Dag i ateljén',
    jazz: 'Jazzkväll',
    fleaMarket: 'Loppis',
    climbing: 'Klättring',
    riverWalk: 'Långpromenad vid ån',
    review: 'Veckokoll',
    birthday: 'Theos födelsedag'
  },

  wins: texts('Lämnade in utkastet', 'Simmade 1 km', 'Sa nej, vänligt', 'Läste klart kapitlet'),
  thanks: texts('Theo', 'Varmt bröd', 'Ett tyst tåg', 'Min syster'),

  expenses: {
    rent: 'Min del av hyran',
    market: 'Grönt från torget',
    electricity: 'El',
    jazz: 'Jazzkväll',
    bakery: 'Bageriet',
    tram: 'Månadskort',
    groceries: 'Storhandling',
    socks: 'Yllesockor',
    pottery: 'Keramikkurs',
    dumplings: 'Dumplings',
    haircut: 'Frisör',
    coat: 'Vintagekappa',
    train: 'Tåg till mamma',
    cheese: 'Ost till Theo',
    game: 'Brädspel',
    dinner: 'Middag ute',
    cinema: 'Bio',
    clothes: 'Kläder'
  },

  accounts: { main: 'Huvudkort', dollars: 'Dollarkort', euros: 'Kontanter, euro', lei: 'Kontanter, lei', savings: 'Sparkonto', shares: 'Aktier', salary: 'Lön' },

  books: {
    garden: { title: 'Den hemliga trädgården', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Röda rummet', author: 'August Strindberg' },
    odyssey: { title: 'Odysséen', author: 'Homeros' },
    cranford: { title: 'Jerusalem', author: 'Selma Lagerlöf' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Dracula', author: 'Bram Stoker' },
    meditations: { title: 'Doktor Glas', author: 'Hjalmar Söderberg' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Unga kvinnor', author: 'Louisa May Alcott' },
    time: { title: 'Körkarlen', author: 'Selma Lagerlöf' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Heidi', author: 'Johanna Spyri' }
  },

  board: {
    sea: 'Havet, länge',
    peaks: 'Ovanför molnen',
    town: 'Utan karta',
    desk: 'Ett rum att skapa i',
    words: 'lättare, modigare',
    plant: 'Något grönt',
    race: 'Långsamt räknas också',
    cabin: 'Första snön, ingen täckning',
    scrolling: 'mindre scrollande'
  }
});
