<script lang="ts" module>
  import { commandDefs, createRegistry } from "../lib/commands";

  // One registry for the app's lifetime; each engine gets its own `Commands` runtime from it.
  const registry = createRegistry(commandDefs);
</script>

<script lang="ts">
  import { flushSync, onDestroy, onMount, tick, untrack } from "svelte";
  import type { AuthClient } from "../lib/auth";
  import {
    createCommands,
    isApplePlatform,
    loadConvert,
    loadDuplicate,
    loadGoalStep,
    loadListSet,
    loadQuestions,
    loadRareSteps,
    type AskOptions,
    type CheckoutPlan,
    type CommandId,
    type ConfirmOptions,
    type Overlay,
    type Pane,
    type PickListOptions,
    type Route,
    type SelectionGroup,
    type SelectionItem,
    type SelectionSurface,
    type SidePanel,
    type UiPorts,
  } from "../lib/commands";
  import { site } from "../lib/core/site";
  import { loadUuid5 } from "../lib/core/uuid5-chunk";
  import { AccountMenu } from "../lib/features/account";
  import { Calendar, loadBand, loadDraft, loadNight, loadTaskMenu } from "../lib/features/calendar";
  import { Sidebar, loadGoalRows, loadOutsideZone, loadTagGroupRow, loadTreeKeys, preloadSearch } from "../lib/features/sidebar";
  import { createAccess } from "../lib/model/access.svelte";
  import type { Account } from "../lib/model/account.svelte";
  import { createAttachments, type AttachmentsEnv } from "../lib/model/attachments.svelte";
  import type { DragItem } from "../lib/model/drop";
  import { pinnedGoals } from "../lib/model/goal";
  import { createNotifications } from "../lib/model/notifications.svelte";
  import { preferences } from "../lib/model/settings";
  import type { AddTarget } from "../lib/model/sidebar";
  import { CALENDAR_MIN_WIDTH, SIDEBAR_MIN_WIDTH } from "../lib/model/sidebar-view";
  import { inboxId } from "../lib/model/tasks";
  import { createSearch } from "../lib/search";
  import type { SyncEngine } from "../lib/sync";
  import { Icon, IconButton, Segmented, ToastHost, holdTab, inputMode, loadFloating, loadTabOrder, loadTooltips, onBack, onDayClosed, setTabNavigation, trackInputMode, type SegmentedOption } from "../lib/ui";
  import { createDropZones, formatShortcut, loadCommandMenu } from "../lib/widgets";
  import { createCalendarView } from "./calendar-view.svelte";
  import { loadHosts } from "./confirm-chunk";
  import { createEditorPort } from "./editor-port.svelte";
  import { createEventPort } from "./event-port.svelte";
  import { deviceZone } from "../lib/core/time";
  import type { ConnectNotice } from "../lib/model/connect-result";
  import ListsSheet, { LISTS, STRIP_PX, type SheetAt } from "./ListsSheet.svelte";
  import OverlayHost from "./OverlayHost.svelte";
  import { createNotices, linkResult } from "./notices.svelte";
  import { computerNotice, onFirstTask } from "./first-task";
  import { loadPalette } from "./palette-chunk";
  import { createPanel, guardPanel } from "./panel.svelte";
  import { preloadAllWhenIdle, preloadWhenIdle, releasePreloads } from "./preload";
  import { loadMessages, rejectNotice } from "./reject";
  import { revealQuery } from "./reveal";
  import { createRouter } from "./router.svelte";
  import { take } from "./connect-intent";
  import { loadSelectionBar } from "./selection-bar-chunk";
  import { loadedMotto, loadMotto } from "./motto-chunk";
  import MascotSlot from "./MascotSlot.svelte";
  import { loadedPinnedGoals, loadPinnedGoals } from "./pinned-goals-chunk";
  import { loadAppIcon } from "./theme-icon-chunk";
  import { THEMES } from "../lib/ui/themes/catalog";
  import { applyTheme } from "./theme-apply";
  import { syncThemeColor } from "./theme-color";
  import { applyCursorSize } from "../lib/ui/cursor-size";
  import { loadThemeWindow } from "./theme-window-chunk";
  import { loadOnboarding } from "./onboarding-chunk";
  import { loadTour, shouldAutoOpenTour } from "./tour-rule";
  import { readThemeMirror, safeLocalStorage, safeSessionStorage, writeThemeMirror } from "./theme-mirror";
  import { createSystemScheme, createThemeApplier, shouldWriteMirror, themeTarget } from "./theme.svelte";
  import { loadSettings } from "./settings-chunk";
  import { createCompletionCue, createDayClosedCue, createPreviewCue } from "./completion-cue";
  import { loadSound, loadedSound } from "./sound-chunk";
  import { createSelection, guardSelection } from "./selection.svelte";
  import { loadResizer } from "./resizer-chunk";
  import { createSidebarView } from "./sidebar-view.svelte";
  import { syncLabel } from "./sync-label";
  import TaskEditorHost from "./TaskEditorHost.svelte";
  import EventPopoverHost from "./EventPopoverHost.svelte";
  import { createHeadingFolds } from "./heading-folds";
  import { loadTrash } from "./trash-chunk";
  import { loadedGoals, loadGoals } from "./goal-chunk";
  import { lang, mirrorLanguage, t } from "../lib/core/i18n";
  import type { LifePage as LifePageId } from "../lib/life/pages";
  import { isWide, lastPage, rememberPage, rememberWide, tabThenDevice } from "./last-page";
  import { earlyKeys } from "./early-keys.svelte";
  import { loadLife } from "./life-chunk";
  import NavBar from "./nav/NavBar.svelte";
  import NavRail from "./nav/NavRail.svelte";
  import { loadBillingBar } from "./billing-chunk";

  // The signed-in app (spec M1c §4.4): top bar, the main area (the calendar, M3a) with the
  // list sidebar, or the settings screen; the router; the `Commands` of the current engine and
  // the UI ports they use; the global keyboard listener; notices.
  let {
    account,
    auth,
    storage = safeLocalStorage() ?? null,
    demo = false,
    scene,
    calendarOpenOn,
  }: {
    account: Account;
    auth: AuthClient;
    /** Every per-device key goes through it (`tp.theme`, `tp.calendar`, `tp.sidebar`, `tp.palette.recent`, `tp.push`); `null` = none. */
    storage?: Storage | null;
    /** The live demo at `/app/demo` (ADR 0042): a local engine, no account, no device storage. */
    demo?: boolean;
    /** A demo that plays a scene for the landing's Features (`app/demo/scenes`): `offers` names the commands that need the
     *  server and are there all the same: the scene answers their requests itself; `attachments` is where its pictures come from. */
    scene?: { offers: readonly string[]; attachments: AttachmentsEnv; pages?: boolean };
    /** The left day the calendar opens on (the demo's week, owner 2026-11-26); absent: today, or its week in Week. */
    calendarOpenOn?: (today: number, days: number) => number;
  } = $props();
  // Both are fixed for the life of this Shell (one mount per account or demo).
  const device = untrack(() => storage);
  /** This device's folded headings of descriptions (owner 2026-11-24). */
  const headingFolds = createHeadingFolds(device);
  const isDemo = untrack(() => demo);
  const pageStore = tabThenDevice(isDemo ? null : (safeSessionStorage() ?? null), device);
  const staged = untrack(() => scene);

  // The result of an OAuth link flow comes in the start URL (`/app?linked=` / `?error=`): read it
  // first, then drop the query.
  const link = linkResult(location.search);
  // A notification's click with no app window open starts here with `?task=<id>[&occ=<date>]` (M5c R24).
  let revealing = revealQuery(location.search);
  // The landing's plan (`?plan=`, billing spec §5.5), raw: its checkout opens once billing's chunk has loaded (below).
  let pendingPlan = new URLSearchParams(location.search).get("plan");
  // A mount that starts on a plan's checkout never opens the welcome tour by itself: it would flash before the paywall
  // and come back after it.
  const startedOnPlan = pendingPlan !== null;
  const router = createRouter(window, isDemo ? "/app/demo" : "/app/", staged?.pages, () => lastPage(pageStore));
  onDestroy(router.dispose);
  if (location.search) history.replaceState(history.state, "", location.pathname + location.hash);
  // A consent request remembered before the sign-in (`connect-intent.ts`, AI assistants spec §1.2) opens its route, once.
  const asked = isDemo ? undefined : take();
  if (asked) router.navigate({ name: "connect", request: asked });

  const notices = createNotices();
  onDestroy(notices.dispose);
  if (link) notices.push(link.notice);
  // A newly linked provider changes `me()` (the settings screen reloads it anyway when opened).
  onMount(() => {
    if (link?.refresh) void account.refreshMe();
  });
  // The server needs a newer build (billing spec §5.3): the engine halted and keeps edits locally until a reload.
  $effect(() => {
    if (account.upgradeRequired)
      untrack(() => notices.push({ message: t("todopia was updated — reload to continue"), action: { label: t("Reload"), command: "app.reload" } }));
  });

  // Pointer or keyboard on <html> (`data-input`): the focus rings and selection outlines are for the keyboard.
  // Before the plan is built, not once it is mounted: an attribute that comes to <html> then styles every element again.
  onDestroy(trackInputMode());

  // The sidebar's resize handle too: mounted once its chunk has loaded.
  let Resizer = $state<typeof import("./SidebarResizer.svelte").default>();
  const mountResizer = () => loadResizer().then((m) => (Resizer = m.default));

  // The selection bar (multi-selection §8, R13) is a lazy chunk too: preloaded when idle, and loaded at the
  // first multi-set otherwise (see `group` below); mounted once loaded.
  let SelectionBar = $state<typeof import("./SelectionBar.svelte").default>();
  const mountBar = () => loadSelectionBar().then((m) => (SelectionBar ??= m.default));
  /** How far the toasts stand above the selection bar while it shows (its `lift`), 0 otherwise. */
  let toastLift = $state(0);

  // Lazy chunks preloaded one per idle turn in interaction-priority order (search, menus, palette,
  // drafts & keyboard helpers first; secondary panels and rare actions last).
  preloadAllWhenIdle([
    preloadSearch,
    loadFloating,
    loadCommandMenu,
    () => loadTooltips((k) => formatShortcut(k, isApplePlatform())),
    loadTabOrder,
    loadPalette,
    loadDraft,
    loadTreeKeys,
    loadTagGroupRow,
    loadGoalRows,
    loadOutsideZone,
    loadBand,
    loadTaskMenu,
    loadSound,
    loadDuplicate,
    loadUuid5,
    loadConvert,
    loadListSet,
    loadGoalStep,
    loadQuestions,
    loadRareSteps,
    loadMessages,
    mountBar,
    mountResizer,
    loadSettings,
    loadTrash,
    loadGoals,
  ]);

  // The motto line (Motto 2026-11-20) is a lazy chunk too, loaded at once (not at idle: it is always in view),
  // rendered in the calendar toolbar's centre on a wide screen once loaded; `motto.edit` awaits it.
  let Motto = $state<typeof import("./Motto.svelte").default | undefined>(loadedMotto()?.default);
  let mottoLine = $state<{ edit(): Promise<void> }>();
  const mountMotto = () => loadMotto().then((m) => (Motto ??= m.default));
  onMount(() => void mountMotto().catch(() => {}));
  async function editMotto() {
    await mountMotto();
    await tick();
    await mottoLine?.edit();
  }

  // This browser's notifications (M5c R16, R24), handed to commands as `ctx.notifications`. The zone
  // write is `settings.timeZone` (A5, A39): only ever after an await or from an event, never inside a run.
  const notifications = createNotifications({
    userId: () => account.account?.userId,
    storedZone: () => {
      const u = account.account?.userId;
      return u === undefined ? undefined : account.engine?.settingsOf(u)?.timezone;
    },
    writeZone: (zone) => void runtime?.commands.run("settings.timeZone", { zone }),
    storage: device,
  });
  // A click in an open window reaches it through the push chunk (A21), which `listen` loads at once
  // when on (Task 5 review M2); the re-registration (A36) waits for idle. The demo has no push at all.
  if (!isDemo) notifications.listen((t) => reveal(t));
  // A sign-out unmounts this Shell; the next sign-in mounts another with its own controller (Task 10 review I1).
  onDestroy(() => notifications.dispose());
  if (!isDemo) preloadWhenIdle(() => notifications.refresh());

  // The sidebar's per-device view state, handed to commands as `ctx.view`.
  const view = createSidebarView(device);

  // Narrow = under the 768 px breakpoint; one pane at a time there (the other stays mounted,
  // `hidden`). The commands read this state through `ui.layout()`; the top bar's switch runs them.
  const narrowQuery = typeof matchMedia === "function" ? matchMedia("(max-width: 767px)") : undefined;
  let narrow = $state(narrowQuery?.matches ?? false);
  // A phone opens on the calendar, the demo's too (owner 2026-12-23); a scene of the landing on the lists (`demo/scenes`).
  let pane = $state<Pane>(staged ? "lists" : "calendar");
  /** The lists under a phone's calendar (`ListsSheet`): open, and a task of theirs dragged over the calendar. */
  let sheetOpen = $state(false);
  let sheetAway = $state(false);
  let sheetDrag = $state(false);
  let listsSheet = $state<ListsSheet>();
  const onNarrowChange = (e: MediaQueryListEvent) => (narrow = e.matches);
  narrowQuery?.addEventListener("change", onNarrowChange);
  onDestroy(() => narrowQuery?.removeEventListener("change", onNarrowChange));

  // The right panel (lists, backlog, trash) as a wide screen's slot: hidden by the stored flag (a
  // narrow screen always has its Lists pane), `slotWidth` its width (the panel's `--sidebar-w`). A drag shows its width live
  // (`liveWidth`, once a frame) and commits it on release through the command; the CSS keeps the
  // calendar beside the side menu (`--nav-w`) at least 360 px and the panel within 240-560 (the same bounds as the handle's).
  const slotHidden = $derived(!narrow && view.hidden);
  let liveWidth = $state<number>();
  const slotWidth = $derived(
    `max(${SIDEBAR_MIN_WIDTH}px, min(${liveWidth ?? view.width}px, 100vw - var(--nav-w) - ${CALENDAR_MIN_WIDTH}px))`,
  );

  // The calendar's per-device view state, handed to commands as `ctx.calendar` (Day on a narrow
  // first run).
  const calendar = createCalendarView(narrowQuery?.matches ?? false, device);

  // The task editor's target (spec M2c §6.2, §6.5): changes apply in a microtask, after the mounted
  // editor's flush; `TaskEditorHost` renders it.
  const editor = createEditorPort();

  // The selection (M4c spec §4, ADR 0015; ADR 0023): the tasks the keyboard acts on, a set with a
  // primary. Set and cleared by focus and presses (`track`, the window listeners below), by `j` / `k`
  // (`stepSelection`), by every editor open (`adopt`) and by a command consuming a selected
  // occurrence (`select`, `follow`, M5b A21); cleared on a route or engine change; an item leaves it
  // when its task is trashed or gone and when its occurrence of a repeating task stops being one (R14).
  // A Shift-click range runs over the sidebar's row order (`rangeTo`: `app` owns none). A ⌘ / Shift
  // gesture builds on a lone calendar item only when it is seen: marked, or in keyboard mode (its ring).
  const selection = createSelection({
    range: (anchor, to) => sidebar?.rangeTo(anchor, to),
    listRange: (anchor, to) => sidebar?.listRangeTo(anchor, to),
    keyboard: () => inputMode() === "keyboard",
  });
  // What the commands read (`UiPorts.selection`): the selection with its mark (`Selection.marked`), one object
  // while neither changes.
  const subject = $derived(selection.marked && selection.current ? { ...selection.current, marked: true as const } : selection.current);

  // The side panel (M5a spec §4.4, A1): the lists, the backlog (the sidebar's mode) or the trash in
  // the sidebar's slot. Reset to the lists when the route leaves home and on an engine change.
  const panel = createPanel();

  type QuestionHost = { confirm(o: ConfirmOptions): Promise<boolean>; ask(o: AskOptions): Promise<string | undefined> };
  let confirmHost = $state<QuestionHost>();
  // The secondary dialog and panel hosts (`ConfirmHost`, `ListPickerHost`, `SettingsHost`, `TrashHost`)
  // live in one lazy chunk: preloaded when idle, mounted once loaded; a dialog request before that
  // awaits it, and visiting settings or trash loads it immediately.
  let Hosts = $state<typeof import("./hosts")>();
  const mountHosts = () => loadHosts().then((m) => (Hosts ??= m));
  preloadWhenIdle(mountHosts);
  $effect(() => {
    if ((route.name === "settings" || panel.current === "trash") && !Hosts) void mountHosts().catch(() => {});
  });
  // A dialog's chunk could not load (offline: before the hosts' idle preload, or the consent route's chunk): say so
  // instead of doing nothing silently.
  const cantOpen = () => notices.push({ message: t("Couldn't open the dialog. Check your connection and try again."), tone: "error" });
  async function ensureHosts(): Promise<boolean> {
    if (Hosts) return true;
    try {
      await mountHosts();
    } catch {
      // The dialog is answered as cancelled.
      cantOpen();
      return false;
    }
    await tick();
    return true;
  }
  let pickerHost = $state<{ pickList(o: PickListOptions): Promise<string | null | undefined> }>();
  let listCoverHost = $state<{ open(listId: string): void }>();
  // A header focus asked before the hosts chunk has mounted `TrashHost` waits for its `bind:this`
  // (the host itself then keeps it until the trash chunk has mounted the panel); leaving the trash
  // first drops it. `$state`, read first: the effect must track it to run again when it is set.
  let pendingTrashFocus = $state(false);
  $effect(() => {
    if (!pendingTrashFocus) return;
    if (panel.current !== "trash") return void (pendingTrashFocus = false);
    const host = trashHost;
    if (!host) return;
    pendingTrashFocus = false;
    selection.quietly(() => host.focusHeader());
  });
  let overlayHost = $state<{ pickDate(o: { title: string }): Promise<number | undefined> }>();
  let sidebar = $state<{
    focusSearch(): void;
    openTaskDraft(group?: AddTarget, top?: true): void;
    openSubtaskDraft(parentId: string): void;
    focusTaskTitle(id: string): void;
    startNewList(parentId: string | null): void;
    focusListName(id: string): void;
    focusTagName(id: string): void;
    focusListRow(id: string): void;
    stepSelection(by: 1 | -1): SelectionItem | undefined;
    rangeTo(anchor: string, to: string): SelectionItem[] | undefined;
    listRangeTo(anchor: string, to: string): string[] | undefined;
    focusHeader(): void;
    leaveSearch(): void;
    inboxCount(): number;
  }>();
  let trashHost = $state<{ focusHeader(): void }>();
  /** The top bar's slot for the calendar's toolbar (wide screens). */
  let barCalendar = $state<HTMLElement>();
  let calendarHost = $state<{ focusScroller(): void; keepAbove(y: number, top: number): void; stepSelection(by: 1 | -1): SelectionItem | undefined; openDraftAtSlot(): void }>();

  let editorHost = $state<{
    focusTitle(id: string): boolean;
    inCalendar(): boolean;
    selectedImage(): ReturnType<UiPorts["selectedImage"]>;
    selectedAttachment(): ReturnType<UiPorts["selectedAttachment"]>;
    attach: UiPorts["attach"];
  }>();

  // The open overlay (the palette or the shortcut sheet): one at a time, showing one replaces the
  // other. `OverlayHost` renders it; it closes on a route change and on an engine change (below).
  let overlay = $state<Overlay | null>(null);
  // The open goal page's goal (goals spec §6.2): the `goals` chunk's `GoalHost` shows it in the calendar's area, the
  // calendar stays mounted under it, hidden. `logAsk` is the last `ui.logProgress` request (a new object each time),
  // the page's to answer; opening or closing a page drops it, so a later page never answers an old one. The chunk is
  // preloaded when idle and loaded when a goal opens (R13); until it arrives the area says so, with Retry after a failure.
  let openedGoal = $state<string | undefined>();
  let logAsk = $state.raw<{ goalId: string }>();
  let Goals = $state.raw<typeof import("../lib/features/goals")>();
  let goalsFailed = $state(false);
  // The goal dialog (goals plan Task 9): the chunk's `GoalDialog`, asked for by `ui.goalDialog` with or without the page
  // open; the chunk loads first when it is not in (a failed load says so).
  let goalAsk = $state.raw<Parameters<UiPorts["goalDialog"]>[0]>();
  /** The goal in view: beside the sidebar, or on a page of its own among the life pages (`/app/goals/<id>`, ADR 0100). */
  const pageGoal = $derived(router.route.name === "page" ? router.route.goal : undefined);
  function mountGoals() {
    goalsFailed = false;
    loadGoals().then(
      (m) => (Goals = m),
      () => (goalsFailed = true),
    );
  }
  $effect(() => {
    if ((openedGoal ?? pageGoal) !== undefined && !Goals && !loadedGoals()) untrack(mountGoals);
  });
  // The external event whose popover is open (`openEvent`, spec 2026-11-27 §5.4); the task editor opening closes it.
  const events = createEventPort();
  $effect(() => {
    if (editor.current !== null) untrack(() => events.close());
  });
  // A connect comes back as `/app/#calendars=<result>` (`api/calendarapi`): the fragment goes at once (read once), and the
  // Calendars window opens with its notice once the small `connect-result` module is in (only then is it loaded).
  let calendarsNotice = $state<ConnectNotice | undefined>();
  if (/[#&]calendars=/.test(location.hash)) {
    const hash = location.hash;
    history.replaceState(history.state, "", location.pathname + location.search);
    void import("../lib/model/connect-result").then((m) => {
      const back = m.connectResult(hash);
      if (!back) return;
      calendarsNotice = back.notice;
      overlay = "calendars";
    });
  }
  /**
   * A popover beside the grid is open (the task editor, an event's popover, the Calendars window): a click on empty
   * space only closes it (M3b §5.7), and `Esc` is its own, not the side panel's.
   */
  const popoverOpen = () => ui.editor() !== null || events.current !== null || overlay === "calendars";

  // The paywall (billing spec §5.4): the overlay `paywall`, `paywallPlan` straight into that plan's checkout. Every open
  // mounts it afresh (`paywallOpens`), so the chip and the banner recover a stuck paywall, and retries the bar's chunk.
  let paywallPlan = $state<CheckoutPlan | undefined>();
  let paywallOpens = $state(0);
  /** The account whose first import has just finished (`billing.offer`): the Lifetime offer shows at the next calm moment. */
  let offerDue = $state<string>();
  function closeCalendars() {
    if (overlay === "calendars") overlay = null;
    calendarsNotice = undefined;
  }

  /**
   * Shows the side panel `p` (A6, A7): a change removes the items picked in the sidebar (their rows
   * are gone; R12: a set keeps its calendar items) and clears the sidebar's search query.
   * Synchronous: a focus port switching the panel (A8) acts on the new panel in the same turn.
   */
  // The editor's selected subtasks (owner 2026-12-11, the `editor` surface): drawn tinted in its list; they leave the
  // selection with the editor's task (a close, a re-target), whose list they are rows of.
  const editorPicked = $derived(new Set((selection.current?.items ?? []).filter((i) => i.surface === "editor").map((i) => i.id)));
  const unpickEditor = () => selection.remove((i) => i.surface === "editor");
  const editorTaskId = $derived(editor.current?.id);
  $effect(() => {
    void editorTaskId;
    untrack(unpickEditor);
  });

  function switchPanel(p: SidePanel) {
    if (panel.current === p) return;
    panel.show(p);
    selection.remove((i) => i.surface === "sidebar");
    selection.clearLists();
    sidebar?.leaveSearch();
  }

  /** The completion sound: the user's choice, or the shown theme's own voice (Christmas: snowball) unless it is Off. */
  function cueSound() {
    const chosen = engine ? preferences(engine, account.account?.userId).completionSound : "bubble";
    return chosen === "off" ? chosen : (themeVoice ?? chosen);
  }
  const completionCue = createCompletionCue({
    sound: cueSound,
    load: loadSound,
    loaded: loadedSound,
    now: () => performance.now(),
  });
  /** This tab's last completion (`UiPorts.completed`), for the day-closed fanfare (UX polish 2). */
  let completedAt: number | undefined;
  const dayClosedCue = createDayClosedCue({
    sound: cueSound,
    celebrations: () => (engine ? preferences(engine, account.account?.userId).celebrations : true),
    completedAt: () => completedAt,
    load: loadSound,
    loaded: loadedSound,
    now: () => performance.now(),
  });
  onMount(() => onDayClosed(dayClosedCue));
  /** A goal's milestone or target passed on its page (goals spec §6.5): the day-closed fanfare in the completion voice; Off is silent. */
  function goalFanfare() {
    const sound = cueSound();
    if (sound === "off") return;
    const ready = loadedSound();
    if (ready) ready.playDayClosed(sound);
    else loadSound().then((m) => m.playDayClosed(sound), () => {});
  }
  /** A number is being typed on a goal's page: its fanfare may be near, and the audio device opens before the animation. */
  function goalFanfareSoon() {
    if (cueSound() !== "off") loadSound().then((m) => m.prepareAudio(), () => {});
  }
  const previewCue = createPreviewCue({ load: loadSound, loaded: loadedSound, now: () => performance.now() });

  const ui: UiPorts = {
    route: () => router.route,
    navigate: (r) => router.navigate(r),
    back: () => router.navigate(base),
    confirm: async (o) => ((await ensureHosts()) ? (confirmHost?.confirm(o) ?? false) : false),
    // In a microtask: this runs inside a command's `run`, and moving the focus there would blur the
    // focused field, whose blur may commit (a rename) and so nest `commands.run` (ADR 0005). A
    // microtask still runs inside the user's gesture (iOS raises the keyboard), and after the
    // reactive update of state the command changed before asking (e.g. `list.new` expanding the parent).
    focus: (t) =>
      queueMicrotask(() => {
        // The top bar's motto line: not in the right panel; its chunk may still be loading.
        if (t.kind === "motto") return void editMotto().catch(() => {});
        // The top bar's mascot (app mascot): its big mode, focused; its chunk may still be loading.
        if (t.kind === "mascot") return void mascotSlot?.play().catch(() => {});
        // ⋯ → Rename in the open editor renames there, not in the sidebar row.
        if (t.kind === "taskTitle" && editorHost?.focusTitle(t.id)) return;
        // Every target but the calendar's is in the right panel: a hidden panel shows first,
        // synchronously, so that the focus follows in this same turn.
        if (slotHidden && t.kind !== "calendar" && t.kind !== "calendarDraft") flushSync(() => view.setHidden(false));
        // A8: list and tag rows and the new-list draft are the lists panel's (a backlog or the trash
        // switches to it first); the new-task draft and the search field are the lists' and the
        // backlog's (only the trash switches); a task title acts in the panel shown.
        const toLists =
          t.kind === "listRow" ||
          t.kind === "listName" ||
          t.kind === "tagName" ||
          t.kind === "newList" ||
          ((t.kind === "newTask" || t.kind === "newSubtask" || t.kind === "search") && panel.current === "trash");
        // A list row, the search field, a new-task draft (M4b R11), the calendar's scroller or the
        // shown panel's header (M5a A4): the target may not be mounted yet (a navigation from settings
        // is still pending; narrow shows the other pane; the panel just changed): flush that first,
        // synchronously, so that the focus follows in this same turn.
        if (t.kind === "listRow" || t.kind === "search" || t.kind === "newTask" || t.kind === "newSubtask" || t.kind === "calendar" || t.kind === "calendarDraft" || t.kind === "panel") {
          const inCalendar = t.kind === "calendar" || t.kind === "calendarDraft";
          flushSync(() => {
            if (narrow) pane = inCalendar ? "calendar" : "lists";
            if (toLists) switchPanel("lists");
          });
          // The trash host keeps a header focus asked before the trash chunk has mounted the panel; one asked
          // before the hosts chunk has mounted the host waits in `pendingTrashFocus`.
          // R12: this focus is no selection change (the sidebar's header is in its surface: tracked, it would clear a set that keeps its calendar items).
          if (t.kind === "panel") {
            if (panel.current === "trash" && !trashHost) pendingTrashFocus = true;
            else selection.quietly(() => (panel.current === "trash" ? trashHost : sidebar)?.focusHeader());
          }
          else if (t.kind === "listRow") sidebar?.focusListRow(t.id);
          else if (t.kind === "search") sidebar?.focusSearch();
          else if (t.kind === "newTask") sidebar?.openTaskDraft(t.group, t.top);
          else if (t.kind === "newSubtask") sidebar?.openSubtaskDraft(t.parentId);
          // The keyboard draft (M4c A20): focused now, also on a pane just shown (the calendar
          // scrolls it into view once its ribbon has re-measured).
          else if (t.kind === "calendarDraft") calendarHost?.openDraftAtSlot();
          // The narrow pane switch runs `nav.calendar` too: its arrow keys keep the focus on it.
          else if (!(document.activeElement as HTMLElement | null)?.closest(`[role="radiogroup"][aria-label="${CSS.escape(PANE_LABEL)}"]`)) calendarHost?.focusScroller();
          return;
        }
        // The sidebar is `display: none` while the calendar pane shows: show it first, synchronously
        // (not through `nav.lists`: the focus must follow in this same turn).
        if (sidebar && ((narrow && pane !== "lists") || toLists))
          flushSync(() => {
            if (narrow) pane = "lists";
            if (toLists) switchPanel("lists");
          });
        if (t.kind === "taskTitle") sidebar?.focusTaskTitle(t.id);
        else if (t.kind === "newList") sidebar?.startNewList(t.parentId);
        else if (t.kind === "listName") sidebar?.focusListName(t.id);
        else if (t.kind === "tagName") sidebar?.focusTagName(t.id);
      }),
    notify: (n) => void notices.push(n),
    pickList: async (o) => ((await ensureHosts()) ? pickerHost?.pickList(o) : undefined),
    pickListCover: (id) => void ensureHosts().then((ok) => ok && listCoverHost?.open(id)),
    // One popover beside the grid at a time: an event's closes the editor, the editor's closes the event's (below).
    openEvent: (id) => {
      editor.port.closeEditor();
      events.port.openEvent(id);
    },
    layout: () => ({ narrow, pane, sheet: sheetOpen }),
    showPane: (p) => (pane = p),
    showSheet: (open) => (sheetOpen = open),
    ...editor.port,
    // Opening the editor selects its task (A4): the palette over it acts on that task.
    openEditor: (o) => {
      editor.port.openEditor(o);
      selection.adopt(o.id);
    },
    overlay: () => overlay,
    showOverlay: (o) => (overlay = o),
    // The compact editor hanging on a calendar card goes with the calendar it is anchored in (R12).
    openGoal: (id) => {
      if (editorHost?.inCalendar()) editor.port.closeEditor();
      openedGoal = id;
      logAsk = undefined;
    },
    closeGoal: () => {
      if (pageGoal !== undefined) router.navigate({ name: "page", page: "goals" });
      else openedGoal = undefined;
      logAsk = undefined;
    },
    goal: () => pageGoal ?? openedGoal,
    goalDialog: (o) => {
      goalAsk = o;
      if (!Goals && !loadedGoals()) mountGoals();
    },
    logProgress: (goalId) => (logAsk = { goalId }),
    openPaywall: (plan) => {
      paywallPlan = plan;
      paywallOpens++;
      overlay = "paywall";
    },
    offerLifetime: () => (offerDue = account.account?.userId),
    // A single selection in the pane a narrow screen hides, or in the sidebar while the panel is
    // hidden, is no subject (A30); a multi-set is, whatever the pane (ADR 0023, D16: the selection
    // bar shows its count).
    selection: () => {
      const s = subject;
      return s && (s.items.length > 1 || onScreen(s)) ? s : null;
    },
    // `j` / `k` (spec §4.5, A10): in the primary's surface while it is on screen, else the one holding
    // focus, else the sidebar (narrow: the shown pane). The feature moves focus; the selection is set
    // at once: the stepped item alone, or with `extend` (`shift+j` / `shift+k`, ADR 0023) added to
    // the set as its primary.
    stepSelection: (by, extend = false) => {
      const s = ui.selection();
      const surface =
        (s && onScreen(s) ? s.surface : null) ??
        surfaceOf(document.activeElement) ??
        ((narrow && pane === "calendar") || slotHidden ? "calendar" : "sidebar");
      // The trash is no selection surface (A6): `j` / `k` aimed at the sidebar do nothing while it shows; nor is the
      // calendar under a goal page (R12).
      if (surface === "sidebar" ? panel.current === "trash" : openedGoal !== undefined) return undefined;
      // The step focuses its item: that `focusin` is the step's (`selection.step`).
      const next = selection.step(() => (surface === "calendar" ? calendarHost?.stepSelection(by) : sidebar?.stepSelection(by)), extend && s !== null);
      return next?.id;
    },
    pickDate: (o) => overlayHost?.pickDate(o) ?? Promise.resolve(undefined),
    // M5b A20, A21: the delete question's three answers; the selection's move to an occurrence's copy
    // (state only: the copy reaches the store after the command's `run`; focus follows in the calendar).
    ask: async (o) => ((await ensureHosts()) ? confirmHost?.ask(o) : undefined),
    select: selection.select,
    follow: selection.follow,
    clearSelection: () => selection.set(null),
    listSelection: () => selection.lists,
    panel: () => panel.current,
    showPanel: switchPanel,
    // Sync inside the gesture when the chunk is loaded, else only if it arrives within 150 ms; never throws, no rejection.
    previewSound: previewCue,
    completed: ({ ids }) => {
      completedAt = performance.now();
      completionCue(ids);
    },
    selectedImage: () => editorHost?.selectedImage() ?? null,
    selectedAttachment: () => editorHost?.selectedAttachment() ?? null,
    attach: (kind) => editorHost?.attach(kind),
  };

  // The pages beside the calendar (ADR 0097). `base`: the place on screen, the calendar (`home`) or a page; the settings
  // and an assistant's consent page lie over it and go back to it.
  let base = $state.raw<Route>(untrack(() => (router.route.name === "page" ? router.route : router.route.name === "home" ? { name: "home" } : (lastPage(pageStore) ?? { name: "home" }))));
  $effect.pre(() => {
    const shown = router.route;
    if (shown.name === "home" || shown.name === "page") untrack(() => ((base = shown), rememberPage(pageStore, shown)));
  });
  const onPage = $derived(base.name === "page" ? base : undefined);

  /** A phone's calendar with its lists beneath: not under a goal's page, nor for the backlog or the trash. */
  const sheeted = $derived(narrow && staged === undefined && onPage === undefined && panel.current === "lists" && (pane === "lists" || openedGoal === undefined));
  const sheetAt = $derived<SheetAt>(pane === "lists" ? "full" : sheetOpen ? "half" : "strip");
  /** The sheet's places are the commands': the whole lists, the calendar, the lists under it. */
  const setSheet = (at: SheetAt) => {
    if (at === "full") return void commands?.run("nav.lists");
    if (pane === "lists") commands?.run("nav.calendar");
    if (sheetOpen !== (at === "half")) commands?.run("sidebar.toggleHidden");
  };
  // A phone's back gesture closes, one at a time, what the shell shows over the calendar (dialogs and popovers ask for their own).
  const backs = $derived(narrow && staged === undefined && onPage === undefined && (openedGoal !== undefined || panel.current !== "lists" || pane === "lists" || sheetOpen));
  $effect(() => {
    if (!backs) return;
    return onBack(() => {
      if (openedGoal !== undefined && pane === "calendar") commands?.run("goal.close");
      else if (panel.current !== "lists") commands?.run(panel.current === "backlog" ? "nav.backlog" : "nav.trash");
      else setSheet("strip");
    });
  });
  /** The calendar goes from under the whole lists only once they have slid over it. */
  let covered = $state(false);
  $effect(() => {
    if (pane === "calendar") return void (covered = false);
    const timer = setTimeout(() => (covered = true), 240);
    return () => clearTimeout(timer);
  });

  /** Whether an item's surface is on screen (A30; the sidebar's not while the panel is hidden); surface null always is. */
  function onScreen(s: SelectionItem): boolean {
    if (s.surface === "sidebar" ? slotHidden : s.surface === "calendar" && openedGoal !== undefined) return false;
    return !narrow || s.surface === null || s.surface === (pane === "lists" ? "sidebar" : "calendar") || (s.surface === "sidebar" && sheeted && sheetOpen);
  }

  /** The surface holding `el` (spec §4.2), if any. */
  function surfaceOf(el: Element | null): SelectionSurface | undefined {
    return (el?.closest("[data-surface]")?.getAttribute("data-surface") ?? undefined) as SelectionSurface | undefined;
  }

  const PANE_LABEL = t("Pane");
  const PANES: readonly SegmentedOption<Pane>[] = [
    { value: "lists", label: t("Lists") },
    { value: "calendar", label: t("Calendar") },
  ];

  const engine = $derived(account.engine);
  const route = $derived(router.route);

  /** The calendar and the lists mount on their first visit, then stay: a start on Today never builds them. */
  let calendarSeen = $state(untrack(() => base.name === "home"));
  $effect.pre(() => {
    if (base.name === "home") calendarSeen = true;
  });
  /** A page was open: the calendar then arrives as the pages do. At the app's start it stands there at once. */
  let wasOnPage = $state(false);
  $effect(() => {
    if (onPage) wasOnPage = true;
  });
  /** The place changed since the start: a page then takes the focus, as after any click on a link. */
  let pagesOpened = $state(false);
  $effect(() => {
    void base;
    return () => void (pagesOpened = true);
  });
  let navWide = $state(isWide(device));
  /** The menu folds or unfolds: only then the frame glides with it. The menu itself comes at once, with the account's settings. */
  let navFolds = $state(false);
  const setNavWide = (wide: boolean) => ((navFolds = true), (navWide = wide), rememberWide(device, wide));
  const navShown = $derived(!isDemo && !!engine && !preferences(engine, account.account?.userId).navHidden);
  /** The menu's foot, where the gear is. */
  let navFoot = $state<HTMLElement | null>(null);
  const barOff = $derived(onPage !== undefined && navShown);
  /** What the menu takes of the window's left, in px (`NavRail`: its width and its margin). */
  const navTakes = $derived(!navShown || narrow ? 0 : navWide ? 216 : 64);

  let Life = $state.raw<typeof import("../lib/features/life")>();
  let life = $state.raw<import("../lib/features/life").LifeSession>();
  let lifeFailed = $state(false);
  /** What of the life pages opens over everything: quick add, the money's forms. */
  const lifeOverlay = $derived(overlay === "jot" || overlay === "account" || overlay === "transfer" ? overlay : null);
  /** The session starts with the first page or the first jotted line, once this device has the account's rows. */
  const lifeWanted = $derived(onPage !== undefined || lifeOverlay !== null);
  $effect(() => {
    if (!lifeWanted || life || lifeFailed || !engine || !commands || inboxId(engine) === undefined) return;
    const [e, c] = [engine, commands];
    untrack(() => void openLife(e, c));
  });
  async function openLife(e: SyncEngine, c: NonNullable<typeof commands>) {
    try {
      const m = await loadLife();
      const [session] = await Promise.all([
        m.startLife({
          engine: e,
          commands: c,
          language: lang(),
          habits: () => {
            const { hour12, weekStart } = preferences(e, account.account?.userId);
            return { hour12, firstDay: weekStart % 7 };
          },
          taskMinutes: () => preferences(e, account.account?.userId).defaultDurationMin,
          weather: () => {
            const { weather, weatherPlace, temperatureUnit } = preferences(e, account.account?.userId);
            return weatherPlace && { ...weatherPlace, unit: temperatureUnit, isShown: weather !== "off" };
          },
          onproblem: (what) => notices.push({ message: LIFE_PROBLEMS[what], tone: "error" }),
        }),
        onPage && m.preparePage(onPage.page, themeId),
      ]);
      if (engine !== e || life) return session.dispose();
      Life = m;
      life = session;
    } catch (error) {
      console.warn("app: the life pages did not load", error);
      if (onPage) lifeFailed = true; // the page says so, with Retry
      if (lifeOverlay) {
        overlay = null;
        cantOpen();
      }
    }
  }
  const earlyJot = earlyKeys({ isOpen: () => overlay === "jot", isLoading: () => !life, close: () => (overlay = null) });
  // What hangs on a calendar's card goes with the calendar (as for a goal's page, `ui.openGoal`).
  $effect(() => {
    if (onPage === undefined) return;
    untrack(() => {
      if (editorHost?.inCalendar()) editor.port.closeEditor();
      events.close();
    });
  });
  // The first page is drawn, or it is the calendar after all: now the rest may load.
  $effect(() => {
    if (life || lifeFailed || base.name === "home") requestAnimationFrame(() => releasePreloads());
  });
  const LIFE_PROBLEMS = {
    full: t("Your storage is full: this picture stays on this device only."),
    refused: t("This picture could not be saved to your account; it stays on this device only."),
    "too-large": t("This text is too long to be saved."),
    "book-full": t("Your storage is full: this book stays on this device only."),
    "book-refused": t("This book could not be saved to your account; it stays on this device only."),
  };
  /** A pointer or the focus on a page's place in the menu: fetch what it needs before the click. */
  const nearPage = (page: LifePageId) => void loadLife().then((m) => m.preparePage(page, themeId)).catch(() => {});

  // The Title case preference (a synced setting) as one attribute on the root element, which
  // `app.css` turns into `text-transform: capitalize` for every `[data-task-title]`. On `<html>` so
  // the portalled popovers and dialogs follow too. Display only: no title is ever rewritten.
  const titleCase = $derived(engine ? preferences(engine, account.account?.userId).titleCase : false);
  // Off: `Tab` moves nothing in the whole app and lights no ring (`ui/tab-hold.ts`, `ui/input-modality.ts`, spec 2026-12-23).
  const tabNavigation = $derived(engine ? preferences(engine, account.account?.userId).tabNavigation : true);
  $effect(() => setTabNavigation(tabNavigation));
  onDestroy(() => setTabNavigation(true)); // the sign-in screens keep `Tab`
  const motto = $derived(engine ? preferences(engine, account.account?.userId).motto : "");
  // Hidden by its × or the settings (top bar polish 2026-11-20): no centre, the toolbar as before the motto.
  const showMotto = $derived(engine ? preferences(engine, account.account?.userId).showMotto : true);
  // The pinned goals beside the motto (goals spec §6.6, ADR 0090), motto or none, and the place for one dragged from the
  // sidebar: a lazy chunk, asked for once there is a goal.
  const pinned = $derived(engine ? pinnedGoals(engine, engine.settingsOf(account.account?.userId ?? "")) : []);
  let draggedGoal = $state<string>();
  const goalBar = { zones: createDropZones<{ id: string }>(), ondrag: (id: string | undefined) => (draggedGoal = id) };
  let barEl = $state<HTMLElement>();
  let Pins = $state(loadedPinnedGoals()?.default);
  $effect(() => {
    if (!Pins && engine?.goals.size) void loadPinnedGoals().then((m) => (Pins = m.default), () => {}); // the next goal asks again
  });
  // The 3D theme mascot in the logo's place (app mascot spec): on, sounds on and Classic until the row says otherwise.
  const mascotPrefs = $derived(engine ? preferences(engine, account.account?.userId) : undefined);
  let mascotSlot = $state<{ play(): Promise<void> }>();
  // The calendar's night strip (hide the night, spec 2026-11-30 §2) is a lazy chunk on screen whenever the night is
  // hidden: started as soon as the settings row says so, before the calendar mounts (not at idle). The calendar loads
  // it too as a fallback and reports a failure; this start reports its own.
  const nightHidden = $derived(engine ? preferences(engine, account.account?.userId).night.hidden : false);
  $effect.pre(() => {
    if (nightHidden) void loadNight().catch((error: unknown) => console.warn("app: the calendar's night chunk did not load; the calendar retries", error));
  });

  // The theme (themes spec, Applying): the synced choice once the settings row has loaded, else the device
  // mirror's (so a slow start never repaints Default); a try-on from the theme window or Settings → Appearance
  // wins while it lasts. Applied through `applyTheme` (its sheet first); the mirror follows the loaded row only.
  const scheme = createSystemScheme();
  onDestroy(scheme.destroy);
  const bootTheme = readThemeMirror(device ?? undefined);
  let previewTheme = $state<string | null>(null);
  const themeChoice = $derived.by(() => {
    const userId = account.account?.userId;
    return engine && userId !== undefined && engine.settingsOf(userId) ? preferences(engine, userId).theme : undefined;
  });
  const themeId = $derived(themeTarget({ preview: previewTheme, choice: themeChoice, boot: bootTheme, systemDark: scheme.dark }));
  // The cursor size (themes spec, Cursor size): the shown theme's own pointer at the synced size, applied again each
  // time a theme lands (its sheet's pointer read afresh) and when the size changes.
  const cursorSize = $derived(engine ? preferences(engine, account.account?.userId).cursorSize : "medium");
  // A theme whose sheet failed to load is tried again on the next try-on and when the browser comes back online.
  // The title bar's colour (ADR 0079) follows each theme that lands, from the shell's own background.
  let shellEl = $state<HTMLElement | null>(null);
  const themeApplier = createThemeApplier((id) =>
    applyTheme(id).then((ok) => {
      if (ok) applyCursorSize(document.documentElement, untrack(() => cursorSize));
      if (ok && shellEl) syncThemeColor(shellEl);
      return ok;
    }),
  );
  $effect(() => themeApplier.show(themeId));
  $effect(() => applyCursorSize(document.documentElement, cursorSize));
  // App icons per theme (spec 2026-11-29): the tab icon follows the theme on screen, the touch icon the chosen theme
  // (under Match system the light pick: a home screen's icon cannot follow the OS) in the synced style; the device mirror stands in for the theme until the row arrives.
  // `ui/theme-icon` is a lazy chunk (the shell is at its budget; `index.html` names Plastic Default for the first paint);
  // a failed load (offline) is tried again on the next change, as every chunk of the shell.
  const appIconStyle = $derived(engine ? preferences(engine, account.account?.userId).appIcon : "plastic");
  $effect(() => {
    if (site.mark) return; // the site wears its own (`site-dress.ts`)
    const style = appIconStyle;
    const choice = themeChoice ?? bootTheme;
    const dark = scheme.dark;
    void loadAppIcon()
      .then((m) => m.applyAppIcon(document, m.tabIconName(style, choice, dark), m.appIconName(style, choice), { storage: device, notify: notices.push }))
      .catch(() => {});
  });
  /** The shown theme's own completion voice (Christmas: snowball), readied before its first completion. */
  const themeVoice = $derived(THEMES.find((t) => t.id === themeId)?.voice);
  $effect(() => {
    const voice = themeVoice;
    if (voice) loadSound().then((m) => m.prepareVoice(voice), () => {});
  });
  $effect(() => {
    if (shouldWriteMirror(themeChoice)) writeThemeMirror(device ?? undefined, themeChoice);
  });
  // A language chosen on another device: this one starts in it next time, never under the person's hands (ADR 0098 §4).
  $effect(() => {
    const row = engine?.settingsOf(account.account?.userId ?? "");
    if (row && !isDemo) mirrorLanguage(row.language);
  });
  /** A try-on (`null` ends it): the theme window's and Settings → Appearance's tiles. */
  function setPreviewTheme(id: string | null) {
    previewTheme = id;
    if (id !== null) themeApplier.retry();
  }
  // For `scripts/life-shots.mjs`: any theme on a dev stand without changing the account's; a build leaves it out.
  if (import.meta.env.DEV) Object.assign(globalThis, { tpPreviewTheme: setPreviewTheme });
  // The top bar's theme window (a lazy chunk, preloaded at idle): the Theme button toggles it.
  let themeAnchor = $state<HTMLElement | null>(null);
  let calendarsSlot = $state<HTMLElement | undefined>(undefined);
  let ThemeWindow = $state<typeof import("./ThemeWindow.svelte").default>();
  const mountThemeWindow = () => loadThemeWindow().then((m) => (ThemeWindow ??= m.default));
  preloadWhenIdle(mountThemeWindow);
  $effect(() => {
    if (overlay === "themes" && !ThemeWindow) void mountThemeWindow();
  });
  // The welcome tour (onboarding spec §5; a lazy chunk loaded when it opens): by itself once per mount for an account
  // that has not seen it (`tour-rule.ts`), or by `onboarding.open`. Its scenes play in the theme on screen.
  let WelcomeTour = $state<typeof import("../lib/features/onboarding").WelcomeTour>();
  let tourOpened = false;
  // The engine that has been `synced` once (`tour-rule.ts` `caughtUp`): a new engine (another account) starts over.
  // Set in the effect below, which reads `status` and so runs again when it changes.
  let caughtUpEngine: SyncEngine | undefined;
  $effect(() => {
    if (overlay !== "onboarding" || WelcomeTour) return;
    void loadTour(
      loadOnboarding,
      (m) => (WelcomeTour ??= m.WelcomeTour),
      () => {
        if (untrack(() => overlay) === "onboarding") overlay = null;
      },
    );
  });
  $effect(() => {
    const userId = account.account?.userId;
    const loaded = engine !== undefined && userId !== undefined && engine.settingsOf(userId) !== undefined;
    if (engine?.status === "synced") caughtUpEngine = engine;
    const state = {
      demo: isDemo,
      route: route.name,
      settingsLoaded: loaded,
      caughtUp: caughtUpEngine === engine,
      onboardingDone: loaded ? preferences(engine!, userId).onboardingDone : true,
      overlay,
      editorOpen: ui.editor() !== null,
      alreadyOpened: tourOpened || startedOnPlan,
    };
    if (!shouldAutoOpenTour(state)) return;
    tourOpened = true;
    untrack(() => (overlay = "onboarding"));
  });
  // A phone's first task: the same plan is on the computer, said once (owner 2026-12-23), when nothing is open over the
  // planner. Watched from the first catch-up of an engine.
  let firstTask = $state(false);
  let watchedEngine: SyncEngine | undefined;
  let stopFirstTask: (() => void) | undefined;
  onDestroy(() => stopFirstTask?.());
  $effect(() => {
    const e = engine;
    if (isDemo || !e || e.status !== "synced" || watchedEngine === e) return;
    watchedEngine = e;
    untrack(() => {
      stopFirstTask?.();
      stopFirstTask = onFirstTask(e, () => (firstTask = narrow && matchMedia("(pointer: coarse)").matches));
    });
  });
  $effect(() => {
    if (!firstTask || overlay !== null || popoverOpen()) return;
    firstTask = false;
    untrack(() => notices.push({ message: computerNotice(location.host), ms: 8_000 }));
  });
  const tourDark = $derived(THEMES.find((t) => t.id === themeId)?.scheme === "dark");
  // The consent route's page (AI assistants spec §1.2): `ConnectHost`, a lazy chunk of its own, loaded when the route
  // opens. The welcome tour waits meanwhile (`shouldAutoOpenTour` needs the home route) and may open once it closes.
  let Connect = $state<typeof import("./ConnectHost.svelte").default>();
  $effect(() => {
    if (route.name === "connect" && !Connect)
      void import("./ConnectHost.svelte").then((m) => (Connect = m.default), cantOpen);
  });

  function toggleThemes() {
    if (overlay !== "themes") return void commands?.run("theme.pick");
    previewTheme = null;
    overlay = null;
  }
  $effect(() => {
    document.documentElement.toggleAttribute("data-title-case", titleCase);
    return () => document.documentElement.removeAttribute("data-title-case");
  });

  // Collapsed ids of lists and tasks that no longer exist are dropped once per engine, when its data
  // has arrived (the Inbox is there: from IndexedDB or the first bootstrap). Before that the store is
  // empty and would drop every id. Group keys (`p0`-`p3`, `t:<tagId>`, `t:none`) are kept.
  let prunedFor: SyncEngine | undefined;
  $effect(() => {
    const e = engine;
    if (!e || prunedFor === e || inboxId(e) === undefined) return;
    prunedFor = e;
    untrack(() => {
      const live = new Set<string>(); // eslint-disable-line svelte/prefer-svelte-reactivity -- a scratch set, never rendered
      for (const l of e.lists.values()) if (!l.deletedAt) live.add(l.id);
      for (const t of e.tasks.values()) if (!t.deletedAt) live.add(t.id);
      view.prune(live);
    });
  });

  // One drop-zone registry per engine (M3b spec §6): the calendar registers its zone, the sidebar's
  // drag consults it, and the two features never import each other.
  const zones = $derived.by(() => (engine ? createDropZones<DragItem>() : undefined));

  // One `Commands` per engine (spec §2.3): signing out or switching users starts with empty
  // stacks. `mod` follows `isApplePlatform()` (the default), as the menus' shortcut hints do.
  // The task search (index worker fed by the engine's change feed, M4a R10) is created with them
  // and disposed with them; the palette takes `runtime.search`.
  // The attachments controller (M5d §6.3, `ctx.attachments`) is per engine too: its queue runs once the
  // page is idle (below) and stops with the runtime; `attachment.create` runs through these commands.
  const runtime = $derived.by(() => {
    const e = engine;
    if (!e) return undefined;
    return untrack(() => {
      let cmds: ReturnType<typeof createCommands> | undefined;
      const attachments = createAttachments({
        engine: e,
        create: (attachment) => cmds?.run("attachment.create", { attachment }) === "ran",
        enabled: () => account.account?.attachments === true,
        quota: () => account.account?.storageQuota ?? 0,
        env: staged?.attachments,
      });
      // The account's access (billing spec §5.4): the runner refuses data changes without it.
      const access = createAccess(e);
      cmds = createCommands(
        { engine: e, account, auth, inboxId: () => inboxId(e), ui, view, calendar, notifications, attachments, now: () => new Date(), demo: isDemo, demoOffers: staged?.offers, access },
        registry,
        { rejectMessage: rejectNotice },
      );
      return { commands: cmds, search: createSearch(e), attachments, access };
    });
  });
  const commands = $derived(runtime?.commands);

  // Billing (billing spec §5.4): with billing on, the bar's chunk loads (the trial chip, the expired banner, the paywall's
  // host); off (self-host, the demo) nothing billing-related is fetched. The landing's plan opens once it has loaded.
  // A paywall asked for while the chunk cannot load (offline before it was fetched) says so and closes, as its host does.
  const access = $derived(runtime?.access.current);
  let Bill = $state<typeof import("../lib/features/billing/bar")>();
  $effect(() => {
    void paywallOpens;
    if (access?.billing && !Bill)
      loadBillingBar().then(
        (m) => (Bill = m),
        (e: unknown) => {
          console.warn("app: the billing bar did not load", e);
          if (overlay !== "paywall") return;
          overlay = null;
          notices.push({ message: t("Couldn't open the plans. Check your connection and try again."), tone: "error" });
        },
      );
  });
  $effect(() => {
    const plan = Bill?.planOf(pendingPlan);
    if (plan && commands) untrack(() => commands.run("billing.open", { plan }));
    if (Bill) pendingPlan = null;
  });

  // The demo's theme from the landing's swatches (ADR 0042): `#theme=<id>` once the settings row is there and on every
  // fragment change (a fragment navigation: the frame never reloads). A preference through its command, no undo step;
  // an unknown id is refused by the command's `when`.
  if (isDemo) {
    const fromHash = () => {
      const id = new URLSearchParams(location.hash.slice(1)).get("theme");
      if (id) untrack(() => commands)?.run("settings.theme", { id });
    };
    let applied = false;
    $effect(() => {
      if (applied || !commands || !engine?.settingsOf(account.account?.userId ?? "")) return;
      applied = true;
      untrack(fromHash);
    });
    window.addEventListener("hashchange", fromHash);
    onDestroy(() => window.removeEventListener("hashchange", fromHash));
  }

  // A notice's action refers to the step it was shown for: any other run dismisses it. The
  // previous runtime is disposed when the engine changes (and on unmount).
  $effect(() => {
    const r = runtime;
    if (!r) return;
    const c = r.commands;
    const off = c.onHistoryChange(notices.dismissActions);
    preloadWhenIdle(() => Promise.resolve(r.attachments.start())); // a no-op once disposed
    return () => {
      off();
      life?.dispose();
      life = undefined;
      c.dispose();
      r.search.dispose();
      r.attachments.dispose();
      r.access.dispose();
      notices.dismissActions();
    };
  });

  /**
   * `task.reveal` (A21) with the calendar mounted and shown first (`flushSync`, never inside an
   * effect), so the command's scroll reaches it; the command's own home and pane steps are then no-ops.
   */
  function reveal(t: { id: string; occurrence?: string }) {
    const live = engine?.tasks.get(t.id);
    if (!commands) return;
    // A missing or trashed task: the command's notice and nothing else (no route or pane change).
    if (live && !live.deletedAt)
      flushSync(() => {
        if (router.route.name !== "home") router.navigate({ name: "home" });
        if (narrow) pane = "calendar";
      });
    commands.run("task.reveal", t);
  }

  // R24: the start URL's task, once the store has data — at once when the task is live, else after the
  // first catch-up (`task.reveal` then says it is gone).
  $effect(() => {
    const t = revealing;
    const e = engine;
    if (!t || !e || !commands || inboxId(e) === undefined) return;
    const live = e.tasks.get(t.id);
    if ((!live || live.deletedAt) && e.status !== "synced") return;
    revealing = undefined;
    queueMicrotask(() => reveal(t));
  });

  // A5: a notifying browser writes its zone at start once the settings row is there (the refresh may
  // have run before it arrived), and again whenever the tab becomes visible (below).
  let zoneCheckedFor: SyncEngine | undefined;
  $effect(() => {
    const e = engine;
    const u = account.account?.userId;
    if (!e || u === undefined || zoneCheckedFor === e || e.settingsOf(u) === undefined) return;
    zoneCheckedFor = e;
    queueMicrotask(() => notifications.syncZone());
  });

  // An overlay does not outlive the screen or the data it was opened over; nor does the selection.
  $effect.pre(() => {
    void route;
    void engine;
    untrack(() => ((overlay = null), (goalAsk = undefined)));
  });
  // A failed load of the chunk the dialog waits for: say so instead of waiting for ever.
  $effect(() => {
    if (goalsFailed && goalAsk !== undefined && !Goals && !loadedGoals()) {
      goalAsk = undefined;
      notices.push({ message: t("The goal dialog could not load."), tone: "error" });
    }
  });
  guardSelection(selection, () => route, () => engine);
  guardPanel(panel, () => route, () => engine);

  // A31: the highlight goes to the surface the selection was made in, to both when it came from an
  // editor open (surface null); the row key only to the sidebar, the occurrence (M5b) only to the calendar.
  const sidebarSelected = $derived(selection.current?.surface === "calendar" ? undefined : selection.current?.id);
  const sidebarKey = $derived(selection.current?.surface === "sidebar" ? selection.current.key : undefined);
  const calendarSelected = $derived(selection.current?.surface === "sidebar" ? undefined : (selection.current ?? undefined));
  // ADR 0023 (spec §4.4, D13): a multi-set is the one `group` both surfaces receive, whichever surface picked
  // its members: every selected task is highlighted wherever it has an item. One object per selection
  // change; none for a single selection (A31 above is then all there is).
  const group = $derived.by((): SelectionGroup | undefined => {
    const items = selection.current?.items;
    return items && items.length >= 2 ? { items, ids: new Set(items.map((i) => i.id)) } : undefined;
  });

  // The list set (ADR 0039): the sidebar's rows and its drop read a Set of ids, made once per change of the set.
  const listSet = $derived(selection.lists ? new Set(selection.lists) : undefined);
  const listBar = $derived((selection.lists?.length ?? 0) >= 2);

  $effect(() => {
    if (group || listBar) void mountBar().catch(() => {});
  });

  // The calendar's day select (spec §6.3): replace / add as asked; toggle removes a day whose items are all selected, else adds them.
  function pick(items: readonly SelectionItem[], how: "replace" | "add" | "toggle") {
    if (how === "toggle") selection.toggleMany(items);
    else selection.selectMany(items, { add: how === "add" });
  }

  /** Where `Esc` belongs to the focused control: a text field, a dialog or a menu. */
  function ownsEscape(target: EventTarget | null): boolean {
    return (
      target instanceof Element &&
      target.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]") !== null
    );
  }

  const PALETTE_ONLY: ReadonlySet<CommandId> = new Set(["app.palette"]);
  const OVER_SETTINGS: ReadonlySet<CommandId> = new Set(["app.palette", "app.search"]);

  function onkeydown(e: KeyboardEvent) {
    holdTab(e);
    // A control that handled the key (an input's Enter, a menu's arrows) owns it. While a modal
    // dialog is open nothing behind it takes shortcuts, wherever focus is (a scrim click can leave
    // it on the page); the exceptions are `⌘K` over the full task editor (every open modal is its
    // dialog, `data-task-editor`), and `⌘K` and `⌘F` over the settings dialog (`data-settings`, settings polish
    // 2026-11-21; bare keys in a dialog are typing for the keymap, so its `g` sequences do not start there).
    if (!commands || e.defaultPrevented) return;
    const modals = [...document.querySelectorAll('[aria-modal="true"]')];
    if (modals.length > 0) {
      if (modals.every((m) => m.hasAttribute("data-task-editor"))) commands.handleKey(e, PALETTE_ONLY);
      else if (modals.every((m) => m.hasAttribute("data-settings")) && !commands.handleKey(e, OVER_SETTINGS)) {
        // Focus left the dialog (a submit button disabled under it drops it on the page): the dialog's own
        // `Esc` never sees the key, so it closes the settings here, as the settings page's `Esc` did.
        if (e.key === "Escape" && !e.isComposing) {
          e.preventDefault();
          commands.run("nav.home");
        }
      }
      return;
    }
    if (commands.handleKey(e)) return;
    // `Esc` is a command only over a multi-set or a marked item (`selection.clear`, ADR 0023: it ran above, R12). Otherwise it closes
    // the goal page in view (goals spec §6.2), else the backlog or the trash in view, through its command (M5a A3, R16; the settings dialog closes itself) — unless the compact editor is open (its `Esc` closes it). A calendar
    // gesture's and a lifted card's `Esc` prevent the default, so they never reach here. A popover on the goal page
    // takes `Esc` on the window too, after this listener (registered later): an open one keeps the page.
    if (e.key !== "Escape" || e.isComposing || ownsEscape(e.target)) return;
    if ((pageGoal !== undefined || (openedGoal !== undefined && (!narrow || pane === "calendar"))) && !popoverOpen() && !document.querySelector("[data-popover]")) {
      e.preventDefault();
      commands.run("goal.close");
      return;
    }
    if (panel.current !== "lists" && (!narrow || pane === "lists") && !slotHidden && !popoverOpen()) {
      e.preventDefault();
      commands.run(panel.current === "backlog" ? "nav.backlog" : "nav.trash");
    }
  }

  function onaction(id: number) {
    const action = notices.list.find((n) => n.id === id)?.action;
    notices.dismiss(id);
    if (action) commands?.run(action.command);
  }
