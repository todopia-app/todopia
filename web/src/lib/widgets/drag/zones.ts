// Drop zones (M3b spec §6): how a drag crosses features. The sidebar's drag stays the drag; a
// feature that can take its item (the calendar takes a task) registers a zone, and the drag, when
// its pointer is outside its own scroller, hit-tests the zones' rects (not event targets: the
// pointer is captured on the scroller) and hands the item over. `app` owns one registry per
// engine and passes it to both features, which never import each other.

export interface DropZone<Item> {
  /** The hit area: its client rect. */
  element(): HTMLElement | undefined;
  /**
   * Who draws the ghost while the pointer is over the zone: `"zone"` (the default; the calendar draws
   * the card it would become, ruling R8) or `"source"` (the drag's own copy of the row keeps
   * following the pointer: the sidebar's zone, subtask-drag spec).
   */
  readonly ghost?: "zone" | "source";
  accepts(item: Item): boolean;
  /** The pointer is over the zone (client px), once per frame while it moves or auto-scrolls; `copy`: `⌥` makes the drop a copy. */
  over(item: Item, x: number, y: number, copy: boolean): { allowed: boolean };
  /** The pointer left the zone, or the drag ended without a drop over it. */
  leave(): void;
  /** The drop over the zone: the zone runs its one command. */
  drop(item: Item, x: number, y: number, copy: boolean): void;
}

export interface DropZones<Item> {
  /** Returns the unregister function. */
  register(zone: DropZone<Item>): () => void;
  /** The last registered zone whose element's rect contains (x, y) and that accepts `item`. */
  at(item: Item, x: number, y: number): DropZone<Item> | undefined;
  /** Some registered zone's element's rect contains (x, y), whether or not it accepts the item. */
  covers(x: number, y: number): boolean;
}

export function createDropZones<Item>(): DropZones<Item> {
  const zones: DropZone<Item>[] = [];
  return {
    register(zone) {
      zones.push(zone);
      return () => {
        const i = zones.indexOf(zone);
        if (i >= 0) zones.splice(i, 1);
      };
    },
    at(item, x, y) {
      for (let i = zones.length - 1; i >= 0; i--) {
        const zone = zones[i]!;
        const el = zone.element();
        if (!el || !zone.accepts(item)) continue;
        if (contains(el, x, y)) return zone;
      }
      return undefined;
    },
    covers(x, y) {
      return zones.some((zone) => {
        const el = zone.element();
        return el !== undefined && contains(el, x, y);
      });
    },
  };
}

function contains(el: HTMLElement, x: number, y: number): boolean {
  const r = el.getBoundingClientRect();
  return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
}
