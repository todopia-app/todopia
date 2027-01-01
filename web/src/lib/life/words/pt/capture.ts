import type { Grammar } from '../grammar';

const EACH_WEEKDAY = ['todo domingo', 'toda segunda', 'toda terça', 'toda quarta', 'toda quinta', 'toda sexta', 'todo sábado'];

const PARTS = ['de manhã', 'de manha', 'pela manhã', 'à tarde', 'a tarde', 'de tarde', 'à noite', 'a noite', 'de noite', 'cedo'];
/** `sexta`, `sexta à noite`, `sexta que vem` */
const withParts = (...names: string[]): string[] => names.flatMap((name) => [name, ...[...PARTS, 'que vem'].map((part) => `${name} ${part}`)]);
/** `sexta`, `sexta-feira`, `sexta feira` */
const feira = (...names: string[]): string[] => withParts(...names.flatMap((name) => [name, `${name}-feira`, `${name} feira`]));
const feiras = (...names: string[]): string[] => names.flatMap((name) => [name, `${name}-feiras`, `${name} feiras`]);

export const grammar: Grammar = {
  note: ['nota', 'nota:', 'ideia:'],
  habit: ['hábito', 'hábito:', 'habito', 'habito:'],

  everyDay: ['todos os dias', 'todo dia', 'todo o dia', 'cada dia', 'diariamente'],
  everyMorning: ['todas as manhãs', 'toda manhã', 'toda manha', 'de manhã todos os dias'],
  everyEvening: ['todas as noites', 'toda noite'],

  spent: ['gastei', 'paguei', 'gasto', 'pago'],
  /** A bare `libra` is also a weight, and `conto` a story. */
  money: {
    BRL: ['real', 'reais'],
    EUR: ['euro', 'euros', 'eur'],
    GBP: ['libras esterlinas'],
    other: ['dólar', 'dólares', 'dolar', 'dolares', 'peso', 'pesos']
  },
  categories: {
    food: [
      '_café',
      '_cafe_',
      'cafezinho',
      'cappuccino',
      '_chá_',
      'almoço',
      '_almoco',
      'jantar',
      'lanche',
      'brunch',
      '_comida',
      '_compras_',
      'mercado',
      '_feira_',
      'padaria',
      '_pão_',
      '_pães_',
      '_bolo_',
      '_doce',
      'pastel',
      'pastéis',
      '_nata_',
      'pizza',
      'hambúrguer',
      'sushi',
      'açaí',
      'sorvete',
      'gelado',
      '_fruta',
      'verdura',
      'hortifruti',
      'queijo',
      'cerveja',
      '_vinho_',
      'restaurante',
      '_bar_',
      'ifood',
      '_continente_',
      'pingo doce',
      '_peixe', 'salmão', '_atum_', 'camarão', '_frango', '_carne', 'bovina', '_porco_', '_talho', 'açougue', 'linguiça', 'salsicha', 'presunto', 'fiambre', '_bacon_', '_leite_', 'iogurte', 'manteiga', '_ovos_', '_ovo_', '_arroz_', '_massa_', 'macarrão', '_feijão', 'farinha', 'açúcar', '_molho', '_batata', 'tomate', 'pepino', 'cenoura', 'cebola', '_alho_', 'salada', 'alface', 'banana', '_maçã', '_laranja', '_limão', '_limões', 'morango', 'melancia', '_melão', '_uvas', '_uva_', 'abacate', '_nozes', 'amêndoa', 'chocolate', '_bala_', '_rebuçado', 'biscoito', 'bolacha', 'salgadinho', 'sobremesa', '_suco', '_sumo_', 'refrigerante', 'guaraná', '_coca-cola', 'água mineral', 'garrafa de água', 'cachaça', 'caipirinha', 'chope', '_imperial_', '_sopa', 'sanduíche', 'tosta mista', '_kebab', 'coxinha', 'feijoada', 'churrasco', 'marmita', 'quentinha', 'croissant', 'cafeteria', 'lanchonete', 'cantina', 'supermercado', 'minimercado', '_lidl_', '_auchan_', 'mercadona', 'carrefour', 'pão de açúcar', 'assaí', 'atacadão', '_rappi', '_glovo', 'uber eats', 'mcdonald', 'burger king', '_kfc_', 'starbucks', '_hamburguer', 'peixaria', '_cafe', '_cha_', 'almoco', '_pao_', '_paes_', 'pasteis', 'hamburguer', 'acai', 'salmao', 'camarao', 'acougue', 'linguica', 'macarrao', '_feijao', 'acucar', '_maca', '_limao', '_limoes', '_melao', 'amendoa', '_rebucado', 'guarana', 'agua mineral', 'garrafa de agua', 'cachaca', 'sanduiche', 'pao de acucar', 'assai', 'atacadao'
    ],
    home: ['aluguel', 'aluguer', '_renda_', 'condomínio', '_luz_', 'conta de água', 'eletricidade', '_gás_', 'internet', 'wi-fi', 'wifi', 'conta do celular', 'telemóvel', 'móveis', 'ikea', '_planta', 'limpeza', 'detergente', '_água_', 'prestação da casa', 'financiamento da casa', '_iptu_', '_imi_', '_edp_', '_enel_', 'celular_', 'telefone fixo', '_vodafone_', '_meo_', 'sabão em pó', 'amaciante', 'amaciador', 'lixívia', 'água sanitária', 'papel higiénico', 'papel higiênico', 'papel toalha', '_lâmpada', '_pilhas', 'cortina', 'lençol', 'lençóis', 'almofada', 'travesseiro', 'cobertor', 'edredom', 'edredão', 'toalha', 'frigideira', '_panela', 'chaleira', 'aspirador', 'frigorífico', 'geladeira', 'máquina de lavar', 'ferramenta', 'encanador', 'canalizador', 'eletricista', '_reforma', 'leroy merlin', '_jysk_', '_tinta_', '_flores_', '_ração', 'veterinári', 'diarista', 'faxina', 'empregada', 'condominio', 'conta de agua', '_gas_', 'telemovel', 'moveis', '_agua_', 'prestacao da casa', 'sabao em po', 'lixivia', 'agua sanitaria', 'papel higienico', '_lampada', 'lencol', 'lencois', 'edredao', 'frigorifico', 'maquina de lavar', '_racao', 'veterinari'],
    travel: ['_ônibus_', '_onibus_', 'autocarro', '_metrô_', '_metro_', '_trem_', 'comboio', 'táxi', '_taxi_', '_uber_', '_99_', 'bilhete', 'passagem', '_passe_', 'gasolina', 'combustível', 'estacionamento', 'pedágio', 'portagem', '_voo_', 'avião', '_cp_', '_carris_', '_brt_', 'flixbus', 'blablacar', '_bolt_', 'cabify', 'patinete', 'trotinete', 'bicicleta', '_diesel_', 'gasóleo', '_etanol_', 'posto de gasolina', '_galp_', 'petrobras', 'lavagem do carro', 'lava jato', 'lava-jato', '_pneu', 'oficina_', 'mecânico', 'inspeção do carro', 'seguro do carro', 'seguro auto', '_ipva_', '_multa', 'via verde', 'sem parar', '_hotel', '_hostel', 'pousada', 'airbnb', 'booking', 'aeroporto', '_visto_', '_ferry', 'ryanair', 'taxi', 'combustivel', 'pedagio', 'aviao', 'gasoleo', 'mecanico', 'inspecao do carro'],
    style: ['_roupa', 'sapato', 'tênis', '_ténis_', '_bota', 'sandália', 'vestido', 'camisa', 'camiseta', 'blusa', '_calça', 'jeans', '_saia_', 'casaco', 'jaqueta', '_meia', '_bolsa_', 'brinco', 'chinelo', 'havaianas', '_cueca', 'calcinha', 'sutiã', 'soutien', '_boné', '_gorro', 'cachecol', '_luvas', '_cinto_', 'óculos de sol', 'relógio', '_anel_', 'pulseira', '_colar_', 'bijuteria', '_joia', '_terno_', '_fato_', 'bermuda', '_shorts', 'moletom', '_legging', 'mochila', 'carteira_', 'lavandaria', 'lavanderia', 'costureira', '_zara_', '_h&m_', '_c&a_', '_renner_', 'riachuelo', 'primark', '_shein', 'vinted', 'decathlon', 'tenis', '_tenis_', 'sandalia', '_calca', 'sutia', '_bone', 'oculos de sol', 'relogio'],
    care: ['cabelo', 'cabeleireir', 'farmácia', 'farmacia', '_remédio', 'médic', 'dentista', '_creme_', 'manicure', '_unha', 'xampu', 'shampoo', 'champô', 'massagem', 'terapia', 'psicólog', 'academia', 'ginásio', '_yoga_', '_ioga_', 'pilates', 'skincare', 'depilação', 'pasta de dentes', 'escova de dentes', 'comprimidos', 'vitamina', 'hospital', 'clínica', 'exames_', '_exame_', 'fisio', 'oculista', '_ótica_', 'lentes de contato', 'lentes de contacto', 'barbeir', 'barbearia', 'pedicure', '_cera_', 'solário', '_spa_', '_sauna', 'piscina', 'natação', 'personal trainer', 'desodorante', 'desodorizante', 'sabonete', 'gel de banho', 'absorvente', 'penso higiénico', 'tampão', 'tampões', 'lâmina de barbear', '_perfume', 'maquiagem', 'maquilhagem', 'batom', '_rímel', 'protetor solar', 'drogasil', 'droga raia', 'boticário', '_wells_', 'sephora', '_remedio', 'medic', 'champo', 'psicolog', 'ginasio', 'depilacao', 'clinica', '_otica_', 'solario', 'natacao', 'penso higienico', 'tampao', 'tampoes', 'lamina de barbear', '_rimel', 'boticario']
  },

  today: ['hoje', 'hoje de manhã', 'hoje à tarde', 'esta manhã', 'esta tarde'],
  tonight: ['hoje à noite', 'hoje a noite', 'esta noite', 'logo à noite'],
  tomorrow: ['amanhã', 'amanha'],
  dayAfterTomorrow: ['depois de amanhã', 'depois de amanha'],
  partsOfDay: [...PARTS, 'logo cedo'],

  /** `Segunda dose` is the second one, but far more lines begin with a Monday, and one sees what becomes of a line before it is added. */
  weekdays: [
    withParts('domingo'),
    feira('segunda'),
    feira('terça', 'terca'),
    feira('quarta'),
    feira('quinta'),
    feira('sexta'),
    withParts('sábado', 'sabado')
  ],
  weekdaysRepeated: [['domingos'], feiras('segundas'), feiras('terças', 'tercas'), feiras('quartas'), feiras('quintas'), feiras('sextas'), ['sábados', 'sabados']],
  /** `Ter` is also to have: only with its dot. */
  weekdaysShort: [['dom', 'dom.'], ['seg', 'seg.'], ['ter.'], ['qua', 'qua.'], ['qui', 'qui.'], ['sex', 'sex.'], ['sáb', 'sáb.', 'sab', 'sab.']],
  beforeWeekday: ['na', 'no', 'nesta', 'neste', 'esta', 'este', 'próxima', 'próximo', 'na próxima', 'no próximo', 'até', 'até a', 'até o', 'até à', 'até ao', 'nas', 'nos', 'às', 'aos'],
  every: ['toda', 'todo', 'todas as', 'todos os', 'cada'],

  months: [
    ['janeiro', 'jan', 'jan.'],
    ['fevereiro', 'fev', 'fev.'],
    ['março', 'marco', 'mar', 'mar.'],
    ['abril', 'abr', 'abr.'],
    ['maio', 'mai', 'mai.'],
    ['junho', 'jun', 'jun.'],
    ['julho', 'jul', 'jul.'],
    ['agosto', 'ago', 'ago.'],
    ['setembro', 'set', 'set.'],
    ['outubro', 'out', 'out.'],
    ['novembro', 'nov', 'nov.'],
    ['dezembro', 'dez', 'dez.']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['dia', 'no dia', 'em', 'a', 'até', 'até dia', 'até o dia', 'até ao dia'],
  ordinals: ['º', '°', 'o'],
  shortDates: false,
  slashDates: true,
  ofMonth: ['de'],

  at: ['às', 'as', 'à', 'pelas', 'lá pelas', 'por volta das', 'a partir das', 'até às', 'até as', 'das'],
  oclock: [],
  hourMark: ['h', 'hs', 'hrs'],
  hourWords: ['hora', 'horas'],
  pastHour: { 'e meia': 30, 'e quinze': 15, 'e um quarto': 15 },
  halfTo: [],
  am: ['am', 'da manhã', 'da manha', 'da madrugada'],
  pm: ['pm', 'da tarde', 'da noite'],
  noon: ['meio-dia', 'meio dia', 'ao meio-dia', 'ao meio dia'],
  afterHour: ['com', 'no', 'na', 'em', 'para', 'pra'],
  evening: ['tarde', 'noite', 'jantar', 'janta', 'cinema', 'filme', 'show', 'concerto', 'teatro', 'ópera', 'festa', 'happy hour'],

  birthday: ['aniversário', 'aniversario', 'niver'],
  looseEnd: ['a', 'à', 'às', 'as', 'o', 'de', 'em', 'por', 'para', 'no', 'na', 'dia', 'até'],
  beforeAccount: ['do', 'da', 'de', 'dos', 'das', 'com', 'em', 'no', 'na', 'pelo', 'pela', 'o', 'a', 'meu', 'minha'],
  /** None: `na praia` and `ao dentista` begin with one for a reason. */
  looseStart: [],
  beforeThing: ['em', 'de', 'no', 'na', 'com', 'para', 'por'],

  pictures: {
    japan: ['japão', 'japao', 'quioto', 'kyoto', 'tóquio', 'toquio', 'osaka', 'fuji'],
    paris: ['paris', 'frança', 'lyon', 'provença'],
    london: ['londres', 'inglaterra', 'escócia', 'irlanda', 'dublin', 'edimburgo'],
    italy: ['itália', 'italia', 'roma', 'veneza', 'florença', 'milão', 'nápoles', 'sicília', 'toscana'],
    newyork: ['nova york', 'nova iorque', 'new york', 'nyc', 'estados unidos', 'eua', 'chicago', 'boston', 'orlando', 'são paulo', 'buenos aires', 'madrid', 'dubai', 'singapura'],
    africa: ['áfrica', 'safári', 'quênia', 'quénia', 'tanzânia', 'zanzibar', 'namíbia', 'marrocos', 'moçambique', 'angola'],
    egypt: ['egito', 'cairo', 'luxor', 'petra', 'jordânia'],
    greece: ['grécia', 'santorini', 'atenas', 'creta', 'mykonos', 'lisboa', 'portugal', 'porto', 'sintra'],
    beach: [
      'praia',
      'mar',
      'oceano',
      'ilha',
      'verão',
      'surf',
      'férias',
      'rio de janeiro',
      'floripa',
      'florianópolis',
      'búzios',
      'bahia',
      'nordeste',
      'jericoacoara',
      'pipa',
      'noronha',
      'algarve',
      'açores',
      'madeira',
      'cabo verde',
      'ibiza',
      'caribe',
      'cancún',
      'bali',
      'maldivas',
      'tailândia',
      'havaí',
      'miami'
    ],
    mountains: ['montanha', 'serra', 'alpes', 'andes', 'chapada', 'patagônia', 'bariloche', 'machu', 'trilha', 'caminho de santiago', 'camping', 'acampa', 'esqui', 'gramado', 'suíça', 'noruega', 'islândia', 'canadá', 'nepal'],
    balloons: ['viagem', 'feriado', 'passeio', 'turquia', 'capadócia', 'istambul'],
    birthday: ['aniversário', 'aniversario', 'niver', 'quinze anos'],
    wedding: ['casamento', 'noivado', 'chá de panela', 'despedida de solteira', 'lua de mel', 'bodas'],
    party: ['festa', 'réveillon', 'reveillon', 'ano novo', 'ano-novo', 'passagem de ano', 'carnaval', 'são joão', 'festival', 'reencontro'],
    christmas: ['natal', 'inverno', 'neve'],
    concert: ['show', 'concerto', 'teatro', 'ópera', 'balé', 'ballet', 'musical', 'turnê'],
    baby: ['bebê', 'bebé', 'chá de bebê', 'nascimento', 'batizado'],
    home: ['mudança', 'casa', 'apartamento', 'apê', 'reforma', 'estúdio'],
    study: ['formatura', 'prova', 'exame', 'faculdade', 'universidade', 'vestibular', 'enem', 'tcc', 'mestrado', 'diploma'],
    race: ['corrida', 'maratona', 'triatlo', 'jogo', 'torneio', 'campeonato', 'competição', '10k']
  },

  nameless: { plan: 'Algo bom', expense: 'Gasto', habit: 'Novo hábito' },
  weekly: (name, weekday) => `${name}, ${EACH_WEEKDAY[weekday]}`
};
