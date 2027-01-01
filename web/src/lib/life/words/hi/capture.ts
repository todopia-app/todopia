import type { Grammar } from '../grammar';

const WEEKDAYS = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];

const DOT = '\u093c';
/** One sign for a letter and its dot, as some keyboards write them. */
const WHOLE: Record<string, string> = { क: '\u0958', ख: '\u0959', ग: '\u095a', ज: '\u095b', ड: '\u095c', ढ: '\u095d', फ: '\u095e' };
/** `कॉफ़ी`: people write the dot in two ways and mostly leave it out. */
const typed = (...words: string[]): string[] => [
  ...new Set(words.flatMap((word) => [word, word.replaceAll(DOT, ''), word.replace(/([कखगजडढफ])\u093c/g, (_, letter: string) => WHOLE[letter]!)]))
];
/** `सोमवार`, `सोमवार को`, `3 फ़रवरी तक`. */
const andWhen = (...words: string[]): string[] => words.flatMap((word) => [word, `${word} को`, `${word} तक`, `${word} ko`, `${word} tak`]);

/** `शाम`, `शाम को`, `शाम के`, `shaam ko` */
const andOf = (...words: string[]): string[] => words.flatMap((word) => [word, `${word} को`, `${word} के`, `${word} ko`, `${word} ke`]);
const PARTS = {
  morning: andOf('सुबह', 'सवेरे', 'subah', 'subeh', 'subha'),
  day: andOf('दोपहर', 'शाम', 'dopahar', 'dopehar', 'shaam', 'sham'),
  night: andOf('रात', 'raat')
};
const minutes = (count: number, ...words: string[]): Record<string, number> => Object.fromEntries(words.map((word) => [word, count]));

