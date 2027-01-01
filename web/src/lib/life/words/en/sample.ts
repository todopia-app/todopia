import { texts } from '../texts';

/**
 * Aria's planner: a life somebody could have, seen on the landing, in the demo and behind "See one filled in". A
 * translation may give her other books, dishes and places, as long as each line stays about as long.
 */
export const sample = () => ({
  name: 'Aria',
  tasks: texts('Send the workshop proposal', 'Return the library books', 'Sketch the new homepage'),
  trip: 'Kyoto',

  habits: {
    water: 'Drink water',
    stretch: 'Morning stretch',
    pages: 'Morning pages',
    plants: 'Water the plants',
    move: 'Workout',
    focus: 'Focus block',
    walk: 'Walk outside',
    friend: 'Message a friend',
    cook: 'Cook at home',
    guitar: 'Practise guitar',
    read: 'Read',
    phone: 'No phone in bed'
  },

  events: {
    swim: 'Swim',
    kickOff: 'Weekly kick-off',
    pottery: 'Pottery class',
    workshop: 'Client workshop',
    groceries: 'Groceries',
    coffee: 'Coffee with Theo',
    shoot: 'Portfolio shoot',
    print: 'Pick up framed print',
    dinner: 'Dinner at Mum’s',
    sprint: 'Design sprint',
    budget: 'Budget hour',
    studio: 'Studio day',
    jazz: 'Jazz night',
    fleaMarket: 'Flea market',
    climbing: 'Climbing',
    riverWalk: 'Long river walk',
    review: 'Weekly review',
    birthday: 'Theo’s birthday'
  },

  /** From her journal: a win and a thank-you each day. */
  wins: texts('Shipped the draft', 'Swam 1 km', 'Said no kindly', 'Finished the chapter'),
  thanks: texts('Theo', 'Warm bread', 'Quiet train', 'My sister'),

  expenses: {
    rent: 'Rent share',
    market: 'Market haul',
    electricity: 'Electricity',
    jazz: 'Jazz night',
    bakery: 'Bakery',
    tram: 'Tram card',
    groceries: 'Groceries',
    socks: 'Wool socks',
    pottery: 'Pottery class',
    dumplings: 'Dumplings',
    haircut: 'Haircut',
    coat: 'Vintage coat',
    train: 'Train to Mum’s',
    cheese: 'Cheese for Theo',
    game: 'Board game',
    dinner: 'Dinner out',
    cinema: 'Cinema',
    clothes: 'Clothes'
  },

  accounts: { main: 'Main card', dollars: 'Dollar card', euros: 'Cash, euros', lei: 'Cash, lei', savings: 'Deposit', shares: 'Shares', salary: 'Salary' },

  /** Two she is reading, four that wait, eight she has read. Old books: nobody has to be asked. */
  books: {
    garden: { title: 'The Secret Garden', author: 'Frances Hodgson Burnett' },
    walden: { title: 'Walden', author: 'Henry David Thoreau' },
    middlemarch: { title: 'Middlemarch', author: 'George Eliot' },
    odyssey: { title: 'The Odyssey', author: 'Homer' },
    cranford: { title: 'Cranford', author: 'Elizabeth Gaskell' },
    kokoro: { title: 'Kokoro', author: 'Natsume Sōseki' },
    emma: { title: 'Emma', author: 'Jane Austen' },
    treasure: { title: 'Treasure Island', author: 'R. L. Stevenson' },
    meditations: { title: 'Meditations', author: 'Marcus Aurelius' },
    jane: { title: 'Jane Eyre', author: 'Charlotte Brontë' },
    women: { title: 'Little Women', author: 'Louisa May Alcott' },
    time: { title: 'The Time Machine', author: 'H. G. Wells' },
    frankenstein: { title: 'Frankenstein', author: 'Mary Shelley' },
    room: { title: 'A Room with a View', author: 'E. M. Forster' }
  },

  board: {
    sea: 'A month by the sea',
    peaks: 'Mornings above the clouds',
    town: 'Streets with no plan',
    desk: 'A room for making things',
    words: 'lighter, braver, outside more',
    plant: 'Something green',
    race: 'Slow miles count',
    cabin: 'First snow, no signal',
    scrolling: 'less scrolling'
  }
});

export type SampleTexts = ReturnType<typeof sample>;
