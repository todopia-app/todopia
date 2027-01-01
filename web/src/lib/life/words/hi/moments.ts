import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'hi'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'पूरी घाटी', how: 'एक दिन में सारी आदतें, कम से कम तीन' },
      daydreamer: { name: 'सपनों की दीवार', how: 'बोर्ड पर पाँच सपने लगाओ' },
      'eyes-open': { name: 'खुली आँखें', how: 'दस खर्च लिखो' },
      'quiet-wallet': { name: 'शांत बटुआ', how: 'लगातार तीन दिन बिना खर्च' },
      'first-pot': { name: 'पहला गमला', how: 'अपनी पहली आदत पूरी करो' },
      uphill: { name: 'चढ़ाई', how: 'किसी लक्ष्य के आधे रास्ते तक पहुँचो' },
      'off-the-list': { name: 'निपट गया', how: 'दस काम पूरे करो' },
      'soft-heart': { name: 'नरम दिल', how: 'सात दिन डायरी में किसी को शुक्रिया कहो' },
      'long-letters': { name: 'लंबी चिट्ठी', how: 'एक दिन में 150 शब्द लिखो' },
      'inky-fingers': { name: 'स्याही भरी उँगलियाँ', how: 'पाँच दिन डायरी लिखो' },
      'slow-breath': { name: 'गहरी साँस', how: 'एक मिनट गहरी साँस लो, दस बार' },
      'last-page': { name: 'आखिरी पन्ना', how: 'एक किताब पूरी करो' },
      bookish: { name: 'किताबी कीड़ा', how: 'आठ किताबें पूरी करो' },
      'morning-person': { name: 'भोर की चिड़िया', how: 'सुबह की आदत, नौ बजे से पहले' },
      'eight-glasses': { name: 'आठ गिलास', how: 'एक दिन में आठ गिलास पानी पियो' },
      'three-weeks': { name: 'तीन हफ़्ते', how: 'लगातार 21 दिन' },
      'a-hundred': { name: 'पूरे सौ', how: 'लगातार 100 दिन' },
      'full-shelf': { name: 'चौबीस किताबें', how: '24 किताबें पूरी करो' },
      harvest: { name: 'मंज़िल', how: 'एक लक्ष्य पूरा करो' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'पन्ना', other: 'पन्ने' }),
      glasses: () => 'गिलास',
      steps: () => 'कदम',
      hours: (count) => f.count(count, { one: 'घंटा', other: 'घंटे' }),
      times: () => 'बार',
      songs: (count) => f.count(count, { one: 'गाना', other: 'गाने' })
    },

    progress: {
      done: 'हो गया',
      open: 'अभी कली है',
      minutes: (minutes) => `${minutes}\u00a0मि`,
      hours: (hours, minutes) => `${hours}\u00a0घं${minutes ? ` ${minutes}\u00a0मि` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'वापस लाओ',
      removed: 'हटा दिया',
      keepsake: { title: (name) => `नई निशानी: ${name}`, text: 'तुम्हारी शेल्फ़ पर रखी है।' },
      keepsakes: { title: (count) => f.count(count, { one: '# नई निशानी', other: '# नई निशानियाँ' }), text: 'तुम्हारी शेल्फ़ पर रखी हैं।' },
      mood: { title: 'लिख लिया, शुक्रिया' },
      harvest: 'लक्ष्य पूरा हुआ',
      book: { title: 'एक और किताब पूरी', text: (title) => `“${title}”, पहले पन्ने से आखिरी तक।` },
      breath: { title: 'सुकून का एक मिनट' },
      checkIn: { title: 'हफ़्ता पूरा हुआ', text: 'नए हफ़्ते में मिलते हैं।' },
      jotted: (count) => f.count(count, { one: 'अपनी जगह पहुँच गया', other: '# चीज़ें अपनी जगह पहुँच गईं' }),
      photoStays: { title: 'यह फ़ोटो इसी डिवाइस पर रहेगी', text: 'ऑनलाइन फ़ोटो की जगह भर गई है।' },
      tooLong: { title: 'सिंक के लिए बहुत लंबा', text: 'यह इसी डिवाइस पर रहेगा।' }
    }
  };
};
