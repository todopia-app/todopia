import BookOpen from '@lucide/svelte/icons/book-open';
import CircleCheck from '@lucide/svelte/icons/circle-check';
import Droplets from '@lucide/svelte/icons/droplets';
import Flame from '@lucide/svelte/icons/flame';
import Flower2 from '@lucide/svelte/icons/flower-2';
import Heart from '@lucide/svelte/icons/heart';
import Image from '@lucide/svelte/icons/image';
import Leaf from '@lucide/svelte/icons/leaf';
import Library from '@lucide/svelte/icons/library';
import LibraryBig from '@lucide/svelte/icons/library-big';
import Medal from '@lucide/svelte/icons/medal';
import Mountain from '@lucide/svelte/icons/mountain';
import NotebookPen from '@lucide/svelte/icons/notebook-pen';
import PenLine from '@lucide/svelte/icons/pen-line';
import PiggyBank from '@lucide/svelte/icons/piggy-bank';
import Receipt from '@lucide/svelte/icons/receipt';
import Sparkles from '@lucide/svelte/icons/sparkles';
import Sunrise from '@lucide/svelte/icons/sunrise';
import Target from '@lucide/svelte/icons/target';
import Trees from '@lucide/svelte/icons/trees';
import Wind from '@lucide/svelte/icons/wind';

/** The pictures named in `KEEPSAKES`. */
export const MEDAL_ICONS: Record<string, typeof Flame> = {
  wind: Wind,
  'flower-2': Flower2,
  image: Image,
  receipt: Receipt,
  'piggy-bank': PiggyBank,
  sparkles: Sparkles,
  mountain: Mountain,
  'circle-check': CircleCheck,
  heart: Heart,
  'pen-line': PenLine,
  'notebook-pen': NotebookPen,
  leaf: Leaf,
  'book-open': BookOpen,
  library: Library,
  sunrise: Sunrise,
  droplets: Droplets,
  flame: Flame,
  medal: Medal,
  'library-big': LibraryBig,
  target: Target,
  trees: Trees
};
