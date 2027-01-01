import type { Grammar } from '../grammar';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const grammar: Grammar = {
  note: ['note', 'note:', 'idea:'],
  habit: ['habit', 'habit:'],

  everyDay: ['every day', 'everyday', 'each day', 'daily'],
  everyMorning: ['every morning'],
  everyEvening: ['every evening', 'every night'],

  spent: ['spent', 'paid'],
  money: { EUR: ['euro', 'euros'], GBP: ['pounds'], other: ['dollar', 'dollars', 'bucks'] },
  moneyBefore: { INR: ['rs', 'rs.'] },
  categories: {
    food: ['coffee', 'latte', 'flat white', 'tea_', 'lunch', 'dinner', 'breakfast', 'food', 'grocer', 'brunch', 'baker', 'bread', 'bun_', 'snack', 'takeaway', 'pizza', 'market', 'fish', 'meat', 'chicken', 'beef', 'pork', 'sausage', '_ham_', 'bacon', 'cheese', 'milk', 'yogurt', 'yoghurt', 'butter', 'egg', '_rice_', 'pasta', 'flour', 'sugar', 'sauce', 'potato', 'carrot', 'onion', 'tomato', 'cucumber', 'salad', 'banana', 'apple', 'orange', 'lemon', 'berries', 'fruit', '_veg_', 'nuts', 'chocolate', 'candy', 'cookie', 'biscuit', 'cake', 'dessert', 'ice cream', 'juice', 'soda', 'beer', 'wine', 'cocktail', 'burger', 'kebab', 'taco', 'burrito', 'sushi', 'ramen', 'curry', 'soup', 'sandwich', 'salmon', 'tuna', 'shrimp', 'supermarket', 'lidl', 'aldi', 'tesco', 'walmart', 'costco', 'starbucks', 'mcdonald', 'restaurant', 'cafe', 'café', 'croissant', 'pastry', 'donut', 'crisps', 'chips', 'smoothie', 'matcha', 'cappuccino', 'espresso', 'doordash', 'deliveroo', 'uber eats', 'steak', 'cereal', 'noodle', 'avocado', 'mushroom', 'grapes', 'strawberr', '_water_', 'greggs', 'pret a', 'kfc', 'burger king', 'whole foods', 'trader joe', 'instacart', 'sainsbury', 'waitrose', 'supper', '_deli_'],
    home: ['_rent_', 'electric', 'water bill', 'gas bill', 'internet', 'wifi', 'phone bill', 'furniture', 'plant', 'mortgage', 'heating', 'utilities', 'cleaning', 'cleaner', 'detergent', 'toilet paper', 'light bulb', 'batteries', 'ikea', 'curtain', 'bedding', 'pillow', 'towel', 'kettle', 'vacuum', 'fridge', 'washing machine', 'tools', '_paint_', 'plumber', 'sim card', 'pet food', 'cat food', 'dog food', '_vet_', 'laundry', 'water heater', 'home depot', 'b&q', 'lowe’s'],
    travel: ['tram', 'bus_', 'taxi', 'cab_', 'uber', 'train', 'metro', 'fuel', 'petrol', 'parking', 'flight', 'lyft', 'bolt_', 'scooter', 'bike', 'subway', 'airport', 'hotel', 'airbnb', 'hostel', '_visa_', 'diesel', 'gas station', 'car wash', 'tyre', '_tire_', 'toll', 'car repair', 'car insurance', 'parking fine', 'ferry', 'car service', 'oil change', 'flixbus', 'blablacar', 'booking.com', 'ryanair', 'easyjet', 'amtrak', '_gas_', 'congestion charge'],
    style: ['shoes', 'clothes', 'coat', '_dress', 'shirt', 'jeans', 'socks', 'jacket', 'trousers', 'pants', 'shorts', 'hoodie', 'sweater', 'jumper', 'blouse', '_suit_', 'underwear', '_bra_', 'tights', '_hat_', 'scarf', 'gloves', 'belt', 'sunglasses', '_watch_', 'jewel', 'earring', '_ring_', 'bracelet', 'zara', 'h&m', 'uniqlo', 'sneakers', 'boots', 'sandals', 'backpack', 'handbag', 'dry cleaning', 'legging', 'trainers', 'swimsuit', 'bikini', 'necklace', 'wallet', 'slippers', 'primark', 'asos', 'vinted', 'nike', 'adidas'],
    care: ['haircut', 'pharmacy', 'doctor', 'dentist', 'skincare', 'massage', 'gym', 'medicine', 'pills', 'vitamin', 'clinic', 'hospital', 'therapist', 'therapy', 'optician', 'contact lenses', 'barber', 'manicure', 'pedicure', 'nails', 'waxing', '_spa_', 'sauna', 'swimming pool', 'personal trainer', 'pilates', 'yoga', 'shampoo', 'soap', 'deodorant', 'razor', 'perfume', 'makeup', 'lipstick', 'mascara', 'sunscreen', 'dental', 'training', 'toothpaste', 'toothbrush', 'physio', 'checkup', 'tampon', '_pads_', 'boots pharmacy', 'cvs', 'walgreens', 'sephora']
  },

  today: ['today'],
  tonight: ['tonight'],
  tomorrow: ['tomorrow', 'tmrw', 'tmr'],
  dayAfterTomorrow: ['the day after tomorrow', 'day after tomorrow'],
  partsOfDay: ['morning', 'afternoon', 'evening', 'night'],

  weekdays: [['sunday'], ['monday'], ['tuesday'], ['wednesday'], ['thursday'], ['friday'], ['saturday']],
  weekdaysRepeated: [['sundays'], ['mondays'], ['tuesdays'], ['wednesdays'], ['thursdays'], ['fridays'], ['saturdays']],
  weekdaysShort: [['sun'], ['mon'], ['tue', 'tues'], ['wed'], ['thu', 'thur', 'thurs'], ['fri'], ['sat']],
  beforeWeekday: ['on', 'next', 'this'],
  every: ['every'],

  months: [
    ['january', 'jan'],
    ['february', 'feb'],
    ['march', 'mar'],
    ['april', 'apr'],
    ['may'],
    ['june', 'jun'],
    ['july', 'jul'],
    ['august', 'aug'],
    ['september', 'sept', 'sep'],
    ['october', 'oct'],
    ['november', 'nov'],
    ['december', 'dec']
  ],
  monthsWithAnotherMeaning: ['may', 'march', 'mar'],
  monthFirst: true,
  beforeDate: ['on', 'the', 'on the'],
  ordinals: ['st', 'nd', 'rd', 'th'],
  shortDates: false,
  ofMonth: ['of'],

  at: ['at'],
  oclock: [],
  hourWords: [],
  halfTo: [],
  am: ['am'],
  pm: ['pm'],
  noon: ['noon'],
  afterHour: ['on', 'with'],
  evening: ['dinner', 'drinks', 'movie', 'cinema', 'concert', 'party', 'theatre'],

  birthday: ['birthday'],
  looseEnd: ['at', 'on', 'for'],
  beforeAccount: ['from', 'out of', 'with', 'by', 'on', 'in', 'via', 'the', 'my'],
  looseStart: ['at', 'on', 'for'],
  beforeThing: [],

  pictures: {
    japan: ['kyoto', 'tokyo', 'osaka', 'japan', 'fuji', 'nara', 'sapporo'],
    paris: ['paris', 'france', 'lyon'],
    london: ['london', 'england', 'britain', 'uk', 'scotland', 'edinburgh'],
    italy: ['rome', 'roma', 'italy', 'venice', 'florence', 'milan', 'naples', 'sicily'],
    newyork: ['new york', 'york', 'nyc', 'manhattan', 'brooklyn', 'usa', 'america', 'chicago', 'boston', 'francisco', 'city', 'singapore', 'dubai', 'kong'],
    africa: ['africa', 'safari', 'kenya', 'tanzania', 'zanzibar', 'namibia', 'morocco'],
    egypt: ['egypt', 'cairo', 'giza', 'luxor', 'petra', 'jordan'],
    greece: ['greece', 'santorini', 'athens', 'crete', 'mykonos', 'lisbon', 'portugal'],
    beach: ['beach', 'sea', 'ocean', 'island', 'bali', 'hawaii', 'maldives', 'thailand', 'phuket', 'spain', 'barcelona', 'miami', 'mexico', 'caribbean', 'surf', 'summer'],
    mountains: ['mountains', 'mountain', 'alps', 'hike', 'hiking', 'camp', 'ski', 'snowboard', 'switzerland', 'norway', 'iceland', 'austria', 'nepal', 'canada', 'patagonia', 'trek'],
    balloons: ['trip', 'travel', 'vacation', 'holiday', 'turkey', 'cappadocia', 'istanbul'],
    birthday: ['birthday', 'bday', 'b-day', 'anniversary'],
    wedding: ['wedding', 'marry', 'marriage', 'engagement', 'bride', 'honeymoon'],
    party: ['party', 'new', 'year', 'celebration', 'festival', 'prom', 'reunion', 'fireworks'],
    christmas: ['christmas', 'xmas', 'winter', 'santa', 'snow'],
    concert: ['concert', 'gig', 'show', 'theatre', 'theater', 'opera', 'ballet', 'musical', 'tour'],
    baby: ['baby', 'newborn', 'shower'],
    home: ['new home', 'home', 'house', 'move', 'moving', 'flat', 'apartment', 'studio', 'renovation'],
    study: ['graduation', 'graduate', 'exam', 'university', 'degree', 'school', 'diploma'],
    race: ['race day', 'race', 'marathon', 'run', 'triathlon', 'match', 'game', 'tournament', 'competition', 'swim', 'ride']
  },

  nameless: { plan: 'Something nice', expense: 'Expense', habit: 'New habit' },
  weekly: (name, weekday) => `${name}, every ${WEEKDAYS[weekday]}`
};
