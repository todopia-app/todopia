#!/usr/bin/env python3
"""Checks a built Todopia.app's App Intents metadata (make check-ios, after the app build).

iOS 26's linkd drops every intent of a bundle whose Metadata.appintents/extract.packagedata includes a package
(`AppIntentsPackage.includedPackages`) it cannot match against an imported symbol: a statically linked Swift package
(TPWidgetsUI) never matches, so the widgets' buttons are dead and the app is missing from Shortcuts. iOS 27 accepts
it, so nothing on the simulator shows the failure. The intents are compiled into each target's own metadata instead.

usage: ios-intents-metadata.py <path to Todopia.app>
"""
import json
import pathlib
import sys

# Each bundle and the intents it must carry itself.
EXPECTED = {
    ".": {"AddTaskIntent", "OpenCaptureIntent", "PageCalendarIntent", "SetCalendarDaysIntent", "ToggleTaskIntent"},
    "PlugIns/TodopiaWidgets.appex": {"PageCalendarIntent", "SetCalendarDaysIntent", "ToggleTaskIntent", "AddTaskIntent",
                                     "OpenCaptureIntent"},
}


def check(app: pathlib.Path) -> list[str]:
    problems = []
    for rel, intents in EXPECTED.items():
        meta = app / rel / "Metadata.appintents"
        name = rel if rel != "." else app.name
        package = meta / "extract.packagedata"
        if package.exists():
            includes = json.loads(package.read_text()).get("includes", [])
            if includes:
                problems.append(f"{name}: includes packages {includes} — iOS 26 then registers no intent")
        actions_file = meta / "extract.actionsdata"
        if not actions_file.exists():
            problems.append(f"{name}: no App Intents metadata")
            continue
        actions = set(json.loads(actions_file.read_text()).get("actions", {}))
        missing = intents - actions
        if missing:
            problems.append(f"{name}: intents missing from its own metadata: {sorted(missing)}")
    return problems


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__.strip().splitlines()[-1], file=sys.stderr)
        return 2
    problems = check(pathlib.Path(sys.argv[1]))
    for p in problems:
        print(f"ios-intents-metadata: {p}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
