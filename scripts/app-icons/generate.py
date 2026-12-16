#!/usr/bin/env python3
"""App icons per theme (docs/specs/2026-11-29-app-icons-design.md): every platform's files from the masters.

    python3 scripts/app-icons/generate.py import <icons-plastic dir> <icons-real dir>   # the owner's PNGs → masters
    python3 scripts/app-icons/generate.py                                               # masters → web, Android, iOS
    python3 scripts/app-icons/generate.py pwa                                           # the Standard PWA icons only
    python3 scripts/app-icons/generate.py pwa-themes                                    # every icon's PWA icons and manifest

Needs Pillow (`pip3 install --user pillow`). Run by hand when a master changes; commit what it writes.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MASTERS = os.path.join(ROOT, "docs", "design", "brand", "app-icons")
BRAND = os.path.join(ROOT, "docs", "design", "brand", "logo.webp")
WEB = os.path.join(ROOT, "web", "public", "app-icons")
ANDROID_RES = os.path.join(ROOT, "apps", "android", "app", "src", "main", "res")
IOS_ASSETS = os.path.join(ROOT, "apps", "ios", "App", "Assets.xcassets")

STYLES = {"plastic": "plastic", "real": "real"}  # master folder → name prefix
ICONS = ["default", "paper", "sakura", "mint", "lavender", "nordic", "ann", "espresso", "christmas", "halloween",
         "olive", "forest", "neon", "midnight"]
OWNER_FILE = {"neon": "neon-and-oled"}  # the owner's file names that differ from the icon's
PRIMARY = "plastic-default"  # iOS's primary icon and Android's manifest default: a new user's Default theme, Plastic
MASTER_HEIGHT = 1200

# The owner's 2026-11-28 framing (brand README): the page is 74 of 108 units wide, centred; launchers show ~72.
CANVAS, PAGE, VISIBLE = 108, 74, 72
ANDROID_DENSITIES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}


def names() -> list[str]:
    return ["standard"] + [f"{s}-{i}" for s in STYLES.values() for i in ICONS]


def trim(im: Image.Image) -> Image.Image:
    a = np.asarray(im)[:, :, 3]
    ys, xs = np.where(a > 8)
    return im.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))


def import_masters(plastic_dir: str, real_dir: str) -> None:
    for style, src in (("plastic", plastic_dir), ("real", real_dir)):
        os.makedirs(os.path.join(MASTERS, style), exist_ok=True)
        for icon in ICONS:
            path = os.path.join(src, f"{OWNER_FILE.get(icon, icon)}-{style}.png")
            im = trim(Image.open(path).convert("RGBA"))
            w, h = im.size
            im = im.resize((round(w * MASTER_HEIGHT / h), MASTER_HEIGHT), Image.LANCZOS)
            im.save(os.path.join(MASTERS, style, f"{icon}.webp"), quality=95, method=6)
            print("master", style, icon, im.size)


def page_top(im: Image.Image) -> int:
    """The first row where the page (not the rings) spans most of the width."""
    a = np.asarray(im)[:, :, 3] > 128
    widths = a.sum(1)
    return int(np.argmax(widths > 0.8 * im.size[0]))


def edge_colour(im: Image.Image, top: int) -> tuple[int, int, int]:
    px = np.asarray(im).astype(float)
    h, w = px.shape[:2]
    rows = slice(top + int(0.35 * (h - top)), top + int(0.65 * (h - top)))
    band = np.concatenate([px[rows, int(0.02 * w):int(0.06 * w)].reshape(-1, 4),
                           px[rows, int(0.94 * w):int(0.98 * w)].reshape(-1, 4)])
    band = band[band[:, 3] > 250]
    r, g, b = (int(v) for v in np.median(band[:, :3], 0))
    return r, g, b


def load(name: str) -> Image.Image:
    if name == "standard":
        return trim(Image.open(BRAND).convert("RGBA"))
    style, icon = name.split("-", 1)
    return Image.open(os.path.join(MASTERS, style, f"{icon}.webp")).convert("RGBA")


def foreground(im: Image.Image, size: int) -> Image.Image:
    """The object on a transparent `size` square that stands for 108 units: the page 74 wide, centred."""
    top = page_top(im)
    w, h = im.size
    scale = (PAGE / CANVAS * size) / w
    obj = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    page_h = (h - top) * scale
    out.alpha_composite(obj, ((size - obj.size[0]) // 2, round(size / 2 - page_h / 2 - top * scale)))
    return out


def full_bleed(im: Image.Image, size: int) -> Image.Image:
    """The whole 108 units, opaque: the foreground on the page's edge colour (Android's adaptive icon in one picture)."""
    canvas = Image.new("RGBA", (size, size), edge_colour(im, page_top(im)) + (255,))
    canvas.alpha_composite(foreground(im, size))
    return canvas


def tile(im: Image.Image, size: int) -> Image.Image:
    """The opaque square a home screen masks itself (iOS, the touch icon): the visible 72 of 108."""
    big = round(size * CANVAS / VISIBLE)
    canvas = full_bleed(im, big)
    off = (big - size) // 2
    return canvas.crop((off, off, off + size, off + size)).convert("RGB")


def favicon(im: Image.Image, size: int) -> Image.Image:
    w, h = im.size
    s = max(w, h)
    sq = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    sq.alpha_composite(im, ((s - w) // 2, (s - h) // 2))
    return sq.resize((size, size), Image.LANCZOS)


# The maskable PWA icon's mark: its farthest opaque pixel at this share of the side from the centre. 0.40 is the maskable
# spec's safe zone (a circle of 80 % diameter), but the mark was then ~64 % of the plate, visibly smaller than its
# neighbours in the Dock; the owner asked for it bigger, as Chrome's own (~76 %), on 2026-12-16. At 0.47 an Android
# launcher's circle may clip the tips of the mark's rings; macOS, where the PWA is installed today, clips nothing.
PWA_SAFE_RADIUS = 0.47


def radial_extent(im: Image.Image) -> float:
    """The distance from the image's centre to its farthest opaque pixel, in px."""
    a = np.asarray(im)[:, :, 3] > 8
    ys, xs = np.nonzero(a)
    h, w = a.shape
    return float(np.sqrt((xs + 0.5 - w / 2) ** 2 + (ys + 0.5 - h / 2) ** 2).max())


