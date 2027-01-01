import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'es'>): MomentTexts => {
  /** `1.000.000 de pétalos`: Spanish has a form of its own for whole millions. */
  const counted = (count: number, one: string, more: string) => f.count(count, { one: `# ${one}`, many: `# de ${more}`, other: `# ${more}` });
  const word = (count: number, one: string, more: string) => f.count(count, { one, many: more, other: more });
  return {

    keepsakes: {
      'full-valley': { name: 'Todo el valle', how: 'Todos los hábitos en un día, tres como mínimo' },
      daydreamer: { name: 'En las nubes', how: 'Cuelga cinco cosas en el tablero' },
      'eyes-open': { name: 'Ojos abiertos', how: 'Anota diez gastos' },
      'quiet-wallet': { name: 'Bolsillo tranquilo', how: 'Tres días seguidos sin gastos' },
      'first-pot': { name: 'Primera maceta', how: 'Cumple tu primer hábito' },
      uphill: { name: 'A medio camino', how: 'Lleva una meta a la mitad' },
      'off-the-list': { name: 'Tachado', how: 'Termina diez tareas' },
      'soft-heart': { name: 'Buen corazón', how: 'Da las gracias en tu diario siete días' },
      'long-letters': { name: 'Carta larga', how: 'Escribe 150 palabras en un día' },
      'inky-fingers': { name: 'Dedos de tinta', how: 'Escribe tu diario cinco días' },
      'slow-breath': { name: 'Respiro largo', how: 'Respira un minuto, diez veces' },
      'last-page': { name: 'Última página', how: 'Termina un libro' },
      bookish: { name: 'Entre libros', how: 'Termina ocho libros' },
      'morning-person': { name: 'Con el sol', how: 'Un hábito de mañana antes de las nueve' },
      'eight-glasses': { name: 'Ocho vasos', how: 'Bebe ocho vasos en un día' },
      'three-weeks': { name: 'Tres semanas', how: '21 días seguidos' },
      'a-hundred': { name: 'Cien', how: '100 días seguidos' },
      'full-shelf': { name: 'Estante lleno', how: 'Termina 24 libros' },
      harvest: { name: 'Llegada', how: 'Cumple una meta' }
    },

    units: {
      pages: (count) => word(count, 'página', 'páginas'),
      glasses: (count) => word(count, 'vaso', 'vasos'),
      steps: (count) => word(count, 'paso', 'pasos'),
      hours: (count) => word(count, 'hora', 'horas'),
      times: (count) => word(count, 'vez', 'veces'),
      songs: (count) => word(count, 'canción', 'canciones')
    },

    progress: {
      done: 'Hecho',
      open: 'Por florecer',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Deshacer',
      removed: 'Eliminado',
      keepsake: { title: (name) => `Un tesoro nuevo: ${name}`, text: 'Ya está en tu estante.' },
      keepsakes: { title: (count) => counted(count, 'tesoro nuevo', 'tesoros nuevos'), text: 'Ya están en tu estante.' },
      mood: { title: 'Anotado, gracias' },
      harvest: 'Meta cumplida',
      book: { title: 'Un libro más', text: (title) => `Terminaste “${title}”.` },
      breath: { title: 'Un minuto de calma' },
      checkIn: { title: 'Semana guardada', text: 'Nos vemos en la próxima.' },
      jotted: (count) => f.count(count, { one: 'Ya está en su sitio', many: '# cosas en su sitio', other: '# cosas en su sitio' }),
      photoStays: { title: 'Esta foto se queda en este dispositivo', text: 'En línea ya no hay espacio para más fotos.' },
      tooLong: { title: 'Demasiado largo para sincronizar', text: 'Se queda en este dispositivo.' }
    }
  };
};
