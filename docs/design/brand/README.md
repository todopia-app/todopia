# Brand

`logo.webp` is the todopia mark (owner, 2026-11-24, replacing the 2026-11-14 mark): a mint calendar
page with three rings, two black "eyes" and a curled corner. It is the master for every derived asset,
1481 × 1481 with a transparent ground; the owner's 1400 × 1481 original is centred on that square.

Derived assets (`web/public/`, served at the site root, unhashed):

| File | Size | Use |
|---|---|---|
| `favicon.png` | 64 × 64, transparent | tab icon (landing and app) |
| `apple-touch-icon.png` | 180 × 180, mark at 80 % on Loam's cream `#F4F1EA` | iOS home screen (iOS fills transparency with black) |
| `logo.webp` | 96 × 96, transparent | the landing (72 px) and the app's top bar (20 px) |

`google-oauth-logo-120.png` (120 × 120, the mark at 72 % on Loam's cream `#F4F1EA`) is the logo of the Google Auth
Platform's consent screen (Branding); it stays here, not in `web/public/`.

Regenerate them from the master with a Lanczos resize when it changes. The Android app
(`apps/android` on the `android/*` branches) takes its icons from the master too: the adaptive
icon's foreground (`mipmap-*/ic_launcher_foreground.webp`: the master scaled so the page is 74 dp wide on the
108 dp canvas and centred on it — the page fills the launcher's mask, its edges and the rings' tops run past
it, owner 2026-11-28: no cream frame), on the page's mint `#ACE0B8`
(`ic_launcher_background`), its monochrome layer (the same silhouette in black, the black eyes and rings cut out)
and the account screen's `account_logo.webp` (192 × 192).

## App icons per theme (2026-11-29)

The owner's per-theme icons ([spec](../../specs/2026-11-29-app-icons-design.md)): `app-icons/plastic/<icon>.webp` and
`app-icons/real/<icon>.webp`, 14 each (`default` for Default Light / Dark, `sakura` for the theme id `blossom`, `neon`
for OLED and Neon), trimmed and 1200 px high, imported from the owner's PNGs by
`python3 scripts/app-icons/generate.py import <icons-plastic> <icons-real>`. `python3 scripts/app-icons/generate.py`
(Pillow) then writes every platform's files from them and from `logo.webp` (the Standard icon), all on the framing above
(the page 74 of 108 units wide, centred, on its own edge colour): `web/public/app-icons/<name>-64.png` (the favicon,
transparent) and `<name>-180.png` (the touch icon); Android's `mipmap-*/ic_launcher_<name>_foreground.webp`,
`mipmap-anydpi/ic_launcher_<name>.xml` and `values/ic_launcher_icons.xml` (Standard stays `ic_launcher`); iOS's
`AppIcon.appiconset` (now Plastic Default, a new user's icon; 1024 px), `AppIcon-<name>.appiconset` (the Home
Screen's sizes only: 120, 180, 152, 167 px; a 1024 px alternate would stay in every thinned download) and
`AppIconPreviews/AppIconPreview-<name>.imageset` (the Settings tiles, 112 / 168 px JPEG). The
landing keeps `favicon.png` and `apple-touch-icon.png`: it is the brand.