def white_plate(im: Image.Image, size: int) -> Image.Image:
    """The mark on an opaque white square (#ffffff at the top to #f0f0f0 at the bottom) with a soft shadow under it,
    the mark inside the safe zone. macOS clips Chrome's installed-app icon to its own squircle and draws the plate's rim
    and shadow (as for Chrome's own icon); Android masks it to the launcher's shape."""
    ramp = np.repeat(np.linspace(255, 240, size).astype(np.uint8)[:, None], size, 1)
    canvas = Image.merge("RGBA", [Image.fromarray(ramp)] * 3 + [Image.new("L", (size, size), 255)])
    mark = trim(im)
    scale = PWA_SAFE_RADIUS * size / radial_extent(mark)
    obj = mark.resize((max(1, round(mark.size[0] * scale)), max(1, round(mark.size[1] * scale))), Image.LANCZOS)
    x, y = (size - obj.size[0]) // 2, (size - obj.size[1]) // 2
    pad = round(size * 0.06)
    shadow = Image.new("RGBA", (obj.size[0] + 2 * pad, obj.size[1] + 2 * pad), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 255), (pad, pad), obj.split()[3].point(lambda v: round(v * 0.16)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(size * 0.018))
    canvas.alpha_composite(shadow, (x - pad, y - pad + round(size * 0.015)))
    canvas.alpha_composite(obj, (x, y))
    return canvas.convert("RGB")


