import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

export const sample = (): SampleTexts => ({
  name: 'Άρια',
  tasks: texts('Στέλνω την προσφορά', 'Πάω πίσω τα βιβλία', 'Σχεδιάζω τη νέα σελίδα'),
  trip: 'Κιότο',

  habits: {
    water: 'Πίνω νερό',
    stretch: 'Πρωινές διατάσεις',
    pages: 'Πρωινές σελίδες',
    plants: 'Ποτίζω τα φυτά',
    move: 'Άσκηση',
    focus: 'Δουλειά με ησυχία',
    walk: 'Βγαίνω βόλτα',
    friend: 'Μήνυμα σε φίλους',
    cook: 'Σπιτικό φαγητό',
    guitar: 'Παίζω κιθάρα',
    read: 'Διαβάζω',
    phone: 'Κινητό μακριά'
  },

  events: {
    swim: 'Κολύμπι',
    kickOff: 'Σύσκεψη της Δευτέρας',
    pottery: 'Μάθημα κεραμικής',
    workshop: 'Workshop με πελάτη',
    groceries: 'Σούπερ μάρκετ',
    coffee: 'Καφεδάκι',
    shoot: 'Φωτογράφιση',
    print: 'Παίρνω το κάδρο',
    dinner: 'Στης μαμάς',
    sprint: 'Σχεδιασμός',
    budget: 'Ώρα για λογαριασμούς',
    studio: 'Μέρα στο εργαστήρι',
    jazz: 'Βραδιά τζαζ',
    fleaMarket: 'Παζάρι',
    climbing: 'Αναρρίχηση',
    riverWalk: 'Βόλτα στο ποτάμι',
    review: 'Απολογισμός',
    birthday: 'Γενέθλια του Θοδωρή'
  },

  wins: texts('Παρέδωσα το προσχέδιο', 'Κολύμπησα 1 χλμ.', 'Είπα όχι, ευγενικά', 'Τελείωσα το κεφάλαιο'),
  thanks: texts('Ο Θοδωρής', 'Ζεστό ψωμί', 'Ένα ήσυχο τρένο', 'Η αδερφή μου'),

  expenses: {
    rent: 'Το μερίδιό μου στο ενοίκιο',
    market: 'Λαϊκή',
    electricity: 'Ρεύμα',
    jazz: 'Βραδιά τζαζ',
    bakery: 'Φούρνος',
    tram: 'Κάρτα για το τραμ',
    groceries: 'Σούπερ μάρκετ',
    socks: 'Κάλτσες',
    pottery: 'Μάθημα κεραμικής',
    dumplings: 'Πιτάκια',
    haircut: 'Κούρεμα',
    coat: 'Vintage παλτό',
    train: 'Τρένο',
    cheese: 'Καλό τυρί',
    game: 'Επιτραπέζιο',
    dinner: 'Ταβέρνα',
    cinema: 'Σινεμά',
    clothes: 'Ρούχα'
  },

  accounts: { main: 'Κύρια κάρτα', dollars: 'Κάρτα δολαρίων', euros: 'Μετρητά, ευρώ', lei: 'Μετρητά, λέι', savings: 'Κατάθεση', shares: 'Μετοχές', salary: 'Μισθός' },

  books: {
    garden: { title: 'Ο μυστικός κήπος', author: 'Φράνσις Χόντγκσον Μπάρνετ' },
    walden: { title: 'Ουόλντεν', author: 'Χένρι Ντέιβιντ Θόρω' },
    middlemarch: { title: 'Άννα Καρένινα', author: 'Λέων Τολστόι' },
    odyssey: { title: 'Οδύσσεια', author: 'Όμηρος' },
    cranford: { title: 'Ο ζητιάνος', author: 'Ανδρέας Καρκαβίτσας' },
    kokoro: { title: 'Κοκόρο', author: 'Νατσούμε Σόσεκι' },
    emma: { title: 'Έμμα', author: 'Τζέιν Όστεν' },
    treasure: { title: 'Δράκουλας', author: 'Μπραμ Στόκερ' },
    meditations: { title: 'Τα εις εαυτόν', author: 'Μάρκος Αυρήλιος' },
    jane: { title: 'Τζέιν Έιρ', author: 'Σαρλότ Μπροντέ' },
    women: { title: 'Μικρές κυρίες', author: 'Λουίζα Μέι Άλκοτ' },
    time: { title: 'Η φόνισσα', author: 'Αλέξανδρος Παπαδιαμάντης' },
    frankenstein: { title: 'Φρανκενστάιν', author: 'Μαίρη Σέλεϊ' },
    room: { title: 'Χάιντι', author: 'Γιοχάνα Σπίρι' }
  },

  board: {
    sea: 'Δίπλα στο κύμα',
    peaks: 'Ψηλά στα βουνά',
    town: 'Χωρίς χάρτη',
    desk: 'Ένα δωμάτιο για μαστορέματα',
    words: 'πιο πολύ έξω',
    plant: 'Κάτι πράσινο',
    race: 'Και σιγά σιγά φτάνεις',
    cabin: 'Πρώτο χιόνι, χωρίς σήμα',
    scrolling: 'λιγότερο σκρολ'
  }
});
