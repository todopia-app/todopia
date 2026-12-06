# TPCore

- **What:** Ports apps/android/core: ids (monotonic UUIDv7, UUIDv5), fractional sort keys, civil dates as epoch days, zones and Temporal-compatible wall time, time formatting, the injected `Clock`, the `Faults` seam.
- **Layer:** 1 (apps/ios/AGENTS.md).
- **May import:** Foundation, CryptoKit.
- **Must not import:** every other TP module.
- **Invariants:**
  - Pure: no wall clock or default zone read outside `SystemClock` / `Ids.uuidv7()`.
  - `Zones.zone(named:)` follows the server's grammar; Foundation lists some zones only under legacy names (`Asia/Calcutta`), so a region name Foundation resolves under the same spelling counts.
