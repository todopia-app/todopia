import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Aria's life as it could be in a Korean town. Books: titles of up to seven signs stand whole on a spine. */
export const sample = (): SampleTexts => ({
  name: '아리아',
  tasks: texts('워크숍 제안서 보내기', '도서관 책 반납하기', '새 홈페이지 스케치'),
  trip: '교토',

  habits: {
    water: '물 마시기',
    stretch: '아침 스트레칭',
    pages: '아침 글쓰기',
    plants: '화분에 물 주기',
    move: '운동',
    focus: '집중 시간',
    walk: '밖에서 걷기',
    friend: '친구에게 연락',
    cook: '집밥 해 먹기',
    guitar: '기타 연습',
    read: '책 읽기',
    phone: '침대에서 폰 안 보기'
  },

  events: {
    swim: '수영',
    kickOff: '주간 회의',
    pottery: '도자기 수업',
    workshop: '클라이언트 워크숍',
    groceries: '장보기',
    coffee: '지우랑 커피',
    shoot: '포트폴리오 촬영',
    print: '맡긴 액자 찾기',
    dinner: '엄마네서 저녁',
    sprint: '디자인 집중 작업',
    budget: '가계부 쓰기',
    studio: '작업실 가는 날',
    jazz: '재즈 공연',
    fleaMarket: '플리마켓',
    climbing: '클라이밍',
    riverWalk: '한강 산책',
    review: '한 주 돌아보기',
    birthday: '지우 생일'
  },

  wins: texts('초안을 보냈다', '1킬로미터 수영', '다정하게 거절했다', '한 챕터 다 읽었다'),
  thanks: texts('지우', '갓 구운 빵', '조용한 지하철', '동생'),

  expenses: {
    rent: '월세 절반',
    market: '시장에서 장보기',
    electricity: '전기 요금',
    jazz: '재즈 공연',
    bakery: '빵집',
    tram: '교통카드 충전',
    groceries: '마트',
    socks: '울 양말',
    pottery: '도자기 수업',
    dumplings: '만두',
    haircut: '미용실',
    coat: '빈티지 코트',
    train: '본가 기차표',
    cheese: '생일 케이크',
    game: '보드게임',
    dinner: '저녁 외식',
    cinema: '영화',
    clothes: '옷'
  },

  accounts: { main: '주 카드', dollars: '달러 카드', euros: '현금, 유로', lei: '현금, 레우', savings: '예금', shares: '주식', salary: '월급' },

  books: {
    garden: { title: '비밀의 화원', author: '버넷' },
    walden: { title: '월든', author: '소로' },
    middlemarch: { title: '제인 에어', author: '샬럿 브론테' },
    odyssey: { title: '오디세이아', author: '호메로스' },
    cranford: { title: '데미안', author: '헤르만 헤세' },
    kokoro: { title: '마음', author: '나쓰메 소세키' },
    emma: { title: '오만과 편견', author: '제인 오스틴' },
    treasure: { title: '보물섬', author: '스티븐슨' },
    meditations: { title: '명상록', author: '마르쿠스 아우렐리우스' },
    jane: { title: '빨간 머리 앤', author: '몽고메리' },
    women: { title: '작은 아씨들', author: '올컷' },
    time: { title: '날개', author: '이상' },
    frankenstein: { title: '동백꽃', author: '김유정' },
    room: { title: '타임머신', author: '웰스' }
  },

  board: {
    sea: '바닷가에서 한 달',
    peaks: '구름 위의 아침',
    town: '발길 닿는 골목',
    desk: '나만의 작업실',
    words: '가볍게, 용감하게, 더 자주 밖으로',
    plant: '초록이 있는 곳',
    race: '느려도 1킬로는 1킬로',
    cabin: '첫눈, 신호 없음',
    scrolling: '폰은 조금만'
  }
});
