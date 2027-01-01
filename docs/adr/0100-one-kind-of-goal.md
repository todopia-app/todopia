# ADR 0100 — One kind of goal: by a number or by its steps

- **Status:** accepted 2027-01-01 (the owner approved the [design](../specs/2027-01-01-one-goal-design.md) with its mockup).
- **Context:** extends [ADR 0069](0069-goals.md); [ADR 0014](0014-device-archive.md) (done tasks leave the device after
  90 days); [ADR 0076](0076-list-goal-default.md); [ADR 0096](0096-life-records.md), [ADR 0097](0097-pages-and-rail.md).

## Decision

1. **`Goal` grows `measure`, `why` and `area`** (proto 17-19, migration 00066); the life pages' own goals (`life_record`
   `goals`) go away. No protocol bump: an older client's masked updates leave the fields alone, and a goal without a
   measure is a number.
2. **By steps** the share is done / counted live tasks of the goal: not "won't do", not a note, not an open repeating one. A
   goal made so stores 0 → 1 for older readers; one turned so keeps its numbers, so it can turn back. A check-in on it is
   INVALID.
3. **A device counts what it holds**, so it must hold every done step: the bootstrap brings those of any age for goals by
   steps, and the UPDATE that turns a goal to steps re-sends its done steps unchanged, which brings them out of the devices'
   archives. Not done for goals by a number: nobody counts their steps.
4. **A completed occurrence of a repeating step is no step** of a goal by steps: the web's `closeOccurrence` and the
   assistants' tools leave its link out. Nothing marks a copy as one, so the phones' copies count until their goal ports.
5. **− and + are `goal.press`**: today's check-in moved by a round number near 1 % of the way. Presses of a day share an undo
   step; for that a coalesced run may also change a row its entry created (ADR 0008's footprint: the undo purges it whole).
6. **A goal's page stands in two places:** `/app/goals/<id>` among the life pages, in their dress (`LifePage`'s `within`),
   and beside the sidebar in the calendar's area. `goal.open` picks by where the person is.

## Consequences

- The life pages see goals through `life/plan.ts` only. Keepsakes, balance and check-in read them there.
- A number logged offline on a goal that was turned to steps meanwhile is refused; those logged before stay.
- `web/scripts/goals-to-todopia.mjs` turns a stand's old records into goals; the column's CHECK still allows them.