/** Hindi is typed in its own letters, in latin ones (`kal subah 7 baje gym`) and mixed with English: all three are understood. */
export const grammar: Grammar = {
  note: ['नोट', 'नोट:', 'आइडिया:', 'note', 'note:', 'idea:'],
  habit: ['आदत', 'आदत:', 'habit', 'habit:', 'aadat'],

  everyDay: typed('रोज़', 'रोज़ाना', 'हर दिन', 'हर रोज़', 'roz', 'rozana', 'har din', 'har roz', 'daily', 'every day'),
  everyMorning: typed('रोज़ सुबह', 'हर सुबह', 'roz subah', 'har subah', 'every morning'),
  everyEvening: typed('रोज़ शाम', 'हर शाम', 'रोज़ रात', 'हर रात', 'roz shaam', 'har shaam', 'roz raat', 'har raat', 'every evening', 'every night'),

  spent: ['खर्च', 'खर्च किए', 'खर्चा', 'kharcha', 'spent', 'paid'],
  money: {
    INR: ['रुपये', 'रुपए', 'रुपया', 'रूपये', 'रु', 'रु.', 'rs', 'rs.', 'inr', 'rupees', 'rupaye', 'rupay'],
    EUR: ['यूरो', 'euro', 'euros'],
    GBP: ['पाउंड', 'pound', 'pounds'],
    AED: ['दिरहम', 'dirham', 'dirhams'],
    other: ['डॉलर', 'dollar', 'dollars']
  },
  moneyBefore: { INR: ['rs', 'rs.', 'रु', 'रु.', 'inr'] },
  categories: {
    food: typed(
      'कॉफ़ी',
      'coffee',
      '_चाय_',
      '_chai_',
      '_tea_',
      'नाश्त',
      'लंच',
      'lunch',
      'डिनर',
      'dinner',
      '_खाना_',
      '_khana_',
      'राशन',
      '_ration',
      'grocer',
      'किराना',
      'सब्ज़ी',
      'sabzi',
      '_फल_',
      '_दूध_',
      'पिज़्ज़ा',
      'pizza',
      'मोमो',
      'momo',
      'समोस',
      'बिरयानी',
      'biryani',
      'डोसा',
      'गोलगप्प',
      'पानी पूरी',
      'आइसक्रीम',
      'मिठाई',
      'mithai',
      'स्नैक',
      'snack',
      'बेकरी',
      'केक_',
      'रेस्टोरेंट',
      'restaurant',
      'कैफ़े',
      '_cafe_',
      'ज़ोमैटो',
      'zomato',
      'स्विगी',
      'swiggy',
      'ब्लिंकिट',
      'blinkit',
      'मछली', '_fish_', 'चिकन', 'chicken', 'मटन', 'mutton', '_मीट_', '_meat_', 'अंडे', 'अंडा', '_eggs_', '_anda_', '_ande_', 'पनीर', 'paneer', '_दही_', '_dahi_', 'मक्खन', 'butter', '_घी_', '_ghee_', 'चावल', 'chawal', '_rice_', '_आटा_', '_atta_', '_दाल_', '_daal_', '_dal_', 'चीनी_', '_sugar_', '_तेल_', '_नमक_', 'मसाल', 'masala', '_आलू_', '_aloo_', 'प्याज', '_pyaz_', 'टमाटर', 'tamatar', '_केला_', '_केले_', '_banana', '_सेब_', '_apple_', '_आम_', 'संतर', '_fruit', 'vegetables', '_doodh_', '_milk_', '_ब्रेड_', '_bread_', '_रोटी_', '_roti_', 'पराठ', 'paratha', 'पोहा', '_poha_', 'इडली', '_idli_', '_dosa_', 'वड़ा पाव', '_vada', 'पाव भाजी', 'नूडल', 'noodle', 'मैगी', 'maggi', 'बर्गर', 'burger', 'सैंडविच', 'sandwich', 'केक', '_cake_', 'चॉकलेट', 'chocolate', 'बिस्कुट', 'biscuit', '_चिप्स_', '_chips_', 'नमकीन', '_जूस_', '_juice_', 'लस्सी', 'lassi', 'कोल्ड ड्रिंक', 'cold drink', '_शराब_', '_बीयर_', '_beer_', '_wine_', 'थाली', '_thali_', 'ढाबा', '_dhaba_', 'bigbasket', 'zepto', '_dmart_', 'reliance fresh', 'mcdonald', 'domino', '_kfc_', 'starbucks', '_food_', 'breakfast', '_समोसा'
    ),
    home: typed('किराय', 'किराए', 'kiraya', '_rent_', 'बिजली', 'bijli', 'electric', 'गैस', '_gas_', 'पानी का बिल', 'इंटरनेट', 'internet', 'वाईफ़ाई', 'wifi', 'रिचार्ज', 'recharge', 'फ़र्नीचर', 'furniture', 'मेड_', '_maid', 'पौध', 'किस्त होम लोन', 'home loan', 'सोसाइटी', 'maintenance', '_पानी बिल_', 'water bill', 'सिलेंडर', 'cylinder', '_jio_', '_जियो', 'airtel', 'एयरटेल', 'मोबाइल बिल', 'mobile bill', 'सफ़ाई', 'safai', 'डिटर्जेंट', 'detergent', 'सर्फ_', '_surf_', 'टॉयलेट पेपर', 'toilet paper', '_बल्ब_', '_bulb_', 'बैटरी', 'battery', 'पर्दे', 'चादर', '_तकिय', 'तौलिय', '_बर्तन', '_bartan_', 'कुकर', 'cooker', 'पंखा_', '_fan repair', 'कूलर', 'फ्रिज', 'fridge', 'वॉशिंग मशीन', 'washing machine', '_प्लंबर_', 'plumber', 'इलेक्ट्रीशियन', 'मरम्मत', 'repair ghar', '_ikea_', '_पेंट_', '_dog food_', '_cat food_', 'pet food'),
    travel: typed('ऑटो', '_auto_', '_कैब_', '_cab_', 'ओला', '_ola_', 'उबर', 'uber', 'टैक्सी', 'taxi', 'मेट्रो', 'metro', 'ट्रेन', 'train', '_बस_', '_bus_', 'पेट्रोल', 'petrol', 'डीज़ल', 'पार्किंग', 'parking', 'फ़्लाइट', 'flight', 'रिक्शा', 'rickshaw', 'rapido', 'रैपिडो', 'irctc', 'redbus', '_फ्यूल_', '_fuel_', '_cng_', 'सीएनजी', '_toll_', '_टोल_', 'fastag', 'फास्टैग', 'गाड़ी सर्विस', 'car service', 'bike service', '_टायर', '_tyre', 'कार वॉश', 'car wash', '_चालान_', '_challan_', 'कार बीमा', 'car insurance', 'होटल', 'hotel', '_oyo_', 'airbnb', 'एयरपोर्ट', 'airport', '_वीज़ा_', '_visa_', 'indigo'),
    style: typed('कपड़', 'kapde', 'clothes', 'जूत', 'shoes', 'चप्पल', 'साड़ी', 'saree', 'कुर्त', 'kurta', 'kurti', 'सूट', 'ड्रेस', '_dress', 'जींस', 'jeans', 'जैकेट', 'jacket', 'मोज़', 'झुमक', '_पर्स_', 'मिंत्रा', 'myntra', 'सैंडल', 'sandal', '_chappal', '_joote_', '_jeans', 'शर्ट', 'shirt', '_पैंट', '_pants_', 'दुपट्ट', 'dupatta', '_लहंग', 'lehenga', 'ब्लाउज़', '_blouse_', 'अंडरवियर', 'underwear', '_ब्रा_', '_टोपी_', '_belt_', 'बेल्ट', 'चश्म', 'sunglasses', '_घड़ी_', '_watch_', 'अंगूठी', '_ring_', 'कंगन', 'ज्वेलरी', 'jewel', '_बैग_', '_bag_', 'ड्राई क्लीन', 'dry clean', 'दर्जी', '_darzi_', 'tailor', 'ajio', 'meesho', '_zara_', 'h&m', 'lenskart'),
    care: typed('हेयरकट', 'haircut', 'पार्लर', 'parlour', 'parlor', 'सैलून', 'salon', 'दवा', '_dawai_', 'medicine', 'मेडिकल', 'डॉक्टर', 'doctor', 'डेंटिस्ट', 'dentist', 'फ़ेशियल', 'क्रीम_', 'शैंपू', 'shampoo', 'मसाज', 'massage', 'जिम_', '_gym_', '_योग', '_yoga_', 'नायका', 'nykaa', 'टूथपेस्ट', 'toothpaste', 'टूथब्रश', 'toothbrush', 'गोली_', '_tablet', 'विटामिन', 'vitamin', 'अस्पताल', 'hospital', 'क्लिनिक', 'clinic', 'लैब टेस्ट', 'blood test', 'फ़िज़ियो', 'physio', '_दाढ़ी', '_नाई_', 'barber', 'मेहंदी', 'mehndi', 'वैक्सिंग', 'waxing', 'थ्रेडिंग', 'threading', 'facial', '_स्पा_', '_spa_', 'साबुन', '_soap_', '_डियो_', '_deo_', 'सैनिटरी', 'sanitary', '_रेज़र_', '_razor_', '_इत्र_', 'perfume', 'मेकअप', 'makeup', 'लिपस्टिक', 'lipstick', 'काजल', 'kajal', 'सनस्क्रीन', 'sunscreen', 'apollo', '1mg', 'pharmeasy', '_सिर की मालिश')
  },

  today: ['आज', 'aaj', 'today'],
  tonight: ['आज शाम', 'आज शाम को', 'आज रात', 'आज रात को', 'aaj shaam', 'aaj sham', 'aaj raat', 'tonight'],
  /** `कल` is yesterday, too; nobody plans that. */
  tomorrow: ['कल', 'कल को', 'कल तक', 'kal', 'kal tak', 'tomorrow', 'tmrw'],
  dayAfterTomorrow: ['परसों', 'परसों तक', 'parson', 'parso', 'day after tomorrow'],
  partsOfDay: [...PARTS.morning, ...PARTS.day, ...PARTS.night],

  weekdays: [
    andWhen('रविवार', 'इतवार', 'ravivar', 'itwar', 'sunday'),
    andWhen('सोमवार', 'somvar', 'somwar', 'monday'),
    andWhen('मंगलवार', 'mangalvar', 'mangalwar', 'tuesday'),
    andWhen('बुधवार', 'budhvar', 'budhwar', 'wednesday'),
    andWhen('गुरुवार', 'गुरूवार', 'बृहस्पतिवार', 'guruvar', 'guruwar', 'thursday'),
    andWhen('शुक्रवार', 'shukravar', 'shukrawar', 'friday'),
    andWhen('शनिवार', 'shanivar', 'shaniwar', 'saturday')
  ],
  weekdaysRepeated: [[], [], [], [], [], [], []],
  weekdaysShort: [['sun'], ['सोम', 'mon'], ['मंगल', 'tue'], ['बुध', 'wed'], ['गुरु', 'thu'], ['शुक्र', 'fri'], ['शनि', 'sat']],
  beforeWeekday: ['इस', 'अगले', 'is', 'agle', 'on', 'next', 'this'],
  every: ['हर', 'har', 'every'],

  months: [
    andWhen('जनवरी', 'january', 'jan'),
    andWhen(...typed('फ़रवरी'), 'february', 'feb'),
    andWhen('मार्च', 'march', 'mar'),
    andWhen('अप्रैल', 'april', 'apr'),
    andWhen('मई', 'may'),
    andWhen('जून', 'june', 'jun'),
    andWhen('जुलाई', 'july', 'jul'),
    andWhen('अगस्त', 'august', 'aug'),
    andWhen('सितंबर', 'सितम्बर', 'september', 'sept', 'sep'),
    andWhen('अक्टूबर', 'अक्तूबर', 'october', 'oct'),
    andWhen('नवंबर', 'नवम्बर', 'november', 'nov'),
    andWhen('दिसंबर', 'दिसम्बर', 'december', 'dec')
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['on'],
  ordinals: ['st', 'nd', 'rd', 'th'],
  shortDates: false,
  slashDates: true,
  ofMonth: [],

  at: ['at'],
  /** `7 बजे तक` and `7 बजे से पहले` are planned at seven, as `15 जनवरी तक` is on the fifteenth. */
  oclock: ['बजे', 'बजे से', 'बजे तक', 'बजे से पहले', 'baje', 'bje', 'baje se', 'baje tak', 'baje se pehle'],
  twelveHours: true,
  amBefore: PARTS.morning,
  pmBefore: PARTS.day,
  nightBefore: PARTS.night,
  minutesBefore: { ...minutes(30, ...typed('साढ़े'), 'saadhe', 'sadhe', 'saade', 'sade'), ...minutes(15, 'सवा', 'sava', 'sawa'), ...minutes(-15, 'पौने', 'paune', 'pone') },
  hourWords: [],
  halfTo: [],
  am: ['am'],
  pm: ['pm'],
  noon: ['noon'],
  afterHour: ['with', 'on'],
  evening: ['दोपहर', 'शाम', 'रात', 'dopahar', 'shaam', 'sham', 'raat', 'डिनर', 'dinner', 'मूवी', 'movie', 'पार्टी', 'party', 'कॉन्सर्ट', 'concert'],

  birthday: ['जन्मदिन', 'बर्थडे', 'सालगिरह', 'birthday', 'bday', 'janamdin'],
  /** `कॉफ़ी के लिए ₹200`, `डॉक्टर सोमवार को`; and the `बजे` that stays behind `7:30`. */
  looseEnd: ['को', 'के लिए', 'पर', 'का', 'की', 'के', 'बजे', 'ko', 'ke liye', 'pe', 'baje', 'at', 'on', 'for'],
  beforeAccount: ['मेरे', 'मेरी', 'अपने', 'mere', 'apne', 'from', 'from my', 'by', 'with', 'my', 'the', 'through', 'via'],
  afterAccount: ['से', 'se', 'में', 'mein', 'पर', 'का', 'wala', 'वाला'],
  looseStart: ['को', 'बजे', 'ko', 'baje', 'at', 'on'],
  /** `₹200 की कॉफ़ी` */
  beforeThing: ['की', 'का', 'के', 'ki', 'ka', 'ke', 'on', 'for'],

  pictures: {
    japan: ['जापान', 'क्योटो', 'टोक्यो', 'japan', 'kyoto', 'tokyo'],
    paris: ['पेरिस', 'फ़्रांस', 'फ्रांस', 'paris', 'france'],
    london: ['लंदन', 'इंग्लैंड', 'london', 'england', 'scotland'],
    italy: ['इटली', 'वेनिस', 'italy', 'rome', 'venice'],
    newyork: ['न्यूयॉर्क', 'अमेरिका', 'दुबई', 'सिंगापुर', 'मुंबई', 'new york', 'america', 'usa', 'dubai', 'singapore', 'mumbai'],
    africa: ['सफ़ारी', 'सफारी', 'जंगल', 'रणथंभौर', 'कॉर्बेट', 'अफ़्रीका', 'अफ्रीका', 'केन्या', 'safari', 'ranthambore', 'corbett', 'africa', 'kenya'],
    egypt: ['मिस्र', 'egypt', 'cairo'],
    greece: ['ग्रीस', 'सेंटोरिनी', 'greece', 'santorini'],
    beach: ['गोवा', 'केरल', 'अंडमान', 'पुडुचेरी', 'पुरी', 'मालदीव', 'बाली', 'थाईलैंड', 'समंदर', 'समुद्र', 'बीच पर', 'goa', 'kerala', 'andaman', 'pondicherry', 'maldives', 'bali', 'thailand', 'phuket', 'beach'],
    mountains: ['पहाड़', 'मनाली', 'शिमला', 'लद्दाख', 'कश्मीर', 'हिमाचल', 'उत्तराखंड', 'मसूरी', 'नैनीताल', 'दार्जिलिंग', 'ऋषिकेश', 'केदारनाथ', 'सिक्किम', 'ट्रेक', 'manali', 'shimla', 'ladakh', 'kashmir', 'himachal', 'mussoorie', 'nainital', 'darjeeling', 'rishikesh', 'kedarnath', 'sikkim', 'trek', 'switzerland', 'स्विट्ज़रलैंड'],
    balloons: ['यात्रा', 'घूमने', 'छुट्टियाँ', 'जयपुर', 'राजस्थान', 'उदयपुर', 'तुर्की', 'jaipur', 'rajasthan', 'udaipur', 'turkey'],
    birthday: ['जन्मदिन', 'बर्थडे', 'सालगिरह', 'birthday', 'bday', 'anniversary'],
    wedding: ['शादी', 'सगाई', 'मेहंदी', 'मेहँदी', 'हनीमून', 'shaadi', 'shadi', 'wedding', 'sagai', 'engagement', 'mehendi', 'honeymoon'],
    party: ['दिवाली', 'दीवाली', 'होली', 'नवरात्रि', 'दशहरा', 'राखी', 'लोहड़ी', 'गरबा', 'नया साल', 'नए साल', 'पार्टी', 'त्योहार', 'diwali', 'holi', 'navratri', 'garba', 'rakhi', 'eid', 'new year', 'party'],
    christmas: ['क्रिसमस', 'christmas', 'xmas'],
    concert: ['कॉन्सर्ट', 'संगीत', 'concert', 'show', 'theatre'],
    baby: ['बेबी', 'गोद भराई', 'नन्हा', 'मुंडन', 'baby', 'shower'],
    home: ['गृह प्रवेश', 'गृहप्रवेश', 'नया घर', 'नए घर', 'शिफ़्टिंग', 'शिफ्टिंग', 'housewarming', 'new home', 'shifting'],
    study: ['परीक्षा', 'एग्ज़ाम', 'एग्जाम', 'रिज़ल्ट', 'रिजल्ट', 'कॉलेज', 'डिग्री', 'बोर्ड', 'exam', 'result', 'college', 'graduation', 'convocation'],
    race: ['मैच', 'मैराथन', 'आईपीएल', 'दौड़', 'टूर्नामेंट', 'match', 'marathon', 'ipl', 'tournament']
  },

  nameless: { plan: 'कुछ अच्छा', expense: 'खर्च', habit: 'नई आदत' },
  weekly: (name, weekday) => `${name}, हर ${WEEKDAYS[weekday]}`
};
