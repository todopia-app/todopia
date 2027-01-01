<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { daysBetween, parseDay } from '../../../life/domain/dates';
  import { ANYWHERE, placeOf, TRIP_PLACES, tripSky, type TripPlace } from '../../../life/domain/trip-places';
  import { pauseOffScreen } from '../art/pause';
  import TripScene from '../art/TripScene.svelte';
  import { usePlanner } from '../../../life/planner.svelte';
  import CountdownForm from './CountdownForm.svelte';

  const planner = usePlanner();
  const t = $derived(planner.t.countdown);
  /** A day that is over makes room for the next one. */
  const trip = $derived.by(() => {
    const { trip: planned, day } = planner.s;
    return planned && daysBetween(day, planned.date) >= 0 ? planned : null;
  });
  const sleeps = $derived(trip ? daysBetween(planner.s.day, trip.date) : 0);
  const place = $derived(trip ? placeOf(trip, planner.speech.capture?.pictures) : ANYWHERE);
  const look = $derived<TripPlace>(TRIP_PLACES[place]);

  let isEditing = $state(false);
  function edit() {
    isEditing = true;
  }
</script>

<section class={['card trip', { none: !trip }]} data-night={look.isNight} style:--sky={tripSky(look)} style:--on-sky={look.ink} {@attach pauseOffScreen}>
  <TripScene {place} plane={trip !== null} />
  {#if trip}
    <h2>{trip.t}</h2>
    <p class="cap">{planner.f.longDate(parseDay(trip.date), true)}</p>
    <strong>{#if sleeps}{sleeps}<small>{t.sleeps(sleeps)}</small>{:else}{t.today}{/if}</strong>
  {:else}
    <h2>{t.title}</h2>
    <span class="rnd"><Plus size={18} /></span>
  {/if}
  <button type="button" class="hit" aria-label={trip ? t.change(trip.t) : t.add} disabled={planner.locked} onclick={edit}></button>
</section>
{#if isEditing}<CountdownForm {trip} onclose={() => (isEditing = false)} />{/if}
