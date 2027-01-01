<p align="center">
  <a href="https://todopia.app/?utm_source=github&utm_medium=readme&utm_campaign=wave1-2026-12">
    <img src="web/public/logo.webp" alt="todopia" width="96" height="96">
  </a>
</p>

<h1 align="center">todopia</h1>

<p align="center">
  <b>The open-source TickTick alternative: tasks on your calendar, instant, local-first.</b>
</p>

<p align="center">
  <a href="https://github.com/todopia-app/todopia/actions/workflows/ci.yml"><img src="https://github.com/todopia-app/todopia/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
  <a href="https://github.com/todopia-app/todopia/stargazers"><img src="https://img.shields.io/github/stars/todopia-app/todopia?style=social" alt="GitHub stars"></a>
</p>

<p align="center">
  <a href="https://todopia.app/app/demo?utm_source=github&utm_medium=readme&utm_campaign=wave1-2026-12"><b>Try the live demo</b></a>
  ·
  <a href="https://todopia.app/?utm_source=github&utm_medium=readme&utm_campaign=wave1-2026-12">todopia.app</a>
  ·
  <a href="selfhost/README.md">Self-host</a>
  ·
  <a href="CONTRIBUTING.md">Contribute</a>
  ·
  <a href="https://discord.gg/gdbaCQTXju">Discord</a>
</p>

<p align="center">
  Launch offer: <a href="https://todopia.app/?utm_source=github&utm_medium=readme&utm_campaign=wave1-2026-12&utm_content=lifetime#pricing">Lifetime Pro</a>, one payment of $49 for the first 25 buyers, then $10 more every 25 sales.
</p>

<p align="center">
  <img src="docs/readme/calendar.gif" alt="A task dragged from the list onto the calendar" width="560">
</p>

todopia puts your tasks and your calendar on one screen. Drag a task onto a day, draw a block of time, stretch it over
a week. Everything happens on your device first, so nothing waits for the network, and it syncs in the background.
Every action is one keystroke away.

## Features

- **Calendar first.** Day, week or any number of days. Draw a task on an empty slot, drag to move, pull an edge to
  resize, stretch over days. Hide the night hours you sleep through.
- **Lists.** Inbox and your own lists, nested and coloured. Group by list, tag or priority.
- **Real tasks.** Markdown descriptions, subtasks 10 levels deep, tags, priorities, repeats, reminders, notes, and
  pictures, voice notes and files inside the description.
- **Keyboard first.** `⌘K` runs every command and setting, `?` shows every shortcut, `j` / `k` to move, `x` to
  complete, and undo / redo for everything.
- **Instant.** Local-first: reads and writes never wait for the server. A Linear-style sync engine keeps your devices
  in step.
- **16 themes, each with its own moment.** Paper, Midnight, Sakura, Christmas, Halloween, OLED and more. Each has its
  own font, pointer, sound and the little celebration you get when you tick a task off.
- **Google Calendar beside your tasks.** See your meetings in the same grid (read-only).
- **Move from TickTick in one step.** Import a TickTick backup: a preview first, then one import, and one click to
  undo it.
- **Backlog, trash, search, weather.** A backlog for "not now", a trash kept for 30 days, instant search with `#tags`,
  and the forecast on your calendar.
- **Web today, phones next.** The web app installs as an app (PWA). The native Android app is in closed testing on
  Google Play and opens to everyone soon, with home-screen widgets and quick capture; iOS comes after it.

<p align="center">
  <img src="docs/readme/themes.gif" alt="The theme window: trying on themes" width="720">
</p>

<p align="center">
  <img src="docs/readme/moments.gif" alt="Completing tasks in the Christmas, Halloween and Sakura themes, each with its own moment" width="520">
</p>

<p align="center">
  <img src="docs/readme/google-calendar.gif" alt="Google Calendar events shown and hidden beside the tasks" width="720">
</p>

## Cloud or self-host

Both run the same code. The cloud sells convenience. Self-hosting is free and has everything unlocked.

| | [todopia cloud](https://todopia.app/?utm_source=github&utm_medium=readme&utm_campaign=wave1-2026-12) | Self-host |
|---|---|---|
| Price | 14-day trial without a card, then pay once: a year of Pro ($29) or Lifetime Pro (from $49); no subscription | Free |
| Every feature and theme | yes, in the trial, Pro and Lifetime | yes |
| Sync and backups | run for you | you run Postgres and the backups |
| Android and iOS apps | Android in closed testing on Google Play, iOS later; both use the cloud | not yet (see below) |
| Push reminders | yes | yes, with HTTPS |
| Google sign-in and Google Calendar | yes | with your own Google OAuth app |
| Unsplash photo covers | yes | with your own Unsplash key |
| Updates | automatic | `docker compose pull` |

## Quick start (self-host)

```bash
git clone https://github.com/todopia-app/todopia.git
cd todopia/selfhost
docker compose pull && docker compose up -d
docker compose logs server | grep "todopia code"
```

Open <http://localhost:8080> and sign up. The last command prints your sign-in code until you set up mail.
[selfhost/README.md](selfhost/README.md) covers a domain with HTTPS, mail, the optional keys, updates and backups.

## Honest notes

- **The Android app (closed testing on Google Play for now) and the iOS app (App Store later) use the todopia
  cloud.** If you self-host, use the web app (it installs as an app on
  desktop and phone), or build the Android app from source with your server's address (a debug build with
  `-Ptp.devServerUrl=https://your.server`, see [apps/android](apps/android/AGENTS.md)). Signing in to your own server
  from the store apps is the first thing on the list if you ask for it.
- **iOS is in the repo; the App Store comes later.**
- **Built by one person with AI agents.** Every line was written with coding agents; one person set the direction,
  tried every feature and decided what got merged. The agents follow the rules in [AGENTS.md](AGENTS.md), and every feature has a written spec in
  [docs/specs](docs/specs) and its decisions in [docs/adr](docs/adr). AI-assisted pull requests are welcome too, if
  you have read and tested them.

## Tech stack

- **Web:** Svelte 5 SPA, TypeScript, a MiniSearch index in a Web Worker, TipTap for descriptions, IndexedDB.
- **Server:** Go, PostgreSQL (pgx + sqlc), WebSocket with Protobuf, S3-compatible storage (Cloudflare R2 or SeaweedFS).
- **Android:** Kotlin and Jetpack Compose, the sync engine ported from the web, SQLite.
- **iOS:** Swift 6, SwiftUI and a UIKit calendar grid, swift-protobuf.
- **Sync:** client-generated ids, mutations up and deltas down, field-level last-writer-wins, one ordered change log per
  workspace. The architecture is in [docs/specs/2026-11-11-foundation-design.md](docs/specs/2026-11-11-foundation-design.md).

## Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md). Issues labelled
[good first issue](https://github.com/todopia-app/todopia/labels/good%20first%20issue) are a good way in. Found a
vulnerability? Please follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## License and trademark

The code is under the [GNU AGPL-3.0](LICENSE). The names todopia and Chill Planner, their
logos, the mascot, the app icons and the recorded sounds are not: see [TRADEMARK.md](TRADEMARK.md) and [LICENSE-ASSETS](LICENSE-ASSETS). You can run todopia as it is,
for yourself or your company. A fork that ships a modified product, any store listing and any hosted service for
others need their own name and icons. Contributions come under a light [CLA](CLA.md): you keep your copyright.
Third-party licenses are listed in [docs/licenses.md](docs/licenses.md).
