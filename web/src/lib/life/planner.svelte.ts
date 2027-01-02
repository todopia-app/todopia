import { getContext, setContext } from 'svelte';
import { accountsNow, isMistake, isOpen, isUntouched, type Entry } from './domain/accounts';
import { pageOn, shelved } from './domain/books';
import { checkInOf } from './domain/checkin';
import type { CurrencyId } from './domain/currencies';
import { priceIn } from './domain/currency';
import { dayOf } from './domain/dates';
import { isReached } from './domain/goals';
import { categoryFor, readExpenseLine, type ExpenseLine } from './domain/expense-line';
import { isDone, newHabit, withProgress } from './domain/habits';
import { newKeepsakes, type Keepsake } from './domain/keepsakes';
import { withLimit } from './domain/limits';
import { clamp, newId } from './domain/misc';
import { asNote, categoryOf, inOwnMoney, type Jot } from './domain/jots';
import { categoryName, spendName } from './domain/originals';
import { NO_PLAN, type Plan, type PlanGoal } from './plan';
import { cents, convert, inCoins, rateOf, withOwnRate, type Market, type RatesKnown } from './domain/rates';
import { rollOver } from './domain/roll';
import type { Account, Book, CheckIn, Day, Habit, JournalDay, Mark, Move, Spend, State } from './domain/types';
import type { BookFormat } from './reading/types';
import type { PlannerTexts } from './words/en/planner';
import { ENGLISH, type Voice } from './words/english';
import type { Formats } from './words/formats';
import { withoutWords, type Grammar } from './words/grammar';

export type ListKey = 'habits' | 'tx' | 'books' | 'marks' | 'budgets' | 'board' | 'accounts' | 'moves';
type Item<K extends ListKey> = State[K][number];

export interface ToastMessage {
  icon: string;
  title: string;
  text?: string;
  action?: { label: string; run: () => void };
}

/** Short moments the interface reacts to: they are never stored. */
export interface Moments {
  toast: ToastMessage;
  pour: undefined;
  timer: { habitId: string };
}

/** Who changed it: the person, midnight (`clock`), the finished tasks of todopia (`count`), the turning of pages (`reading`) or another device. */
export type Origin = 'person' | 'clock' | 'count' | 'reading' | 'sync';
type Listener = (next: State, previous: State, origin: Origin) => void;

/** Where the pictures of the pinboard live. The planner knows them only by id, see `Pin.photo`. */
export interface Photos {
  /** Makes the picture smaller and keeps it. Rejects when the file is not a picture. */
  add(file: Blob): Promise<{ id: string; ar: number }>;
  /** The same for the picture behind a link. */
  addFrom(url: string): Promise<{ id: string; ar: number }>;
  /** An address for `<img src>`; null while the picture is not on this device and cannot be fetched. */
  url(id: string): Promise<string | null>;
}

/** Where the files of the person's own books live; a book knows its own by id, see `Book.file`. */
export interface BookFiles {
  /** Keeps the file and sends it in the background. */
  add(file: Blob, format: BookFormat): Promise<string>;
  /** Its bytes: this device's, else the server's. `onprogress`: how much of them is here, 0 to 1. */
  read(id: string, onprogress?: (share: number) => void): Promise<FileAnswer>;
}
/** `absent`: the device it was added on has not sent it yet. */
export type FileAnswer = { file: Blob } | { missing: 'offline' | 'absent' };
const noFiles: BookFiles = {
  add: () => Promise.reject(new Error('This planner keeps no files')),
  read: () => Promise.resolve({ missing: 'absent' })
};

/** A habit of the device, not of the person: the phone pays with the card, the laptop from the savings. */
export interface LastAccount {
  read(): string | null;
  write(id: string): void;
}
const inMemory = (): LastAccount => {
  let last: string | null = null;
  return { read: () => last, write: (id) => (last = id) };
};

