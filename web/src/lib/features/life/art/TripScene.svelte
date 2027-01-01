<script lang="ts">
  import Africa from './scenes/Africa.svelte';
  import Baby from './scenes/Baby.svelte';
  import Balloons from './scenes/Balloons.svelte';
  import Beach from './scenes/Beach.svelte';
  import Birthday from './scenes/Birthday.svelte';
  import Christmas from './scenes/Christmas.svelte';
  import Concert from './scenes/Concert.svelte';
  import Egypt from './scenes/Egypt.svelte';
  import Greece from './scenes/Greece.svelte';
  import Home from './scenes/Home.svelte';
  import Italy from './scenes/Italy.svelte';
  import Japan from './scenes/Japan.svelte';
  import London from './scenes/London.svelte';
  import Mountains from './scenes/Mountains.svelte';
  import NewYork from './scenes/NewYork.svelte';
  import Paris from './scenes/Paris.svelte';
  import Party from './scenes/Party.svelte';
  import Race from './scenes/Race.svelte';
  import Study from './scenes/Study.svelte';
  import Wedding from './scenes/Wedding.svelte';
  import { TRIP_PLACES, type TripPlaceId } from '../../../life/domain/trip-places';

  /** The ground runs far to the left, so the picture can stand at the right of a card of any width. */
  let { place, plane = false }: { place: TripPlaceId; plane?: boolean } = $props();

  const PICTURES = {
    japan: Japan,
    paris: Paris,
    london: London,
    italy: Italy,
    newyork: NewYork,
    africa: Africa,
    egypt: Egypt,
    greece: Greece,
    beach: Beach,
    mountains: Mountains,
    balloons: Balloons,
    birthday: Birthday,
    wedding: Wedding,
    party: Party,
    christmas: Christmas,
    concert: Concert,
    baby: Baby,
    home: Home,
    study: Study,
    race: Race
  };
  const Picture = $derived(PICTURES[place]);
</script>

<svg viewBox="0 0 400 120" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
  <Picture />
  {#if plane && TRIP_PLACES[place].isTrip}
    <g class="plane"><path d="M44 30L78 18L70 38L62 32L56 38V31Z" fill="#fff" /></g>
  {/if}
</svg>
