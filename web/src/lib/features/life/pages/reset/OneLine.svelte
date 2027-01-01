<script lang="ts">
  import { checkInOf } from '../../../../life/domain/checkin';
  import { usePlanner } from '../../../../life/planner.svelte';

  const planner = usePlanner();
  const t = $derived(planner.t.checkIn);
  const checkIn = $derived(checkInOf(planner.s, planner.now()));
</script>

<div class="int">
  <p class="ld">{t.steerLine}</p>
  <input aria-label={t.steer} placeholder={t.steerExample} value={checkIn.word ?? ''} oninput={(event) => planner.writeCheckIn({ word: event.currentTarget.value })} />
</div>

<style>
  @media (max-width: 767px) {
    .int input {
      width: 100% !important;
      font-size: 30px !important;
    }
  }
</style>
