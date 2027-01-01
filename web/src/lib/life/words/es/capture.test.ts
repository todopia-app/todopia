import { describe, expect, it } from 'vitest';
import { readJotsIn, type Jot } from '../../domain/jots';
import { placeFor } from '../../domain/trip-places';
import { formatsFor } from '../formats';
import { grammar } from './capture';
import { planner } from './planner';

/** Wednesday 30 December 2026, ten in the morning. */
const now = new Date(2026, 11, 30, 10);
const all = (text: string) => readJotsIn(grammar, text, now);
function one(text: string): Jot {
  const jots = all(text);
  expect(jots).toHaveLength(1);
  return jots[0]!;
}

it.each([
  ['es-ES', 'EUR'],
  ['es-MX', 'MXN']
])('understands its own example in %s', (locale, currency) => {
  const jots = all(planner(formatsFor('es')).quickAdd.placeholder(formatsFor(locale).money(4.5, currency)));
  expect(jots).toMatchObject([
    { kind: 'event', title: 'Nadar', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Café', amount: 4.5, category: 'food' },
    { kind: 'task', title: 'Llamar al banco' }
  ]);
});

describe('days', () => {
  it.each([
    ['dentista mañana', '2026-12-31', 'Dentista'],
    ['mañana por la noche cine', '2026-12-31', 'Cine'],
    ['mañana por la mañana correr', '2026-12-31', 'Correr'],
    ['pasado mañana recoger el paquete', '2027-01-01', 'Recoger el paquete'],
    ['peluquería el viernes', '2027-01-01', 'Peluquería'],
    ['el lunes por la mañana yoga', '2027-01-04', 'Yoga'],
    ['cine el viernes por la noche', '2027-01-01', 'Cine'],
    ['peluquería vie', '2027-01-01', 'Peluquería'],
    ['el próximo martes al dentista', '2027-01-05', 'Al dentista'],
    ['dentista el martes que viene', '2027-01-05', 'Dentista'],
    ['dentista el 3 de febrero', '2027-02-03', 'Dentista'],
    ['dentista 3 feb', '2027-02-03', 'Dentista'],
    ['dentista 3/2', '2027-02-03', 'Dentista'],
    ['impuestos hasta el 30 de junio de 2027', '2027-06-30', 'Impuestos'],
    ['cumple de Ana 8 de marzo', '2027-03-08', 'Cumple de Ana']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('hoy comprar leche')).toEqual({ kind: 'task', title: 'Comprar leche' }));
  it('the sea is no Tuesday', () => expect(one('ver el mar')).toEqual({ kind: 'task', title: 'Ver el mar' }));
});

describe('times', () => {
  it.each([
    ['mañana a las 7 yoga', '2026-12-31', 7, 'Yoga'],
    ['correr a las 7 de la mañana', '2026-12-30', 7, 'Correr'],
    ['el viernes a las 9 de la mañana médico', '2027-01-01', 9, 'Médico'],
    ['mañana cine a las 8 con Ana', '2026-12-31', 20, 'Cine con Ana'],
    ['cena a las 9 y media', '2026-12-30', 21.5, 'Cena'],
    ['reunión a las 11 menos cuarto', '2026-12-30', 10.75, 'Reunión'],
    ['merienda a las 5 y media de la tarde', '2026-12-30', 17.5, 'Merienda'],
    ['esta noche a las 9 cenar con mamá', '2026-12-30', 21, 'Cenar con mamá'],
    ['dentista el 3 de febrero a las 9:30', '2027-02-03', 9.5, 'Dentista'],
    ['cerámica viernes 18:30', '2027-01-01', 18.5, 'Cerámica'],
    ['tren 17h', '2026-12-30', 17, 'Tren'],
    ['llamada a la 1', '2026-12-30', 13, 'Llamada'],
    ['llamada a las 3', '2026-12-30', 15, 'Llamada'],
    ['yoga 7am', '2026-12-30', 7, 'Yoga'],
    ['yoga 7 p. m.', '2026-12-30', 19, 'Yoga'],
    ['comer al mediodía con Teo', '2026-12-30', 12, 'Comer con Teo']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['caminar 2 horas', 'caminar 2 h', 'leer 12 páginas', 'ir a la playa', 'regar por la mañana', '1/2 kilo de queso', 'llamar a mamá'])('none in %j', (text) =>
    expect(one(text)).toMatchObject({ kind: 'task' })
  );

  it.each([
    ['yoga los lunes a las 19:00', { title: 'Yoga, cada lunes', date: '2027-01-04', start: 19 }],
    ['cada viernes pizza', { title: 'Pizza, cada viernes', date: '2027-01-01' }],
    ['todos los domingos museo', { title: 'Museo, cada domingo', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

describe('money', () => {
  it.each([
    ['café 4,50 €', 4.5, 'Café', 'food'],
    ['alquiler 1.200 €', 1200, 'Alquiler', 'home'],
    ['12 € en pizza', 12, 'Pizza', 'food'],
    ['pizza por 12 euros', 12, 'Pizza', 'food'],
    ['pagué 30 € de luz', 30, 'Luz', 'home'],
    ['zapatillas 60 €', 60, 'Zapatillas', 'style'],
    ['corte de pelo 18 €', 18, 'Corte de pelo', 'care'],
    ['taxi 9€', 9, 'Taxi', 'travel'],
    ['5 €', 5, 'Gasto', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));

  it('pesos belong to nobody', () => expect(one('tacos 120 pesos')).toEqual({ kind: 'expense', title: 'Tacos', amount: 120, category: 'food' }));
  it('a pound is a weight', () => expect(one('comprar 2 libras de arroz')).toMatchObject({ kind: 'task' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['caminar todos los días', { kind: 'habit', title: 'Caminar' }],
    ['cada mañana estirar', { kind: 'habit', title: 'Estirar', when: 'Morning' }],
    ['leer todas las noches', { kind: 'habit', title: 'Leer', when: 'Evening' }],
    ['hábito beber agua', { kind: 'habit', title: 'Beber agua' }],
    ['nota: asiento de ventana', { kind: 'note', title: 'asiento de ventana' }],
    ['nota la receta de la sopa', { kind: 'note', title: 'la receta de la sopa' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kioto', 'japan'],
  ['Boda de Teo', 'wedding'],
  ['Cumple de la abuela', 'birthday'],
  ['Nochevieja en Madrid', 'party'],
  ['Camino de Santiago', 'mountains'],
  ['Una semana en el mar', 'beach'],
  ['Escapada', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
