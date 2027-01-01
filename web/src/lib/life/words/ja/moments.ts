import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'ja'>): MomentTexts => ({

  keepsakes: {
    'full-valley': { name: '満開の花畑', how: '習慣3つ以上を、1日で全部できる' },
    daydreamer: { name: '夢見る人', how: '夢ボードに5つ貼る' },
    'eyes-open': { name: 'お財布と仲よし', how: '支出を10件つける' },
    'quiet-wallet': { name: '静かなお財布', how: 'お財布の休日を3日連続' },
    'first-pot': { name: 'はじめての鉢', how: '習慣をはじめて達成' },
    uphill: { name: '坂の途中', how: '目標の半分まで来る' },
    'off-the-list': { name: 'すっきり', how: 'やることを10件終える' },
    'soft-heart': { name: 'ありがとう上手', how: '日記に「ありがとう」を7日書く' },
    'long-letters': { name: '長い手紙', how: '1日に300字書く' },
    'inky-fingers': { name: '指先のインク', how: '日記を5日書く' },
    'slow-breath': { name: 'ゆっくり呼吸', how: '1分の深呼吸を10回' },
    'last-page': { name: '最後のページ', how: '本を1冊読み終える' },
    bookish: { name: '本の虫', how: '本を8冊読み終える' },
    'morning-person': { name: '早起きさん', how: '朝の習慣を9時までに' },
    'eight-glasses': { name: '8杯の水', how: '1日に水を8杯飲む' },
    'three-weeks': { name: '3週間', how: '21日連続' },
    'a-hundred': { name: '百日草', how: '100日連続' },
    'full-shelf': { name: 'いっぱいの本棚', how: '本を24冊読み終える' },
    harvest: { name: '到着', how: '目標をひとつ叶える' }
    },

  units: {
    pages: () => 'ページ',
    glasses: () => '杯',
    steps: () => '歩',
    hours: () => '時間',
    times: () => '回',
    songs: () => '曲'
  },

  progress: {
    done: 'できました',
    open: 'まだつぼみ',
    minutes: (minutes) => `${minutes}分`,
    hours: (hours, minutes) => `${hours}時間${minutes ? `${minutes}分` : ''}`,
    share: (done, all) => `${done} / ${all}`
  },

  toasts: {
    undo: '元に戻す',
    removed: '削除しました',
    keepsake: { title: (name) => `たからもの：${name}`, text: '棚に飾りました。' },
    keepsakes: { title: (count) => `たからものが${f.number(count)}個増えました`, text: '棚に飾りました。' },
    mood: { title: '書きとめました' },
    harvest: '目標達成',
    book: { title: '読了、もう1冊', text: (title) => `『${title}』を読み終えました。` },
    breath: { title: '静かな1分でした' },
    checkIn: { title: '1週間をしまいました', text: 'また来週。' },
    jotted: (count) => (count === 1 ? '書きとめました' : `${f.number(count)}つ、それぞれの場所へ`),
    photoStays: { title: 'この写真は、この端末だけに残ります', text: '写真の保存場所がいっぱいです。' },
    tooLong: { title: '長すぎて同期できません', text: 'この端末には残っています。' }
  }
});
