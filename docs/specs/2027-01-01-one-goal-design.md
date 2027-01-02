# One kind of goal

- **Status:** the direction was chosen by the owner 2027-01-01 ("one goal", its steps are tasks); approved by him the same day with its mockup.
  Rules marked *(call)* are the agent's and his to change.
- **Changes:** [life pages](2026-12-31-life-design.md) §3 (its goals were kept beside todopia's), [goals](2026-12-13-goals-design.md),
  [ADR 0069](../adr/0069-goals.md).

## 1. Why

There are two kinds of goals. Those of the life pages have a reason, a life area and steps or a count, but their steps are no
tasks: they never reach the calendar, the sidebar or the AI assistants. Those of todopia have a road, a history and real tasks
as steps, but no reason, no area, need a number, and open inside the calendar. A person meets both on one page and cannot tell
why.

**Success:** a person makes a goal without choosing a kind of object, gives a step a date, and finds it in the calendar and
among today's three.

**Anti-goals:** a third kind; a longer form than today's; a calendar-only person losing anything; steps flooding Today.

**Why now:** the life pages are not released, so no user's goal has to be converted. After the release it would.

## 2. Approaches

1. **todopia's goal grows** a reason, a life area and a way to be measured; the life pages' goal goes away (picked). One store,
   one history, steps are tasks. Touches the protocol, the server and the assistants' tools.
2. One look over two stores: quicker, but the steps stay outside the calendar and every reader has to know both.
3. Only goals with a number: loses "Open my own studio".

## 3. What a goal is

Three fields are added to `Goal` (additive, one migration):

| field | meaning |
|---|---|
| `measure` | `NUMBER` (0, as every goal today) or `STEPS` |
| `why` | its description, 0–5000 characters ([2027-01-02](2027-01-02-goal-description-design.md); first a reason of 500) |
| `area` | a life area's id, or "" |

- **By steps:** the share is done steps / all steps. A step is a task linked by `goal_id` that is neither trashed, "won't do" nor
  a note. A repeating task is listed but not counted: it never ends *(call)*. No steps: 0 %. All done: reached; a new step opens
  it again. Start, target, unit, milestones and check-ins are not used; a goal *made* by steps stores `start_value = 0`,
  `target_value = 1`, so an older client reads it without an error; one *turned* to steps keeps its numbers. The server refuses
  a check-in on it. A device counts the done steps of any age: the bootstrap brings them, and a goal turned to steps sends
  them again (a done task otherwise leaves the device's store after 90 days, ADR 0014). The completed occurrence of a
  repeating step is no step of such a goal (the web and the assistants' tools leave its link out; the phones with their port).
- **By a number:** as today: start, target, unit, milestones, check-ins, pace and forecast. It may have steps too; they do not
  move the number.
- **The measure can be changed later** in the form. Check-ins and steps are kept, so changing back loses nothing.
- **Colour:** the goal's own; a new goal takes its area's. The icon is the area's. A goal without an area has a flag.
- **Deadline:** a date, as today. The free text of the life pages ("autumn") goes away.

`life_record`'s `goals` collection is removed from the web app and the server.

## 4. Where it is seen

**The Goals page** (the flag in the menu) shows every goal as today's card: area, deadline, name, reason, ring.
- *Steps:* the next open steps, five at most, then the last two done ones, "4 more" opens the goal. A step shows its date quietly
  if it has one. Ticking is the calendar's own tick. Its name opens the task, where a date can be set. "Add a step" makes a task.
- *Number:* value, target, bar, − and +. Each press logs today's value, one check-in a day; several presses in a row are one undo
  step. The size of a press is a round number near 1 % of the way (1 km of 100, $50 of $4,200), never below 1 for a whole-number
  goal *(call)*.
- The order is the sidebar's. "By area" groups them, with a group for those without one. The second section, "Goals with a
  number", is gone.

**A goal's own page** is todopia's goal page, dressed as the life pages are: `/app/goals/<id>`, the flag lit in the menu,
"← Goals". It shows name, area, deadline and reason. A number has its big value, the road, steps and history; steps have the ring
and the whole list, open then done, in the person's order.

**From the calendar's sidebar** a goal still opens beside the sidebar, as today, because tasks are dragged from there into its
steps. It is the same page with "← Calendar" *(call)*.

**One form**, from the Goals page, the sidebar, `⌘K` and a life area: name, why, area, deadline, *Steps | Number*. A number adds
"now", "target" and "unit"; "More" holds milestones, the value at the start and its day. Steps come first and are the default.

**Words:** goals are made and reached, not planted and harvested, in 29 languages, as the habits' words already are ("New goal",
"Add", "6 goals, 1 reached"). The page's own heading stays.

**Elsewhere:** the sidebar's ring and the pinned pill show "2 / 5" for steps; life areas, the weekly check-in and the keepsakes
read these same goals.

**Later on Today** is the Inbox's undated tasks, and steps are born in the Inbox. So that five steps of a goal do not fill it,
Later shows only the next open step of each goal *(call)*.

## 5. AI assistants

Their tools read and write `measure`, `why` and `area`; a goal may be made with its steps in one call; a number given to a goal
by steps answers with what to do instead (no tool logs a number, as before). Undo of an assistant's change works as for other fields.

## 6. What does not change

Goals of todopia's users today: all are `NUMBER` without a reason or an area, and look and count as before. Android and iOS skip
goals and go on doing so. The list's default goal (ADR 0076) stays. A calendar-only person loads nothing more.

## 7. Order of work

1. Protocol, migration, server rules, the assistants' tools, with tests.
2. The model on the web (share, the press of − and +), the one form.
3. The Goals page, the goal's page in both places, areas, check-in, keepsakes, Later.
4. The life pages' own goals leave: domain, records, words, server collection. The filled example makes real goals with tasks.
   A script turns the goals of the development stand into the new ones.
5. All 16 themes, phone, 29 languages; full check.

It starts when the accounts and "Just these three" have landed, since they touch the same files.

## 8. Tests

The share (won't do, notes, trashed, repeating, none), both measures and the change between them, − and + on one day and across
midnight, a goal from an older client, the server's validation and its refusal of a check-in, the assistants' tools, convergence
of two devices, and one e2e flow: make a goal, add a step, give it a date, see it in the calendar and on Today, tick it there, see
the goal move, undo.

## 9. As built (2027-01-01)

- An area's goal wears the area's own colour on the pages while its hue is the area's (`AREA_HUES`); Play and Craft share blue.
- The colour is changed in Edit, not asked for in the new form. Without an area a new goal takes the hue after the newest's.
- From a page the form closes on the goals; from the calendar the new goal opens, as before.
- A goal's page writes the deadline as a day, a card as a month.