def generate_pwa() -> None:
    """The web app manifest's icons (ADR 0079, web/public/app/manifest.webmanifest): the Standard brand mark at 192 and
    512 px, `any` the whole object on a transparent square (as the favicon), `maskable` the mark on a white plate
    (`white_plate`): Chrome on macOS installs the maskable icon, and macOS makes it a white squircle like Chrome's own."""
    im = load("standard")
    for px in (192, 512):
        favicon(im, px).save(os.path.join(WEB, f"standard-{px}.png"), optimize=True)
        white_plate(im, px).save(os.path.join(WEB, f"standard-maskable-{px}.png"), optimize=True)
        print("pwa", px)


MANIFEST = os.path.join(ROOT, "web", "public", "app", "manifest.webmanifest")


def icon_src(file: str) -> str:
    """An icon's URL in a manifest, versioned by its bytes: Chrome (144+) re-downloads an installed app's icons only when
    their URLs change, so a redrawn icon must get a new one (ADR 0079)."""
    with open(os.path.join(WEB, file), "rb") as f:
        return f"/app-icons/{file}?v={hashlib.sha256(f.read()).hexdigest()[:8]}"


def write_manifest(path: str, icons: list[dict]) -> None:
    with open(MANIFEST) as f:
        base = json.load(f)
    with open(path, "w") as f:
        json.dump({**base, "icons": icons}, f, indent=2)
        f.write("\n")


def pwa_icons(stem: str) -> list[dict]:
    """The manifest entries of `stem`'s files: `-{192,512}` as `any`, `-maskable-{192,512}` as `maskable`."""
    return [{"src": icon_src(f"{stem}{kind}-{px}.png"), "sizes": f"{px}x{px}", "type": "image/png", "purpose": purpose}
            for kind, purpose in (("", "any"), ("-maskable", "maskable")) for px in (192, 512)]


def generate_pwa_themes() -> None:
    """One manifest per app icon (ADR 0079), `web/public/app/manifest-<name>.webmanifest`: the base manifest (the same
    `id`, `start_url` and `scope`) with that icon's files, `<name>-pwa-{192,512}.png` (`any`, as the favicon) and
    `<name>-pwa-maskable-{192,512}.png` (the white plate). The app links the manifest of the icon it wears, so Chrome
    offers the installed app that icon. The base manifest names the Standard icons."""
    generate_pwa()  # Standard's files, `standard-{192,512}.png` and `standard-maskable-{192,512}.png`
    for name in names():
        if name != "standard":
            im = load(name)
            for px in (192, 512):
                favicon(im, px).save(os.path.join(WEB, f"{name}-pwa-{px}.png"), optimize=True)
                white_plate(im, px).save(os.path.join(WEB, f"{name}-pwa-maskable-{px}.png"), optimize=True)
        stem = "standard" if name == "standard" else f"{name}-pwa"
        write_manifest(os.path.join(ROOT, "web", "public", "app", f"manifest-{name}.webmanifest"), pwa_icons(stem))
        print("pwa manifest", name)
    write_manifest(MANIFEST, pwa_icons("standard"))


def res_name(name: str) -> str:
    return name.replace("-", "_")


