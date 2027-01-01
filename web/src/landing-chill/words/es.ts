import type { Words } from "./shape";

export const es: Words = {
  language: "Español",
  meta: {
    title: "Chill Planner, para quien dejó los demás a medias",
    description: "Una app tranquila para tus días, tu dinero y tu ánimo. ¿Te saltas un día? Nada se marchita.",
  },
  nav: { label: "Principal", features: "Por dentro", price: "Precio", questions: "Preguntas", language: "Idioma" },
  signIn: { ask: "¿Ya lo compraste?", link: "Entrar" },
  buy: {
    button: "Lo quiero por 9,99\u00a0$",
    promise: ["Un solo pago.", "Sin suscripción.", "7\u00a0días para pedir el reembolso."],
    price: "9,99\u00a0$",
    once: "Un pago. Tuyo para siempre.",
  },
  hero: {
    title: "El planner para quien",
    accent: "dejó los demás a medias.",
    text: "Una app tranquila para tus días, tu dinero y tu ánimo. ¿Te saltas un día? Nada se marchita.",
    tryIt: "Pruébalo",
    picture: "La página Hoy de Chill Planner: un saludo sobre un lago donde los hábitos crecen como flores, y las tres tareas del día",
  },

  places: {
    today: "Hoy,",
    text: "Elige un lugar. Todo tu planner se muda allí.",
    all: "16 lugares, todos incluidos.",
    label: "Lugares",
    next: "Ir al siguiente lugar",
    names: {
      light: ["Claro", "junto al lago."],
      ann: ["Ann", "en un castillo entre nubes."],
      blossom: ["Sakura", "bajo los cerezos en flor."],
      halloween: ["Halloween", "en una casa encantada."],
      mint: ["Menta", "en el fondo del mar."],
      christmas: ["Navidad", "en un pueblo nevado."],
      lavender: ["Lavanda", "en un campo de lavanda."],
      neon: ["Neón", "en una ciudad de neón."],
      forest: ["Bosque", "en lo hondo del bosque."],
      midnight: ["Medianoche", "por encima de las nubes."],
      paper: ["Papel", "dentro de un cuaderno."],
      nordic: ["Nórdico", "en un puerto del norte."],
      espresso: ["Espresso", "en el café de la esquina."],
      olive: ["Oliva", "junto a un mar cálido."],
      oled: ["OLED", "en pleno espacio."],
      dark: ["Oscuro", "junto al lago, de noche."],
    },
  },

  grow: {
    title: "Casi cada día es suficiente.",
    text: "Marca algo y míralo crecer. ¿Te saltas unos días? Florece igual.",
  },
  midway: "¿Notas ese pequeño alivio? De eso se trata.",

  weather: {
    title: "¿Llueve fuera? Aquí también.",
    text: "Tu planner puede seguir el tiempo que hace donde estás.",
    label: "Clima",
    skies: { clear: "Sol", cloudy: "Nubes", rain: "Lluvia", snow: "Nieve", thunder: "Tormenta" },
  },

  mood: {
    title: "Y bien, ¿qué tal hoy?",
    text: "Basta un toque.",
  },

  money: {
    title: "¿Me lo puedo permitir?",
    text: "Anota lo que gastas. El planner hace las cuentas.",
    label: "Prueba con algo",
    spends: [
      ["Entrada de concierto", 43, "fun"],
      ["Planta", 26, "home"],
      ["Corte de pelo", 31, "care"],
      ["Juego de mesa", 19, "fun"],
    ],
  },

  board: { title: "Cuelga lo que sueñas.", text: "Muévelo todo, para eso está." },

  care: { title: "Descansar también está en la lista." },

  calendar: {
    title: "Guárdate un rato esta semana.",
    text: "El trabajo ya está puesto. Calendario, tareas y hábitos viven en un mismo sitio, así que también queda hueco para ti.",
    picture: "Una semana en el calendario: trabajo durante el día y, alrededor, natación, cerámica, cena con mamá y una noche de jazz",
  },

  capture: {
    title: "Vacía la cabeza en una línea.",
    text: "Escríbelo como salga. Se ordena solo.",
    label: "Anótalo al vuelo",
    sample: "pintura para la puerta 24\u00a0$, regar los helechos todas las noches, noche de peli sábado 20:00, arreglar el timbre",
    private: "Lo que escribas aquí no sale de esta página.",
  },

  also: {
    title: "Y dentro hay más",
    notes: [
      ["La cena que nunca falla", "Tomates al horno, alubias blancas, mucho aceite de oliva. Pan. No te olvides del limón."],
      ["Cosas que dice mamá", "También se puede empezar de nuevo a las cuatro de la tarde. Al día no le importa."],
      ["Canciones por aprender", "Blackbird, Gracias a la vida, la que tararea Teo"],
    ],
  },

  price: {
    title: "Pagas una vez. Y listo.",
    compared: "Sumadas, las apps para todo esto pueden costar más de 100\u00a0$ al año.",
    included: [
      ["calendar", "Calendario, tareas, hábitos, metas"],
      ["library", "Dinero y libros"],
      ["journal", "Diario, ánimo, notas, tablero"],
      ["devices", "Teléfono y ordenador. Actualizaciones incluidas."],
    ],
    picture: "La página de dinero en un teléfono",
    levels: {
      title: "Dos tamaños, un planner",
      text: "Por 9,99\u00a0$ tienes el planner entero. El grande es para quien ya lleva sus planes en otras apps.",
      chill: ["Chill Planner", "9,99\u00a0$, una vez"],
      full: ["Versión completa", "29\u00a0$ al año, o para siempre desde 49\u00a0$"],
      rows: [
        ["Hoy, hábitos, calendario, tareas, recordatorios", true, true],
        ["Dinero, diario, libros, metas, notas, tablero", true, true],
        ["Los 16 lugares", true, true],
        ["Teléfono y ordenador, sincronizados", true, true],
        ["Espacio para fotos y archivos", "1\u00a0GB", "10\u00a0GB"],
        ["Tu calendario de Google, Outlook o iCloud dentro", false, true],
        ["Tu propio asistente de IA puede trabajar en él", false, true],
        ["Importar desde TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Cambiar de idea y recuperarlo todo", "7\u00a0días", "30\u00a0días"],
      ],
      yes: "Sí",
      no: "No",
      later: "Empieza por el pequeño. Si algún día quieres el grande, pagas solo la diferencia, y también tienes 30\u00a0días para devolverlo.",
    },
  },

  sheet: {
    title: "Tu rinconcito tranquilo.",
    close: "Cerrar",
    reasons: ["Días, dinero y ánimo, todo junto", "En el teléfono y en el ordenador, a la par", "Un pago, actualizaciones incluidas"],
    tax: "Impuestos incluidos.",
    provider: "Vendido por {seller}.",
    toForm: "Ir al pago seguro",
    loading: "Preparando el formulario de pago",
    owned: { title: "Ya lo tienes.", text: "Tu planner te espera.", button: "Abrir mi planner" },
    declined: "El pago no se completó y no se cobró nada. Prueba otra vez o elige otra forma.",
    failed: { title: "No logramos abrir el pago.", text: "No has pagado nada. Prueba otra vez en un momento o escríbenos.", button: "Probar otra vez" },
  },

  questions: {
    title: "Antes de que preguntes",
    items: [
      ["¿Cómo entro después de pagar?", "Se abre al momento. En otros dispositivos, entra con tu correo y un código de seis cifras."],
      ["¿Tengo que instalarlo?", "No. Se abre en el navegador del teléfono y del ordenador, y se mantiene sincronizado."],
      ["¿Mi diario es privado?", "No lo leemos, no lo vendemos y no se lo mostramos a nadie. Se guarda en nuestro servidor para que lo tengas en todos tus dispositivos."],
      ["¿Me pueden devolver el dinero?", "Sí, todo. Escríbenos en los 7\u00a0días siguientes a la compra."],
      ["¿Una IA lee lo que escribo?", "No. Nada de lo que escribes va a un servicio de IA por su cuenta. En la versión completa puedes conectar tu propio asistente, si quieres."],
    ],
  },
  final: "Empieza hoy con un vaso de agua.",
  footer: { label: "Ayuda y textos legales", privacy: "Privacidad", terms: "Condiciones", refunds: "Reembolsos", english: "La ayuda y los textos legales están, por ahora, en inglés." },
};
