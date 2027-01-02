# A goal's description

Status: approved by the owner 2027-01-02. Changes the `why` of [one goal](2027-01-01-one-goal-design.md).

**Why.** A goal is a few words ("100 sales"), and weeks later its owner no longer remembers what exactly was meant. The one
field that could say it, "Why it matters to you", was a single line inside the Edit dialog, and nothing on the goal's page
said that it was there.

**Approaches.** (1) *Chosen:* that field becomes the Description: same storage, new name, room and place. (2) A second field
beside it: two fields for nearly the same words, and a person has to choose between them. (3) Only show the old field on the
page: its name still asks for a reason, not for a meaning.

**What it is.**

- Plain text with line breaks, 0–5000 characters, no Markdown. It is stored in `Goal.why` (the wire name stays: additive only);
  what was written there is now the description.
- **On the goal's page**, both places: under the name, in plain type. Four lines, then "Show more" / "Show less". A press turns
  it into a field in its place; leaving it, `Esc` or `⌘Enter` saves (one undo step). Empty: a quiet "Add a description…".
  Without access it reads only.
- **In the goal's dialog:** a field of several lines. `Enter` is a new line, `⌘Enter` submits.
- **On a Goals card:** its first two lines, no quotation marks.
- **AI assistants** read and write it as before, as `why`, described to them as the description.

**Not here:** Markdown, attachments, the phones (they do not show it yet).
