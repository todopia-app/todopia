# todopia for Raycast

Add a task to your [todopia](https://todopia.app) Inbox from any app on your Mac: press a hotkey, type, press Enter.

## Quick Add Task

1. Open Raycast Settings → Extensions → todopia → **Quick Add Task**, and record a hotkey (for example ⌥⇧Space).
2. Press it anywhere. Type the task and press Enter. Press Tab first if you want to add notes.
3. Raycast closes and says "Added to todopia". The task is in your Inbox, on every device.

The first time, Raycast opens todopia in your browser. Sign in, switch on **Allow changes** and press **Allow**. The
task you typed is kept and added right after.

## Nothing gets lost

Every task is saved in Raycast before it is sent. If todopia can't be reached — no internet, a sign-in that has to be
renewed — you see "Saved — will add to todopia…", and it is added on your next Quick Add, or by **Send Pending Tasks**,
which runs every 10 minutes by itself. A task is never added twice.

## Undo and disconnect

Raycast adds tasks the way an AI assistant does: every change shows up in todopia under **Settings → AI assistants**,
where you can undo it for 30 days or disconnect Raycast. To sign out in Raycast, open the extension's settings and
choose **Log out**.

## Self-hosted todopia

Set **Server** in the extension's settings to your todopia address (for example `https://todo.example.com`). Your
server needs to reach raycast.com over https when you sign in: that is how it recognises Raycast.

## Develop

```bash
npm install
npm run dev      # loads the extension into Raycast (ray develop)
npm test         # unit tests (vitest)
npm run build
npm run lint
```

To try it against a local todopia, start it with `make dev` at the repository root and set **Server** to
`http://localhost:5173`.
