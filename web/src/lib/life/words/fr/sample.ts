import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Aria has an `atelier`: a `studio` is a flat with one room. */
export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Envoyer la proposition', 'Rendre les livres', 'Esquisser le nouveau site'),
  trip: 'Kyoto',

  habits: {
    water: 'Boire de l’eau',
    stretch: 'Étirements',
    pages: 'Pages du matin',
    plants: 'Arroser les plantes',
    move: 'Sport',
    focus: 'Au calme',
    walk: 'Marcher dehors',
    friend: 'Écrire à mes proches',
    cook: 'Cuisiner maison',
    guitar: 'Jouer de la guitare',
    read: 'Lire',
    phone: 'Au lit sans téléphone'
  },

  events: {
    swim: 'Natation',
    kickOff: 'Réunion d’équipe',
    pottery: 'Cours de poterie',
    workshop: 'Réunion client',
    groceries: 'Courses',
    coffee: 'Café avec Théo',
    shoot: 'Séance photo',
    print: 'Chercher le cadre',
    dinner: 'Dîner chez maman',
    sprint: 'Sprint de design',
    budget: 'Faire les comptes',
    studio: 'Journée à l’atelier',
    jazz: 'Soirée jazz',
    fleaMarket: 'Brocante',
    climbing: 'Escalade',
    riverWalk: 'Balade au bord de l’eau',
    review: 'Bilan de la semaine',
    birthday: 'Anniversaire de Théo'
  },

  wins: texts('Brouillon envoyé', '1 km à la nage', 'Dit non, gentiment', 'Chapitre terminé'),
  thanks: texts('Théo', 'Le pain chaud', 'Un train silencieux', 'Ma sœur'),

  expenses: {
    rent: 'Ma part du loyer',
    market: 'Marché',
    electricity: 'Électricité',
    jazz: 'Soirée jazz',
    bakery: 'Boulangerie',
    tram: 'Abonnement tram',
    groceries: 'Courses',
    socks: 'Chaussettes',
    pottery: 'Poterie',
    dumplings: 'Crêperie',
    haircut: 'Coiffeur',
    coat: 'Manteau vintage',
    train: 'Billet de train',
    cheese: 'Fromage',
    game: 'Jeu de société',
    dinner: 'Resto',
    cinema: 'Cinéma',
    clothes: 'Vêtements'
  },

  accounts: { main: 'Carte principale', dollars: 'Carte en dollars', euros: 'Espèces, euros', lei: 'Espèces, lei', savings: 'Livret', shares: 'Actions', salary: 'Salaire' },

  /** Short titles on the spines, and roughly the pages that `core/sample-state.ts` gives them. */
  books: {
    garden: { title: 'Le Jardin secret', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Consuelo', author: 'George Sand' },
    odyssey: { title: 'Odyssée', author: 'Homère' },
    cranford: { title: 'Colomba', author: 'Prosper Mérimée' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Bel-Ami', author: 'Guy de Maupassant' },
    meditations: { title: 'Pensées', author: 'Marc Aurèle' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Dracula', author: 'Bram Stoker' },
    time: { title: 'Candide', author: 'Voltaire' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Indiana', author: 'George Sand' }
  },

  board: {
    sea: 'Un mois à la mer',
    peaks: 'Au-dessus des nuages',
    town: 'Ruelles sans plan',
    desk: 'Un coin pour créer',
    words: 'plus de calme, plus d’air',
    plant: 'Un peu de vert',
    race: 'Même lent, ça compte',
    cabin: 'Première neige, pas de réseau',
    scrolling: 'moins d’écran'
  }
});
