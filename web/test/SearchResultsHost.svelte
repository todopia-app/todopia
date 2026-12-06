<script lang="ts">
  import type { ComponentProps } from "svelte";
  import type { SelectionItem } from "../src/lib/commands";
  import type { SearchResult } from "../src/lib/search";
  import SearchResults from "../src/lib/features/sidebar/SearchResults.svelte";

  // Owns `doneOpen` and `answer` and binds them, as `Sidebar` does (plan R15), so the browser tests
  // drive `SearchResults` the way the app does.
  let props: Omit<ComponentProps<typeof SearchResults>, "doneOpen" | "answer"> = $props();

  let doneOpen = $state(false);
  let answer = $state.raw<SearchResult | undefined>();
  let inner = $state<{
    focusFirst(): boolean;
    openFirst(): void;
    step(by: 1 | -1): SelectionItem | undefined;
    rangeTo(anchor: string, to: string): SelectionItem[] | undefined;
  }>();

  export const focusFirst = (): boolean => inner?.focusFirst() ?? false;
  export const openFirst = (): void => inner?.openFirst();
  export const step = (by: 1 | -1): SelectionItem | undefined => inner?.step(by);
  export const rangeTo = (anchor: string, to: string): SelectionItem[] | undefined => inner?.rangeTo(anchor, to);
</script>

<SearchResults bind:this={inner} bind:doneOpen bind:answer {...props} />
