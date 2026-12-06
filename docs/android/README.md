# Android — release documents

- The release checklist (keys, builds, the Play Console steps), the store listing and the Data safety answers are the
  maintainer's documents, kept outside the public repository.
- Uploads to Play's testing tracks are scripted (`make play-upload TRACK=alpha`, the Play Developer API through a
  service account): the setup and the steps are in
  [apps/android/AGENTS.md](../../apps/android/AGENTS.md#publishing-to-google-play-make-play-upload-track).
- [privacy-policy.md](privacy-policy.md) — a draft for `https://todopia.app/privacy`.

The app itself: [apps/android/AGENTS.md](../../apps/android/AGENTS.md); its design:
[docs/specs/2026-11-22-android-design.md](../specs/2026-11-22-android-design.md).
