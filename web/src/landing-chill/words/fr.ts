import type { Words } from "./shape";

export const fr: Words = {
  language: "Français",
  meta: {
    title: "Chill Planner, pour toi qui as lâché tous tes planners",
    description: "Une appli toute douce pour tes journées, ton argent et ton humeur. Tu sautes un jour\u202f? Rien ne fane.",
  },
  nav: { label: "Principal", features: "Aperçu", price: "Prix", questions: "Questions", language: "Langue" },
  signIn: { ask: "Tu l’as déjà\u202f?", link: "Se connecter" },
  buy: {
    button: "Je le prends à 9,99\u00a0$",
    promise: ["Un seul paiement,", "sans abonnement.", "7\u00a0jours pour te faire rembourser."],
    price: "9,99\u00a0$",
    once: "Un paiement. À toi pour toujours.",
  },
  hero: {
    title: "Pour toi qui as lâché",
    accent: "tous tes planners.",
    text: "Une appli toute douce pour tes journées, ton argent et ton humeur. Tu sautes un jour\u202f? Rien ne fane.",
    tryIt: "Essaie-le",
    picture: "La page Aujourd’hui de Chill Planner\u00a0: un bonjour au-dessus d’un lac où les habitudes poussent comme des fleurs, et les trois tâches du jour",
  },

  places: {
    today: "Aujourd’hui,",
    text: "Choisis un endroit. Tout ton planner s’y installe.",
    all: "16 endroits, tous compris.",
    label: "Endroits",
    next: "Aller à l’endroit suivant",
    names: {
      light: ["Clair", "au bord du lac."],
      ann: ["Ann", "au château dans les nuages."],
      blossom: ["Sakura", "sous les cerisiers."],
      halloween: ["Halloween", "au manoir hanté."],
      mint: ["Menthe", "au fond de la mer."],
      christmas: ["Noël", "dans un village enneigé."],
      lavender: ["Lavande", "dans un champ de lavande."],
      neon: ["Néon", "dans une ville en néons."],
      forest: ["Forêt", "au cœur de la forêt."],
      midnight: ["Minuit", "au-dessus des nuages."],
      paper: ["Papier", "dans un carnet de croquis."],
      nordic: ["Nordique", "dans un port du Nord."],
      espresso: ["Espresso", "au café du coin."],
      olive: ["Olive", "au bord d’une mer chaude."],
      oled: ["OLED", "en plein espace."],
      dark: ["Sombre", "au bord du lac, la nuit."],
    },
  },

  grow: {
    title: "Saute des jours, ça pousse.",
    text: "Coche une chose et regarde-la pousser.",
  },
  midway: "Tu respires un peu mieux\u202f? C’est l’idée.",

  weather: {
    title: "Il pleut dehors\u202f? Ici aussi.",
    text: "Ton planner peut suivre la vraie météo, là où tu es.",
    label: "Météo",
    skies: { clear: "Soleil", cloudy: "Nuages", rain: "Pluie", snow: "Neige", thunder: "Orage" },
  },

  mood: {
    title: "Alors, cette journée\u202f?",
    text: "Un geste suffit.",
  },

  money: {
    title: "Je peux me l’offrir\u202f?",
    text: "Note ce que tu dépenses. Le planner fait les comptes.",
    label: "Essaie",
    spends: [
      ["Place de concert", 43, "fun"],
      ["Plante verte", 26, "home"],
      ["Coiffeur", 31, "care"],
      ["Jeu de société", 19, "fun"],
    ],
  },

  board: { title: "Accroche tes rêves au mur.", text: "Vas-y, déplace tout." },

  care: { title: "Te reposer, ça compte aussi." },

  calendar: {
    title: "Fais-toi une place dans la semaine.",
    text: "Le travail y est déjà. Calendrier, tâches et habitudes sont au même endroit, alors il y a de la place pour toi aussi.",
    picture: "Une semaine dans le calendrier\u00a0: le travail en journée et, autour, natation, poterie, dîner chez maman et soirée jazz",
  },

  capture: {
    title: "Vide ta tête en une ligne.",
    text: "Écris en vrac. Ça se range tout seul.",
    label: "Note à la volée",
    sample: "peinture pour la porte 24\u00a0$, arroser les fougères tous les soirs, soirée film samedi 20h, réparer la sonnette",
    private: "Ce que tu écris ici n’est envoyé nulle part.",
  },

  also: {
    title: "Et aussi",
    notes: [
      ["Le dîner qui marche toujours", "Tomates rôties, haricots blancs, beaucoup d’huile d’olive. Du pain. Ne pas oublier le citron."],
      ["Ce que dit maman", "Tu peux recommencer ta journée à seize heures. Elle ne t’en voudra pas."],
      ["Chansons à apprendre", "Blackbird, La Javanaise, celle que fredonne Théo"],
    ],
  },

  price: {
    title: "Un petit prix, une seule fois.",
    compared: "Additionnées, les applis pour tout ça peuvent dépasser 100\u00a0$ par an.",
    included: [
      ["calendar", "Calendrier, tâches, habitudes, objectifs"],
      ["library", "Argent et livres"],
      ["journal", "Pêle-mêle, journal, humeur, notes"],
      ["devices", "Téléphone et ordinateur. Mises à jour comprises."],
    ],
    picture: "La page argent sur un téléphone",
    levels: {
      title: "Deux tailles, un seul planner",
      text: "À 9,99\u00a0$, tu as le planner entier. Le grand est pour celles et ceux qui ont déjà leurs plans dans d’autres applis.",
      chill: ["Chill Planner", "9,99\u00a0$, une fois"],
      full: ["Version complète", "29\u00a0$ par an, ou à vie dès 49\u00a0$"],
      rows: [
        ["Aujourd’hui, habitudes, calendrier, tâches, rappels", true, true],
        ["Argent, journal, livres, objectifs, notes, pêle-mêle", true, true],
        ["Les 16 endroits", true, true],
        ["Téléphone et ordinateur, synchronisés", true, true],
        ["De la place pour tes photos et fichiers", "1\u00a0Go", "10\u00a0Go"],
        ["Ton calendrier Google, Outlook ou iCloud dedans", false, true],
        ["Ton propre assistant IA peut y travailler", false, true],
        ["Import depuis TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Changer d’avis et tout récupérer", "7\u00a0jours", "30\u00a0jours"],
      ],
      yes: "Oui",
      no: "Non",
      later: "Commence petit. Si un jour tu veux le grand, tu ne paies que la différence, et elle aussi se rembourse pendant 30\u00a0jours.",
    },
  },

  sheet: {
    title: "Ton petit coin de calme.",
    close: "Fermer",
    reasons: ["Jours, argent et humeur réunis", "Sur ton téléphone et ton ordinateur, toujours à jour", "Un paiement, mises à jour comprises"],
    tax: "Taxes incluses.",
    provider: "Vendu par {seller}.",
    toForm: "Aller au paiement sécurisé",
    loading: "On prépare le formulaire de paiement",
    owned: { title: "Tu l’as déjà.", text: "Ton planner t’attend.", button: "Ouvrir mon planner" },
    declined: "Le paiement n’est pas passé et rien n’a été débité. Réessaie ou choisis un autre moyen.",
    failed: { title: "Impossible d’ouvrir le paiement.", text: "Tu n’as rien payé. Réessaie dans un instant ou écris-nous.", button: "Réessayer" },
  },

  questions: {
    title: "Tu te demandes peut-être",
    items: [
      ["Après l’achat, j’y accède comment\u202f?", "Ton planner s’ouvre tout de suite. Sur un autre appareil, connecte-toi avec ton e-mail et un code à six chiffres."],
      ["Il faut l’installer\u202f?", "Non. Il s’ouvre dans le navigateur de ton téléphone et de ton ordinateur, et reste synchronisé."],
      ["Mon journal est-il privé\u202f?", "On ne le lit pas, on ne le vend pas, on ne le montre à personne. Il est enregistré sur notre serveur pour que tu le retrouves sur tous tes appareils."],
      ["Je peux récupérer mon argent\u202f?", "Oui, tout. Écris-nous dans les 7\u00a0jours après l’achat."],
      ["Une IA lit mon journal\u202f?", "Non. Rien de ce que tu écris ne part tout seul vers un service d’IA. Dans la version complète, tu peux connecter ton propre assistant, si tu en as envie."],
    ],
  },
  final: "Pour commencer, un verre d’eau suffit.",
  footer: { label: "Aide et mentions légales", privacy: "Confidentialité", terms: "Conditions", refunds: "Remboursements", english: "L’aide et les pages légales sont pour l’instant en anglais." },
};
