# TPWidgetsUI

- **What:** The home-screen widgets (Calendar, Agenda, Quick add), the New task control (iOS 18) and every App Intent
  the widgets, the control and Siri / Shortcuts run (spec §8–9, ADR 0047 §8–9). Linked by the widget extension
  (`apps/ios/Widgets`) and by the app through TPAppShell, so each process carries the intents it runs.
- **Layer:** 6 (apps/ios/AGENTS.md).
- **May import:** Foundation, SwiftUI, WidgetKit, AppIntents, os; TPCore, TPShared, TPDesign.
- **Must not import:** TodopiaKit's TPSync / TPModel / TPCommands / TPAuth, TPPlatform, TPComponents, every feature.

## Layout

```
Shared/    WidgetsAppGroup (+ WidgetData: missing / signedOut / ready) · WidgetLinks + WidgetKinds · WidgetPalette
           (+ HexColor, WidgetTheme(themeID:)) · WidgetStyle (rendering modes, type scale, checkbox, notices) ·
           WidgetTimeline (entry dates) · WidgetSnapshotPreview (WidgetSnapshot.preview) · TodopiaMark (the app's
           mark as a one-colour glyph, plain or with a ＋ in a notch)
Calendar/  CalendarLayout (pure: days, hours, card frames, lanes and "+N", content) · CalendarWidget (configuration
           intent, provider) · CalendarWidgetView
Agenda/    AgendaLayout (pure: items, capacity, sections) · AgendaWidget (provider, view, rows)
QuickAdd/  QuickAddWidget (small + accessories) · NewTaskControl
Intents/   WidgetActions (what the intents do, testable on any App Group) · WidgetIntents (Toggle, Page, AddTask,
           OpenCapture, CaptureLaunch)
```

## Invariants

1. **Never loads the store, the engine or the model** (the extension's ~30 MB). A widget decodes `widgets.snapshot`
   once per timeline (`WidgetData.load`) and shares it with every entry; nothing else is read.
2. **An action is a queue line first.** The toggle intent appends an `ActionEntry` (fresh UUIDv7) to the action queue
   (a repeating item's carries `anchor`, the day it starts on in the snapshot: `ToggleTaskIntent(item:complete:)`),
   then rewrites the snapshot optimistically (`SnapshotStore.setState`); a failed rewrite is reported to `Faults`,
   never thrown (the app redraws after its drain). Add appends a `CaptureEntry`; page writes `WidgetStateStore`.
3. **Capture surfaces read no user data.** Quick add reads only the snapshot's two themes (an appearance setting) on
   the home screen, nothing on the lock screen; `AddTaskIntent` only appends.
4. **Content is pure.** `CalendarLayout` and `AgendaLayout` are functions of the snapshot, `now`, the size and the
   locale; views draw their output at fixed positions (no `GeometryReader`; the provider passes `displaySize`).
   Malformed minutes, hues or colours never trap: they are clamped or fall back (Default theme, neutral hue).
5. **Timelines:** an entry now and on every whole hour of the snapshot's zone for 24 hours (midnight included),
   `.after(last)`; no snapshot / signed out: one entry, `.after(next midnight)`.

## Non-obvious

- **The Calendar widget's day count is Android's days chip**, not an Edit Widget configuration (the owner's choice):
  `SetCalendarDaysIntent` cycles 1 2 3 5 7, kept per size in `WidgetStateStore.State.days` (Auto until the chip is first
  used). (The grey placeholder once blamed on the configuration was the `AppIntentsPackage` include below.)
- **App Intents from a package, without `AppIntentsPackage`**: Xcode 27 merges this package's intents into the app's and the
  extension's own `Metadata.appintents` (all five: Toggle, Page, SetCalendarDays, Add, OpenCapture). A target must not
  list them through `AppIntentsPackage.includedPackages`: that writes `extract.packagedata` `includes`, which iOS 26's
  linkd cannot match against an imported symbol of a statically linked package, so it registers no intent of the bundle
  (dead widget buttons, nothing in Shortcuts; iOS 27 and the simulator accept it). `scripts/ios-intents-metadata.py`
  checks the built app in `make check-ios`. The `AppShortcutsProvider` lives in the app target only
  (`App/TodopiaAppIntents.swift`): an extension may not have one.
- **Intents are not `nonisolated` types**: `@Parameter` storage cannot be `nonisolated`. They are plain structs with
  `nonisolated perform()` where it writes files (Toggle, Page, Add); `OpenCaptureIntent.perform` is `@MainActor` and
  hands the request to `CaptureLaunch`, which the shell installs (a request before that waits).
- **Authentication:** Toggle `.requiresAuthentication` (changes data; StandBy on a locked phone asks to unlock), Page
  and Add `.alwaysAllowed` (view state; append-only capture — spec §9 "works from the lock screen").
- **Paging is per kind and family** (WidgetKit gives intents no instance id); the offset expires with its day and is
  clamped to the snapshot's window. The page buttons carry the shown day count (`PageCalendarIntent.dayCount`).
- **Calendar grid:** a fixed window of whole hours (the hour before now on today, else the first card's hour, at most
  8:00), as many as fill the height at ~30 pt an hour, moved earlier to end by midnight. Lanes repack the shown days'
  bars in the app's lane order; overflow folds into Android's per-column "+N". Open cards below the window: a "+N"
  at the column's foot.
- **Lock screen (Quick add):** circular — `TodopiaMark(plus: true)` on `AccessoryWidgetBackground`; rectangular — the
  system's anatomy: a header (mark + "todopia", `.headline`, accentable), "Add a task…" in `.body` secondary, a ＋ disc
  at the trailing edge; inline and the New task control — the custom symbol `todopia.add` from the extension's asset
  catalog (`Widgets/Assets.xcassets/todopia.add.symbolset`, written by `scripts/ios-gen-mark-symbol.py` from
  TodopiaMark's grid: change both together). Accessories have a clear container background (the lock screen draws
  none). The mark is drawn even-odd: the eyes and the gap round the ＋ show the wallpaper in vibrant mode.
- **Rendering modes:** in accented / vibrant modes colours become levels of `.primary`; the today pill, the now line,
  the checkboxes, the card edges and the ring are `widgetAccentable()`.
- **Calendar fills are card fills** (Neon, 2026-11-28): `WidgetStyle.cardFill` is the hue's `card` (the won't-do tint for
  won't do) and a card's or bar's text `cardInk` / `cardMuted`, from the snapshot theme's optional `WidgetHue.card`,
  `cardInk`, `cardInkMuted`, `wontDo` (an older snapshot without them draws as before: surface, ink, muted, neutral
  surface). The calendar widget's cards have no checkbox, so no card check is carried.
- **Type is the theme family's system stand-in, never the bundled family**: `WidgetStyle.font(size, weight)` is
  `.system` in the family's closest design (SF / New York / SF Rounded); `titleWeight` is the theme's `--weight-title`
  as a CSS weight. The system draws a widget in its own process, which cannot resolve a font the extension made from
  data (ADR 0048's bundled woff2): with them the widget stayed on its grey placeholder on the owner's iPhone (iOS 26.6)
  while the timeline and every in-process render were fine. `make check-ios` refuses a ThemeFonts call here. The
  extension's copy of TPDesign's `Fonts` bundle is unused by the widgets. The snapshot carries no font.
- The capture title rule is TPShared's `CaptureTitle`, shared with TPCapture.
- `WidgetRenderTests` writes every family as PNG to `TP_WIDGET_RENDER_DIR` when set
  (`TEST_RUNNER_TP_WIDGET_RENDER_DIR=<dir> xcodebuild test …`); never commit them.
