<!-- The faces of the day and the month they fill. -->
<script lang="ts">
  import { journalDays } from "../../lib/life/domain/journal";
  import { usePlanner } from "../../lib/life/planner.svelte";
  import MoodMonth from "../../lib/features/life/pages/journal/MoodMonth.svelte";
  import Moods from "../../lib/features/life/today/Moods.svelte";

  const planner = usePlanner();
  const entries = $derived(journalDays(planner.s));
</script>

<div class="two">
  <section class="card mood">
    <h3>{planner.t.journal.feels}</h3>
    <Moods />
    <textarea rows="5" aria-label={planner.t.journal.rest} placeholder={planner.t.journal.start} value={planner.s.today.text} oninput={(event) => planner.writeToday({ text: event.currentTarget.value })}></textarea>
  </section>
  <MoodMonth {entries} day={planner.s.day} onpick={() => {}} />
</div>

<style>
  .two {
    display: grid;
    gap: 15px;
  }
  .mood {
    display: grid;
    grid-template-rows: auto auto 1fr;
    gap: 14px;
  }
  textarea {
    resize: none;
  }
  @media (min-width: 900px) {
    .two {
      grid-template-columns: 1.15fr 1fr;
    }
  }
</style>
