import { describe, expect, it } from 'vitest';
import { formatsFor } from './formats';

const sunday = new Date(2026, 11, 27);
/** Browsers differ in spaces and apostrophes, and in the zero of `07:00`. */
const plain = (text: string) => text.replace(/\s/g, ' ').replace('’', "'").replace(/^0(?=\d:)/, '');

describe('English without a region', () => {
  const f = formatsFor('en');

  it('keeps the house style', () => {
    expect(f.longDate(sunday)).toBe('Sunday 27 December');
    expect(f.longDate(sunday, true)).toBe('Sunday 27 December 2026');
    expect([7, 13.5, 0, 12].map((hours) => f.clock(hours))).toEqual(['7 am', '1:30 pm', '12 am', '12 pm']);
    expect(f.hours(7, 8.5)).toBe('7 am – 8:30 am');
    expect(f.firstDay).toBe(1);
    expect([f.money(12, 'USD'), f.money(4.5, 'USD'), f.money(1234.5, 'EUR')]).toEqual(['$12', '$4.50', '€1,234.50']);
    expect([f.symbol('EUR'), f.symbol('USD')]).toEqual(['€', '$']);
    expect([f.number(6000), f.number(2.54, 1), f.number(38, 1), f.percent(0.424)]).toEqual(['6,000', '2.5', '38', '42%']);
  });
  it('counts', () => {
    const days = { one: '# day', other: '# days', zero: '', two: '', few: '', many: '' };
    expect([0, 1, 2, 1200].map((count) => f.count(count, days))).toEqual(['0 days', '1 day', '2 days', '1,200 days']);
  });
});

describe('a region', () => {
  it.each([
    ['en-US', 'Sunday, December 27', '7 am', '7:30 pm', 0],
    ['en-GB', 'Sunday 27 December', '7:00', '19:30', 1],
    ['de-DE', 'Sonntag, 27. Dezember', '7:00', '19:30', 1],
    ['es-ES', 'domingo, 27 de diciembre', '7:00', '19:30', 1],
    ['ru-RU', 'воскресенье, 27 декабря', '7:00', '19:30', 1]
  ])('%s has its own dates, times and weeks', (locale, long, seven, halfPast, firstDay) => {
    const f = formatsFor(locale);
    expect([plain(f.longDate(sunday)), plain(f.clock(7)), f.clock(19.5), f.firstDay]).toEqual([long, seven, halfPast, firstDay]);
  });

  it('shortens what has no room', () => {
    expect(['en-US', 'ru-RU'].map((locale) => plain(formatsFor(locale).compact(12_096_000)))).toEqual(['12.1M', '12,1 млн']);
  });
  it('writes letters where a sign is too new for most fonts', () => {
    expect(['KGS', 'AED', 'RUB', 'GEL'].map((currency) => formatsFor('en-US').symbol(currency))).toEqual(['KGS', 'AED', '₽', '₾']);
  });

  it('leaves the word for year out', () => {
    const said = (locale: string) => formatsFor(locale).date(sunday, { month: 'long', year: 'numeric' });
    expect(['ru-RU', 'uk-UA', 'bg-BG'].map(said)).toEqual(['декабрь 2026', 'грудень 2026', 'декември 2026']);
    expect(plain(formatsFor('ru-RU').longDate(sunday, true))).toBe('воскресенье, 27 декабря 2026');
    // The day stays with its month at the end of a line.
    expect(formatsFor('de-DE').longDate(sunday)).toBe('Sonntag, 27.\u00a0Dezember');
  });

  it('names a Greek month as it stands alone, and declines it behind a day', () => {
    const said = (options: Intl.DateTimeFormatOptions) => formatsFor('el-GR').date(new Date(2027, 5, 7), options);
    expect([said({ month: 'long' }), said({ month: 'long', year: 'numeric' }), said({ day: 'numeric', month: 'long' })].map(plain)).toEqual(['Ιούνιος', 'Ιούνιος 2027', '7 Ιουνίου']);
  });

  it('puts the sign of money and the days above a calendar where they belong', () => {
    const said = (locale: string) => [formatsFor(locale).isSignLast('EUR'), formatsFor(locale).dayInCalendar(sunday)];
    expect(['en-US', 'de-DE', 'ru-RU'].map(said)).toEqual([[false, 'S'], [true, 'So'], [true, 'вс']]);
  });

  it('writes numbers and money its own way', () => {
    const german = formatsFor('de-DE');
    expect(plain(german.money(1234.5, 'EUR'))).toBe('1.234,50 €');
    expect(plain(german.money(12, 'EUR'))).toBe('12 €');
    expect(plain(german.percent(0.4))).toBe('40 %');
    expect(plain(formatsFor('de-CH').number(1234))).toBe("1'234");
  });
});

