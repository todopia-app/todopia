import { describe, expect, it } from 'vitest';
import { withoutWords, type Grammar } from '../words/grammar';
import { readJotsIn, type Jot } from './jots';

/** Wednesday 30 December 2026, ten in the morning. */
const now = new Date(2026, 11, 30, 10);
const one = (grammar: Grammar) => (text: string) => {
  const jots = readJotsIn(grammar, text, now);
  expect(jots).toHaveLength(1);
  return jots[0]!;
};
const event = (title: string, date: string, start?: number): Jot => ({ kind: 'event', title, date, ...(start !== undefined && { start }) });
const task = (title: string): Jot => ({ kind: 'task', title });
const plain = withoutWords({ plan: '予定', expense: '支出', habit: '習慣' });
const seven = (days: string, forms: (day: string) => string[]) => [...days].map(forms) as unknown as Grammar['weekdays'];
const twelve = (word: string) => Array.from({ length: 12 }, (_, index) => [`${index + 1}${word}`]) as unknown as Grammar['months'];

/** Just enough of two languages to show that the table fits them; their own are in `i18n/ja` and `i18n/ko`. */
const japanese: Grammar = {
  ...plain,
  edges: 'none',
  note: ['メモ', 'メモ:'],
  everyDay: ['毎日', '毎日の'],
  everyMorning: ['毎朝'],
  everyEvening: ['毎晩'],
  money: { JPY: ['円'] },
  scales: { 万: 10_000, 千: 1000 },
  spentAfter: ['使った'],
  glued: ['に'],
  beforeThing: ['の'],
  tonight: ['今夜'],
  tomorrow: ['明日', '明日の'],
  partsOfDay: ['朝', '夜'],
  weekdays: seven('日月火水木金土', (day) => [`${day}曜日`, `${day}曜`, `${day}曜の`]),
  beforeWeekday: ['今週の'],
  nextWeek: ['来週の', '来週'],
  every: ['毎週'],
  months: twelve('月'),
  monthFirst: true,
  ordinals: ['日', '日に'],
  yearWord: ['年'],
  bareDay: ['日!間', '日に'],
  slashDates: 'month first',
  oclock: ['時!間', '時に'],
  minuteMark: ['分', '分に'],
  pastHour: { 半: 30, 半に: 30 },
  twelveHours: true,
  am: ['am'],
  amBefore: ['朝', '午前'],
  pmBefore: ['昼', '午後'],
  nightBefore: ['夜'],
  weekly: (name, weekday) => `${name}（毎週${'日月火水木金土'[weekday]}曜）`
};
const korean: Grammar = {
  ...plain,
  edges: 'digits',
  note: ['메모', '메모:'],
  everyDay: ['매일'],
  everyMorning: ['매일 아침', '아침마다'],
  everyEvening: ['매일 밤'],
  money: { KRW: ['원'] },
  scales: { 만: 10_000, 천: 1000, 백: 100 },
  spentAfter: ['썼어'],
  glued: ['에'],
  tomorrow: ['내일'],
  partsOfDay: ['아침', '저녁'],
  weekdays: seven('일월화수목금토', (day) => [`${day}요일`, `${day}요일에`]),
  beforeWeekday: ['이번 주'],
  nextWeek: ['다음 주'],
  every: ['매주'],
  months: twelve('월'),
  monthFirst: true,
  ordinals: ['일', '일에'],
  bareDay: ['일! 동안', '일에'],
  slashDates: 'month first',
  oclock: ['시', '시에'],
  minuteMark: ['분', '분에'],
  hourNames: { 한: 1, 두: 2, 세: 3, 네: 4, 열: 10, 열두: 12 },
  pastHour: { 반: 30, 반에: 30 },
  twelveHours: true,
  am: ['am'],
  amBefore: ['아침', '오전', '새벽'],
  pmBefore: ['오후', '저녁'],
  nightBefore: ['밤'],
  weekly: (name, weekday) => `${name}, 매주 ${'일월화수목금토'[weekday]}요일`
};

