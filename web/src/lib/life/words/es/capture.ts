import type { Grammar } from '../grammar';

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const PARTS = ['por la mañana', 'por la tarde', 'por la noche', 'en la mañana', 'en la tarde', 'en la noche', 'a la noche', 'noche', 'temprano'];
/** `viernes`, `viernes por la noche`, `viernes que viene` */
const withParts = (...names: string[]): string[] => names.flatMap((name) => [name, ...[...PARTS, 'que viene'].map((part) => `${name} ${part}`)]);

export const grammar: Grammar = {
  note: ['nota', 'nota:', 'idea:'],
  habit: ['hábito', 'hábito:', 'habito', 'habito:'],

  everyDay: ['todos los días', 'todos los dias', 'cada día', 'cada dia', 'a diario', 'diariamente'],
  everyMorning: ['todas las mañanas', 'cada mañana', 'por las mañanas'],
  everyEvening: ['todas las noches', 'cada noche', 'por las noches'],

  spent: ['gasté', 'gastado', 'he gastado', 'pagué', 'pagado', 'he pagado'],
  /** `Pesos` belong to many countries: like dollars they say nothing. A bare `libra` is also a weight. */
  money: {
    EUR: ['euro', 'euros', 'eur'],
    GBP: ['libras esterlinas'],
    PEN: ['soles'],
    other: ['dólar', 'dólares', 'dolar', 'dolares', 'peso', 'pesos']
  },
  categories: {
    food: [
      'café',
      '_cafe_',
      'cafecito',
      'capuchino',
      '_té_',
      '_mate_',
      'desayuno',
      'almuerzo',
      'comida',
      '_cena',
      'merienda',
      'brunch',
      '_compra_',
      '_súper_',
      '_super_',
      'supermercado',
      'mercado',
      'despensa',
      'verdura',
      '_fruta',
      'frutería',
      'panader',
      '_pan_',
      'pastel',
      '_tarta',
      '_torta',
      'croissant',
      'helado',
      'pizza',
      '_taco',
      'empanada',
      'arepa',
      'sushi',
      'tortilla',
      '_tapas_',
      'queso',
      'cerveza',
      '_vino_',
      'restaurante',
      '_bar_',
      'antojo',
      'mercadona',
      'pescad', '_atún_', 'salmón', 'gambas', 'camaron', 'camarón', '_pollo', '_carne', 'ternera', '_cerdo_', '_res_', 'carnicer', 'chorizo', 'salchich', '_jamón', '_jamon_', 'tocino', '_leche', '_yogur', 'mantequilla', '_huevo', '_arroz_', '_pasta_', 'fideos', 'espagueti', '_harina_', '_azúcar_', '_azucar_', '_salsa', '_patata', '_papas_', 'tomate', 'pepino', 'zanahoria', 'cebolla', '_ajo_', 'ensalada', 'lechuga', 'plátano', 'banana', 'manzana', 'naranja', 'limón', '_limones', '_fresas', 'sandía', '_melón', '_uvas_', 'aguacate', '_palta', 'frijoles', 'lentejas', 'garbanzos', '_nueces', 'almendras', 'chocolate', 'golosina', '_dulces_', 'galleta', '_postre', '_zumo', '_jugo', 'refresco', '_coca-cola', 'agua mineral', '_cóctel', '_sopa', 'bocadillo', 'sándwich', 'sandwich', 'hamburguesa', '_kebab', 'paella', 'churros', 'medialunas', 'pollería', 'pescadería', 'carrefour', '_lidl_', '_aldi_', 'alcampo', 'eroski', '_consum_', '_oxxo_', 'soriana', 'walmart', 'chedraui', '_jumbo_', '_éxito_', '_rappi', '_glovo', 'uber eats', 'just eat', 'pedidosya', 'mcdonald', 'burger king', '_kfc_', 'starbucks', 'tostada', 'chocolatería', 'cafeter', '_birra', 'restaurant', 'cafe', 'fruteria', '_atun_', 'salmon', '_jamon', 'platano', 'limon', 'sandia', '_melon', '_coctel', 'polleria', 'pescaderia', '_exito_', 'chocolateria'
    ],
    home: ['alquiler', '_renta_', 'arriendo', 'hipoteca', '_luz_', 'electricidad', 'recibo del agua', 'factura del agua', '_gas_', 'calefacción', 'internet', 'wifi', 'factura del móvil', 'mueble', 'ikea', '_planta', 'detergente', 'limpieza', '_agua_', 'comunidad de vecinos', 'expensas', '_ibi_', 'endesa', 'iberdrola', 'naturgy', 'movistar', '_recibo_', 'recarga del móvil', 'recarga celular', 'plan celular', '_lejía', 'suavizante', 'lavavajillas', 'papel higiénico', 'papel de cocina', '_bombilla', '_foco_', '_pilas_', 'cortina', '_sábana', 'almohada', '_manta_', '_cobija', 'toalla', '_sartén', '_olla', 'hervidor', 'aspirador', 'nevera', 'refrigerador', 'frigorífico', 'lavadora', 'herramient', 'fontanero', 'plomero', 'electricista', 'reparación', 'leroy merlin', '_pintura_', '_flores_', 'veterinari', 'comida del perro', 'comida del gato', 'pienso', 'asistenta', 'calefaccion', 'factura del movil', 'recarga del movil', '_lejia', 'papel higienico', '_sabana', '_sarten', 'frigorifico', 'reparacion'],
    travel: ['_metro_', '_bus_', 'autobús', 'autobus', 'colectivo', 'tranvía', '_tren_', 'taxi', '_uber_', 'cabify', '_didi_', 'gasolina', '_nafta_', 'bencina', 'aparcamiento', 'parking', 'estacionamiento', 'peaje', '_vuelo', 'avión', 'abono de transporte', 'pasaje', 'cercanías', 'renfe', '_ave_', '_guagua', '_subte_', '_sube_', 'blablacar', 'flixbus', '_bolt_', 'patinete', 'bicicleta', '_bici_', '_diésel', '_diesel_', 'gasóleo', 'combustible', 'repsol', '_cepsa_', 'lavado de coche', 'lavado del coche', 'lavado de auto', 'neumático', '_llantas', '_taller_', 'seguro del coche', 'seguro de coche', 'seguro de auto', '_itv_', '_multa', 'hotel', 'airbnb', 'booking', '_hostal', 'aeropuerto', '_visado', '_ferry_', 'ryanair', 'vueling', 'iberia', 'tranvia', 'avion', 'cercanias', '_diesel', 'gasoleo', 'neumatico'],
    style: ['_ropa_', 'zapat', '_tenis_', '_botas_', 'vestido', 'camisa', 'camiseta', 'blusa', 'pantal', 'vaqueros', 'jeans', 'falda', 'abrigo', 'chaqueta', 'jersey', 'suéter', 'calcetin', 'calcetín', '_bolso_', 'pendientes', 'aretes', 'zapatillas', 'sandalias', 'chanclas', 'ropa interior', '_bragas', 'calzoncillos', 'sujetador', '_medias_', '_gorra', '_gorro', '_sombrero', 'bufanda', 'guantes', 'cinturón', 'gafas de sol', 'lentes de sol', '_reloj', '_anillo', 'pulsera', '_collar', 'joyería', '_traje_', 'bermudas', 'sudadera', 'leggings', 'mochila', '_cartera_', 'tintorería', '_sastre', '_zara_', '_h&m_', 'primark', 'bershka', 'stradivarius', 'pull&bear', '_shein', 'decathlon', 'sueter', 'cinturon', 'joyeria', 'tintoreria'],
    care: ['peluquer', '_corte_', 'farmacia', 'médic', 'medicina', 'dentista', 'cosmétic', '_crema', 'manicur', '_uñas_', 'champú', 'shampoo', 'masaje', 'terapia', 'psicólog', 'gimnasio', '_gym_', 'yoga', 'pilates', '_spa_', 'depilación', 'pasta de dientes', 'cepillo de dientes', 'dentífrico', '_pastillas', 'vitamina', 'hospital', 'clínica', 'fisio', 'óptica', 'lentillas', '_lentes de contacto', 'barber', 'pedicur', '_cera_', 'solárium', 'sauna', 'piscina', 'entrenador', 'desodorante', '_jabón', 'gel de ducha', 'compresas', 'tampon', 'maquinilla', 'cuchillas', '_perfume', '_colonia_', 'maquillaje', 'pintalabios', 'labial', 'rímel', 'protector solar', 'crema solar', 'sephora', 'druni', 'primor_', 'medic', 'cosmetic', 'champu', 'psicolog', 'depilacion', 'dentifrico', 'clinica', 'optica', 'solarium', '_jabon', 'rimel']
  },

  today: ['hoy', 'esta mañana', 'esta tarde', 'hoy por la mañana', 'hoy por la tarde', 'hoy en la mañana', 'hoy en la tarde'],
  tonight: ['esta noche', 'hoy por la noche', 'hoy en la noche', 'hoy a la noche'],
  tomorrow: ['mañana'],
  /** `Las 7 de la mañana`, `por la mañana` */
  notTomorrowAfter: ['la'],
  dayAfterTomorrow: ['pasado mañana'],
  partsOfDay: [...PARTS, 'a primera hora'],

  weekdays: [withParts('domingo'), withParts('lunes'), withParts('martes'), withParts('miércoles', 'miercoles'), withParts('jueves'), withParts('viernes'), withParts('sábado', 'sabado')],
  /** Five of the seven look the same when there are more of them: `los` says it. */
  weekdaysRepeated: [
    ['domingos', 'los domingos'],
    ['los lunes'],
    ['los martes'],
    ['los miércoles', 'los miercoles'],
    ['los jueves'],
    ['los viernes'],
    ['sábados', 'sabados', 'los sábados', 'los sabados']
  ],
  /** `Mar` needs its dot: `ver el mar`. */
  weekdaysShort: [['dom', 'dom.'], ['lun', 'lun.'], ['mar.'], ['mié', 'mié.', 'mie', 'mie.'], ['jue', 'jue.'], ['vie', 'vie.'], ['sáb', 'sáb.', 'sab', 'sab.']],
  beforeWeekday: ['el', 'este', 'próximo', 'el próximo', 'proximo', 'el proximo', 'para el', 'hasta el', 'antes del'],
  every: ['cada', 'todos los'],

  months: [
    ['enero', 'ene', 'ene.'],
    ['febrero', 'feb', 'feb.'],
    ['marzo', 'mar', 'mar.'],
    ['abril', 'abr', 'abr.'],
    ['mayo', 'may', 'may.'],
    ['junio', 'jun', 'jun.'],
    ['julio', 'jul', 'jul.'],
    ['agosto', 'ago', 'ago.'],
    ['septiembre', 'setiembre', 'sept', 'sept.', 'sep', 'sep.'],
    ['octubre', 'oct', 'oct.'],
    ['noviembre', 'nov', 'nov.'],
    ['diciembre', 'dic', 'dic.']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['el', 'para el', 'hasta el', 'antes del', 'el día'],
  ordinals: ['º', '°', 'ro'],
  shortDates: false,
  slashDates: true,
  ofMonth: ['de'],

  at: ['a las', 'a la', 'a eso de las', 'sobre las', 'hacia las', 'desde las', 'para las'],
  oclock: [],
  hourMark: ['h', 'hs', 'hrs'],
  hourWords: ['horas'],
  pastHour: { 'y media': 30, 'y cuarto': 15, 'menos cuarto': -15 },
  halfTo: [],
  am: ['am', 'a.m.', 'a. m.', 'de la mañana', 'de la madrugada'],
  pm: ['pm', 'p.m.', 'p. m.', 'de la tarde', 'de la noche'],
  noon: ['mediodía', 'mediodia', 'al mediodía', 'al mediodia', 'a mediodía'],
  afterHour: ['con', 'en', 'para', 'al', 'por'],
  evening: ['tarde', 'noche', 'cena', 'cenar', 'copas', 'cine', 'peli', 'película', 'concierto', 'teatro', 'ópera', 'fiesta'],

  birthday: ['cumpleaños', 'cumple'],
  looseEnd: ['a', 'a las', 'a la', 'el', 'de', 'en', 'por', 'para'],
  beforeAccount: ['de', 'del', 'desde', 'con', 'en', 'por', 'mi', 'la', 'el', 'los', 'mis'],
  /** None: `al dentista` and `a la playa` begin with one for a reason. */
  looseStart: [],
  beforeThing: ['en', 'de', 'para', 'por'],

  pictures: {
    japan: ['japón', 'japon', 'kioto', 'kyoto', 'tokio', 'osaka', 'fuji'],
    paris: ['parís', 'paris', 'francia', 'lyon', 'provenza'],
    london: ['londres', 'inglaterra', 'escocia', 'irlanda', 'dublín', 'edimburgo'],
    italy: ['italia', 'roma', 'venecia', 'florencia', 'milán', 'nápoles', 'sicilia', 'toscana'],
    newyork: ['nueva york', 'new york', 'nyc', 'estados unidos', 'chicago', 'boston', 'san francisco', 'buenos aires', 'ciudad de méxico', 'cdmx', 'bogotá', 'madrid', 'dubái', 'singapur'],
    africa: ['áfrica', 'safari', 'kenia', 'tanzania', 'zanzíbar', 'namibia', 'marruecos', 'marrakech'],
    egypt: ['egipto', 'cairo', 'luxor', 'petra', 'jordania'],
    greece: ['grecia', 'santorini', 'atenas', 'creta', 'mykonos', 'menorca', 'lisboa', 'portugal', 'cartagena'],
    beach: [
      'playa',
      'mar',
      'océano',
      'isla',
      'verano',
      'surf',
      'vacaciones',
      'mallorca',
      'ibiza',
      'canarias',
      'tenerife',
      'cádiz',
      'barcelona',
      'cancún',
      'tulum',
      'punta cana',
      'caribe',
      'cuba',
      'brasil',
      'bali',
      'maldivas',
      'tailandia',
      'hawái',
      'miami'
    ],
    mountains: ['montaña', 'sierra', 'pirineo', 'alpes', 'andes', 'patagonia', 'bariloche', 'machu', 'perú', 'camino de santiago', 'senderismo', 'camping', 'acampa', 'esquí', 'esqui', 'suiza', 'noruega', 'islandia', 'canadá', 'nepal'],
    balloons: ['viaje', 'escapada', 'puente', 'turquía', 'capadocia', 'estambul'],
    birthday: ['cumple', 'aniversario', 'quinceañera'],
    wedding: ['boda', 'casamiento', 'matrimonio', 'despedida de', 'luna de miel'],
    party: ['fiesta', 'nochevieja', 'año nuevo', 'fin de año', 'feria', 'carnaval', 'fallas', 'festival', 'reencuentro'],
    christmas: ['navidad', 'nochebuena', 'reyes', 'invierno', 'nieve'],
    concert: ['concierto', 'teatro', 'ópera', 'ballet', 'musical', 'gira', 'recital'],
    baby: ['bebé', 'bebe', 'baby', 'parto', 'nacimiento', 'bautizo'],
    home: ['mudanza', 'casa', 'piso', 'apartamento', 'departamento', 'reforma', 'estudio'],
    study: ['graduación', 'examen', 'exámenes', 'universidad', 'oposici', 'selectividad', 'máster', 'tesis', 'título'],
    race: ['carrera', 'maratón', 'maraton', 'triatlón', 'partido', 'torneo', 'competición', 'competencia', '10k']
  },

  nameless: { plan: 'Algo bonito', expense: 'Gasto', habit: 'Nuevo hábito' },
  weekly: (name, weekday) => `${name}, cada ${WEEKDAYS[weekday]}`
};