/** The exchange rates of days that are over (`rates.ts`). */
export interface PastRates {
  on(day: Day): Market | null;
  askFor(day: Day): Promise<Market | null>;
}
const noPastRates: PastRates = { on: () => null, askFor: () => Promise.resolve(null) };

const noPhotos: Photos = {
  add: () => Promise.reject(new Error('This planner keeps no photos')),
  addFrom: () => Promise.reject(new Error('This planner keeps no photos')),
  url: () => Promise.resolve(null)
};

export interface PlannerOptions {
  initial: State;
  now?: () => Date;
  /** The tasks and events of todopia. */
  plan?: Plan;
  photos?: Photos;
  files?: BookFiles;
  /** Which account this device paid from last. */
  lastAccount?: LastAccount;
  pastRates?: PastRates;
  /** The language. Without `pages` the planner has no words for its pages: enough for its logic and for the landing. */
  speech?: Speech;
}

export type Speech = Voice & { readonly pages?: PlannerTexts; readonly capture?: Grammar };

/** Glasses that can be poured beyond the goal. */
const EXTRA_GLASSES = 4;

export class Planner {
  readonly now: () => Date;
  readonly photos: Photos;
  readonly files: BookFiles;
  readonly plan: Plan;
  /** Its words. A new one draws every text again and changes nothing else. */
  speech = $state.raw() as Speech;
  /** The day's exchange rates, once they are here (`rates.ts`). */
  market = $state.raw<Market | null>(null);
  #pastMarkets = $state.raw<Readonly<Record<Day, Market>>>({});
  #state = $state.raw() as State;
  #locked = $state(false);
  readonly #lastAccount: LastAccount;
  readonly #pastRates: PastRates;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- never rendered
  #listeners = new Set<Listener>();
  #moments = new EventTarget();

  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read once each time it is asked
  constructor({ initial, now = () => new Date(), plan = NO_PLAN, photos = noPhotos, files = noFiles, lastAccount = inMemory(), pastRates = noPastRates, speech = ENGLISH }: PlannerOptions) {
    this.now = now;
    this.plan = plan;
    this.photos = photos;
    this.files = files;
    this.#lastAccount = lastAccount;
    this.#pastRates = pastRates;
    this.speech = speech;
    this.#state = rollOver(initial, dayOf(now()));
  }

  get s(): State {
    return this.#state;
  }

  /** The one it is now, `2027-01`. */
  get month(): string {
    return this.#state.day.slice(0, 7);
  }

  /** Reading only: nothing a person does changes the planner. */
  get locked(): boolean {
    return this.#locked;
  }

  set locked(locked: boolean) {
    this.#locked = locked;
  }

  /** The texts of the pages. */
  get t(): PlannerTexts {
    const { pages } = this.speech;
    if (!pages) throw new Error('This planner was made without the texts of its pages');
    return pages;
  }

  /** How numbers, money, dates and times are written. */
  get f(): Formats {
    return this.speech.f;
  }

  /* ---------- Changing the state ---------- */

