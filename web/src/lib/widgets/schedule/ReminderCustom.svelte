<script lang="ts">
  import { formatTime } from "../../core/time";
  import { reminderCode, type Reminder, type ReminderKind } from "../../model/reminders";
  import { Button, Segmented, TextInput } from "../../ui";
  import TimeField from "../../ui/TimeField.svelte";

  // The custom form of the reminders editor (M5c spec §8.1), its own lazy chunk: a rare path that
  // would otherwise put the time field into the settings screen's and the date panel's reminders
  // chunks. Timed: an amount and a unit ("before"; at most 28 days); all-day: days before (0–28) and a
  // time of day. `onadd` runs inside the Add click. A reminder the list already has, or one out of
  // bounds, cannot be added and says why.
  let {
    kind,
    present,
    hour12,
    onadd,
  }: {
    kind: ReminderKind;
    /** The codes the list already has. */
    present: ReadonlySet<string>;
    hour12: boolean;
    onadd: (r: Reminder) => void;
  } = $props();

  type Unit = "minutes" | "hours" | "days";
  const UNITS: { value: Unit; label: string }[] = [
    { value: "minutes", label: "Minutes" },
    { value: "hours", label: "Hours" },
    { value: "days", label: "Days" },
  ];
  const FACTOR: Record<Unit, number> = { minutes: 1, hours: 60, days: 1440 };
  const MAX_DAYS = 28;
  const WHOLE = "Whole numbers only";
  const STEP = 15;
  const suggestions = $derived(Array.from({ length: 1440 / STEP }, (_, i) => ({ minute: i * STEP, label: formatTime(i * STEP, hour12) })));

  let amount = $state("1");
  let unit = $state<Unit>("hours");
  let daysBefore = $state("1");
  let minute = $state(540);

  // A number input binds a number (null while empty), whatever `TextInput`'s type says.
  const numberOf = (v: unknown) => (v === null || v === undefined || String(v).trim() === "" ? NaN : Number(v));

  /** What the form says, and why it cannot be added (nothing while a field is still empty). */
  const form = $derived.by((): { reminder?: Reminder; problem?: string } => {
    let r: Reminder;
    if (kind === "timed") {
      const n = numberOf(amount);
      if (Number.isNaN(n)) return {};
      if (!Number.isInteger(n) || n < 0) return { problem: WHOLE };
      if (n * FACTOR[unit] > MAX_DAYS * 1440) return { problem: `At most ${MAX_DAYS} days` };
      r = { kind, beforeMin: n * FACTOR[unit] };
    } else {
      const d = numberOf(daysBefore);
      if (Number.isNaN(d)) return {};
      if (!Number.isInteger(d) || d < 0) return { problem: WHOLE };
      if (d > MAX_DAYS) return { problem: `At most ${MAX_DAYS} days` };
      r = { kind, daysBefore: d, minute };
    }
    return present.has(reminderCode(r)) ? { problem: "Already added" } : { reminder: r };
  });
</script>

<div class="custom">
  {#if kind === "timed"}
    <div class="number">
      <TextInput bind:value={amount} autofocus type="number" attrs={{ "aria-label": "Amount", min: 0, inputmode: "numeric" }} />
    </div>
    <Segmented label="Unit" options={UNITS} value={unit} onselect={(u) => (unit = u)} />
    <span class="word">before</span>
  {:else}
    <div class="number">
      <TextInput bind:value={daysBefore} autofocus type="number" attrs={{ "aria-label": "Days before", min: 0, max: MAX_DAYS, inputmode: "numeric" }} />
    </div>
    <span class="word">days before, at</span>
    <div class="time">
      <TimeField label="At" value={minute} {hour12} {suggestions} onchange={(m) => (minute = m)} />
    </div>
  {/if}
  <Button variant="secondary" disabled={form.reminder === undefined} onclick={() => form.reminder && onadd(form.reminder)}>Add</Button>
  {#if form.problem !== undefined}<p class="hint" role="status">{form.problem}</p>{/if}
</div>

<style>
  .custom {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--space-2);
    font-size: var(--text-15);
  }
  .number {
    width: 4rem;
  }
  .time {
    width: 6rem;
  }
  .word {
    display: flex;
    align-items: center;
    min-height: 2rem;
    color: var(--muted-foreground);
  }
  .hint {
    flex-basis: 100%;
    margin: 0;
    color: var(--muted-foreground);
    font-size: var(--text-15);
  }
</style>