</script>

<!-- The selection follows focus and primary presses (capture: before a control acts; Safari focuses
     nothing on a click); a touch or pen press counts on its release, so a scroll changes nothing. A
     press's click collapses a set to the member a plain press was held on (bubble: a drag's click is
     stopped before it); a right-click on a sidebar row outside the set selects it alone before its row
     opens the menu (capture; a calendar card has no app menu: nothing changes). A key press ends a
     released press's hold at once (capture: before a handler moves the focus). -->
<!-- Only the zone on becoming visible, no re-registration (a PUT per tab switch would hit the server's
     30 per hour; start and "Turn on" re-register): M5c §7.2. -->
<svelte:document onvisibilitychange={() => document.visibilityState === "visible" && notifications.syncZone()} />
<svelte:window
  {onkeydown}
  ononline={() => themeApplier.retry()}
  onblur={() => commands?.resetKeys()}
  onfocusin={(e) => selection.track(e.target)}
  onpointerdowncapture={selection.press}
  onpointerupcapture={selection.release}
  onpointercancelcapture={selection.release}
  onkeydowncapture={(e) => {
    // What was typed on a life page a moment ago is part of what ⌘Z takes back.
    if (e.metaKey || e.ctrlKey) life?.flush();
    selection.key();
  }}
  onclick={selection.click}
  oncontextmenucapture={(e) => selection.menu(e.target)}
