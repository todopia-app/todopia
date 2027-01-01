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
const f = formatsFor('ko');

it('understands its own example', () =>
  expect(all(planner(f).quickAdd.placeholder(f.money(4500, 'KRW')))).toEqual([
    { kind: 'event', title: '요가', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: '커피', amount: 4500, category: 'food', currency: 'KRW' },
    { kind: 'task', title: '은행에 전화하기' }
  ]));

describe('days', () => {
  it.each([
    ['내일 치과', '2026-12-31', '치과'],
    ['치과 내일', '2026-12-31', '치과'],
    ['내일 아침 운동', '2026-12-31', '운동'],
    ['모레 택배 찾기', '2027-01-01', '택배 찾기'],
    ['금요일에 네일', '2027-01-01', '네일'],
    ['이번 주 금요일 브런치', '2027-01-01', '브런치'],
    ['다음 주 금요일 브런치', '2027-01-08', '브런치'],
    ['다음주 월요일 회의', '2027-01-04', '회의'],
    ['1월 15일 치과', '2027-01-15', '치과'],
    ['1월15일 치과', '2027-01-15', '치과'],
    ['1월 15일에 치과', '2027-01-15', '치과'],
    ['치과 1/15', '2027-01-15', '치과'],
    ['15일 치과', '2027-01-15', '치과'],
    ['연말정산 1월 20일까지', '2027-01-20', '연말정산'],
    ['3월 8일 엄마 생일', '2027-03-08', '엄마 생일']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it.each(['3일 동안 단식', '은행에 전화하기', '책 10쪽 읽기', '일기 쓰기', '오늘의집 주문 확인', '시장 가기'])('%s stays among the tasks', (text) => expect(one(text)).toEqual({ kind: 'task', title: text }));
  it('today is no plan yet', () => expect(one('오늘 우유 사기')).toEqual({ kind: 'task', title: '우유 사기' }));
});

describe('times', () => {
  it.each([
    ['내일 7시 요가', '2026-12-31', 7, '요가'],
    ['내일7시 요가', '2026-12-31', 7, '요가'],
    ['요가 내일 7시', '2026-12-31', 7, '요가'],
    ['내일 아침 7시에 요가', '2026-12-31', 7, '요가'],
    ['내일 저녁 7시 영화', '2026-12-31', 19, '영화'],
    ['오늘 밤 9시 드라마', '2026-12-30', 21, '드라마'],
    ['오후 3시 반 미팅', '2026-12-30', 15.5, '미팅'],
    ['오후 3시반 미팅', '2026-12-30', 15.5, '미팅'],
    ['7시반 요가', '2026-12-30', 7.5, '요가'],
    ['오전 7시 30분 요가', '2026-12-30', 7.5, '요가'],
    ['오전 11:30 미용실', '2026-12-30', 11.5, '미용실'],
    ['3시 미팅', '2026-12-30', 15, '미팅'],
    ['세 시 미팅', '2026-12-30', 15, '미팅'],
    ['두시 반에 지우랑 커피', '2026-12-30', 14.5, '지우랑 커피'],
    ['회식 7시', '2026-12-30', 19, '회식'],
    ['밤 10시 통화', '2026-12-30', 22, '통화'],
    ['토요일 저녁 8시 영화', '2027-01-02', 20, '영화'],
    ['낮 12시 점심 약속', '2026-12-30', 12, '점심 약속'],
    ['정오에 점심', '2026-12-30', 12, '점심']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['3시간 공부', '30분 걷기', '8시간 자기'])('none in %s', (text) => expect(one(text)).toEqual({ kind: 'task', title: text }));

  it.each([
    ['매주 월요일 저녁 7시 요가', { title: '요가, 매주 월요일', date: '2027-01-04', start: 19 }],
    ['수요일마다 분리수거', { title: '분리수거, 매주 수요일', date: '2027-01-06' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

describe('money', () => {
  it.each([
    ['커피 4500원', 4500, '커피', 'food'],
    ['커피4500원', 4500, '커피', 'food'],
    ['커피 4,500원', 4500, '커피', 'food'],
    ['커피 ₩4500', 4500, '커피', 'food'],
    ['4500원 커피', 4500, '커피', 'food'],
    ['커피에 4500원', 4500, '커피', 'food'],
    ['커피 4500원 썼어', 4500, '커피', 'food'],
    ['월세 50만원', 500_000, '월세', 'home'],
    ['신발 3만5천원', 35_000, '신발', 'style'],
    ['택시 만원', 10_000, '택시', 'travel'],
    ['올리브영 2만 3천원', 23_000, '올리브영', 'care'],
    ['굿즈 5천원', 5000, '굿즈', 'fun'],
    ['3000원', 3000, '지출', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'KRW' }));

  it.each([
    ['점심 12유로', 'EUR'],
    ['커피 $4', undefined]
  ])('%s says which money it was, or nothing', (text, currency) => expect((one(text) as { currency?: string }).currency).toBe(currency));
});

it.each<[string, Jot]>([
  ['매일 스트레칭', { kind: 'habit', title: '스트레칭' }],
  ['스트레칭 매일', { kind: 'habit', title: '스트레칭' }],
  ['매일 30분 걷기', { kind: 'habit', title: '30분 걷기' }],
  ['매일 아침 요가', { kind: 'habit', title: '요가', when: 'Morning' }],
  ['아침마다 요가', { kind: 'habit', title: '요가', when: 'Morning' }],
  ['매일 저녁 화분에 물 주기', { kind: 'habit', title: '화분에 물 주기', when: 'Evening' }],
  ['자기 전에 매일 독서', { kind: 'habit', title: '독서', when: 'Evening' }],
  ['습관: 물 마시기', { kind: 'habit', title: '물 마시기' }],
  ['메모:그 수프', { kind: 'note', title: '그 수프' }],
  ['메모 그 수프', { kind: 'note', title: '그 수프' }],
  ['메모지 사기', { kind: 'task', title: '메모지 사기' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['교토', 'japan'],
  ['지우 결혼식', 'wedding'],
  ['엄마 생신', 'birthday'],
  ['콘서트', 'concert'],
  ['제주도', 'beach'],
  ['스키장', 'mountains'],
  ['이사', 'home'],
  ['신혼여행', 'wedding'],
  ['무언가', 'balloons']
])('a countdown to %s is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
