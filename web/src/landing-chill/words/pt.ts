import type { Words } from "./shape";

export const pt: Words = {
  language: "Português",
  meta: {
    title: "Chill Planner, para quem largou todos os outros",
    description: "Um app aconchegante para seus dias, seu dinheiro e seu humor. Faltou um dia? Nada murcha.",
  },
  nav: { label: "Principal", features: "Recursos", price: "Preço", questions: "Dúvidas", language: "Idioma" },
  signIn: { ask: "Já comprou?", link: "Entrar" },
  buy: {
    button: "Quero por $\u00a09,99",
    promise: ["Um só pagamento.", "Sem assinatura.", "7\u00a0dias para pedir reembolso."],
    price: "$\u00a09,99",
    once: "Um pagamento. Seu para sempre.",
  },
  hero: {
    title: "O planner para quem",
    accent: "largou todos os outros.",
    text: "Um app aconchegante para seus dias, seu dinheiro e seu humor. Faltou um dia? Nada murcha.",
    tryIt: "Experimente",
    picture: "A página Hoje do Chill Planner: uma saudação sobre um lago onde os hábitos crescem como flores, e as três tarefas do dia",
  },

  places: {
    today: "Hoje,",
    text: "Escolha um lugar. Seu planner inteiro vai junto.",
    all: "16 lugares, todos incluídos.",
    label: "Lugares",
    next: "Ir para o próximo lugar",
    names: {
      light: ["Claro", "à beira do lago."],
      ann: ["Ann", "num castelo nas nuvens."],
      blossom: ["Sakura", "sob as cerejeiras."],
      halloween: ["Halloween", "numa mansão assombrada."],
      mint: ["Menta", "no fundo do mar."],
      christmas: ["Natal", "numa vila com neve."],
      lavender: ["Lavanda", "num campo de lavanda."],
      neon: ["Neon", "numa cidade de neon."],
      forest: ["Floresta", "no meio da floresta."],
      midnight: ["Meia-noite", "acima das nuvens."],
      paper: ["Papel", "num caderno de desenho."],
      nordic: ["Nórdico", "num porto do norte."],
      espresso: ["Espresso", "no café da esquina."],
      olive: ["Oliva", "à beira de um mar quente."],
      oled: ["OLED", "no espaço sideral."],
      dark: ["Escuro", "no lago, à noite."],
    },
  },

  grow: {
    title: "Quase todo dia já basta.",
    text: "Marque algo e veja crescer. Perdeu uns dias? Floresce do mesmo jeito.",
  },
  midway: "Sentiu essa leveza? A ideia é essa.",

  weather: {
    title: "Chove lá fora? Aqui também.",
    text: "Seu planner pode acompanhar o tempo de verdade aí onde você está.",
    label: "Clima",
    skies: { clear: "Sol", cloudy: "Nuvens", rain: "Chuva", snow: "Neve", thunder: "Trovoada" },
  },

  mood: {
    title: "Então, como foi hoje?",
    text: "Um toque basta.",
  },

  money: {
    title: "Posso gastar com isso?",
    text: "Anote o que você gasta. O planner faz as contas.",
    label: "Experimente",
    spends: [
      ["Ingresso de show", 43, "fun"],
      ["Planta", 26, "home"],
      ["Corte de cabelo", 31, "care"],
      ["Jogo de tabuleiro", 19, "fun"],
    ],
  },

  board: { title: "Pendure seus sonhos.", text: "Pode mexer, é para isso mesmo." },

  care: { title: "Descansar também está na lista." },

  calendar: {
    title: "Abra espaço para você.",
    text: "O trabalho já está lá. Calendário, tarefas e hábitos ficam num lugar só, então sobra espaço para você também.",
    picture: "Uma semana no calendário: trabalho durante o dia e, em volta, natação, cerâmica, jantar em família e uma noite de jazz",
  },

  capture: {
    title: "Esvazie a cabeça numa linha.",
    text: "Escreva do jeito que vier. Cada coisa vai para o seu lugar.",
    label: "Anote antes que fuja",
    sample: "tinta para a porta $\u00a024, regar as samambaias toda noite, noite de filme sábado 20h, consertar a campainha",
    private: "Nesta demonstração, nada sai da página.",
  },

  also: {
    title: "E tem mais",
    notes: [
      ["O jantar que sempre dá certo", "Tomate assado, feijão branco, muito azeite. Pão. Não esquecer o limão."],
      ["Coisas que minha mãe diz", "Dá para recomeçar às quatro da tarde também. O dia não se importa."],
      ["Músicas para aprender", "Blackbird, Aquarela, aquela que o Theo cantarola"],
    ],
  },

  price: {
    title: "Você paga uma vez. E só.",
    compared: "Somados, os apps para tudo isso podem passar de $\u00a0100 por ano.",
    included: [
      ["calendar", "Calendário, tarefas, hábitos, metas"],
      ["library", "Dinheiro e livros"],
      ["journal", "Diário, humor, notas, mural"],
      ["devices", "Telefone e computador. Atualizações incluídas."],
    ],
    picture: "A página de dinheiro num telefone",
    levels: {
      title: "Dois tamanhos, um planner",
      text: "Por $\u00a09,99 você leva o planner inteiro. O maior é para quem já tem seus planos em outros apps.",
      chill: ["Chill Planner", "$\u00a09,99, uma vez"],
      full: ["Versão completa", "$\u00a029 por ano, ou para sempre a partir de $\u00a049"],
      rows: [
        ["Hoje, hábitos, calendário, tarefas, lembretes", true, true],
        ["Dinheiro, diário, livros, metas, notas, mural", true, true],
        ["Os 16 lugares", true, true],
        ["Telefone e computador, sincronizados", true, true],
        ["Espaço para fotos e arquivos", "1\u00a0GB", "10\u00a0GB"],
        ["Seu calendário do Google, Outlook ou iCloud dentro", false, true],
        ["Seu próprio assistente de IA pode trabalhar nele", false, true],
        ["Importar do TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Mudar de ideia e receber tudo de volta", "7\u00a0dias", "30\u00a0dias"],
      ],
      yes: "Sim",
      no: "Não",
      later: "Comece pelo pequeno. Se um dia quiser o maior, você paga só a diferença, e ela também pode voltar em até 30\u00a0dias.",
    },
  },

  sheet: {
    title: "Seu cantinho tranquilo.",
    close: "Fechar",
    reasons: ["Dias, dinheiro e humor num só lugar", "No telefone e no computador, sempre igual", "Um pagamento, atualizações incluídas"],
    tax: "Impostos incluídos.",
    provider: "Vendido por {seller}.",
    toForm: "Ir para o pagamento seguro",
    loading: "Preparando o pagamento",
    owned: { title: "Você já tem o seu.", text: "Seu planner está à sua espera.", button: "Abrir meu planner" },
    declined: "O pagamento não foi concluído e nada foi cobrado. Tente de novo ou escolha outra forma.",
    failed: { title: "Não conseguimos abrir o pagamento.", text: "Você não pagou nada. Tente de novo daqui a pouco ou escreva para nós.", button: "Tentar de novo" },
  },

  questions: {
    title: "Ficou na dúvida?",
    items: [
      ["Como entro depois de pagar?", "Ele abre na hora. Em outros aparelhos, entre com seu e-mail e um código de seis dígitos."],
      ["Preciso instalar?", "Não. Ele abre no navegador do telefone e do computador e fica sincronizado."],
      ["Meu diário é privado?", "Não lemos, não vendemos e não mostramos a ninguém. Ele fica no nosso servidor para você ter tudo em todos os aparelhos."],
      ["Posso receber meu dinheiro de volta?", "Sim, inteiro. Escreva até 7\u00a0dias após a compra."],
      ["Alguma IA lê o que escrevo?", "Não. Nada do que você escreve vai sozinho para um serviço de IA. Na versão completa você pode conectar seu próprio assistente, se quiser."],
    ],
  },
  final: "Comece hoje, com um copo de água.",
  footer: { label: "Ajuda e textos legais", privacy: "Privacidade", terms: "Termos", refunds: "Reembolsos", english: "A ajuda e os textos legais estão em inglês por enquanto." },
};
