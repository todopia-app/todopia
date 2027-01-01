import type { PlannerTexts } from '../../../life/words/en/planner';
import Activity from '@lucide/svelte/icons/activity';
import BookOpen from '@lucide/svelte/icons/book-open';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import Check from '@lucide/svelte/icons/check';
import Clock from '@lucide/svelte/icons/clock';
import CookingPot from '@lucide/svelte/icons/cooking-pot';
import Crosshair from '@lucide/svelte/icons/crosshair';
import Droplets from '@lucide/svelte/icons/droplets';
import Dumbbell from '@lucide/svelte/icons/dumbbell';
import Flame from '@lucide/svelte/icons/flame';
import Flower2 from '@lucide/svelte/icons/flower-2';
import Footprints from '@lucide/svelte/icons/footprints';
import Heart from '@lucide/svelte/icons/heart';
import House from '@lucide/svelte/icons/house';
import Image from '@lucide/svelte/icons/image';
import Languages from '@lucide/svelte/icons/languages';
import Laptop from '@lucide/svelte/icons/laptop';
import Leaf from '@lucide/svelte/icons/leaf';
import MessageCircle from '@lucide/svelte/icons/message-circle';
import Moon from '@lucide/svelte/icons/moon';
import Flag from '@lucide/svelte/icons/flag';
import Music from '@lucide/svelte/icons/music';
import NotebookPen from '@lucide/svelte/icons/notebook-pen';
import PenLine from '@lucide/svelte/icons/pen-line';
import PersonStanding from '@lucide/svelte/icons/person-standing';
import Phone from '@lucide/svelte/icons/phone';
import PiggyBank from '@lucide/svelte/icons/piggy-bank';
import Rocket from '@lucide/svelte/icons/rocket';
import Shirt from '@lucide/svelte/icons/shirt';
import Sparkles from '@lucide/svelte/icons/sparkles';
import Sprout from '@lucide/svelte/icons/sprout';
import StickyNote from '@lucide/svelte/icons/sticky-note';
import Trash2 from '@lucide/svelte/icons/trash-2';
import Trophy from '@lucide/svelte/icons/trophy';
import Wallet from '@lucide/svelte/icons/wallet';

/** Any icon of the set has this type. */
export type LucideIcon = typeof Activity;

/** Icons the planner's data refers to by name. A new icon in the interface is imported where it is used instead. */
export const ICONS: Record<string, LucideIcon> = {
  activity: Activity,
  book: BookOpen,
  calendar: CalendarDays,
  check: Check,
  clock: Clock,
  cook: CookingPot,
  droplets: Droplets,
  dumbbell: Dumbbell,
  flame: Flame,
  flower: Flower2,
  footprints: Footprints,
  heart: Heart,
  home: House,
  image: Image,
  languages: Languages,
  laptop: Laptop,
  leaf: Leaf,
  message: MessageCircle,
  moon: Moon,
  flag: Flag,
  music: Music,
  note: StickyNote,
  notebook: NotebookPen,
  pen: PenLine,
  person: PersonStanding,
  phone: Phone,
  piggy: PiggyBank,
  rocket: Rocket,
  shirt: Shirt,
  sparkles: Sparkles,
  sprout: Sprout,
  target: Crosshair,
  trash: Trash2,
  trophy: Trophy,
  wallet: Wallet
};

/** The icons a habit can wear; `t.habitForm.icons` has the names a screen reader says. */
export const HABIT_ICONS = [['flower'], ['sprout'], ['person'], ['pen'], ['target'], ['message'], ['cook'], ['dumbbell'], ['droplets'], ['moon'], ['leaf'], ['book'], ['laptop'], ['sparkles'], ['piggy'], ['phone'], ['activity'], ['notebook'], ['languages'], ['footprints'], ['heart'], ['music'], ['home']] as const satisfies [icon: keyof PlannerTexts['habitForm']['icons']][];
