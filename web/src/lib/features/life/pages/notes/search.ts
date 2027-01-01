import type { PlanNote } from '../../../../life/plan';
import type { PlannerTexts } from '../../../../life/words/en/planner';

/** `list`: the id of one. */
export type NoteFilter = { kind: 'all' } | { kind: 'pinned' } | { kind: 'list'; list: string };

/** Every word has to be somewhere in the title or the text. */
export function findNotes(notes: readonly PlanNote[], filter: NoteFilter, query: string): PlanNote[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return notes.filter((note) => {
    if (filter.kind === 'pinned' ? !note.pinned : filter.kind === 'list' && note.list.id !== filter.list) return false;
    const text = `${note.title}\n${note.text}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

type Said = Pick<PlannerTexts['notes'], 'justNow' | 'minutesAgo' | 'hoursAgo' | 'daysAgo'>;

/** `just now`, `5 minutes ago`, `3 h ago`, `2 d ago` */
export function agoIn(t: Said, at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return t.justNow;
  if (minutes < 60) return t.minutesAgo(minutes);
  if (minutes < 1440) return t.hoursAgo(Math.round(minutes / 60));
  return t.daysAgo(Math.round(minutes / 1440));
}
