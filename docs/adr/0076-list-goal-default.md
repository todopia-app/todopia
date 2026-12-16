# ADR 0076 — A list's goal is a default the clients write into its tasks

- **Status:** accepted 2026-12-16 (the owner approved the [list goal spec](../specs/2026-12-16-list-goal-design.md),
  approach A).
- **Context:** [ADR 0069](0069-goals.md) (`Task.goal_id`, its server checks, the goal's purge); root `AGENTS.md`
  invariants 3, 4, 9.

## Context

The owner wants every task of a list (Launch) to be a step of one goal without linking each by hand. A task links to
one goal through `Task.goal_id`, read by the goal page, the calendar card, the server and the assistants' tools.

## Decision

1. **`List.goal_id`** (proto field 14, additive; a column without a foreign key) follows ADR 0069 §4 for `Task.goal_id`
   word for word: checked on CREATE and when it changes, a trashed goal reads as none, the goal's PURGE clears it on
   every list linked to it (UPDATE change rows). No protocol bump: an older client's list update is masked.
2. **It is a default, not a live link.** A client links a task to its list's goal (the list's own, else the nearest
   ancestor list's) when the task is created there without a goal (in its CREATE) or moved there without a live goal
   (an UPDATE of its own beside the move, in the same undo step, so a link refused because the goal was trashed on
   another device never rolls the move back). A note takes none. Nothing ever reads a task's goal through its list. A task with a goal keeps it;
   setting a list's goal may link its open tasks without a goal, clearing it may unlink its open steps, and changing
   it may move them to the new goal, each after a question and in the same undo step (owner 2026-12-16); done tasks
   keep their goal.
3. **The server never stamps a task by itself.** Its sync apply checks `Task.goal_id` as before; only the assistants'
   tools, which mint mutations as a client does (ADR 0072), apply the default on their creates and moves.

## Consequences

- A goal's steps are still exactly the tasks whose `goal_id` names it, on every client: no reader changes.
- The phones carry the field (their mask tables learn it) and stamp once their goal port lands; until then a task
  created on a phone in a list with a goal is not a step until it is linked on the web.
- A live link (a task's goal computed from its list) was rejected: moving a task out of the list would drop it from
  the steps silently, leaving the goal would need a third state, and every reader on three clients, the server and the
  tools would compute it.