  set(patch: Partial<State> | ((state: State) => Partial<State>)): void {
    if (this.#locked) return;
    const next = { ...this.#state, ...(typeof patch === 'function' ? patch(this.#state) : patch) };
    this.#award(next, newKeepsakes(next, this.now(), this.plan.goals), 'person');
  }

  /** `next` with the keepsakes it won. */
  #award(next: State, won: Keepsake[], origin: Origin): void {
    this.#replace(won.length ? { ...next, keepsakes: { ...next.keepsakes, ...Object.fromEntries(won.map(({ id }) => [id, next.day])) } } : next, origin);
    if (won.length) this.#celebrate(won);
  }

  /** Change one item of a list. */
  upd<K extends ListKey>(key: K, id: string, patch: Partial<Item<K>> | ((item: Item<K>) => Partial<Item<K>>)): void {
    this.set((state) => ({
      [key]: (state[key] as Item<K>[]).map((item) => (item.id === id ? { ...item, ...(typeof patch === 'function' ? patch(item) : patch) } : item))
    }));
  }

  add<K extends ListKey>(key: K, item: Item<K>, where: 'first' | 'last' = 'last'): void {
    this.set((state) => {
      const list = state[key] as Item<K>[];
      return { [key]: where === 'first' ? [item, ...list] : [...list, item] };
    });
  }

  del(key: ListKey, id: string): void {
    this.set((state) => ({ [key]: (state[key] as { id: string }[]).filter((item) => item.id !== id) }));
  }

  /** Remove an item and offer to bring it back to the same place. */
  removeWithUndo(key: ListKey, id: string, title = this.speech.moments.toasts.removed): void {
    this.#removeWithUndo({ [key]: [id] }, title);
  }

  /** The same for several at once. */
  #removeWithUndo(ids: Partial<Record<ListKey, string[]>>, title: string): void {
    type Items = { id: string }[];
    const before = this.#state;
    const keys = (Object.keys(ids) as ListKey[]).filter((key) => (before[key] as Items).some(({ id }) => ids[key]!.includes(id)));
    if (!keys.length || this.#locked) return;
    const without = (items: Items, gone: string[]): Items => items.filter(({ id }) => !gone.includes(id));
    this.set((state) => Object.fromEntries(keys.map((key) => [key, without(state[key], ids[key]!)])) as Partial<State>);
    const bringBack = () =>
      this.set((state) => {
        const next: Partial<Record<ListKey, Items>> = {};
        for (const key of keys) {
          const items = [...(state[key] as Items)];
          (before[key] as Items).forEach((item, index) => {
            if (ids[key]!.includes(item.id) && !items.some(({ id }) => id === item.id)) items.splice(index, 0, item);
          });
          next[key] = items;
        }
        return next as Partial<State>;
      });
    this.toast({ icon: 'trash', title, action: { label: this.speech.moments.toasts.undo, run: bringBack } });
  }

  /** Take a state that came from another device. */
  adopt(state: State): void {
    this.#replace(rollOver(state, dayOf(this.now())), 'sync');
  }

  /** Midnight can pass while the planner stays open; call it every minute and when the page is shown again. */
  tick(): void {
    const next = rollOver(this.#state, dayOf(this.now()));
    if (next !== this.#state) this.#replace(next, 'clock');
  }

  /** Hears every change, before the interface draws it. */
  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #replace(next: State, origin: Origin): void {
    const previous = this.#state;
    this.#state = next;
    for (const listener of this.#listeners) listener(next, previous, origin);
  }

  /* ---------- Moments ---------- */

  emit<M extends keyof Moments>(moment: M, ...detail: Moments[M] extends undefined ? [] : [Moments[M]]): void {
    this.#moments.dispatchEvent(new CustomEvent(moment, { detail: detail[0] }));
  }

  on<M extends keyof Moments>(moment: M, listener: (detail: Moments[M]) => void): () => void {
    const handler = (event: Event) => listener((event as CustomEvent<Moments[M]>).detail);
    this.#moments.addEventListener(moment, handler);
    return () => this.#moments.removeEventListener(moment, handler);
  }

  toast(message: ToastMessage): void {
    this.emit('toast', message);
  }

  #celebrate(won: Keepsake[]): void {
    const { toasts, keepsakes } = this.speech.moments;
    const [first] = won;
    const said = won.length > 1 ? { title: toasts.keepsakes.title(won.length), text: toasts.keepsakes.text } : { title: toasts.keepsake.title(keepsakes[first!.id].name), text: toasts.keepsake.text };
    this.toast({ icon: first!.icon, ...said });
  }

  /* ---------- Habits ---------- */

  setHabit(id: string, change: { val?: number; goal?: number }): void {
    const before = this.#state.habits.find((habit) => habit.id === id);
    if (!before) return;
    const after: Habit = withProgress(before, change);
    this.set((state) => ({ habits: state.habits.map((habit) => (habit.id === id ? after : habit)) }));
    const { pages } = this.speech;
    const all = this.#state.habits.length;
    if (pages && isDone(after) && !isDone(before) && this.#state.habits.every(isDone)) this.toast({ icon: 'sparkles', title: pages.habits.done(all, all) });
  }

  addHabit(patch: Partial<Habit> & { name: string }): Habit {
    const habit = newHabit(this.#state.habits.length, { since: this.#state.day, ...patch });
    this.add('habits', habit);
    return habit;
  }

  /** Fill or empty glasses of the water habit. */
  pour(glasses = 1): void {
    const water = this.#state.habits.find((habit) => habit.id === 'water') ?? this.#state.habits.find((habit) => habit.unit === 'glasses');
    if (!water) return;
    if (glasses > 0) this.emit('pour');
    this.setHabit(water.id, { val: Math.min(water.goal + EXTRA_GLASSES, water.val + glasses) });
  }

  /* ---------- Tasks ---------- */

  /**
   * The finished tasks of the last days, wherever they were ticked. They are written down by day, because old tasks leave
   * the device; two devices that count the same day write the same number.
   */
  countTasks(done: Readonly<Record<string, number>>): void {
    if (this.#locked) return;
    const { day, doneTasks } = this.#state;
    // A day that is over can only gain: its tasks may have gone to the trash since. Today is what it is, nothing too.
    // `day` can be the tomorrow of this clock (a device further east is there already): what is not counted here is not none.
    const none = day === dayOf(this.now()) ? { [day]: 0 } : {};
    const news = Object.entries({ ...none, ...done }).filter(([on, count]) => (on === day ? count !== (doneTasks[on] ?? 0) : count > (doneTasks[on] ?? 0)));
    if (!news.length) return;
    this.#replace({ ...this.#state, doneTasks: { ...doneTasks, ...Object.fromEntries(news) } }, 'count');
  }

  /** The goals as they were seen last: one that is there now was reached, wherever its last step was ticked. */
  #seenGoals: ReadonlyMap<string, boolean> | undefined;
  /** Todopia's goals moved: one reached is said, and may win a keepsake. */
  noticeGoals(goals: readonly PlanGoal[]): void {
    const before = this.#seenGoals;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- what was seen last, drawn by nobody
    this.#seenGoals = new Map(goals.map((goal) => [goal.id, isReached(goal)]));
    if (!before || this.#locked) return;
    for (const goal of goals) if (isReached(goal) && before.get(goal.id) === false) this.toast({ icon: 'trophy', title: this.speech.moments.toasts.harvest, text: goal.title });
    // The step was the tick or the number, and that is what ⌘Z takes back.
    const won = newKeepsakes(this.#state, this.now(), goals);
    if (won.length) this.#award(this.#state, won, 'count');
  }

  /* ---------- Journal ---------- */

  writeToday(patch: Partial<JournalDay>): void {
    this.set((state) => ({ today: { ...state.today, ...patch } }));
  }

  setMood(mood: number): void {
    const first = !this.#state.today.checked;
    this.writeToday({ mood, checked: true });
    if (!first) return;
    this.toast({ icon: 'heart', ...this.speech.moments.toasts.mood });
  }

  /* ---------- Money, goals, books ---------- */

  /** `own`: what left the account, in its currency; `amt` is the same in the main one. */
  addExpense(spend: Omit<Spend, 'id' | 'date' | 'at'> & { date?: string }): void {
    this.set((state) => ({
      tx: [...state.tx, { id: newId(), date: state.day, at: this.now().getTime(), ...spend }],
      counters: { ...state.counters, expenses: state.counters.expenses + 1 }
    }));
    if (spend.account !== undefined) this.#lastAccount.write(spend.account);
  }

  /** What sums are converted by. */
  get rates(): RatesKnown {
    return { own: this.#state.rates, market: this.market };
  }

  /** The same at the end of a past day; those of today until they are here. Null is now. */
  ratesOn(day: Day | null): RatesKnown {
    if (day === null) return this.rates;
    return { own: this.#state.rates, market: this.#pastMarkets[day] ?? this.#pastRates.on(day) ?? this.market };
  }

  /** Nobody waits for them: what is shown by them is drawn again when they come. */
  askRatesOn(day: Day): void {
    void this.#pastRates.askFor(day).then((market) => market && (this.#pastMarkets = { ...this.#pastMarkets, [day]: market }));
  }

  /** Those that are not closed: what money can come to and go from. */
  get accounts(): Account[] {
    return this.#state.accounts.filter((account) => isOpen(account));
  }

  /** The account this device used last, else the first one at hand. `atHand`: none that is set aside. */
  usualAccount({ atHand = false } = {}): Account | undefined {
    const { accounts } = this;
    const ready = accounts.filter(({ aside }) => !aside);
    const last = this.#lastAccount.read();
    return (atHand ? ready : accounts).find(({ id }) => id === last) ?? ready[0] ?? (atHand ? undefined : accounts[0]);
  }

  /** A new account with what is on it now: one change. */
  openAccount({ sum, ...account }: Omit<Account, 'id'> & { sum: number }): Account {
    const opened: Account = { id: newId(), ...account };
    this.set((state) => ({ accounts: [...state.accounts, opened], moves: [...state.moves, this.#check(opened, sum)] }));
    return opened;
  }

  /** “There is this much now”, or at the end of an earlier `date`. */
  checkBalance(id: string, sum: number, date?: string): void {
    const account = this.#accountOf(id);
    if (account) this.add('moves', { ...this.#check(account, sum, date ?? null), ...(date && { date }) });
  }

  /** The rate is kept with it: what it finds missing keeps its worth, as an expense does. */
  #check({ id, currency }: Account, sum: number, on: Day | null = null): Move {
    const rate = rateOf(currency, this.#state.currency, this.ratesOn(on))?.rate;
    return { ...this.#written(), kind: 'check', account: id, sum: cents(sum), ...(rate !== undefined && { rate }) };
  }
  #written(): { id: string; date: string; at: number } {
    return { id: newId(), date: this.#state.day, at: this.now().getTime() };
  }
  #accountOf(id: string): Account | undefined {
    return this.#state.accounts.find((account) => account.id === id);
  }

  addIncome({ date, ...income }: { account: string; amt: number; name: string; date?: string }): void {
    this.add('moves', { ...this.#written(), ...(date && { date }), kind: 'income', ...income });
    this.#lastAccount.write(income.account);
  }

  /** Between two own accounts: neither spending nor income. */
  transfer(transfer: { from: string; to: string; out: number; in: number }): void {
    if (transfer.from !== transfer.to) this.add('moves', { ...this.#written(), kind: 'transfer', ...transfer });
  }

  /** Another currency only while nothing but the first check is written: later sums would change their meaning. */
  changeAccount(id: string, change: Partial<Omit<Account, 'id'>>): void {
    const now = accountsNow(this.#state, this.#state.day).find(({ account }) => account.id === id);
    if (!now) return;
    const { currency = now.account.currency, ...rest } = change;
    const isOther = currency !== now.account.currency && isUntouched(now);
    const account: Account = { ...now.account, ...rest, ...(isOther && { currency }) };
    this.set((state) => ({
      accounts: state.accounts.map((one) => (one.id === id ? account : one)),
      ...(isOther && { moves: state.moves.map((move) => (move.kind === 'check' && move.account === id ? { ...this.#check(account, move.sum), id: move.id, date: move.date, at: move.at } : move)) })
    }));
  }

  /**
   * It is closed: gone from today on, and as it was in the months before, with what was spent from it and came to it. Only
   * one with nothing but its first check, made by mistake, is erased.
   */
  removeAccount(id: string, said: { removed: string; closed: string }): void {
    const now = accountsNow(this.#state, this.#state.day).find(({ account }) => account.id === id);
    if (!now || this.#locked) return;
    if (isMistake(now)) {
      const checks = this.#state.moves.filter((move) => move.kind === 'check' && move.account === id);
      return this.#removeWithUndo({ accounts: [id], moves: checks.map((move) => move.id) }, said.removed);
    }
    this.upd('accounts', id, { closed: this.#state.day });
    this.toast({ icon: 'trash', title: said.closed, action: { label: this.speech.moments.toasts.undo, run: () => this.openAgain(id) } });
  }

  /** A closed account, as if it had never been. */
  openAgain(id: string): void {
    this.set((state) => ({ accounts: state.accounts.map((account) => (account.id === id ? withoutClosed(account) : account)) }));
  }

  /** Puts one of a list before another, or behind all. */
  place(key: 'budgets' | 'accounts', id: string, before: string | null): void {
    this.set((state) => {
      const list: { id: string }[] = state[key];
      const moved = list.find((item) => item.id === id);
      if (!moved || before === id) return {};
      const others = list.filter((item) => item !== moved);
      const at = before === null ? -1 : others.findIndex((item) => item.id === before);
      // A new object: a category of ours that was never written is saved with its place.
      return { [key]: others.toSpliced(at < 0 ? others.length : at, 0, { ...moved }) };
    });
  }

  /**
   * It is marked and not erased: what was spent on it keeps its name, and ours would come back as in a planner without
   * records.
   */
  removeCategory(id: string): void {
    const before = this.#state.budgets.find((budget) => budget.id === id);
    if (!before || this.#locked) return;
    // Its limit ends with it; the months before still had it.
    this.upd('budgets', id, (budget) => ({ ...withLimit(budget, 0, this.month), gone: true }));
    const bringBack = () => this.set((state) => ({ budgets: state.budgets.map((budget) => (budget.id === id ? before : budget)) }));
    this.toast({ icon: 'trash', title: this.speech.moments.toasts.removed, action: { label: this.speech.moments.toasts.undo, run: bringBack } });
  }

  /** A line of an account's history. */
  removeEntry({ kind, id, checks }: Entry, title: string): void {
    if (kind === 'opening') return;
    this.#removeWithUndo(kind === 'spend' ? { tx: [id] } : { moves: checks ?? [id] }, title);
  }

  /** `1 one = rate other`, used everywhere from now on; null = the one of the banks again. */
  setOwnRate(one: CurrencyId, other: CurrencyId, rate: number | null): void {
    this.set((state) => ({ rates: withOwnRate(state.rates, one, other, rate) }));
  }

  /** Turn to a page. The last page finishes the book, the first one opens it. */
  turnPage(id: string, page: number): void {
    const book = this.#state.books.find((one) => one.id === id);
    if (!book) return;
    const to = clamp(Math.round(page), 0, book.pages);
    if (to === book.pages) return this.putOnShelf(id, 'done');
    const shelf = to > 0 || book.shelf === 'done' ? 'now' : book.shelf;
    this.#placeBook(book, { page: to, shelf });
  }

  /**
   * The reading has come to a place of a book with a file. No step of ⌘Z, and it finishes nothing: a book is done when the
   * person says so. One that waited is being read now; one that was done stays so, however often it is read again.
   */
  readTo(id: string, { page, ...spot }: { page: number; s: number; o: number }): void {
    if (this.#locked) return;
    const book = this.#state.books.find((one) => one.id === id);
    if (!book) return;
    const isDone = book.shelf === 'done';
    const to = isDone ? book.page : clamp(Math.round(page), 0, book.pages - 1);
    if (book.spot?.s === spot.s && book.spot.o === spot.o && book.page === to && book.spot.p === to) return;
    const next: Book = { ...book, page: to, spot: { ...spot, p: to }, at: this.now().getTime(), ...(!isDone && { shelf: 'now' }) };
    const books = next.shelf === book.shelf ? this.#state.books.map((one) => (one.id === id ? next : one)) : shelved(this.#state.books, next, 0);
    this.#replace({ ...this.#state, books }, 'reading');
  }

  /** A book goes with what was marked in it, and comes back with it. */
  removeBook(id: string, title: string): void {
    this.#removeWithUndo({ books: [id], marks: this.#state.marks.filter((mark) => mark.book === id).map((mark) => mark.id) }, title);
  }

  addMark(mark: Omit<Mark, 'id' | 'at'>): Mark {
    const made: Mark = { id: newId(), at: this.now().getTime(), ...mark };
    this.add('marks', made);
    return made;
  }

  /** Moves a book to a place on a shelf, the first one when none is given. */
  putOnShelf(id: string, shelf: Book['shelf'], index = 0): void {
    const book = this.#state.books.find((one) => one.id === id);
    if (!book) return;
    this.#placeBook(book, { page: pageOn(book, shelf), shelf }, index);
  }

  /** Without an index it stays where it stands, unless it comes to another shelf: there it is the first. */
  #placeBook(book: Book, place: { page: number; shelf: Book['shelf'] }, index?: number): void {
    const finished = place.shelf === 'done' && book.shelf !== 'done';
    const reopened = place.shelf !== 'done' && book.shelf === 'done';
    this.set((state) => {
      const { done: _finishedOn, ...open } = book;
      const next: Book = { ...(reopened ? open : book), ...place, at: this.now().getTime(), ...(finished && { done: state.day }) };
      const stays = index === undefined && place.shelf === book.shelf;
      return { books: stays ? state.books.map((one) => (one.id === book.id ? next : one)) : shelved(state.books, next, index ?? 0) };
    });
    if (!finished) return;
    const { title, text } = this.speech.moments.toasts.book;
    this.toast({ icon: 'book', title, text: text(book.title) });
  }

  /* ---------- Care ---------- */

  /** A whole minute of breathing is over. */
  finishBreath(): void {
    this.set((state) => ({ counters: { ...state.counters, breaths: state.counters.breaths + 1 } }));
    this.toast({ icon: 'leaf', ...this.speech.moments.toasts.breath });
  }

  writeCheckIn(patch: Partial<CheckIn>): void {
    this.set((state) => ({ reset: { ...checkInOf(state, this.now()), ...patch } }));
  }

  /** Put the week away. It counts once a week. */
  finishCheckIn(): void {
    const first = !checkInOf(this.#state, this.now()).closed;
    this.writeCheckIn({ closed: true });
    if (first) this.set((state) => ({ counters: { ...state.counters, checkIns: state.counters.checkIns + 1 } }));
    this.toast({ icon: 'moon', ...this.speech.moments.toasts.checkIn });
  }

  /* ---------- Quick add ---------- */

  /**
   * An expense as it is written down: from the account used last, one in the currency of the price before it. What is paid
   * in money without a rate is kept as a note.
   */
  settleJot(said: Jot): Jot {
    const jot = said.kind === 'expense' ? { ...said, category: categoryFor(said.title, said.category, this.#filing()) ?? this.#anyCategory } : said;
    const main = this.#state.currency;
    const usual = this.usualAccount({ atHand: true });
    if (jot.kind !== 'expense' || !usual) return inOwnMoney(jot, main, this.f.money);
    const currency = jot.currency ?? usual.currency;
    const account = usual.currency === currency ? usual : (this.accounts.find((one) => !one.aside && one.currency === currency) ?? usual);
    const [amount, own] = [main, account.currency].map((to) => convert(jot.amount, currency, to, this.rates));
    if (typeof amount !== 'number' || typeof own !== 'number') return asNote(jot, currency, this.f.money);
    return { ...jot, amount: inCoins(amount, main), from: { account: account.id, own: inCoins(own, account.currency) } };
  }

  /** `coffee 50 MDL`: the part of quick add's own example that has a price in it, in the money one pays with. */
  expenseExample(): string {
    const currency = this.usualAccount({ atHand: true })?.currency ?? this.#state.currency;
    const price = this.f.money(priceIn(currency, 4), currency);
    return this.t.quickAdd.placeholder(price).split(/[,،、，]\s*/).find((part) => part.includes(price)) ?? price;
  }

  /** `fish 100 cash usd`: what, how much, who paid, and where it is filed. */
  readExpense(line: string): ExpenseLine {
    const { currency: main } = this.#state;
    const usual = this.usualAccount({ atHand: true });
    const t = this.t;
    return readExpenseLine(line, {
      grammar: this.speech.capture ?? withoutWords({ plan: t.quickAdd.kinds.event, expense: t.quickAdd.kinds.expense, habit: t.quickAdd.kinds.habit }),
      now: this.now(),
      accounts: this.accounts.map(({ id, currency, name, kind }) => ({ id, currency, name: name || t.accounts.kinds[kind] })),
      ...(usual && { usual: usual.id }),
      currency: usual?.currency ?? main,
      main,
      sign: (currency) => this.f.symbol(currency),
      ...this.#filing()
    });
  }

  /** By what an expense finds its category. `month` is the one amount for everything, no category. */
  #filing() {
    const t = this.t;
    return { past: this.#state.tx, nameOf: (spend: Spend) => spendName(spend, t), categories: this.#state.budgets.filter(({ id, gone }) => id !== 'month' && !gone).map(({ id, name }) => ({ id, name: categoryName({ id, name }, t) })) };
  }
  /** What the language's dictionary files a word under, whatever the person's own categories are. */
  kindOf(title: string): string | undefined {
    return this.speech.capture && categoryOf(this.speech.capture, title);
  }
  /** Where a thing goes that nothing is known about. */
  get #anyCategory(): string {
    return this.#state.budgets.some(({ id, gone }) => id === 'fun' && !gone) ? 'fun' : '';
  }

  /** What `readExpense` found, as it is written: null while it is no whole expense, or its money has no rate. */
  settleExpense({ title, amount, currency, category, account }: ExpenseLine): { cat: string; name: string; amt: number; account?: string; own?: number } | null {
    if (!title || !amount) return null;
    const { currency: main } = this.#state;
    const { accounts } = this;
    const usual = this.usualAccount({ atHand: true });
    const said = accounts.find(({ id }) => id === account);
    const payer = said ?? (currency === undefined || usual?.currency === currency ? usual : (accounts.find((one) => !one.aside && one.currency === currency) ?? usual));
    const paid = currency ?? payer?.currency ?? main;
    const amt = convert(amount, paid, main, this.rates);
    const own = payer ? convert(amount, paid, payer.currency, this.rates) : undefined;
    if (amt === null || own === null) return null;
    return { cat: category ?? this.#anyCategory, name: title, amt: inCoins(amt, main), ...(payer && { account: payer.id, own: inCoins(own!, payer.currency) }) };
  }

  /** Put everything a person jotted down into its place. */
  addJots(jots: Jot[]): void {
    for (const jot of jots) this.#addJot(jot);
    if (jots.length) this.toast({ icon: 'sparkles', title: this.speech.moments.toasts.jotted(jots.length) });
  }

  #addJot(jot: Jot): void {
    switch (jot.kind) {
      case 'task':
        return this.plan.addToday(jot.title);
      case 'expense':
        return this.addExpense({ cat: jot.category, name: jot.title, amt: jot.amount, ...jot.from });
      case 'habit':
        this.addHabit({ name: jot.title, ...(jot.when && { when: jot.when }) });
        return;
      case 'note':
        return this.plan.addNote(jot.title);
      case 'event':
        return this.plan.addEvent({ title: jot.title, date: jot.date, ...(jot.start !== undefined && { s: jot.start, e: jot.start + 1 }) });
    }
  }
}

const withoutClosed = ({ closed: _closed, ...account }: Account): Account => account;

const KEY = Symbol('planner');
export const providePlanner = (planner: Planner): Planner => setContext(KEY, planner);
export const usePlanner = (): Planner => getContext<Planner>(KEY);
