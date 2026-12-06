#!/usr/bin/env python3
"""Checks apps/ios's two Package.swift files against the layering table of apps/ios/AGENTS.md (ADR 0047).

A target may depend only on targets of strictly lower layers (TPAppShell's features excepted: it is the root);
features (layer 6) never depend on each other; every target must be in the table. Exit 1 with the violations."""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "apps" / "ios"

LAYERS = {
    "TPCore": 1, "TPProto": 1, "TPShared": 1,
    "TPSync": 2, "TPAuth": 2, "TPDesign": 2, "TPPlatform": 2,
    "TPModel": 3,
    "TPCommands": 4,
    "TPComponents": 5,
    "TPCalendar": 6, "TPTasks": 6, "TPEditor": 6, "TPSearchUI": 6, "TPAccount": 6, "TPCapture": 6,
    "TPReminders": 6, "TPWidgets": 6, "TPWidgetsUI": 6,
    "TPAppShell": 7,
}
# Same-layer dependencies the table allows (TPPlatform adapts TPSync and TPAuth to iOS: the Keychain, connectivity).
ALLOWED_SAME_LAYER: set[tuple[str, str]] = {("TPPlatform", "TPSync"), ("TPPlatform", "TPAuth")}


def targets(package_dir: Path) -> dict[str, list[str]]:
    """Target name -> the names of the targets/products it depends on, from `swift package dump-package` (the manifest
    evaluated by SwiftPM itself, so no Swift is parsed here). Test targets are left out."""
    env = dict(os.environ, DEVELOPER_DIR=os.environ.get("DEVELOPER_DIR", "/Applications/Xcode.app/Contents/Developer"))
    out = subprocess.run(["swift", "package", "dump-package"], cwd=package_dir, env=env, check=True,
                         capture_output=True, text=True).stdout
    found: dict[str, list[str]] = {}
    for t in json.loads(out)["targets"]:
        if t["type"] == "test":
            continue
        deps = []
        for d in t.get("dependencies", []):
            kind, value = next(iter(d.items()))
            deps.append(value[0])  # byName / target / product: the name comes first
        found[t["name"]] = [d for d in deps if d.startswith("TP")]
    return found


def imports(package_dir: Path, target: str) -> set[str]:
    """The TP modules a target's sources import (`import TPX`, `public import TPX`, `@testable import TPX`)."""
    found: set[str] = set()
    for f in (package_dir / "Sources" / target).rglob("*.swift"):
        for line in f.read_text().splitlines():
            m = re.match(r"\s*(?:@\w+\s+)*(?:public |internal |package |private |fileprivate )?import (TP\w+)", line)
            if m:
                found.add(m.group(1))
    return found


def main() -> int:
    problems: list[str] = []
    for manifest in ["TodopiaKit", "TodopiaUI"]:
        package_targets = targets(ROOT / manifest)
        for name, deps in package_targets.items():
            # What the sources import must be declared (a build can compile an undeclared import by build order).
            for imported in imports(ROOT / manifest, name) - set(deps) - {name}:
                problems.append(f"{manifest}: {name} imports {imported} without declaring it in Package.swift")
            if name not in LAYERS:
                problems.append(f"{manifest}: target {name} is not in the layering table (apps/ios/AGENTS.md)")
                continue
            for dep in deps:
                if dep not in LAYERS:
                    problems.append(f"{manifest}: {name} depends on {dep}, which is not in the layering table")
                elif LAYERS[dep] > LAYERS[name] or (
                    LAYERS[dep] == LAYERS[name] and (name, dep) not in ALLOWED_SAME_LAYER
                ):
                    problems.append(f"{manifest}: {name} (layer {LAYERS[name]}) must not depend on {dep} "
                                    f"(layer {LAYERS[dep]})")
    for p in problems:
        print(p, file=sys.stderr)
    if not problems:
        print("ios layering: ok")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
