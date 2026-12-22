# Contributing to todopia

Thanks for wanting to help. Bug reports, ideas, docs, translations of the self-host guide and code are all welcome.

## Before you start

- **Small fix?** Open a pull request straight away.
- **A feature or a bigger change?** Open an issue first, or ask in [Discord](https://discord.gg/gdbaCQTXju), so we agree on the shape before you
  spend a weekend on it. Every feature in todopia starts as a short spec in [docs/specs](docs/specs), and decisions
  that change the architecture get an ADR in [docs/adr](docs/adr).
- **Looking for something to do?** Try the
  [good first issues](https://github.com/todopia-app/todopia/labels/good%20first%20issue).
- **Security problem?** Don't open an issue: see [SECURITY.md](SECURITY.md).

## AI-assisted pull requests are welcome

todopia itself is built with coding agents, so we won't turn away a pull request because an AI helped write it. We
ask the same thing of every pull request, however it was written:

- you have **read every line** and can explain it;
- you have **run it**: the tests pass and you tried the change in the app;
- it does **one thing**, with tests that would fail without it;
- you have signed the [CLA](CLA.md): the `license/cla` check on the pull request is green.

Agents working in this repository should read [AGENTS.md](AGENTS.md) first. It holds the rules the codebase is built
on, and every layer and feature directory has its own `AGENTS.md`.

## Setting up

You need Go 1.27, Node 24, pnpm 11.7, Docker, [lefthook](https://github.com/evilmartians/lefthook),
[gitleaks](https://github.com/gitleaks/gitleaks) and golangci-lint v2. The Android and iOS clients have their own
prerequisites in [apps/android/AGENTS.md](apps/android/AGENTS.md) and [apps/ios/AGENTS.md](apps/ios/AGENTS.md).

```bash
lefthook install   # fast checks on every commit
make dev           # Postgres in Docker, migrations, the Go server with live reload, Vite
```

Open <http://localhost:5173/app/>. Sign-in codes are printed in the server's log in development.

## The rules that matter most

The full list is in [AGENTS.md](AGENTS.md). The short version:

1. **The UI never waits for the network.** Reads and writes go to the local store; the sync engine talks to the
   server in the background.
2. **Every user action is a command** in `web/src/lib/commands`. Shortcuts, `⌘K`, menus and undo come from it.
3. **Every data change is a mutation** through the sync engine. Nothing writes the store directly.
4. **Layers are enforced.** A package imports only the layers below it (dependency-cruiser on the web, depguard on the
   server). A new directory goes into the layering table.
5. **`proto/` changes are additive only.** Never reuse, renumber or retype a field.
6. **Performance budgets are tests.** The shell's size and the frame budgets fail the build when they are exceeded.

## Tests

Every change ships with tests: pure logic gets unit tests, sync and storage get integration tests, and gestures and
flows get end-to-end tests. A bug fix starts with a test that fails.

While you work, run only what your change touches:

```bash
cd web && pnpm vitest run src/lib/model/          # web unit tests
cd web && pnpm exec playwright test e2e/<spec>    # one end-to-end spec
cd server && go test -tags=integration ./internal/<block>/<pkg>/...
```

Before you open the pull request, run the whole gate once:

```bash
make check
```

It runs the checks and tests your change reaches, in about 90 seconds; GitHub runs them all on the pull request. `make check-android` and `make check-ios` are the gates for the native clients.

GitHub Actions runs the same checks on your pull request, in Chromium, except the performance budgets (timing tests
need a quiet machine), WebKit (Linux's is not Safari) and the landing's 3D (it needs a GPU); the maintainer runs those. A red job names the `scripts/check.sh` jobs it ran, and
`TP_CHECK_ONLY=<those jobs> scripts/check.sh` reruns them on your machine; its logs are attached to the run.

## Pull requests

- Keep them focused. Unrelated clean-ups go in their own pull request.
- Write commit messages in the imperative, with a scope: `fix(calendar): keep the ghost under the pointer`.
- Update the `AGENTS.md` of every directory you change when its facts change.
- Code, comments, docs and commit messages are in English.

## License and the contributor agreement

Before your first pull request is merged, you sign the [Contributor License Agreement](CLA.md). CLA Assistant
comments on that pull request with a link: sign in with GitHub, agree, and the `license/cla` check turns green. You
sign once; it covers your later contributions too. A pull request without a green `license/cla` is not merged.

You keep the copyright in your work. You give the maintainer a license to ship it under other terms too, which the
official apps need (the App Store and Google Play don't accept AGPL-only code from third parties), and your
contribution stays available to everyone under the [GNU AGPL-3.0](LICENSE) in this repository.

The text you sign is a gist that mirrors [CLA.md](CLA.md) word for word. A change to CLA.md is made in both places
together, and CLA Assistant then asks contributors to sign the new version.

The brand (name, logo, icons, mascot, recorded voices) is not open for reuse in forks or store listings; see
[TRADEMARK.md](TRADEMARK.md).
