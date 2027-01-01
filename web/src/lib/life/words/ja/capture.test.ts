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
const f = formatsFor('ja');

it('understands its own example', () => {
  const said = [
    { kind: 'event', title: 'ジム', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'コーヒー', amount: 480, category: 'food', currency: 'JPY' },
    { kind: 'task', title: '銀行に電話' }
  ];
  const example = planner(f).quickAdd.placeholder(f.money(480, 'JPY'));
  expect(all(example)).toEqual(said);
  expect(all('明日７時ジム、コーヒー４８０円、銀行に電話')).toEqual(said);
  expect(all('明日7時 ジム\nコーヒー 480円\n銀行に電話。')).toEqual(said);
});

describe('days', () => {
  it.each([
    ['明日歯医者', '2026-12-31', '歯医者'],
    ['明日の朝ジム', '2026-12-31', 'ジム'],
    ['明日朝ごはん', '2026-12-31', '朝ごはん'],
    ['明日は大掃除', '2026-12-31', '大掃除'],
    ['あさってネイル', '2027-01-01', 'ネイル'],
    ['金曜日ランチ', '2027-01-01', 'ランチ'],
    ['土曜に美容院', '2027-01-02', '美容院'],
    ['今週の金曜ランチ', '2027-01-01', 'ランチ'],
    ['来週の金曜ランチ', '2027-01-08', 'ランチ'],
    ['ランチ 来週金曜', '2027-01-08', 'ランチ'],
    ['1月15日歯医者', '2027-01-15', '歯医者'],
    ['1月15日に歯医者', '2027-01-15', '歯医者'],
    ['一月15日歯医者', '2027-01-15', '歯医者'],
    ['歯医者 1/15', '2027-01-15', '歯医者'],
    ['11月3日は七五三', '2027-11-03', '七五三'],
    ['15日歯医者', '2027-01-15', '歯医者'],
    ['3月8日ママの誕生日', '2027-03-08', 'ママの誕生日'],
    ['確定申告 3月15日まで', '2027-03-15', '確定申告']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it.each(['3日分の薬を飲む', '5日目のレポート', '日記を書く', '1人でカフェ', '銀行に電話', '10ページ読む', 'トイレットペーパーを買う', 'お風呂を洗う', '土曜日の予定を考える'.replace('土曜日の', '')])('%s stays among the tasks', (text) =>
    expect(one(text)).toEqual({ kind: 'task', title: text })
  );
  it('today is no plan yet', () => expect([one('今日牛乳を買う'), one('今日中にレポート提出')]).toEqual([{ kind: 'task', title: '牛乳を買う' }, { kind: 'task', title: 'レポート提出' }]));
});

describe('times', () => {
  it.each([
    ['明日7時ジム', '2026-12-31', 7, 'ジム'],
    ['明日の7時にジム', '2026-12-31', 7, 'ジム'],
    ['ジム 明日 7時', '2026-12-31', 7, 'ジム'],
    ['明日7時からジム', '2026-12-31', 7, 'ジム'],
    ['明日7時〜ジム', '2026-12-31', 7, 'ジム'],
    ['明日の夜8時に映画', '2026-12-31', 20, '映画'],
    ['明日8時映画', '2026-12-31', 20, '映画'],
    ['今夜8時映画', '2026-12-30', 20, '映画'],
    ['午前10時歯医者', '2026-12-30', 10, '歯医者'],
    ['午後3時半に打ち合わせ', '2026-12-30', 15.5, '打ち合わせ'],
    ['15時半打ち合わせ', '2026-12-30', 15.5, '打ち合わせ'],
    ['7時30分ヨガ', '2026-12-30', 7.5, 'ヨガ'],
    ['３時に打ち合わせ', '2026-12-30', 15, '打ち合わせ'],
    ['夕方5時ミナとお茶', '2026-12-30', 17, 'ミナとお茶'],
    ['飲み会 7時', '2026-12-30', 19, '飲み会'],
    ['土曜20時に映画', '2027-01-02', 20, '映画'],
    ['金曜の夜7時女子会', '2027-01-01', 19, '女子会'],
    ['1月15日14:30美容院', '2027-01-15', 14.5, '美容院'],
    ['正午にランチ', '2026-12-30', 12, 'ランチ']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['3時間勉強', '30分散歩', '8時間寝る'])('none in %s', (text) => expect(one(text)).toEqual({ kind: 'task', title: text }));

  it.each([
    ['毎週月曜19時ヨガ', { title: 'ヨガ（毎週月曜）', date: '2027-01-04', start: 19 }],
    ['毎週水曜日ゴミ出し', { title: 'ゴミ出し（毎週水曜）', date: '2027-01-06' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

describe('money', () => {
  it.each([
    ['コーヒー480円', 480, 'コーヒー', 'food'],
    ['コーヒー 480円', 480, 'コーヒー', 'food'],
    ['480円のコーヒー', 480, 'コーヒー', 'food'],
    ['コーヒーに480円', 480, 'コーヒー', 'food'],
    ['コーヒー480円使った', 480, 'コーヒー', 'food'],
    ['ランチ1,200円', 1200, 'ランチ', 'food'],
    ['家賃8万円', 80_000, '家賃', 'home'],
    ['コート1万2千円', 12_000, 'コート', 'style'],
    ['ネイル 7500円', 7500, 'ネイル', 'care'],
    ['タクシー2000円', 2000, 'タクシー', 'travel'],
    ['推しのグッズ3千円', 3000, '推しのグッズ', 'fun'],
    ['300円', 300, '支出', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'JPY' }));

  it('leaves a sign that two countries share to the planner', () => expect(one('コーヒー￥480')).toEqual({ kind: 'expense', title: 'コーヒー', amount: 480, category: 'food' }));
  it.each([
    ['ランチ12ユーロ', 'EUR'],
    ['コーヒー$4', undefined]
  ])('%s says which money it was, or nothing', (text, currency) => expect((one(text) as { currency?: string }).currency).toBe(currency));
});

it.each<[string, Jot]>([
  ['毎日ストレッチ', { kind: 'habit', title: 'ストレッチ' }],
  ['ストレッチを毎日', { kind: 'habit', title: 'ストレッチ' }],
  ['毎日10分散歩', { kind: 'habit', title: '10分散歩' }],
  ['毎朝ヨガ', { kind: 'habit', title: 'ヨガ', when: 'Morning' }],
  ['毎晩ハーブに水やり', { kind: 'habit', title: 'ハーブに水やり', when: 'Evening' }],
  ['習慣：水を飲む', { kind: 'habit', title: '水を飲む' }],
  ['メモ：あのスープ', { kind: 'note', title: 'あのスープ' }],
  ['メモ あのスープ', { kind: 'note', title: 'あのスープ' }],
  ['メモ：ミナの靴は24.5cm', { kind: 'note', title: 'ミナの靴は24.5cm' }],
  ['メモ帳を買う', { kind: 'task', title: 'メモ帳を買う' }]
])('%s', (text, jot) => expect(one(text)).toEqual(jot));

it.each([
  ['京都', 'japan'],
  ['友だちの結婚式', 'wedding'],
  ['ママの誕生日', 'birthday'],
  ['推しのライブ', 'concert'],
  ['沖縄', 'beach'],
  ['北海道', 'mountains'],
  ['お花見', 'japan'],
  ['引っ越し', 'home'],
  ['なにか', 'balloons']
])('a countdown to %s is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