it('the days of a narrow column are those of the country, never half a word', () => {
  const week = (locale: string) => [0, 1, 2, 3, 4, 5, 6].map((day) => formatsFor(locale).weekday(new Date(2026, 11, 27 + day)));
  expect(week('pl-PL')).toEqual(['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'so']);
  expect(week('hi-IN')).toEqual(['रवि', 'सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि']);
  expect(week('uk-UA')[0]).toBe('нд');
  expect(week('lv-LV')).toEqual(['Sv', 'P', 'O', 'T', 'C', 'Pk', 'S']);
  expect(week('hu-HU')).toEqual(['V', 'H', 'K', 'Sze', 'Cs', 'P', 'Szo']);
});

describe('Japan and Korea', () => {
  const [ja, ko] = [formatsFor('ja-JP'), formatsFor('ko-KR')];

  it('write money in words, without decimals', () => {
    expect([ja.money(1480, 'JPY'), ko.money(4500, 'KRW'), ja.money(19.99, 'USD')]).toEqual(['1,480円', '4,500원', '$19.99']);
    expect([ja.symbol('JPY'), ko.symbol('KRW'), ja.isSignLast('JPY'), ja.isSignLast('USD')]).toEqual(['円', '원', true, false]);
    expect([ja.compact(12_500), ko.compact(1_250_000)]).toEqual(['1.3万', '125만']);
  });
  it('write days and hours as people there do', () => {
    expect([ja.longDate(sunday), ja.longDate(sunday, true), ko.longDate(sunday)]).toEqual(['12月27日 日曜日', '2026年12月27日 日曜日', '12월 27일 일요일']);
    expect([ja.hours(7, 8.5), ko.hours(7, 13.5), ko.clock(0), ko.clock(12)]).toEqual(['7:00〜8:30', '오전 7시 ~ 오후 1:30', '오전 12시', '오후 12시']);
    expect([ja.dayInCalendar(sunday), ko.weekday(sunday), ja.firstDay, ko.firstDay]).toEqual(['日', '일', 0, 0]);
  });
});

it('a category nobody wrote down falls back to the usual form', () => {
  const forms = { one: '# día', other: '# días' } as Record<Intl.LDMLPluralRule, string>;
  expect(formatsFor('es-ES').count(1_000_000, forms)).toBe('1.000.000 días');
});

it('Russian and Polish have more than two plurals', () => {
  const said = (locale: string, forms: Record<Intl.LDMLPluralRule, string>) => [1, 3, 5, 21, 22].map((count) => formatsFor(locale).count(count, forms));
  expect(said('ru-RU', { one: '# день', few: '# дня', many: '# дней', other: '# дня', zero: '', two: '' })).toEqual(['1 день', '3 дня', '5 дней', '21 день', '22 дня']);
  expect(said('pl-PL', { one: '# dzień', few: '# dni', many: '# dni', other: '# dnia', zero: '', two: '' })).toEqual(['1 dzień', '3 dni', '5 dni', '21 dni', '22 dni']);
});
