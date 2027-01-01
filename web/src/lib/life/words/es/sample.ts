import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Enviar la propuesta del taller', 'Devolver los libros', 'Bocetar la nueva portada'),
  trip: 'Kioto',

  habits: {
    water: 'Beber agua',
    stretch: 'Estirar un poco',
    pages: 'Páginas matutinas',
    plants: 'Regar las plantas',
    move: 'Entrenar',
    focus: 'Rato sin ruido',
    walk: 'Salir a caminar',
    friend: 'Escribir a mi gente',
    cook: 'Cocinar en casa',
    guitar: 'Tocar la guitarra',
    read: 'Leer',
    phone: 'A la cama sin teléfono'
  },

  events: {
    swim: 'Nadar',
    kickOff: 'Arranque de semana',
    pottery: 'Clase de cerámica',
    workshop: 'Taller con cliente',
    groceries: 'Ir al súper',
    coffee: 'Café con Teo',
    shoot: 'Sesión de fotos',
    print: 'Recoger el cuadro',
    dinner: 'Cena con mamá',
    sprint: 'Sprint de diseño',
    budget: 'Hora de cuentas',
    studio: 'Día en el estudio',
    jazz: 'Noche de jazz',
    fleaMarket: 'Feria vintage',
    climbing: 'Escalada',
    riverWalk: 'Paseo largo por el río',
    review: 'Repaso semanal',
    birthday: 'Cumple de Teo'
  },

  wins: texts('Entregué el borrador', 'Nadé 1 km', 'Dije que no con cariño', 'Terminé el capítulo'),
  thanks: texts('Teo', 'Pan calentito', 'Un tren en silencio', 'Mi hermana'),

  expenses: {
    rent: 'Mi parte del alquiler',
    market: 'Mercado',
    electricity: 'Luz',
    jazz: 'Noche de jazz',
    bakery: 'Panadería',
    tram: 'Abono de transporte',
    groceries: 'El súper',
    socks: 'Calcetines',
    pottery: 'Clase de cerámica',
    dumplings: 'Empanadas',
    haircut: 'Corte de pelo',
    coat: 'Abrigo vintage',
    train: 'Tren a casa',
    cheese: 'Queso para Teo',
    game: 'Juego de mesa',
    dinner: 'Cena fuera',
    cinema: 'Cine',
    clothes: 'Ropa'
  },

  accounts: { main: 'Tarjeta principal', dollars: 'Tarjeta en dólares', euros: 'Efectivo, euros', lei: 'Efectivo, lei', savings: 'Depósito', shares: 'Acciones', salary: 'Sueldo' },

  /** Short titles on the spines, and roughly the pages that `core/sample-state.ts` gives them. */
  books: {
    garden: { title: 'El jardín secreto', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'La Regenta', author: 'Leopoldo Alas, Clarín' },
    odyssey: { title: 'La Odisea', author: 'Homero' },
    cranford: { title: 'Marianela', author: 'Benito Pérez Galdós' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'María', author: 'Jorge Isaacs' },
    meditations: { title: 'Meditaciones', author: 'Marco Aurelio' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Drácula', author: 'Bram Stoker' },
    time: { title: 'Rimas', author: 'Gustavo Adolfo Bécquer' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'Niebla', author: 'Miguel de Unamuno' }
  },

  board: {
    sea: 'Un mes junto al mar',
    peaks: 'Mañanas sobre las nubes',
    town: 'Calles sin mapa',
    desk: 'Un cuarto para crear',
    words: 'más calma, más aire libre',
    plant: 'Algo verde',
    race: 'Ir despacio también cuenta',
    cabin: 'Primera nieve, sin señal',
    scrolling: 'menos pantalla'
  }
});
