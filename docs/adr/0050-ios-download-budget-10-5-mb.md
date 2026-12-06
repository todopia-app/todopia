# ADR 0050 — The iOS download budget is 10.5 MB

- **Status:** Accepted (owner, 2026-11-29: "raise the iOS budget" rather than lower the Realistic icons' quality).
  Amends §11.1 of the [iOS design](../specs/2026-11-27-ios-design.md) (the "Download size" row, ≤ 8 MB).
- **Context:** app icons per theme ([spec](../specs/2026-11-29-app-icons-design.md) §6), branch `polish/app-icons`.

## Context

Every theme's icon in two styles plus the Standard mark is 28 alternate app-icon sets. iOS keeps every alternate icon in
every device's thinned download, so their bytes are paid by every install. The levers already taken: the alternate sets
hold only the Home Screen's sizes (120, 180, 152, 167 px; a 1024 px image per alternate would add ~35 MB) and the
Settings tiles' previews are JPEG (0.68 MB of source instead of 1.9 MB).

Measured: the thinned `Assets.car` on an @3x iPhone grew from 0.62 MB to 2.75 MB. The app was estimated at ~7.6 MB
before (a zip of a device Release build with the binary stripped and the catalog thinned; App Store encryption makes the
binary compress somewhat less), so it is ~9.7 MB now. The remaining lever, lossy or palette PNGs for the Realistic icons,
trades the icons' look on the home screen, the owner's "must look perfect"; the owner chose the budget.

## Decision

1. **The iOS download budget (App Store thinning, arm64) is 10.5 MB.**
2. Alternate app icons stay at the Home Screen's sizes only; a 1024 px alternate is never added (`generate.py` writes it so).

## Consequences

- About 0.8 MB of headroom on the estimate; the first App Store Connect build replaces the estimate with Apple's own
  figure, and this ADR is revisited if it lands above 10.5 MB.
- A new theme adds two alternate sets (~0.15 MB on an @3x iPhone).