describe('words without spaces between them', () => {
  it.each<[string, Jot]>([
    ['明日7時ジム', event('ジム', '2026-12-31', 7)],
    ['明日の7時にジム', event('ジム', '2026-12-31', 7)],
    ['明日ジム 7時', event('ジム', '2026-12-31', 7)],
    ['明日の夜8時に映画', event('映画', '2026-12-31', 20)],
    ['明日夜8時映画', event('映画', '2026-12-31', 20)],
    ['今夜8時映画', event('映画', '2026-12-30', 20)],
    ['午前10時歯医者', event('歯医者', '2026-12-30', 10)],
    ['午後3時半に打ち合わせ', event('打ち合わせ', '2026-12-30', 15.5)],
    ['15時半打ち合わせ', event('打ち合わせ', '2026-12-30', 15.5)],
    ['7時30分ヨガ', event('ヨガ', '2026-12-30', 7.5)],
    ['７：３０ヨガ', event('ヨガ', '2026-12-30', 7.5)],
    ['3時に打ち合わせ', event('打ち合わせ', '2026-12-30', 15)],
    ['朝6時ヨガ', event('ヨガ', '2026-12-30', 6)],
    ['17時ヨガ', event('ヨガ', '2026-12-30', 17)],
    ['金曜日ランチ', event('ランチ', '2027-01-01')],
    ['金曜ランチ', event('ランチ', '2027-01-01')],
    ['金曜のランチ', event('ランチ', '2027-01-01')],
    ['今週の金曜ランチ', event('ランチ', '2027-01-01')],
    ['来週の金曜ランチ', event('ランチ', '2027-01-08')],
    ['毎週月曜19時ヨガ', event('ヨガ（毎週月曜）', '2027-01-04', 19)],
    ['1月15日歯医者', event('歯医者', '2027-01-15')],
    ['1月15日に歯医者', event('歯医者', '2027-01-15')],
    ['11月15日歯医者', event('歯医者', '2027-11-15')],
    ['12月31日歯医者', event('歯医者', '2026-12-31')],
    ['1/15 歯医者', event('歯医者', '2027-01-15')],
    ['2028年1月15日歯医者', event('歯医者', '2028-01-15')],
    ['2028/1/15 歯医者', event('歯医者', '2028-01-15')],
    ['15日歯医者', event('歯医者', '2027-01-15')],
    ['3時間勉強', task('3時間勉強')],
    ['15日間旅行', task('15日間旅行')],
    ['銀行に電話', task('銀行に電話')],
    ['10ページ読む', task('10ページ読む')],
    ['日記を書く', task('日記を書く')],
    ['1人でカフェ', task('1人でカフェ')],
    ['毎日ストレッチ', { kind: 'habit', title: 'ストレッチ' }],
    ['ストレッチ毎日', { kind: 'habit', title: 'ストレッチ' }],
    ['毎日のストレッチ', { kind: 'habit', title: 'ストレッチ' }],
    ['毎朝ヨガ', { kind: 'habit', title: 'ヨガ', when: 'Morning' }],
    ['毎晩読書', { kind: 'habit', title: '読書', when: 'Evening' }],
    ['メモ：スープ', { kind: 'note', title: 'スープ' }],
    ['メモ帳を買う', task('メモ帳を買う')]
  ])('%s', (text, jot) => expect(one(japanese)(text)).toEqual(jot));

  it.each<[string, string, number]>([
    ['コーヒー480円', 'コーヒー', 480],
    ['480円のコーヒー', 'コーヒー', 480],
    ['コーヒーに480円', 'コーヒー', 480],
    ['かに480円', 'かに', 480],
    ['コーヒー480円使った', 'コーヒー', 480],
    ['家賃8万円', '家賃', 80_000],
    ['家賃 1.5万円', '家賃', 15_000],
    ['靴3千円', '靴', 3000],
    ['靴1万2千円', '靴', 12_000],
    ['靴1万2500円', '靴', 12_500]
  ])('%s', (text, title, amount) => expect(one(japanese)(text)).toEqual({ kind: 'expense', title, amount, category: 'fun', currency: 'JPY' }));

  it('the yen sign has two widths and two countries', () => {
    expect(['コーヒー¥480', 'コーヒー ￥480', 'コーヒー￥４８０'].map((text) => one(japanese)(text))).toEqual(Array(3).fill({ kind: 'expense', title: 'コーヒー', amount: 480, category: 'fun' }));
  });

  it('separates with its own signs', () => {
    expect(readJotsIn(japanese, '明日7時ジム、コーヒー480円、銀行に電話。', now).map(({ kind }) => kind)).toEqual(['event', 'expense', 'task']);
  });
});

