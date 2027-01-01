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
  ['pt-BR', 'BRL'],
  ['pt-PT', 'EUR']
] as const)('understands its own example in %s', (locale, currency) => {
  expect(all(planner(formatsFor('pt')).quickAdd.placeholder(formatsFor(locale).money(4.5, currency)))).toEqual([
    { kind: 'event', title: 'Nadar', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Café', amount: 4.5, category: 'food', currency },
    { kind: 'task', title: 'Ligar para o banco' }
  ]);
});

describe('days', () => {
  it.each([
    ['dentista amanhã', '2026-12-31', 'Dentista'],
    ['amanhã à noite cinema', '2026-12-31', 'Cinema'],
    ['amanhã de manhã correr', '2026-12-31', 'Correr'],
    ['depois de amanhã buscar o pacote', '2027-01-01', 'Buscar o pacote'],
    ['cabelo na sexta', '2027-01-01', 'Cabelo'],
    ['yoga segunda-feira de manhã', '2027-01-04', 'Yoga'],
    ['yoga segunda', '2027-01-04', 'Yoga'],
    ['na próxima terça ir ao dentista', '2027-01-05', 'Ir ao dentista'],
    ['dentista terça que vem', '2027-01-05', 'Dentista'],
    ['dentista dia 3 de fevereiro', '2027-02-03', 'Dentista'],
    ['dentista 3 fev', '2027-02-03', 'Dentista'],
    ['dentista dia 3/2', '2027-02-03', 'Dentista'],
    ['imposto até 30 de abril de 2027', '2027-04-30', 'Imposto'],
    ['aniversário da Ana 8 de março', '2027-03-08', 'Aniversário da Ana']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('hoje comprar leite')).toEqual({ kind: 'task', title: 'Comprar leite' }));
  it.each(['ter paciência', 'ver o mar'])('no day in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));
});

describe('times', () => {
  it.each([
    ['amanhã às 7 yoga', '2026-12-31', 7, 'Yoga'],
    ['yoga 19h30', '2026-12-30', 19.5, 'Yoga'],
    ['yoga às 7h', '2026-12-30', 7, 'Yoga'],
    ['segunda às 9 dentista', '2027-01-04', 9, 'Dentista'],
    ['amanhã cinema às 8 com a Ana', '2026-12-31', 20, 'Cinema com a Ana'],
    ['jantar às 8 e meia', '2026-12-30', 20.5, 'Jantar'],
    ['reunião às 11 e quinze', '2026-12-30', 11.25, 'Reunião'],
    ['correr às 6 da manhã', '2026-12-30', 6, 'Correr'],
    ['hoje à noite às 9 jantar com a mãe', '2026-12-30', 21, 'Jantar com a mãe'],
    ['dentista dia 3 de fevereiro às 9:30', '2027-02-03', 9.5, 'Dentista'],
    ['ligação às 3', '2026-12-30', 15, 'Ligação'],
    ['almoço ao meio-dia com o Theo', '2026-12-30', 12, 'Almoço com o Theo'],
    ['dom 11h brunch', '2027-01-03', 11, 'Brunch']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['caminhar 2 horas', 'caminhar 2h', 'ler 12 páginas', 'ir à praia', '1/2 quilo de queijo', 'ligar para as meninas'])('none in %j', (text) =>
    expect(one(text)).toMatchObject({ kind: 'task' })
  );

  it.each([
    ['yoga às segundas às 19h', { title: 'Yoga, toda segunda', date: '2027-01-04', start: 19 }],
    ['toda sexta pizza', { title: 'Pizza, toda sexta', date: '2027-01-01' }],
    ['toda segunda yoga', { title: 'Yoga, toda segunda', date: '2027-01-04' }],
    ['feira todos os domingos', { title: 'Feira, todo domingo', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

describe('money', () => {
  it.each([
    ['café R$ 4,50', 4.5, 'Café', 'food'],
    ['aluguel R$ 1.200', 1200, 'Aluguel', 'home'],
    ['paguei R$ 30 de luz', 30, 'Luz', 'home'],
    ['12 reais na padaria', 12, 'Padaria', 'food'],
    ['pizza por 40 reais', 40, 'Pizza', 'food'],
    ['Uber R$18', 18, 'Uber', 'travel'],
    ['tênis 200 reais', 200, 'Tênis', 'style'],
    ['corte de cabelo R$ 80', 80, 'Corte de cabelo', 'care'],
    ['R$ 5', 5, 'Gasto', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'BRL' }));

  it('euros are euros', () => expect(one('comboio 27,50 €')).toMatchObject({ amount: 27.5, category: 'travel', currency: 'EUR' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['caminhar todos os dias', { kind: 'habit', title: 'Caminhar' }],
    ['toda manhã alongar', { kind: 'habit', title: 'Alongar', when: 'Morning' }],
    ['ler todas as noites', { kind: 'habit', title: 'Ler', when: 'Evening' }],
    ['hábito beber água', { kind: 'habit', title: 'Beber água' }],
    ['nota: lugar na janela', { kind: 'note', title: 'lugar na janela' }],
    ['nota a receita da sopa', { kind: 'note', title: 'a receita da sopa' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Quioto', 'japan'],
  ['Casamento da Bia', 'wedding'],
  ['Aniversário da vó', 'birthday'],
  ['Réveillon em Lisboa', 'party'],
  ['Chapada Diamantina', 'mountains'],
  ['Férias', 'beach'],
  ['Feriado', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
