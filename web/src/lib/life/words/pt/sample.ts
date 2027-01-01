import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Enviar a proposta do workshop', 'Devolver os livros', 'Rascunhar o novo site'),
  trip: 'Quioto',

  habits: {
    water: 'Beber água',
    stretch: 'Alongar',
    pages: 'Páginas da manhã',
    plants: 'Regar as plantas',
    move: 'Treinar',
    focus: 'Hora do foco',
    walk: 'Caminhar lá fora',
    friend: 'Falar com quem amo',
    cook: 'Cozinhar em casa',
    guitar: 'Tocar violão',
    read: 'Ler',
    phone: 'Dormir sem telefone'
  },

  events: {
    swim: 'Natação',
    kickOff: 'Reunião da semana',
    pottery: 'Aula de cerâmica',
    workshop: 'Workshop com cliente',
    groceries: 'Mercado',
    coffee: 'Café com o Theo',
    shoot: 'Sessão de fotos',
    print: 'Buscar o quadro',
    dinner: 'Jantar em família',
    sprint: 'Sprint de design',
    budget: 'Hora das contas',
    studio: 'Dia no estúdio',
    jazz: 'Noite de jazz',
    fleaMarket: 'Feira vintage',
    climbing: 'Escalada',
    riverWalk: 'Passeio à beira do rio',
    review: 'Balanço da semana',
    birthday: 'Aniversário do Theo'
  },

  wins: texts('Entreguei o rascunho', 'Nadei 1 km', 'Disse não com carinho', 'Terminei o capítulo'),
  thanks: texts('Theo', 'Pão quentinho', 'Uma viagem em silêncio', 'Minha irmã'),

  expenses: {
    rent: 'Minha parte da casa',
    market: 'Feira',
    electricity: 'Luz',
    jazz: 'Noite de jazz',
    bakery: 'Padaria',
    tram: 'Passe do mês',
    groceries: 'Mercado',
    socks: 'Meias de lã',
    pottery: 'Cerâmica',
    dumplings: 'Pastéis',
    haircut: 'Cabelo',
    coat: 'Casaco',
    train: 'Passagem',
    cheese: 'Queijo do Theo',
    game: 'Jogo novo',
    dinner: 'Jantar fora',
    cinema: 'Cinema',
    clothes: 'Roupas'
  },

  accounts: { main: 'Cartão principal', dollars: 'Cartão em dólar', euros: 'Dinheiro vivo, euros', lei: 'Dinheiro vivo, lei', savings: 'Aplicação', shares: 'Ações', salary: 'Salário' },

  /** Short titles on the spines, and roughly the pages that `core/sample-state.ts` gives them. */
  books: {
    garden: { title: 'O jardim secreto', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Os Maias', author: 'Eça de Queirós' },
    odyssey: { title: 'Odisseia', author: 'Homero' },
    cranford: { title: 'Dom Casmurro', author: 'Machado de Assis' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'O Cortiço', author: 'Aluísio Azevedo' },
    meditations: { title: 'Meditações', author: 'Marco Aurélio' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Drácula', author: 'Bram Stoker' },
    time: { title: 'Iracema', author: 'José de Alencar' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Helena', author: 'Machado de Assis' }
  },

  board: {
    sea: 'Um mês perto do mar',
    peaks: 'Manhãs acima das nuvens',
    town: 'Ruas sem mapa',
    desk: 'Um canto para criar',
    words: 'mais calma, mais ar livre',
    plant: 'Algo verde',
    race: 'Devagar também conta',
    cabin: 'Primeira neve, sem sinal',
    scrolling: 'menos tela'
  }
});