def generate() -> None:
    os.makedirs(WEB, exist_ok=True)
    colours = []
    for name in names():
        im = load(name)
        favicon(im, 64).save(os.path.join(WEB, f"{name}-64.png"), optimize=True)
        tile(im, 180).save(os.path.join(WEB, f"{name}-180.png"), optimize=True)

        # Android: the Standard icon is the existing ic_launcher (made by the same rule, owner 2026-11-28).
        if name != "standard":
            rn = res_name(name)
            for density, px in ANDROID_DENSITIES.items():
                d = os.path.join(ANDROID_RES, f"mipmap-{density}")
                foreground(im, px).save(os.path.join(d, f"ic_launcher_{rn}_foreground.webp"), quality=90, method=6)
            with open(os.path.join(ANDROID_RES, "mipmap-anydpi", f"ic_launcher_{rn}.xml"), "w") as f:
                f.write(ADAPTIVE.format(rn=rn))
            r, g, b = edge_colour(im, page_top(im))
            colours.append(f'    <color name="ic_launcher_{rn}_background">#{r:02X}{g:02X}{b:02X}</color>')

        # iOS: the primary AppIcon is PRIMARY (one 1024 px image, the App Store's); every other name is an alternate set
        # of the Home Screen's sizes only: a 1024 px alternate stays in every device's thinned catalog (+35 MB for 28).
        if name == PRIMARY:
            write_iconset(os.path.join(IOS_ASSETS, "AppIcon.appiconset"), {"AppIcon.png": tile(im, 1024)}, IOS_PRIMARY)
        else:
            files = {f"AppIcon-{pt}@{sc}x.png": tile(im, px) for (_idiom, pt, sc, px) in IOS_ALTERNATE_SIZES}
            write_iconset(os.path.join(IOS_ASSETS, f"AppIcon-{name}.appiconset"), files, ios_alternate_contents())
        # The Settings tiles' previews (56 pt @2x / @3x), JPEG: an icon set cannot be loaded as an image.
        prev = os.path.join(IOS_ASSETS, "AppIconPreviews", f"AppIconPreview-{name}.imageset")
        write_iconset(prev, {f"AppIconPreview-{name}@2x.jpg": tile(im, 112), f"AppIconPreview-{name}@3x.jpg": tile(im, 168)},
                      ios_preview_contents(name))
        print("icon", name)

    generate_pwa_themes()

    with open(os.path.join(ANDROID_RES, "values", "ic_launcher_icons.xml"), "w") as f:
        f.write('<?xml version="1.0" encoding="utf-8"?>\n<!-- Generated by scripts/app-icons/generate.py:'
                ' each icon\'s page edge colour. -->\n<resources>\n' + "\n".join(colours) + "\n</resources>\n")


ADAPTIVE = """<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by scripts/app-icons/generate.py. -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_{rn}_background" />
    <foreground android:drawable="@mipmap/ic_launcher_{rn}_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />
</adaptive-icon>
"""

XCODE_INFO = {"author": "xcode", "version": 1}
IOS_PRIMARY = {
    "images": [{"filename": "AppIcon.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"}],
    "info": XCODE_INFO,
}
# (idiom, points, scale, pixels): the Home Screen's icon on iPhone and iPad.
IOS_ALTERNATE_SIZES = [("iphone", "60", 2, 120), ("iphone", "60", 3, 180), ("ipad", "76", 2, 152), ("ipad", "83.5", 2, 167)]


def ios_alternate_contents() -> dict:
    return {"images": [{"filename": f"AppIcon-{pt}@{sc}x.png", "idiom": idiom, "scale": f"{sc}x", "size": f"{pt}x{pt}"}
                       for (idiom, pt, sc, _px) in IOS_ALTERNATE_SIZES], "info": XCODE_INFO}


def ios_preview_contents(name: str) -> dict:
    return {"images": [{"idiom": "universal", "scale": "1x"},
                       {"filename": f"AppIconPreview-{name}@2x.jpg", "idiom": "universal", "scale": "2x"},
                       {"filename": f"AppIconPreview-{name}@3x.jpg", "idiom": "universal", "scale": "3x"}],
            "info": XCODE_INFO}


def write_iconset(d: str, files: dict, contents: dict) -> None:
    """Replaces an asset set's images with `files` (PNG lossless, JPEG at quality 92) and writes its Contents.json."""
    os.makedirs(d, exist_ok=True)
    for old in os.listdir(d):
        if old.endswith((".png", ".jpg")):
            os.remove(os.path.join(d, old))
    for fn, img in files.items():
        if fn.endswith(".jpg"):
            img.save(os.path.join(d, fn), quality=92, subsampling=0, optimize=True)
        else:
            img.save(os.path.join(d, fn), optimize=True)
    with open(os.path.join(d, "Contents.json"), "w") as f:
        json.dump(contents, f, indent=2)
        f.write("\n")

if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "import":
        import_masters(sys.argv[2], sys.argv[3])
    elif len(sys.argv) == 1:
        generate()
    elif sys.argv[1:] == ["pwa"]:
        generate_pwa()
    elif sys.argv[1:] == ["pwa-themes"]:
        generate_pwa_themes()
    else:
        sys.exit(__doc__)
