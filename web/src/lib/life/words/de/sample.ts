import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Angebot rausschicken', 'Bücher in die Bibliothek', 'Neue Startseite skizzieren'),
  trip: 'Kyoto',

  habits: {
    water: 'Wasser trinken',
    stretch: 'Morgens dehnen',
    pages: 'Morgenseiten',
    plants: 'Pflanzen gießen',
    move: 'Sport',
    focus: 'Fokuszeit',
    walk: 'Spazieren gehen',
    friend: 'Freunden schreiben',
    cook: 'Zu Hause kochen',
    guitar: 'Gitarre üben',
    read: 'Lesen',
    phone: 'Kein Handy im Bett'
  },

  events: {
    swim: 'Schwimmen',
    kickOff: 'Wochenstart im Team',
    pottery: 'Töpferkurs',
    workshop: 'Workshop mit Kundin',
    groceries: 'Einkaufen',
    coffee: 'Kaffee mit Theo',
    shoot: 'Fototermin',
    print: 'Druck abholen',
    dinner: 'Essen bei Mama',
    sprint: 'Design-Sprint',
    budget: 'Kassensturz',
    studio: 'Tag im Atelier',
    jazz: 'Jazzabend',
    fleaMarket: 'Flohmarkt',
    climbing: 'Klettern',
    riverWalk: 'Lange am Fluss entlang',
    review: 'Wochenrückblick',
    birthday: 'Theos Geburtstag'
  },

  wins: texts('Entwurf abgegeben', '1 km geschwommen', 'Freundlich Nein gesagt', 'Kapitel zu Ende'),
  thanks: texts('Theo', 'Warmes Brot', 'Fast leerer Zug', 'Meine Schwester'),

  expenses: {
    rent: 'Mein Teil der Miete',
    market: 'Wochenmarkt',
    electricity: 'Strom',
    jazz: 'Jazzabend',
    bakery: 'Bäckerei',
    tram: 'Monatskarte',
    groceries: 'Einkauf',
    socks: 'Wollsocken',
    pottery: 'Töpferkurs',
    dumplings: 'Maultaschen',
    haircut: 'Friseur',
    coat: 'Vintage-Mantel',
    train: 'Zug zu Mama',
    cheese: 'Käse für Theo',
    game: 'Brettspiel',
    dinner: 'Essen gehen',
    cinema: 'Kino',
    clothes: 'Kleidung'
  },

  accounts: { main: 'Hauptkarte', dollars: 'Dollarkarte', euros: 'Bargeld, Euro', lei: 'Bargeld, Lei', savings: 'Tagesgeld', shares: 'Aktien', salary: 'Gehalt' },

  books: {
    garden: { title: 'Der geheime Garten', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Buddenbrooks', author: 'Thomas Mann' },
    odyssey: { title: 'Odyssee', author: 'Homer' },
    cranford: { title: 'Effi Briest', author: 'Theodor Fontane' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Die Schatzinsel', author: 'R. L. Stevenson' },
    meditations: { title: 'Faust', author: 'J. W. von Goethe' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Dracula', author: 'Bram Stoker' },
    time: { title: 'Immensee', author: 'Theodor Storm' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Heidi', author: 'Johanna Spyri' }
  },

  board: {
    sea: 'Ein Monat am Meer',
    peaks: 'Morgens über den Wolken',
    town: 'Gassen ohne Plan',
    desk: 'Ein Zimmer zum Werkeln',
    words: 'leichter, mutiger, öfter raus',
    plant: 'Etwas Grünes',
    race: 'Langsam zählt auch',
    cabin: 'Erster Schnee, kein Netz',
    scrolling: 'weniger scrollen'
  }
});
