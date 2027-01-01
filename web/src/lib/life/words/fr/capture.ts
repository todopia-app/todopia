import type { Grammar } from '../grammar';

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

const PARTS = ['matin', 'après-midi', 'aprèm', 'aprem', 'soir', 'midi', 'nuit', 'en soirée', 'dans la matinée'];
const named = (day: number): string[] => [WEEKDAYS[day]!, ...[...PARTS, 'prochain'].map((part) => `${WEEKDAYS[day]} ${part}`)];
/** `Le lundi` and `lundis` come back every week, `lundi` does not. */
const repeated = (day: number): string[] => [`${WEEKDAYS[day]}s`, `le ${WEEKDAYS[day]}`, `les ${WEEKDAYS[day]}s`];

export const grammar: Grammar = {
  /** A colon has a space before it in French. */
  note: ['note', 'note:', 'note :', 'idée:', 'idée :'],
  habit: ['habitude', 'habitude:', 'habitude :'],

  everyDay: ['tous les jours', 'chaque jour', 'quotidiennement'],
  everyMorning: ['tous les matins', 'chaque matin'],
  everyEvening: ['tous les soirs', 'chaque soir'],

  spent: ['dépensé', 'j’ai dépensé', 'payé', 'j’ai payé'],
  /** `Livres` are books, so pounds need their whole name. */
  money: { EUR: ['euro', 'euros', 'eur'], GBP: ['livres sterling'], CHF: ['francs suisses', 'francs', 'franc'], other: ['dollar', 'dollars', 'piastres'] },
  categories: {
    food: [
      '_café',
      '_cafe_',
      'cappuccino',
      '_thé_',
      '_petit-déj',
      'petit déj',
      'déjeuner',
      'dîner',
      '_diner_',
      'goûter',
      'brunch',
      'apéro',
      'repas',
      '_courses_',
      'supermarché',
      '_marché',
      'épicerie',
      'boulanger',
      '_pain_',
      'croissant',
      'baguette',
      'pâtisserie',
      'gâteau',
      '_glace',
      '_fruit',
      'légume',
      'fromage',
      'pizza',
      'sushi',
      'crêpe',
      'burger',
      'sandwich',
      '_bière',
      '_vin_',
      '_resto',
      'restaurant',
      'cantine',
      '_bar_',
      'carrefour',
      'leclerc',
      'monoprix',
      '_lidl_',
      'poisson', 'saumon', '_thon_', 'crevette', 'poulet', '_viande', '_bœuf', '_boeuf', '_porc_', 'boucher', 'steak', 'saucisse', 'saucisson', '_jambon', 'lardon', '_lait_', 'yaourt', '_beurre_', '_œufs', '_oeufs', '_riz_', '_pâtes_', 'spaghetti', '_farine', '_sucre_', '_sauce', 'pomme', 'patate', 'tomate', 'concombre', 'carotte', 'oignon', '_ail_', '_salade', 'banane', '_orange_', '_oranges_', 'citron', 'fraise', '_melon', 'pastèque', 'raisin', 'avocat_', '_noix_', 'amande', 'chocolat', 'bonbon', 'biscuit', 'gâteaux', '_chips_', 'dessert', '_jus_', '_soda_', '_coca_', 'eau minérale', 'cocktail', '_soupe', 'kebab', '_tacos', 'frites', 'raclette', 'quiche', 'traiteur', 'primeur', 'intermarché', 'auchan', 'franprix', '_picard_', '_aldi_', 'biocoop', 'deliveroo', 'uber eats', 'just eat', 'too good to go', 'mcdo', 'burger king', '_kfc_', 'starbucks', 'viennoiserie', 'ramen', '_déj_', '_petit dej', '_dej_', '_cafe', '_the_', '_petit-dej', 'petit dej', 'dejeuner', 'diner', 'gouter', 'apero', 'supermarche', '_marche', 'epicerie', 'patisserie', 'gateau', 'legume', 'crepe', '_biere', '_pates_', 'pasteque', 'gateaux', 'eau minerale', 'intermarche'
    ],
    home: ['loyer', 'électricité', '_edf_', '_gaz_', 'chauffage', 'facture d’eau', 'internet', 'wifi', 'forfait', 'assurance', 'meuble', 'ikea', '_plante', 'lessive', 'ménage', '_charges_', 'crédit immobilier', 'taxe foncière', 'taxe d’habitation', '_engie_', '_eau_', 'veolia', 'facture de téléphone', 'box internet', 'papier toilette', 'essuie-tout', 'ampoule', '_piles_', 'rideau', '_draps', '_couette', '_oreiller', 'serviette', '_poêle_', 'casserole', 'bouilloire', 'aspirateur', '_frigo', 'réfrigérateur', 'lave-linge', 'machine à laver', '_outil', 'plombier', 'électricien', 'bricolage', 'castorama', 'leroy merlin', 'conforama', '_jysk_', '_peinture', '_fleurs_', 'croquettes', 'vétérinaire', 'liquide vaisselle', 'femme de ménage', 'electricite', 'menage', 'credit immobilier', 'taxe fonciere', 'facture de telephone', '_poele_', 'refrigerateur', 'machine a laver', 'electricien', 'veterinaire', 'femme de menage'],
    travel: ['métro', '_metro_', '_bus_', '_tram', '_rer_', '_train', '_tgv_', 'sncf', 'navigo', 'taxi', '_uber_', '_vélib', 'covoiturage', 'blablacar', 'essence', 'gasoil', 'parking', 'péage', '_vol_', '_avion', '_ratp_', 'ouigo', '_ter_', 'flixbus', '_bolt_', 'trottinette', '_vélo', '_diesel_', '_gazole', 'station-service', 'lavage auto', 'lavage voiture', '_pneu', '_garage_', 'contrôle technique', '_amende', '_pv_', 'hôtel', '_hotel', 'airbnb', 'booking', 'aéroport', '_visa_', '_ferry', 'ryanair', 'easyjet', 'air france', '_vtc_', 'metro', '_velib', 'peage', '_velo', 'controle technique', 'hotel', 'aeroport'],
    style: ['vêtement', 'chaussure', 'baskets', 'bottes', '_robe', 'chemise', 't-shirt', '_pull', 'pantalon', '_jean', '_jupe', 'manteau', '_veste', 'chaussettes', '_sac_', 'boucles d’oreilles', '_sandales', 'chaussons', '_tongs_', 'sous-vêtement', 'soutien-gorge', '_culotte', '_collant', 'casquette', 'bonnet', 'écharpe', '_gants_', 'ceinture', 'lunettes de soleil', '_montre_', '_bague', 'bracelet', '_collier', 'bijou', '_costume_', '_short_', '_sweat', '_legging', 'sac à dos', 'sac à main', 'portefeuille', 'pressing_', 'couturi', 'retouche', '_zara_', '_h&m_', '_kiabi', 'uniqlo', 'primark', 'vinted', 'zalando', 'decathlon', 'vetement', 'sous-vetement', 'echarpe', 'sac a dos', 'sac a main'],
    care: ['coiffeur', 'coiffeuse', 'coiffure', 'pharmacie', 'médecin', 'docteur', 'dentiste', '_crème_', 'manucure', '_ongles_', 'shampoing', 'shampooing', 'massage', 'thérapie', '_psy_', 'gynéco', '_kiné_', 'salle de sport', '_yoga_', 'pilates', '_spa_', 'épilation', 'maquillage', 'dentifrice', 'brosse à dents', 'médicament', 'comprimés', 'vitamine', 'hôpital', 'clinique', 'ostéo', 'opticien', 'lentilles de contact', 'barbier', 'pédicure', '_cire_', 'solarium', 'sauna', 'piscine', '_coach_', 'déodorant', '_savon', 'gel douche', 'serviettes hygiéniques', 'tampons', 'rasoir', '_parfum', 'mascara', 'rouge à lèvres', 'crème solaire', 'sephora', 'nocibé', 'yves rocher', 'medecin', '_creme_', 'therapie', 'gyneco', '_kine_', 'epilation', 'brosse a dents', 'medicament', 'comprimes', 'hopital', 'osteo', 'pedicure', 'deodorant', 'serviettes hygieniques', 'rouge a levres', 'creme solaire', 'nocibe']
  },

  today: ['aujourd’hui', 'ce matin', 'ce midi', 'cet après-midi', 'cet aprèm', 'cet aprem'],
  tonight: ['ce soir', 'cette nuit'],
  tomorrow: ['demain'],
  dayAfterTomorrow: ['après-demain', 'après demain', 'apres-demain'],
  partsOfDay: PARTS,

  weekdays: [named(0), named(1), named(2), named(3), named(4), named(5), named(6)],
  weekdaysRepeated: [repeated(0), repeated(1), repeated(2), repeated(3), repeated(4), repeated(5), repeated(6)],
  /** `Mer` is the sea and `jeu` a game: with their dot they are days. */
  weekdaysShort: [['dim', 'dim.'], ['lun', 'lun.'], ['mar', 'mar.'], ['mer.'], ['jeu.'], ['ven', 'ven.'], ['sam', 'sam.']],
  beforeWeekday: ['ce', 'dès', 'avant', 'pour', 'd’ici', 'd’ici à', 'jusqu’à'],
  every: ['chaque', 'tous les'],

  months: [
    ['janvier', 'janv', 'janv.', 'jan', 'jan.'],
    ['février', 'fevrier', 'févr', 'févr.', 'fév', 'fév.', 'fev'],
    ['mars'],
    ['avril', 'avr', 'avr.'],
    ['mai'],
    ['juin'],
    ['juillet', 'juil', 'juil.'],
    ['août', 'aout'],
    ['septembre', 'sept', 'sept.'],
    ['octobre', 'oct', 'oct.'],
    ['novembre', 'nov', 'nov.'],
    ['décembre', 'decembre', 'déc', 'déc.', 'dec']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['le', 'pour le', 'avant le', 'd’ici le', 'd’ici au', 'jusqu’au', 'dès le', 'à partir du', 'du', 'au'],
  ordinals: ['er'],
  shortDates: false,
  slashDates: true,
  ofMonth: [],

  /** Not `pour`: `dîner pour 6` is for six people. */
  at: ['à', 'vers', 'dès', 'jusqu’à', 'à partir de'],
  oclock: [],
  hourMark: ['h'],
  hourWords: ['heure', 'heures'],
  pastHour: { 'et demie': 30, 'et demi': 30, 'et quart': 15, 'moins le quart': -15, 'moins quart': -15 },
  halfTo: [],
  am: ['du matin', 'heure du matin', 'heures du matin'],
  pm: ['du soir', 'heures du soir', 'de l’après-midi', 'heure de l’après-midi', 'heures de l’après-midi'],
  noon: ['midi'],
  afterHour: ['avec', 'chez', 'à', 'au', 'aux', 'en', 'pour', 'dans'],
  evening: ['soir', 'soirée', 'après-midi', 'aprèm', 'aprem', 'dîner', 'diner', 'apéro', 'ciné', 'cinéma', 'film', 'concert', 'théâtre', 'opéra', 'fête'],

  birthday: ['anniversaire', 'anniv'],
  looseEnd: ['à', 'au', 'le', 'de', 'du', 'en', 'pour', 'd’ici', 'vers'],
  beforeAccount: ['de', 'du', 'de la', 'depuis', 'avec', 'par', 'en', 'sur', 'la', 'le', 'les', 'mon', 'ma', 'mes'],
  /** None: `chez le dentiste` and `à la plage` begin with one for a reason. */
  looseStart: [],
  beforeThing: ['pour', 'de', 'd’', 'du', 'en', 'chez', 'au', 'à'],

  pictures: {
    japan: ['japon', 'kyoto', 'tokyo', 'osaka', 'fuji'],
    paris: ['paris', 'lyon', 'bordeaux', 'strasbourg', 'lille', 'provence'],
    london: ['londres', 'angleterre', 'écosse', 'irlande', 'dublin', 'édimbourg'],
    italy: ['italie', 'rome', 'venise', 'florence', 'milan', 'naples', 'sicile', 'toscane'],
    newyork: ['new york', 'nyc', 'états-unis', 'usa', 'chicago', 'boston', 'san francisco', 'montréal', 'berlin', 'madrid', 'dubaï', 'singapour', 'city trip'],
    africa: ['afrique', 'safari', 'kenya', 'tanzanie', 'zanzibar', 'namibie', 'maroc', 'marrakech', 'sénégal'],
    egypt: ['égypte', 'le caire', 'louxor', 'pétra', 'petra', 'jordanie'],
    greece: ['grèce', 'santorin', 'athènes', 'crète', 'mykonos', 'corfou', 'lisbonne', 'porto', 'portugal', 'marseille'],
    beach: [
      'plage',
      'mer',
      'océan',
      'île de',
      'l’été',
      'surf',
      'vacances',
      'corse',
      'bretagne',
      'côte d’azur',
      'biarritz',
      'arcachon',
      'espagne',
      'barcelone',
      'ibiza',
      'majorque',
      'canaries',
      'guadeloupe',
      'martinique',
      'réunion',
      'maurice',
      'mexique',
      'bali',
      'maldives',
      'thaïlande',
      'hawaï',
      'miami'
    ],
    mountains: ['montagne', 'alpes', 'pyrénées', 'chamonix', 'mont blanc', 'rando', 'camping', 'gr20', 'compostelle', 'ski', 'suisse', 'norvège', 'islande', 'autriche', 'canada', 'népal', 'patagonie'],
    balloons: ['voyage', 'week-end', 'weekend', 'escapade', 'turquie', 'cappadoce', 'istanbul'],
    birthday: ['anniversaire', 'anniv', 'les 30 ans', 'les 40 ans'],
    wedding: ['mariage', 'noces', 'fiançailles', 'evjf', 'lune de miel', 'pacs'],
    party: ['fête', 'nouvel an', 'réveillon', '14 juillet', 'carnaval', 'festival', 'retrouvailles', 'feu d’artifice'],
    christmas: ['noël', 'noel', 'l’avent', 'hiver', 'neige'],
    concert: ['concert', 'théâtre', 'opéra', 'ballet', 'comédie musicale', 'spectacle', 'tournée'],
    baby: ['bébé', 'baby', 'naissance', 'accouchement', 'baptême'],
    home: ['déménagement', 'emménag', 'crémaillère', 'maison', 'appart', 'travaux', 'atelier'],
    study: ['diplôme', 'examen', 'partiels', 'concours', 'bac', 'brevet', 'master', 'soutenance', 'rentrée', 'permis'],
    race: ['course', 'marathon', 'triathlon', 'match', 'tournoi', 'compétition', '10 km', '10k']
  },

  nameless: { plan: 'Quelque chose de bien', expense: 'Dépense', habit: 'Nouvelle habitude' },
  weekly: (name, weekday) => `${name}, chaque ${WEEKDAYS[weekday]}`
};
