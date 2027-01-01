import type { SampleTexts } from '../en/sample';
import { texts } from '../texts';

/** Aria is declined: Arios, Ariai. Teo is not. */
export const sample = (): SampleTexts => ({
  name: 'Aria',
  tasks: texts('Išsiųsti dirbtuvių pasiūlymą', 'Grąžinti knygas bibliotekai', 'Nupiešti naujo puslapio eskizą'),
  trip: 'Kiotas',

  habits: {
    water: 'Gerti vandenį',
    stretch: 'Rytinė mankšta',
    pages: 'Rytiniai puslapiai',
    plants: 'Palaistyti gėles',
    move: 'Treniruotė',
    focus: 'Darbas tyloje',
    walk: 'Išeiti į lauką',
    friend: 'Parašyti draugams',
    cook: 'Gaminti namie',
    guitar: 'Groti gitara',
    read: 'Skaityti',
    phone: 'Į lovą be telefono'
  },

  events: {
    swim: 'Baseinas',
    kickOff: 'Savaitės pradžia',
    pottery: 'Keramika',
    workshop: 'Dirbtuvės su klientu',
    groceries: 'Maisto pirkiniai',
    coffee: 'Kava su Teo',
    shoot: 'Fotosesija',
    print: 'Atsiimti plakatą',
    dinner: 'Pas mamą',
    sprint: 'Dizaino darbai',
    budget: 'Valanda biudžetui',
    studio: 'Diena studijoje',
    jazz: 'Džiazo vakaras',
    fleaMarket: 'Blusturgis',
    climbing: 'Laipiojimas',
    riverWalk: 'Kelias paupiu',
    review: 'Savaitės apžvalga',
    birthday: 'Teo gimtadienis'
  },

  wins: texts('Juodraštis išsiųstas', '1 km baseine', 'Vienas mandagus „ne“', 'Perskaitytas skyrius'),
  thanks: texts('Teo', 'Šilta duona', 'Vieta prie lango', 'Mano sesė'),

  expenses: {
    rent: 'Mano nuomos dalis',
    market: 'Turgus',
    electricity: 'Elektra',
    jazz: 'Džiazo vakaras',
    bakery: 'Kepyklėlė',
    tram: 'Mėnesinis bilietas',
    groceries: 'Maisto pirkiniai',
    socks: 'Vilnonės kojinės',
    pottery: 'Keramika',
    dumplings: 'Koldūnai',
    haircut: 'Kirpykla',
    coat: 'Vintažinis paltas',
    train: 'Traukinys',
    cheese: 'Sūris Teo',
    game: 'Stalo žaidimas',
    dinner: 'Vakarienė mieste',
    cinema: 'Kinas',
    clothes: 'Drabužiai'
  },

  accounts: { main: 'Pagrindinė kortelė', dollars: 'Dolerių kortelė', euros: 'Grynieji, eurai', lei: 'Grynieji, lėjos', savings: 'Indėlis', shares: 'Akcijos', salary: 'Atlyginimas' },

  books: {
    garden: { title: 'Hobitas', author: 'J. R. R. Tolkien' },
    walden: { title: 'Voldenas', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Altorių šešėly', author: 'Vincas Mykolaitis-Putinas' },
    odyssey: { title: 'Odisėja', author: 'Homeras' },
    cranford: { title: 'Balta drobulė', author: 'Antanas Škėma' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Ema', author: 'Jane Austen' },
    treasure: { title: 'Lobių sala', author: 'R. L. Stevenson' },
    meditations: { title: 'Sau pačiam', author: 'Markas Aurelijus' },
    jane: { title: 'Džeinė Eir', author: 'Charlotte Brontë' },
    women: { title: 'Dievų miškas', author: 'Balys Sruoga' },
    time: { title: 'Marti', author: 'Žemaitė' },
    frankenstein: { title: 'Frankenšteinas', author: 'Mary Shelley' },
    room: { title: 'Kuprelis', author: 'Ignas Šeinius' }
  },

  board: {
    sea: 'Mėnuo prie jūros',
    peaks: 'Virš debesų',
    town: 'Be plano',
    desk: 'Kambarys kūrybai',
    words: 'lengviau, drąsiau',
    plant: 'Kas nors žalio',
    race: 'Lėti kilometrai irgi kilometrai',
    cabin: 'Pirmas sniegas, jokio ryšio',
    scrolling: 'mažiau telefono'
  }
});
