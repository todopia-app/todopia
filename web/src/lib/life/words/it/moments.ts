import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'it'>): MomentTexts => {
  /** `1.000.000 di petali`: Italian has a form of its own for whole millions. */
  const counted = (count: number, one: string, more: string) => f.count(count, { one: `# ${one}`, many: `# di ${more}`, other: `# ${more}` });
  const word = (count: number, one: string, more: string) => f.count(count, { one, many: more, other: more });
  return {

    keepsakes: {
      'full-valley': { name: 'Tutta la valle', how: 'Tutte le abitudini in un giorno, almeno tre' },
      daydreamer: { name: 'Fra le nuvole', how: 'Appendi cinque cose in bacheca' },
      'eyes-open': { name: 'Occhi aperti', how: 'Segna dieci spese' },
      'quiet-wallet': { name: 'Tasche tranquille', how: 'Tre giorni di fila senza spese' },
      'first-pot': { name: 'Primo vasetto', how: 'Porta a termine la prima abitudine' },
      uphill: { name: 'A metà strada', how: 'Porta un obiettivo a metà' },
      'off-the-list': { name: 'Via dalla lista', how: 'Finisci dieci cose da fare' },
      'soft-heart': { name: 'Cuore tenero', how: 'Sette giorni con un grazie nel diario' },
      'long-letters': { name: 'Lettera lunga', how: 'Scrivi 150 parole in un giorno' },
      'inky-fingers': { name: 'Dita d’inchiostro', how: 'Cinque giorni di diario' },
      'slow-breath': { name: 'Respiro lungo', how: 'Respira per un minuto, dieci volte' },
      'last-page': { name: 'Ultima pagina', how: 'Finisci un libro' },
      bookish: { name: 'Fra i libri', how: 'Finisci otto libri' },
      'morning-person': { name: 'Di buon mattino', how: 'Un’abitudine del mattino prima delle nove' },
      'eight-glasses': { name: 'Otto bicchieri', how: 'Bevi otto bicchieri in un giorno' },
      'three-weeks': { name: 'Tre settimane', how: '21 giorni di fila' },
      'a-hundred': { name: 'Cento', how: '100 giorni di fila' },
      'full-shelf': { name: 'Scaffale pieno', how: 'Finisci 24 libri' },
      harvest: { name: 'Arrivo', how: 'Raggiungi un obiettivo' }
    },

    units: {
      pages: (count) => word(count, 'pagina', 'pagine'),
      glasses: (count) => word(count, 'bicchiere', 'bicchieri'),
      steps: (count) => word(count, 'passo', 'passi'),
      hours: (count) => word(count, 'ora', 'ore'),
      times: (count) => word(count, 'volta', 'volte'),
      songs: (count) => word(count, 'canzone', 'canzoni')
    },

    progress: {
      done: 'Fatto',
      open: 'In boccio',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Annulla',
      removed: 'Tolto',
      keepsake: { title: (name) => `Un nuovo tesoro: ${name}`, text: 'È già sul tuo scaffale.' },
      keepsakes: { title: (count) => counted(count, 'nuovo tesoro', 'nuovi tesori'), text: 'Sono già sul tuo scaffale.' },
      mood: { title: 'Segnato, grazie' },
      harvest: 'Obiettivo raggiunto',
      book: { title: 'Un altro libro letto', text: (title) => `“${title}”, dalla prima all’ultima pagina.` },
      breath: { title: 'Un minuto di calma' },
      checkIn: { title: 'La settimana è a posto', text: 'Alla prossima.' },
      jotted: (count) => f.count(count, { one: 'È già al suo posto', many: '# cose al loro posto', other: '# cose al loro posto' }),
      photoStays: { title: 'Questa foto resta su questo dispositivo', text: 'Online non c’è più spazio per le foto.' },
      tooLong: { title: 'Testo troppo lungo', text: 'Resta su questo dispositivo.' }
    }
  };
};
