import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Theo is कबीर here: a friend she could have in Pune or Delhi, who hums old songs. */
export const sample = (): SampleTexts => ({
  name: 'आरिया',
  tasks: texts('वर्कशॉप का प्रपोज़ल भेजना', 'लाइब्रेरी की किताबें लौटाना', 'नए होमपेज का स्केच बनाना'),
  trip: 'क्योटो',

  habits: {
    water: 'पानी पीना',
    stretch: 'सुबह की स्ट्रेचिंग',
    pages: 'सुबह के पन्ने',
    plants: 'पौधों को पानी',
    move: 'वर्कआउट',
    focus: 'फ़ोकस टाइम',
    walk: 'बाहर टहलना',
    friend: 'दोस्त को मैसेज',
    cook: 'घर पर खाना बनाना',
    guitar: 'गिटार का रियाज़',
    read: 'पढ़ना',
    phone: 'बिना फ़ोन के सोना'
  },

  events: {
    swim: 'स्विमिंग',
    kickOff: 'हफ़्ते की मीटिंग',
    pottery: 'पॉटरी क्लास',
    workshop: 'क्लाइंट वर्कशॉप',
    groceries: 'राशन',
    coffee: 'कबीर के साथ कॉफ़ी',
    shoot: 'फ़ोटोशूट',
    print: 'फ़्रेम लाना है',
    dinner: 'मम्मी के यहाँ डिनर',
    sprint: 'डिज़ाइन स्प्रिंट',
    budget: 'पैसों का हिसाब',
    studio: 'स्टूडियो का दिन',
    jazz: 'गज़ल की शाम',
    fleaMarket: 'चोर बाज़ार',
    climbing: 'क्लाइंबिंग',
    riverWalk: 'नदी किनारे लंबी सैर',
    review: 'हफ़्ते का हिसाब',
    birthday: 'कबीर का जन्मदिन'
  },

  wins: texts('ड्राफ़्ट भेज दिया', '1 किमी तैराकी', 'प्यार से ना कहा', 'चैप्टर पूरा'),
  thanks: texts('कबीर', 'गरम रोटी', 'खाली मेट्रो', 'मेरी बहन'),

  expenses: {
    rent: 'किराए में मेरा हिस्सा',
    market: 'सब्ज़ी मंडी',
    electricity: 'बिजली का बिल',
    jazz: 'गज़ल की शाम',
    bakery: 'बेकरी',
    tram: 'मेट्रो कार्ड',
    groceries: 'राशन',
    socks: 'ऊनी मोज़े',
    pottery: 'पॉटरी क्लास',
    dumplings: 'मोमो',
    haircut: 'हेयरकट',
    coat: 'विंटेज जैकेट',
    train: 'मम्मी के घर की ट्रेन',
    cheese: 'कबीर के लिए मिठाई',
    game: 'बोर्ड गेम',
    dinner: 'बाहर डिनर',
    cinema: 'मूवी',
    clothes: 'कपड़े'
  },

  accounts: { main: 'मुख्य कार्ड', dollars: 'डॉलर कार्ड', euros: 'नकद, यूरो', lei: 'नकद, लेउ', savings: 'जमा', shares: 'शेयर', salary: 'तनख़्वाह' },

  books: {
    garden: { title: 'गोदान', author: 'प्रेमचंद' },
    walden: { title: 'वॉल्डन', author: 'हेनरी डेविड थोरो' },
    middlemarch: { title: 'झूठा सच', author: 'यशपाल' },
    odyssey: { title: 'ओडिसी', author: 'होमर' },
    cranford: { title: 'निर्मला', author: 'प्रेमचंद' },
    kokoro: { title: 'कोकोरो', author: 'नात्सुमे सोसेकी' },
    emma: { title: 'एमा', author: 'जेन ऑस्टिन' },
    treasure: { title: 'चंद्रकांता', author: 'देवकीनंदन खत्री' },
    meditations: { title: 'कंकाल', author: 'जयशंकर प्रसाद' },
    jane: { title: 'जेन आयर', author: 'शार्लेट ब्रॉन्टे' },
    women: { title: 'ड्रैकुला', author: 'ब्रैम स्टोकर' },
    time: { title: 'गीतांजलि', author: 'रवींद्रनाथ टैगोर' },
    frankenstein: { title: 'गबन', author: 'प्रेमचंद' },
    room: { title: 'देवदास', author: 'शरतचंद्र चट्टोपाध्याय' }
  },

  board: {
    sea: 'महीना भर समंदर',
    peaks: 'बादलों के ऊपर',
    town: 'बिना नक्शे की गलियाँ',
    desk: 'कुछ बनाने का कमरा',
    words: 'हल्का मन, खुला आसमान',
    plant: 'कुछ हरा-भरा',
    race: 'धीमे कदम भी कदम हैं',
    cabin: 'पहली बर्फ़, नो नेटवर्क',
    scrolling: 'कम स्क्रॉलिंग'
  }
});
