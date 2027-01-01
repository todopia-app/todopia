// Every word of the page, in English: the source of the other languages (`shape.ts`). The headlines were chosen with the owner
// for the first Chill Planner page. Nothing here may promise what the planner does not do, and nothing of the full version
// may stand beside the $9.99 but in `price.levels`.

export const en = {
  language: "English",
  meta: {
    title: "Chill Planner, for people who quit planners",
    description: "One cosy app for your days, your money and your mood. Skip a day, nothing wilts.",
  },
  nav: { label: "Main", features: "Inside", price: "Price", questions: "Questions", language: "Language" },
  signIn: { ask: "Bought it before?", link: "Sign in" },
  buy: {
    button: "Get it for $9.99",
    promise: ["One payment.", "No subscription.", "7-day refund."],
    /** Stands behind the price in the bar at the foot of a phone. */
    price: "$9.99",
    once: "Once. Yours for good.",
  },
  hero: {
    title: "A planner for people",
    accent: "who quit planners.",
    text: "One cosy app for your days, your money and your mood. Skip a day, nothing wilts.",
    /** On the device, which is the app itself: a press takes it. */
    tryIt: "Try it yourself",
    picture: "Today in Chill Planner: a greeting over a lake where habits grow as flowers, and the three tasks of the day",
  },

  /** The headline goes on with the place: "Today, in a neon city." A name is the app's own for the theme. */
  places: {
    today: "Today,",
    text: "Pick a place. Your whole planner moves there.",
    all: "16 places, all included.",
    label: "Places",
    next: "Go to the next place",
    names: {
      light: ["Light", "by the lake."],
      ann: ["Ann", "at a castle in the clouds."],
      blossom: ["Sakura", "under the cherry trees."],
      halloween: ["Halloween", "at a haunted manor."],
      mint: ["Mint", "at the bottom of the sea."],
      christmas: ["Christmas", "in a snowy village."],
      lavender: ["Lavender", "in a lavender field."],
      neon: ["Neon", "in a neon city."],
      forest: ["Forest", "deep in the forest."],
      midnight: ["Midnight", "above the clouds."],
      paper: ["Paper", "inside a sketchbook."],
      nordic: ["Nordic", "in a northern harbour."],
      espresso: ["Espresso", "in a corner café."],
      olive: ["Olive", "by a warm sea."],
      oled: ["OLED", "out in space."],
      dark: ["Dark", "at a lake by night."],
    },
  },

  grow: {
    title: "Small things, most days.",
    text: "Tick one and watch it grow. Miss a few days, it still blooms.",
  },
  midway: "That small lift you just felt? It’s the whole idea.",

  weather: {
    title: "Rain outside? Rain in here.",
    text: "Your planner can follow the real weather where you are.",
    label: "Weather",
    skies: { clear: "Sun", cloudy: "Clouds", rain: "Rain", snow: "Snow", thunder: "Storm" },
  },

  mood: {
    title: "So, how was today?",
    text: "One tap is enough.",
  },

  money: {
    title: "Can I afford this?",
    text: "Jot down what you spend. The planner does the sums.",
    label: "Try one",
    spends: [
      ["Concert ticket", 43, "fun"],
      ["House plant", 26, "home"],
      ["Haircut", 31, "care"],
      ["Board game", 19, "fun"],
    ],
  },

  board: { title: "Pin up what you’re dreaming of.", text: "Go on, move them." },

  care: { title: "Rest is on the list too." },

  calendar: {
    title: "Put yourself in the week.",
    text: "Work is already there. Your calendar, your tasks and your habits live in one place, so there is room for you, too.",
    picture: "A week in the calendar: work in the daytime, a swim, pottery, dinner at Mum’s and a jazz night around it",
  },

  capture: {
    title: "Clear your head in one line.",
    text: "Type it messy. It sorts itself.",
    label: "Jot it down",
    /** Read by the app's own reader: one thing to buy, one to do every evening, one with a day and an hour, one to do. */
    sample: "paint for the door $24, water the ferns every evening, film night saturday 8pm, fix the bell",
    private: "What you type stays on this page.",
  },

  also: {
    title: "Also inside",
    /** The notes pinned there: a title and a text. */
    notes: [
      ["Dinner that always works", "Roast tomatoes, white beans, a lot of olive oil. Bread. Do not skip the lemon."],
      ["Things Mum said", "You can start again at four in the afternoon. The day does not mind."],
      ["Songs to learn", "Blackbird, Dust in the Wind, the one Theo hums"],
    ],
  },

  price: {
    title: "One small price. No second bill.",
    /** Checked on the sellers' own pages on 27 December 2026. Check again before changing it. */
    compared: "Separate apps for this can cost over $100 a year.",
    included: [
      ["calendar", "Calendar, tasks, habits, goals"],
      ["library", "Money and books"],
      ["journal", "Journal, mood, notes, pinboard"],
      ["devices", "Phone and laptop. Updates included."],
    ],
    picture: "The money page on a phone",
    levels: {
      title: "Two sizes, one planner",
      text: "$9.99 is the whole planner. The bigger one is for people whose plans already live in other apps.",
      chill: ["Chill Planner", "$9.99 once"],
      full: ["Full version", "$29 a year, or Lifetime from $49"],
      rows: [
        ["Today, habits, calendar, tasks, reminders", true, true],
        ["Money, journal, books, goals, notes, pinboard", true, true],
        ["All 16 places", true, true],
        ["Phone and laptop, in sync", true, true],
        ["Room for photos and files", "1 GB", "10 GB"],
        ["Your Google, Outlook or iCloud calendar inside", false, true],
        ["Your own AI assistant can work in it", false, true],
        ["Import from TickTick, Todoist, Microsoft To\u00a0Do", false, true],
        ["Change your mind and get it all back", "7 days", "30 days"],
      ],
      yes: "Yes",
      no: "No",
      later: "Start small. If you ever want the bigger one, you pay only the difference, and that has 30 days to go back, too.",
    },
  },

  /** The window in which one buys: the offer, then the seller's form. */
  sheet: {
    title: "Your calm little corner.",
    close: "Close",
    reasons: ["Days, money and mood in one place", "On your phone and your laptop, in step", "One payment, every update included"],
    tax: "Tax included.",
    /** `{seller}`: `SELLER` in `links.ts`. */
    provider: "Sold by {seller}.",
    toForm: "Continue to secure payment",
    loading: "Getting the payment form ready",
    owned: { title: "You already have it.", text: "Your planner is waiting.", button: "Open my planner" },
    /** Above the form, when the bank refused the card. */
    declined: "That didn’t go through, and nothing was charged. Try again or pick another way.",
    failed: { title: "The checkout didn’t open.", text: "You haven’t paid anything. Try again in a moment, or write to us.", button: "Try again" },
  },

  questions: {
    title: "Before you ask",
    items: [
      ["How do I get in after paying?", "It opens right away. Anywhere else, sign in with your email and a six-digit code."],
      ["Do I have to install it?", "No. It opens in the browser of your phone and your laptop, and stays in sync."],
      ["Is my journal private?", "It is stored on our server so your devices can share it. We don’t read it, sell it or show it to anyone."],
      ["Can I get my money back?", "Yes, all of it. Email us within 7 days."],
      ["Does an AI read it?", "No. Nothing you write goes to an AI service by itself. In the full version you can connect an assistant of your own, if you want one."],
    ],
  },
  final: "Day one can be a glass of water.",
  footer: { label: "Help and legal", privacy: "Privacy", terms: "Terms", refunds: "Refunds", english: "" },
} as const;
