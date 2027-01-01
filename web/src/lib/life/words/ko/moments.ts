import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'ko'>): MomentTexts => ({

  keepsakes: {
    'full-valley': { name: '꽃밭 만개', how: '습관 세 개 이상, 하루에 모두' },
    daydreamer: { name: '몽상가', how: '꿈 보드에 다섯 개 붙이기' },
    'eyes-open': { name: '알뜰한 눈', how: '지출 열 번 적기' },
    'quiet-wallet': { name: '지갑도 쉬는 날', how: '무지출 데이 사흘 연속' },
    'first-pot': { name: '첫 화분', how: '첫 습관 해내기' },
    uphill: { name: '오르막길', how: '목표 절반까지 가기' },
    'off-the-list': { name: '후련함', how: '할 일 열 개 끝내기' },
    'soft-heart': { name: '말랑한 마음', how: '일기에 고마움 7일 적기' },
    'long-letters': { name: '긴 편지', how: '하루에 150단어 쓰기' },
    'inky-fingers': { name: '손끝의 잉크', how: '일기 5일 쓰기' },
    'slow-breath': { name: '느린 숨', how: '1분 숨 고르기 열 번' },
    'last-page': { name: '마지막 장', how: '책 한 권 다 읽기' },
    bookish: { name: '책벌레', how: '책 여덟 권 다 읽기' },
    'morning-person': { name: '아침형 인간', how: '아침 습관을 9시 전에' },
    'eight-glasses': { name: '물 여덟 잔', how: '하루에 물 여덟 잔' },
    'three-weeks': { name: '삼 주 개근', how: '21일 연속' },
    'a-hundred': { name: '백일', how: '100일 연속' },
    'full-shelf': { name: '꽉 찬 책장', how: '책 24권 다 읽기' },
    harvest: { name: '도착', how: '목표 하나 이루기' }
    },

  units: {
    pages: () => '쪽',
    glasses: () => '잔',
    steps: () => '보',
    hours: () => '시간',
    times: () => '번',
    songs: () => '곡'
  },

  progress: {
    done: '해냈어요',
    open: '아직 꽃봉오리',
    minutes: (minutes) => `${minutes}분`,
    hours: (hours, minutes) => `${hours}시간${minutes ? ` ${minutes}분` : ''}`,
    share: (done, all) => `${done} / ${all}`
  },

  toasts: {
    undo: '되돌리기',
    removed: '지웠어요',
    keepsake: { title: (name) => `새 보물: ${name}`, text: '선반에 올려 뒀어요.' },
    keepsakes: { title: (count) => `새 보물 ${f.number(count)}개`, text: '선반에 올려 뒀어요.' },
    mood: { title: '적어 뒀어요, 고마워요' },
    harvest: '목표 달성',
    book: { title: '한 권 더 읽었어요', text: (title) => `「${title}」 완독.` },
    breath: { title: '고요했던 1분' },
    checkIn: { title: '이번 주도 잘 마무리했어요', text: '다음 주에 만나요.' },
    jotted: (count) => (count === 1 ? '제자리에 넣었어요' : `${f.number(count)}개 모두 제자리에 넣었어요`),
    photoStays: { title: '이 사진은 이 기기에만 남아요', text: '사진을 더 저장할 공간이 없어요.' },
    tooLong: { title: '너무 길어서 동기화할 수 없어요', text: '이 기기에는 그대로 있어요.' }
  }
});