/>

<div class="shell" class:life={onPage !== undefined} class:returns={wasOnPage} class:with-nav={navShown} style:--nav-w="{navTakes}px" style:--foot={sheeted ? `${STRIP_PX}px` : undefined} style:--lists="{LISTS * 100}%" data-testid="shell" bind:this={shellEl}>
  {#if navShown && commands && !narrow}
    <NavRail {commands} at={base} wide={navWide} inSettings={route.name === "settings"} bind:foot={navFoot} onwide={setNavWide} onnear={nearPage} />
  {/if}
  <div class="frame" class:folds={navFolds} ontransitionend={(e) => e.target === e.currentTarget && (navFolds = false)}>
  <!-- The bar is the calendar's: a page has all it needs in the menu (owner 2027-01-01). Without the menu it stays, or nothing would lead back. -->
  <header class="bar" class:demo={isDemo} class:off={barOff} bind:this={barEl}>
    <span class="wordmark"
      ><MascotSlot
        bind:this={mascotSlot}
        on={(mascotPrefs?.mascot ?? true) && !barOff && !site.mark}
        sounds={mascotPrefs?.mascotSounds ?? true}
        lighting={mascotPrefs?.mascotLighting ?? "soft"}
        theme={themeId}
        iconStyle={appIconStyle}
        still={isDemo}
      /><span class="wordmark-text">{site.name}</span></span
    >
    {#if !narrow || !staged}
      <!-- The calendar's toolbar (UX polish 2026-11-19: one row of chrome, not two; a phone's too, in short, 2026-12-23). -->
      <div class="bar-calendar" class:off={onPage !== undefined} class:in-goal={openedGoal !== undefined} class:away={narrow && pane !== "calendar"} bind:this={barCalendar}></div>
    {/if}
    {#if narrow && commands && staged}
      <!-- A landing scene shows one or the other whole; a phone has its lists in a sheet under the calendar (`ListsSheet`). -->
      <Segmented
        label={PANE_LABEL}
        options={PANES}
        value={pane}
        onselect={(p) => commands.run(p === "lists" ? "nav.lists" : "nav.calendar")}
      />
    {/if}
    <div class="end">
      {#if engine && !isDemo}
        <!-- Quiet unless offline or unable to save on this device; the status is on the element. The demo has neither. -->
        <span
          class="sync"
          class:warn={!engine.durable}
          data-sync={engine.status}
          data-pending={engine.pending}
          title={engine.durable ? undefined : t("Changes are not saved on this device")}
        >
          {syncLabel(engine.status, engine.pending) || (engine.durable ? "" : t("Not saved on this device"))}
        </span>
      {/if}
      {#if Bill && access && commands}<Bill.TrialChip {access} {commands} />{/if}
      {#if commands}
        {#if narrow}
          <IconButton label={t("Search or run a command")} onclick={() => commands.run("app.palette")}><Icon name="search" /></IconButton>
        {:else}
          <!-- The app's tools (quiet UI): uniform 15px icon buttons — command palette, calendars, theme, settings. -->
          <span class="tools">
            <IconButton label={t("Commands and search")} shortcut={commands.keyFor("app.palette")} onclick={() => commands.run("app.palette")}
              ><Icon name="command" size={15} /></IconButton
            >
            <!-- Wide-screen slot for the calendar's Calendars toggle (portalled from Calendar.svelte so the button,
                 attention dot and popover anchor stay in one place). -->
            <span class="calendars-slot" class:off={onPage !== undefined} bind:this={calendarsSlot}></span>
            <span class="theme-anchor" bind:this={themeAnchor}
              ><IconButton label={t("Theme")} onclick={toggleThemes}><Icon name="theme" size={15} /></IconButton></span
            >
            <!-- The gear opens the settings screen, as everyone expects (top bar controls 2026-11-30), and from there leads back. -->
            <!-- With the side menu it is the menu's, at its foot. -->
            {#if !navShown && (route.name === "settings" || commands.available("nav.settings"))}
              {@const inSettings = route.name === "settings"}
              <IconButton label={inSettings ? t("Back to planner") : t("Settings")}
                shortcut={inSettings ? undefined : commands.keyFor("nav.settings")} active={inSettings} onclick={() => commands.run(inSettings ? "nav.home" : "nav.settings")}
                ><Icon name="settings" size={15} /></IconButton
              >
            {/if}
            <!-- The sidebar's toggle, the last of the tools, the account at the bar's edge (owner 2026-12-22): drawn lit while
                 the panel shows; none on a narrow screen (the Pane switch). It stays over the settings dialog, where the
                 command is off, so the bar does not jump (owner 2026-11-30), unless they lie over a page, which has no panel. -->
            {#if (route.name === "settings" && onPage === undefined) || commands.available("sidebar.toggleHidden")}
              <span class="sidebar-toggle"
                ><IconButton label={commands.title("sidebar.toggleHidden")}
                  shortcut={commands.keyFor("sidebar.toggleHidden")} active={!slotHidden} onclick={() => commands.run("sidebar.toggleHidden")}
                  ><Icon name="sidebar" size={15} /></IconButton
                ></span
              >
            {/if}
          </span>
        {/if}
      {/if}
      <!-- Mine: the account at the bar's edge, in one even row with the tools (owner 2026-12-22). -->
      <span class="mine">
        {#if staged}
          <!-- A scene is a picture of the app: no way out of it in the bar. -->
        {:else if isDemo}
          <!-- The demo's way out (ADR 0042): the landing frames it, so the account opens in the whole tab. -->
          <!-- eslint-disable-next-line svelte/no-useless-mustaches -- the mustache keeps the space Svelte trims at a tag's start -->
          <a class="signup" href="/app/signup" target="_top">{t("Sign up")}<span class="signup-free">{" "}{t("free")}</span></a>
        {:else if commands}
          <AccountMenu email={account.account?.email ?? ""} {commands} plan={Bill && access ? Bill.accountPlan(access) : undefined} />
        {/if}
      </span>
    </div>
  </header>

  {#if Bill && access && commands && engine && Bill.showsBanner(access)}<Bill.ExpiredBanner {access} held={engine.held} {commands} />{/if}

  {#if engine && commands && zones && runtime}
    {#key commands}
      {#snippet goalHost(goalId: string, beside: boolean)}
        {@const G = Goals ?? loadedGoals()}
        {#if G}
          <G.GoalHost {engine} {commands} search={runtime.search} zones={beside ? zones : undefined} {goalId} {beside} {logAsk} userId={account.account?.userId} theme={themeId} fanfare={goalFanfare} fanfareSoon={goalFanfareSoon} onclose={ui.closeGoal} />
        {:else if goalsFailed}
          <p class="goal-wait" role="alert">{t("Goal could not load.")} <button type="button" onclick={mountGoals}>{t("Retry")}</button></p>
        {:else}
          <p class="goal-wait" role="status">{t("Loading…")}</p>
        {/if}
      {/snippet}
      {#snippet goalPage()}{#if onPage?.goal !== undefined}{@render goalHost(onPage.goal, false)}{/if}{/snippet}
      {#if onPage}
        <div class="life-slot">
          {#if Life && life}
            <Life.LifePage session={life} {commands} page={onPage.page} area={onPage.area} theme={themeId} arrived={pagesOpened} book={onPage.book} within={onPage.goal === undefined ? undefined : goalPage} />
          {:else if lifeFailed}
            <p class="goal-wait" role="alert">{t("This page could not load.")} <button type="button" onclick={() => (lifeFailed = false)}>{t("Retry")}</button></p>
          {/if}
        </div>
      {/if}
      {#if calendarSeen}
      <div class="body" hidden={onPage !== undefined} class:resizing={liveWidth !== undefined} class:sidebar-hidden={slotHidden} class:sheeted class:sheet-open={sheeted && sheetAt === "half" && listsSheet?.isRested() === true}>
        <main class="main" class:covered={sheeted && covered} hidden={narrow && pane !== "calendar" && !sheeted}>
          {#snippet mottoCenter(settle: () => void)}
            {#if Motto && showMotto}<Motto bind:this={mottoLine} text={motto} {commands} />{/if}
            {#if Pins}<Pins {engine} {commands} goals={pinned} dragged={draggedGoal} zones={goalBar.zones} bar={barEl} {settle} />{/if}
          {/snippet}
          <!-- The goal page takes the calendar's area (goals spec §6.2): the calendar stays mounted, hidden (its toolbar,
               in the top bar on a wide screen, stays: its views and Today close the page). -->
          <div class="calendar-slot" hidden={openedGoal !== undefined}>
            <Calendar
              bind:this={calendarHost}
              {engine}
              {commands}
              view={calendar}
              userId={account.account?.userId}
              editorOpen={popoverOpen}
              {zones}
              selected={calendarSelected}
              marked={selection.marked}
              {group}
              onpick={pick}
              calendarsOpen={overlay === "calendars"}
              calendarsTarget={narrow ? undefined : calendarsSlot}
              {calendarsNotice}
              oncloseCalendars={closeCalendars}
              toolbarTarget={narrow && staged ? undefined : barCalendar}
              compact={narrow && !staged}
              center={!narrow && ((Motto && showMotto) || (Pins && (pinned.length || draggedGoal))) ? mottoCenter : undefined}
              openOn={calendarOpenOn}
            />
          </div>
          {#if openedGoal !== undefined}{@render goalHost(openedGoal, true)}{/if}
        </main>
        {#if Resizer && !narrow && !view.hidden}
          <Resizer beside={navTakes} {commands} width={liveWidth ?? view.width} onlive={(px) => (liveWidth = px)} />
        {/if}
        <!-- The sidebar stays mounted under the trash (its DOM state: drafts, scroll, windowing). -->
        <ListsSheet bind:this={listsSheet} on={sheeted} at={sheetAt} onat={setSheet} dragging={sheetDrag} storage={device}
          away={sheetAway} label={t("Inbox")} count={sidebar?.inboxCount() ?? 0} {zones}
          ondropped={(y, top) => calendarHost?.keepAbove(y, top)}>
        <Sidebar
          bind:this={sidebar}
          {engine}
          {commands}
          {view}
          {zones}
          search={runtime.search}
          userId={account.account?.userId}
          width={slotWidth}
          mode={panel.current === "backlog" ? "backlog" : "lists"}
          hidden={(narrow && pane !== "lists" && !sheeted) || slotHidden || panel.current === "trash"}
          bare={sheeted && pane === "calendar"}
          ondrag={(d) => {
            sheetAway = d?.away ?? false;
            sheetDrag = d?.task ?? false;
            if (d === undefined) listsSheet?.settle();
          }}
          selectedId={sidebarSelected}
          selectedKey={sidebarKey}
          {group}
          lists={listSet}
          activeGoalId={openedGoal}
          {goalBar}
          onlistsgone={selection.clearLists}
        />
        </ListsSheet>
        {#if Hosts && panel.current === "trash"}
          <Hosts.TrashHost bind:this={trashHost} {engine} {commands} width={slotWidth} hidden={(narrow && pane !== "lists") || slotHidden} />
        {/if}
      </div>
      {/if}
      <TaskEditorHost bind:this={editorHost} {engine} {commands} {notifications} folds={headingFolds} isCollapsed={view.isCollapsed} attachments={runtime.attachments} notify={ui.notify} {editor} {narrow} {zones} userId={account.account?.userId} picked={editorPicked} onunpick={unpickEditor} />
      <EventPopoverHost {engine} {events} zone={deviceZone()} hour12={preferences(engine, account.account?.userId).hour12} />
      <!-- The settings screen is a dialog over the planner (settings polish 2026-11-21): the planner stays
           mounted under it, so closing it returns to the same scroll and state. -->
      {#if Hosts && route.name === "settings"}
        <Hosts.SettingsHost
          {account}
          {auth}
          {commands}
          {notifications}
          {calendar}
          {view}
          section={route.section}
          onsection={(section) => router.navigate({ name: "settings", section })}
          themeChoice={themeChoice ?? bootTheme}
          systemDark={scheme.dark}
          onpreviewtheme={setPreviewTheme}
          dialog={route.dialog}
          onclosedialog={() => router.navigate({ name: "settings", section: route.section })}
          access={runtime.access}
        />
      {/if}
    {/key}
  {/if}

  {#if navShown && commands && narrow}
    <NavBar {commands} at={base} onnear={nearPage} />
  {/if}
  </div>

  {#if Life && life && commands}
    {#key life}
      <Life.LifeOverlays session={life} theme={themeId} open={lifeOverlay} typed={earlyJot.text} onclose={() => (overlay = null)} onaccount={() => commands?.run("nav.page", { page: "money" })} />
    {/key}
  {/if}

  {#if Hosts}
    <Hosts.ConfirmHost bind:this={confirmHost} />
    <Hosts.ListPickerHost bind:this={pickerHost} {engine} />
    {#if commands}
      <Hosts.ListCoverHost bind:this={listCoverHost} {engine} {commands} />
    {/if}
  {/if}
  {#if runtime && engine}
    <OverlayHost bind:this={overlayHost} {ui} commands={runtime.commands} {engine} search={runtime.search} userId={account.account?.userId} storage={device} />
  {/if}
  {#if goalAsk !== undefined && engine && commands}
    {@const G = Goals ?? loadedGoals()}
    {#if G}
      {#key goalAsk}
        <G.GoalDialog {engine} {commands} id={goalAsk.id} area={goalAsk.area} onpage={onPage !== undefined} userId={account.account?.userId} onclose={() => (goalAsk = undefined)} />
      {/key}
    {/if}
  {/if}
  {#if Bill && overlay === "paywall" && runtime}
    {#key paywallOpens}
      <Bill.PaywallHost commands={runtime.commands} access={runtime.access} plan={paywallPlan} dark={tourDark} onclose={() => (overlay = null)}
        onfail={(message) => ((overlay = null), notices.push({ message, tone: "error" }))} />
    {/key}
  {/if}
  <!-- The Lifetime offer is a running trial's only, as its chip is. -->
  {#if Bill && access && runtime && engine && account.account && Bill.chipOf(access)}
    {#key runtime}
      <Bill.OfferHost {engine} commands={runtime.commands} userId={account.account.userId} due={offerDue === account.account.userId}
        blocked={overlay !== null || route.name !== "home" || goalAsk !== undefined || popoverOpen() || (sheeted && sheetAt !== "strip")} />
    {/key}
  {/if}
  {#if WelcomeTour && overlay === "onboarding" && runtime}
    <WelcomeTour commands={runtime.commands} theme={themeId} money={() => import("./tour-money").then((m) => m.openTourMoney())} onclose={() => (overlay = null)} />
  {/if}
  {#if Connect && route.name === "connect"}
    <Connect request={route.request} onclose={() => router.navigate(base)} />
  {/if}
  {#if ThemeWindow && overlay === "themes" && runtime && !narrow}
    <ThemeWindow
      anchor={barOff ? navFoot : themeAnchor}
      commands={runtime.commands}
      choice={themeChoice ?? bootTheme}
      systemDark={scheme.dark}
      onpreview={setPreviewTheme}
      onclose={() => (overlay = null)}
    />
  {/if}
  {#if SelectionBar && runtime && engine && route.name === "home"}
    <SelectionBar
      commands={runtime.commands}
      {engine}
      kind={selection.lists ? "lists" : "tasks"}
      count={selection.lists ? selection.lists.length : (group?.items.length ?? 0)}
      onlift={(px) => (toastLift = px)} />
  {/if}
  <ToastHost notices={notices.list} {onaction} ondismiss={notices.dismiss} lift={toastLift + (sheeted ? STRIP_PX : 0)} />
</div>

<style>
  .shell {
    display: flex;
    height: 100dvh;
    background: var(--theme-sidebar-bg, color-mix(in oklch, var(--sidebar) 48%, var(--background)));
    color: var(--foreground);
  }
  /* The top bar over the calendar or a page; the side menu stands beside both. */
  .frame {
    display: flex;
    /* All that the menu leaves, by number: a dialog's host whose styles are still on the way would stand in this row for a
       moment and narrow the calendar in the middle of a jump (Safari, 2027-01-01). */
    flex: none;
    width: calc(100% - var(--nav-w));
    flex-direction: column;
  }
  /* With the menu's own (`NavRail`). */
  @media (prefers-reduced-motion: no-preference) {
    .folds {
      transition: width 260ms cubic-bezier(0.22, 1, 0.36, 1);
    }
  }
  /* A life page: its look (`features/life/look`) colours the whole window, the menu and the bar with it. */
  .shell.life {
    background: var(--life-page, var(--background));
    --nav-bar: var(--card);
  }
  .life-slot {
    flex: 1;
    min-height: 0;
  }
  /* No bar over the page: it begins where the menu does, clear of a phone's notch. */
  .with-nav .life-slot {
    --page-top: max(var(--space-2), env(safe-area-inset-top, 0px));
  }
  /* The installed app's title bar (ADR 0079): the window is held by the strip its buttons stand in. */
  @media (display-mode: window-controls-overlay) {
    .with-nav .life-slot {
      display: flex;
      flex-direction: column;
      --page-top: 0px;
    }
    .with-nav .life-slot::before {
      content: "";
      flex: none;
      height: max(var(--space-2), env(titlebar-area-height, 0px));
      -webkit-app-region: drag;
    }
  }
  .body[hidden],
  .bar.off,
  .calendars-slot.off,
  .bar-calendar.off {
    display: none;
  }
  .bar {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    height: 2.75rem;
    padding: 0 var(--space-3) 0 var(--space-4);
    /* No line under the bar (quiet UI 2026-12-13; header lines polish 2026-11-21 had a half-strength one): the bar and
       the calendar's date row read as one header, and the line under the all-day lane is the header's only one. */
  }
  /* The switch is a 44 px touch target on a coarse pointer: give it room in the bar, so the switch, the sync
     state, the palette's button and the account menu fit in 375 px. */
  @media (max-width: 767px) {
    .bar {
      height: 3.25rem;
    }
  }
  /* The installed app with the Window Controls Overlay (ADR 0079): the bar is the window's title bar. Its content keeps
     clear of the window's own controls (the traffic lights on macOS; Chrome's and the window's buttons elsewhere), its
     empty space drags the window, its controls stay clickable. A tab and a standalone window never match.
     app-region is inherited and Chrome ignores pointer-events for it: a descendant drawn outside the bar turns its whole
     box into a drag handle. The mascot's fixed scrim (the whole window) did, and swallowed every click on the calendar
     and the sidebar (2026-12-16). So the mascot and any floating layer opt out, not only the controls. */
  @media (display-mode: window-controls-overlay) {
    .bar {
      height: max(2.75rem, env(titlebar-area-height, 0px));
      padding-left: calc(max(env(titlebar-area-x, 0px) - var(--nav-w), 0px) + var(--space-2));
      padding-right: calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + var(--space-2));
      -webkit-app-region: drag;
    }
    .bar :global(:is(button, a, input, select, canvas, [role="button"], [role="tab"], [role="radio"], [tabindex])),
    .bar :global(:is(.wordmark, .wordmark *, [popover], dialog, [role="dialog"], [role="menu"], [role="listbox"])),
    .bar :global(:is([role="dialog"], [role="menu"], [role="listbox"], [popover]) *) {
      -webkit-app-region: no-drag;
    }
  }
  /* The logo alone stands for the wordmark at every width (UX polish 3: inside the app the name is noise). */
  .wordmark-text {
    display: none;
  }
  .wordmark {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-13);
    font-weight: 600;
  }
  .bar-calendar {
    display: flex;
    flex: 1;
    min-width: 0;
  }
  /* A phone's whole lists: the calendar's controls have nothing on screen to act on. */
  .bar-calendar.away {
    visibility: hidden;
  }
  .bar-calendar.in-goal :global(.start) {
    opacity: 0.45;
    transition: opacity 150ms var(--ease-out);
  }
  @media (hover: hover) and (pointer: fine) {
    .bar-calendar.in-goal :global(.start:hover) {
      opacity: 1;
    }
  }
  /* The app's own controls (UX polish 2): the sync state, the palette's gear and the account menu, close
     together (8 px). The quiet sync state takes no room (no stray gap beside the gear). */
  .signup {
    padding: 6px 14px;
    border-radius: var(--radius-control);
    background: var(--primary);
    color: var(--primary-foreground);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }
  /* A phone's bar holds the Pane switch too: "Sign up" alone fits in 360 px (the dry run of 2026-12-10 found
     "Sign up free" clipped at 375). */
  @media (max-width: 767px) {
    .signup-free {
      display: none;
    }
    /* The bar must fit a 360 px phone, whatever it shows (the trial's chip, "Sign up", the sync state). A bar wider than
       the screen widens the whole page, and with it every sheet over it: the tour, the plans, the checkout (2026-12-23). */
    .bar {
      gap: var(--space-2);
      padding-right: var(--space-2);
    }
    /* The calendar's controls keep their room; what is after them gives way (the sync state's words, cut). */
    .bar-calendar {
      flex: 1 0 auto;
    }
    .bar .end {
      flex: 0 1 auto;
      gap: var(--space-2);
    }
    /* The search's and the avatar's 44 px targets hold their own air, at the bar's edge too. */
    .bar:not(.demo) {
      padding: 0 0 0 var(--space-3);
    }
    .bar:not(.demo) .end {
      gap: 0;
    }
    /* The sync state takes the chip's place (no plan is bought offline), and is cut rather than widening the bar. */
    .end:has(.sync:not(:empty)) :global([data-trial-chip]) {
      display: none;
    }
    .sync {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .bar.demo .signup {
      padding-inline: 10px;
    }
  }

  /* The tools and mine (the account) read as one row (owner 2026-12-22): the same air between the
     drawn marks. The avatar's circle is wider than a 15px icon, so it stands `--space-2` away, not `--space-1`. */
  .end {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-4);
    min-width: 0;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }
  .mine {
    display: flex;
    align-items: center;
  }
  /* The demo's Sign up is a button of its own and keeps the bar's gap. */
  .bar:not(.demo) .tools + .mine {
    margin-inline-start: calc(var(--space-2) - var(--space-4));
  }
  /* Quiet top-right icons: match `⌘K` and `Calendars` at rest instead of glowing brighter than other bar controls. */
  .tools :global(.icon-btn:not(:hover):not(.active)) {
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
  }
  /* Lit while the panel shows, which is nearly always: a step over the row, not the text's colour. */
  .sidebar-toggle :global(.icon-btn.active:not(:hover)) {
    color: var(--muted-foreground);
  }
  .sidebar-toggle,
  .theme-anchor,
  .calendars-slot {
    display: inline-flex;
  }
  .calendars-slot:empty {
    display: none;
  }

  .sync:empty {
    display: none;
  }
  .sync {
    color: var(--muted-foreground);
    font-size: var(--text-13);
    white-space: nowrap;
  }
  .sync.warn {
    color: var(--pop-red-ink);
  }
  .body {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  /* The calendar stays mounted under a page; each time it is shown again the browser starts this anew. The movement of
     `pp-page` (`features/life/ui/ui.css`). */
  .shell.returns :is(.body, .bar:not(.off)) {
    animation: arrive 600ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes arrive {
    from {
      opacity: 0;
      transform: translateY(12px);
    }
  }
  /* A phone's sheet of lists is measured and fixed in there: nothing moves under it. */
  @media (max-width: 767px) {
    .shell.returns :is(.body, .bar:not(.off)) {
      animation-name: appear;
    }
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .shell.returns :is(.body, .bar) {
      animation: none;
    }
  }
  /* A drag shows its width live: no text selection, and the cursor stays a resize cursor over everything. */
  .body.resizing {
    cursor: col-resize;
    user-select: none;
  }
  .main {
    display: flex;
    flex: 1;
    min-width: 0;
    margin: 0 0 var(--space-2) var(--space-2);
    /* No line around it (owner 2026-12-22): its darker ground alone sets it off from the frame. */
    border-radius: min(var(--radius-card), 0.875rem);
    overflow: hidden;
    background: var(--background);
  }
  .body.sidebar-hidden .main {
    margin-right: var(--space-2);
  }
  .main[hidden] {
    display: none;
  }
  /* No box of its own: the calendar lays out in the main area as before. */
  .calendar-slot {
    display: contents;
  }
  .calendar-slot[hidden] {
    display: none;
  }
  .goal-wait {
    flex: 1;
    margin: 0;
    padding: var(--space-4);
    color: var(--muted-foreground);
  }
  @media (max-width: 767px) {
    .shell {
      background: var(--background);
    }
    .main {
      margin: 0;
      border: 0;
      border-radius: 0;
    }
    /* The calendar ends where its lists begin (`ListsSheet`). */
    .body.sheeted {
      --strip: var(--foot);
      position: relative;
      overflow: hidden;
      isolation: isolate;
    }
    /* Out of sight and reach, but laid out: shown again it measures nothing anew (the sheet's slide keeps its frames). */
    .main.covered {
      visibility: hidden;
    }
    .body.sheeted .main {
      align-self: flex-start;
      height: calc(100% - var(--strip));
    }
    .body.sheeted.sheet-open .main {
      height: calc(100% - var(--strip) - var(--lists));
    }
  }
</style>
