import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'pt'>): MomentTexts => {
  /** `Intl` counts nought as one, `0 pétala`; people write `0 pétalas`. */
  const counted = (count: number, one: string, more: string) => (count === 0 ? `0 ${more}` : f.count(count, { one: `# ${one}`, many: `# de ${more}`, other: `# ${more}` }));
  const word = (count: number, one: string, more: string) => (count === 0 ? more : f.count(count, { one, many: more, other: more }));
  return {

    keepsakes: {
      'full-valley': { name: 'O vale inteiro', how: 'Todos os hábitos num dia, pelo menos três' },
      daydreamer: { name: 'Nas nuvens', how: 'Pendure cinco coisas no mural' },
      'eyes-open': { name: 'Olhos abertos', how: 'Anote dez gastos' },
      'quiet-wallet': { name: 'Bolso tranquilo', how: 'Três dias seguidos sem gastos' },
      'first-pot': { name: 'Primeiro vasinho', how: 'Cumpra o primeiro hábito' },
      uphill: { name: 'Meio caminho', how: 'Leve uma meta até a metade' },
      'off-the-list': { name: 'Riscado da lista', how: 'Termine dez tarefas' },
      'soft-heart': { name: 'Coração mole', how: 'Sete dias com um obrigado no diário' },
      'long-letters': { name: 'Carta longa', how: 'Escreva 150 palavras num dia' },
      'inky-fingers': { name: 'Dedos de tinta', how: 'Cinco dias com página no diário' },
      'slow-breath': { name: 'Fôlego longo', how: 'Respire por um minuto, dez vezes' },
      'last-page': { name: 'Última página', how: 'Termine um livro' },
      bookish: { name: 'Entre livros', how: 'Termine oito livros' },
      'morning-person': { name: 'Com o sol', how: 'Um hábito da manhã antes das nove' },
      'eight-glasses': { name: 'Oito copos', how: 'Beba oito copos num dia' },
      'three-weeks': { name: 'Três semanas', how: '21 dias seguidos' },
      'a-hundred': { name: 'Cem', how: '100 dias seguidos' },
      'full-shelf': { name: 'Estante cheia', how: 'Termine 24 livros' },
      harvest: { name: 'Chegada', how: 'Alcance uma meta' }
    },

    units: {
      pages: (count) => word(count, 'página', 'páginas'),
      glasses: (count) => word(count, 'copo', 'copos'),
      steps: (count) => word(count, 'passo', 'passos'),
      hours: (count) => word(count, 'hora', 'horas'),
      times: (count) => word(count, 'vez', 'vezes'),
      songs: (count) => word(count, 'música', 'músicas')
    },

    progress: {
      done: 'Feito',
      open: 'Em botão',
      minutes: (minutes) => `${minutes}\u00a0min`,
      hours: (hours, minutes) => `${hours}\u00a0h${minutes ? ` ${minutes}\u00a0min` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Desfazer',
      removed: 'Removido',
      keepsake: { title: (name) => `Um novo tesouro: ${name}`, text: 'Já está na sua estante.' },
      keepsakes: { title: (count) => counted(count, 'novo tesouro', 'novos tesouros'), text: 'Já estão na sua estante.' },
      mood: { title: 'Anotado com carinho' },
      harvest: 'Meta alcançada',
      book: { title: 'Mais um livro lido', text: (title) => `“${title}”, da primeira à última página.` },
      breath: { title: 'Um minuto de calma' },
      checkIn: { title: 'Semana guardada', text: 'Até a próxima.' },
      jotted: (count) => (count === 1 ? 'Já está no lugar' : `${f.number(count)} coisas no lugar`),
      photoStays: { title: 'Esta foto fica só neste aparelho', text: 'Não há mais espaço online para fotos.' },
      tooLong: { title: 'Longo demais para sincronizar', text: 'Fica só neste aparelho.' }
    }
  };
};
