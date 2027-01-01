import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Aria's life as it could be in a Japanese town. Books: titles of up to seven signs stand whole on a spine. */
export const sample = (): SampleTexts => ({
  name: 'アリア',
  tasks: texts('ワークショップの企画書を送る', '図書館に本を返す', '新しいトップページのラフを描く'),
  trip: '京都',

  habits: {
    water: '水を飲む',
    stretch: '朝の体操',
    pages: '朝の書きもの',
    plants: '植物に水やり',
    move: '筋トレ',
    focus: '集中時間',
    walk: '外を歩く',
    friend: '友だちに連絡',
    cook: '自炊',
    guitar: 'ギターの練習',
    read: '読書',
    phone: '布団でスマホなし'
  },

  events: {
    swim: '水泳',
    kickOff: '週はじめの打ち合わせ',
    pottery: '陶芸教室',
    workshop: 'クライアントと会議',
    groceries: 'スーパー',
    coffee: 'ハルとコーヒー',
    shoot: '作品の撮影',
    print: '額装を受け取る',
    dinner: '実家で晩ごはん',
    sprint: 'デザインに集中',
    budget: '家計簿タイム',
    studio: '制作の日',
    jazz: 'ジャズライブ',
    fleaMarket: '蚤の市',
    climbing: 'ボルダリング',
    riverWalk: '川沿いをのんびり散歩',
    review: '週のふりかえり',
    birthday: 'ハルの誕生日'
  },

  wins: texts('下書きを出せた', '1キロ泳いだ', 'やさしく断れた', '1章読み終えた'),
  thanks: texts('ハル', '焼きたてのパン', '静かな電車', '妹'),

  expenses: {
    rent: '家賃の半分',
    market: '市場でまとめ買い',
    electricity: '電気代',
    jazz: 'ジャズライブ',
    bakery: 'パン屋さん',
    tram: 'ICカードにチャージ',
    groceries: 'スーパー',
    socks: 'ウールの靴下',
    pottery: '陶芸教室',
    dumplings: '餃子',
    haircut: '美容院',
    coat: '古着のコート',
    train: '帰省の電車',
    cheese: '手みやげ',
    game: 'ボードゲーム',
    dinner: '外ごはん',
    cinema: '映画',
    clothes: '服'
  },

  accounts: { main: 'メインのカード', dollars: 'ドルのカード', euros: '現金（ユーロ）', lei: '現金（レウ）', savings: '定期預金', shares: '株', salary: '給料' },

  books: {
    garden: { title: '秘密の花園', author: 'バーネット' },
    walden: { title: '森の生活', author: 'ソロー' },
    middlemarch: { title: '細雪', author: '谷崎潤一郎' },
    odyssey: { title: '源氏物語', author: '紫式部' },
    cranford: { title: '草枕', author: '夏目漱石' },
    kokoro: { title: 'こころ', author: '夏目漱石' },
    emma: { title: '高慢と偏見', author: 'オースティン' },
    treasure: { title: '宝島', author: 'スティーヴンソン' },
    meditations: { title: '自省録', author: 'マルクス・アウレリウス' },
    jane: { title: '赤毛のアン', author: 'モンゴメリ' },
    women: { title: '若草物語', author: 'オルコット' },
    time: { title: '銀河鉄道の夜', author: '宮沢賢治' },
    frankenstein: { title: '坊っちゃん', author: '夏目漱石' },
    room: { title: '斜陽', author: '太宰治' }
  },

  board: {
    sea: '海辺で1か月',
    peaks: '雲の上の朝',
    town: '地図のない散歩',
    desk: 'ものづくりの部屋',
    words: '軽やかに、もっと外へ',
    plant: '緑のあるところ',
    race: 'ゆっくりでも、1キロは1キロ',
    cabin: '初雪、圏外',
    scrolling: 'スマホはほどほどに'
  }
});
