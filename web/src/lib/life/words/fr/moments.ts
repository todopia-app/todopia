import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'fr'>): MomentTexts => {
  /** `1 000 000 de pétales`, `d’heures`: French has a form of its own for whole millions. Nought is singular: `0 pétale`. */
  const counted = (count: number, one: string, more: string) => f.count(count, { one: `# ${one}`, many: `# ${/^[aeiouhéêè]/.test(more) ? 'd’' : 'de '}${more}`, other: `# ${more}` });
  const word = (count: number, one: string, more: string) => f.count(count, { one, many: more, other: more });
  return {

    keepsakes: {
      'full-valley': { name: 'Toute la vallée', how: 'Toutes les habitudes en un jour, trois au moins' },
      daydreamer: { name: 'Dans les nuages', how: 'Accroche cinq choses au pêle-mêle' },
      'eyes-open': { name: 'Les yeux ouverts', how: 'Note dix dépenses' },
      'quiet-wallet': { name: 'Porte-monnaie sage', how: 'Trois jours d’affilée sans dépense' },
      'first-pot': { name: 'Premier bourgeon', how: 'Tiens ta première habitude' },
      uphill: { name: 'À mi-chemin', how: 'Fais la moitié d’un objectif' },
      'off-the-list': { name: 'Rayé de la liste', how: 'Termine dix tâches' },
      'soft-heart': { name: 'Cœur tendre', how: 'Sept jours avec un merci dans ton journal' },
      'long-letters': { name: 'Longue lettre', how: 'Écris 150 mots en un jour' },
      'inky-fingers': { name: 'Doigts pleins d’encre', how: 'Cinq jours de journal' },
      'slow-breath': { name: 'Long souffle', how: 'Respire une minute, dix fois' },
      'last-page': { name: 'Dernière page', how: 'Finis un livre' },
      bookish: { name: 'Rat de bibliothèque', how: 'Finis huit livres' },
      'morning-person': { name: 'Avec le soleil', how: 'Une habitude du matin avant neuf heures' },
      'eight-glasses': { name: 'Huit verres d’eau', how: 'Bois huit verres d’eau en un jour' },
      'three-weeks': { name: 'Trois semaines', how: '21 jours d’affilée' },
      'a-hundred': { name: 'Cent jours', how: '100 jours d’affilée' },
      'full-shelf': { name: 'Étagère pleine', how: 'Finis 24 livres' },
      harvest: { name: 'Arrivée', how: 'Atteins un objectif' }
    },

    units: {
      pages: (count) => word(count, 'page', 'pages'),
      glasses: (count) => word(count, 'verre', 'verres'),
      steps: () => 'pas',
      hours: (count) => word(count, 'heure', 'heures'),
      times: () => 'fois',
      songs: (count) => word(count, 'chanson', 'chansons')
    },

    progress: {
      done: 'C’est fait',
      open: 'En bouton',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Annuler',
      removed: 'Retiré',
      keepsake: { title: (name) => `Un nouveau trésor\u00a0: ${name}`, text: 'Il est déjà sur ton étagère.' },
      keepsakes: { title: (count) => counted(count, 'nouveau trésor', 'nouveaux trésors'), text: 'Ils sont déjà sur ton étagère.' },
      mood: { title: 'C’est noté, merci' },
      harvest: 'Objectif atteint',
      book: { title: 'Un livre de plus', text: (title) => `«\u00a0${title}\u00a0», de la première à la dernière page.` },
      breath: { title: 'Une minute de calme' },
      checkIn: { title: 'La semaine est rangée', text: 'À la prochaine.' },
      jotted: (count) => (count === 1 ? 'C’est à sa place' : `${f.number(count)} choses à leur place`),
      photoStays: { title: 'Cette photo reste sur cet appareil', text: 'Il n’y a plus de place en ligne pour les photos.' },
      tooLong: { title: 'Texte trop long', text: 'Il reste sur cet appareil.' }
    }
  };
};
