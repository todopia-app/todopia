<script lang="ts">
  import type { Commands } from "../src/lib/commands";
  import { CALENDAR_MIN_WIDTH, SIDEBAR_MIN_WIDTH } from "../src/lib/model/sidebar-view";
  import SidebarResizer from "../src/app/SidebarResizer.svelte";
  import type { AppSidebarView } from "../src/app/sidebar-view.svelte";

  // `Shell`'s wiring of the handle: the live width, the `--sidebar-w` variable and a stand-in panel
  // that takes it, so the browser tests drive `SidebarResizer` the way the app does.
  let { commands, view }: { commands: Commands; view: AppSidebarView } = $props();

  let live = $state<number>();
  const slotWidth = $derived(`max(${SIDEBAR_MIN_WIDTH}px, min(${live ?? view.width}px, 100vw - ${CALENDAR_MIN_WIDTH}px))`);
</script>

<div class="body" style:--sidebar-w={slotWidth}>
  <main data-testid="main">Calendar</main>
  <SidebarResizer {commands} width={live ?? view.width} onlive={(px) => (live = px)} />
  <aside data-testid="panel"></aside>
</div>

<style>
  .body {
    display: flex;
    height: 400px;
  }
  main {
    flex: 1;
    min-width: 0;
  }
  aside {
    flex: none;
    box-sizing: border-box;
    width: var(--sidebar-w, 320px);
    border-left: 1px solid #888;
  }
</style>