describe('an edge between a digit and a letter', () => {
  it.each<[string, Jot]>([
    ['내일 7시 요가', event('요가', '2026-12-31', 7)],
    ['내일7시 요가', event('요가', '2026-12-31', 7)],
    ['요가 내일 7시', event('요가', '2026-12-31', 7)],
    ['내일 아침 7시에 요가', event('요가', '2026-12-31', 7)],
    ['내일 저녁 7시 영화', event('영화', '2026-12-31', 19)],
    ['7시반 요가', event('요가', '2026-12-30', 7.5)],
    ['오후 3시 반 미팅', event('미팅', '2026-12-30', 15.5)],
    ['오후 3시반 미팅', event('미팅', '2026-12-30', 15.5)],
    ['오전 7시 30분 요가', event('요가', '2026-12-30', 7.5)],
    ['밤 10시 영화', event('영화', '2026-12-30', 22)],
    ['새벽 1시 영화', event('영화', '2026-12-30', 1)],
    ['3시 미팅', event('미팅', '2026-12-30', 15)],
    ['세 시 미팅', event('미팅', '2026-12-30', 15)],
    ['세시 미팅', event('미팅', '2026-12-30', 15)],
    ['열두 시 점심', event('점심', '2026-12-30', 12)],
    ['3시 반찬 만들기', event('반찬 만들기', '2026-12-30', 15)],
    ['3시간 공부', task('3시간 공부')],
    ['3일 동안 여행', task('3일 동안 여행')],
    ['1월 15일 치과', event('치과', '2027-01-15')],
    ['1월15일 치과', event('치과', '2027-01-15')],
    ['1월 15일에 치과', event('치과', '2027-01-15')],
    ['1/15 치과', event('치과', '2027-01-15')],
    ['15일 치과', event('치과', '2027-01-15')],
    ['매주 월요일 저녁 7시 요가', event('요가, 매주 월요일', '2027-01-04', 19)],
    ['다음 주 금요일 점심', event('점심', '2027-01-08')],
    ['이번 주 금요일 점심', event('점심', '2027-01-01')],
    ['매일 스트레칭', { kind: 'habit', title: '스트레칭' }],
    ['스트레칭 매일', { kind: 'habit', title: '스트레칭' }],
    ['매일 아침 요가', { kind: 'habit', title: '요가', when: 'Morning' }],
    ['아침마다 요가', { kind: 'habit', title: '요가', when: 'Morning' }],
    ['매일 밤 독서', { kind: 'habit', title: '독서', when: 'Evening' }],
    ['메모:수프', { kind: 'note', title: '수프' }]
  ])('%s', (text, jot) => expect(one(korean)(text)).toEqual(jot));

  it.each<[string, string, number]>([
    ['커피 4500원', '커피', 4500],
    ['커피4500원', '커피', 4500],
    ['커피 4,500원', '커피', 4500],
    ['커피 ₩4500', '커피', 4500],
    ['4500원 커피', '커피', 4500],
    ['커피에 4500원', '커피', 4500],
    ['커피 4500원 썼어', '커피', 4500],
    ['커피 5천원', '커피', 5000],
    ['월세 50만원', '월세', 500_000],
    ['신발 3만 5천원', '신발', 35_000],
    ['신발 3만5천원', '신발', 35_000],
    ['신발 만원', '신발', 10_000],
    ['신발 1.5만원', '신발', 15_000],
    ['월세 백만 원', '월세', 1_000_000],
    ['커피 ₩5천', '커피', 5000]
  ])('%s', (text, title, amount) => expect(one(korean)(text)).toEqual({ kind: 'expense', title, amount, category: 'fun', currency: 'KRW' }));
});
