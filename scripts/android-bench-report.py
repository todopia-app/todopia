#!/usr/bin/env python3
"""Prints the macrobenchmark results of scripts/android-bench.sh as a table against the spec's budgets (§12.1).

Usage: android-bench-report.py <connected_android_test_additional_output dir>
Reads every *benchmarkData.json below it. Startup metrics: min / median / p95 / max over the iterations; frame
metrics: percentiles over all frames of all iterations, and how many frames missed one vsync (> 16.7 ms) or two
(> 32 ms; the budget allows none). The emulator runs 60 Hz."""
import glob
import json
import math
import os
import sys

VSYNC_MS = 1000.0 / 60.0

# (class, test) -> (what, metric, budget in ms or None, note)
STARTUP = [
    ("StartupBenchmark", "coldWithProfile", "Cold start, with the profile", "timeToFullDisplayMs", 700),
    ("StartupBenchmark", "coldWithoutProfile", "Cold start, no compilation", "timeToFullDisplayMs", None),
    ("StartupBenchmark", "coldFullyCompiled", "Cold start, fully compiled (ceiling)", "timeToFullDisplayMs", None),
    ("StartupBenchmark", "warmWithProfile", "Warm start, with the profile", "timeToFullDisplayMs", 200),
    ("StartupBenchmark", "warmWithoutProfile", "Warm start, no compilation", "timeToFullDisplayMs", None),
    ("CaptureStartupBenchmark", "cold", "Capture window, cold (first frame)", "timeToInitialDisplayMs", 600),
    ("CaptureStartupBenchmark", "warm", "Capture window, warm (first frame)", "timeToInitialDisplayMs", 250),
]
FRAMES = [
    ("CalendarScrollBenchmark", "scrollVertically", "Calendar: scroll the hours"),
    ("CalendarScrollBenchmark", "pageDays", "Calendar: page the days"),
    ("CalendarScrollBenchmark", "switchViews", "Calendar: Day / 3 days / Week"),
    ("CalendarNightBenchmark", "scrollVertically", "Night on: scroll the hours"),
    ("CalendarNightBenchmark", "pageDays", "Night on: page the days"),
    ("CalendarNightBenchmark", "holdToOpen", "Night on: hold a card on the strip"),
]


def percentile(values, p):
    if not values:
        return float("nan")
    ordered = sorted(values)
    k = max(0, min(len(ordered) - 1, math.ceil(p / 100.0 * len(ordered)) - 1))
    return ordered[k]


def load(root):
    out = {}
    for path in glob.glob(os.path.join(root, "**", "*benchmarkData.json"), recursive=True):
        with open(path) as f:
            data = json.load(f)
        for b in data.get("benchmarks", []):
            out[(b["className"].split(".")[-1], b["name"].split("[")[0])] = b
    return out


def flat(runs):
    return [v for run in runs for v in (run if isinstance(run, list) else [run])]


def main():
    results = load(sys.argv[1])
    if not results:
        sys.exit("no benchmark results under " + sys.argv[1])
    print()
    print("%-38s %-24s %8s %8s %8s %8s %9s" % ("Startup", "metric", "min", "median", "p95", "max", "budget"))
    for cls, test, what, metric, budget in STARTUP:
        b = results.get((cls, test))
        if not b or metric not in b["metrics"]:
            print("%-38s %-24s %s" % (what, metric, "(not measured)"))
            continue
        m = b["metrics"][metric]
        runs = m.get("runs", [])
        print(
            "%-38s %-24s %8.0f %8.0f %8.0f %8.0f %9s"
            % (
                what,
                metric,
                m["minimum"],
                m["median"],
                percentile(runs, 95),
                m["maximum"],
                ("<= %d ms" % budget) if budget else "-",
            )
        )
        # The start path's trace sections (StartupBenchmark's TraceSectionMetrics, `:app` Sections).
        for key in sorted(k for k in b["metrics"] if k.startswith("tp.")):
            t = b["metrics"][key]
            print("%-38s %-24s %8.1f %8.1f %8.1f %8.1f" % ("  section", key, t["minimum"], t["median"], percentile(t.get("runs", []), 95), t["maximum"]))
        if cls == "CaptureStartupBenchmark" and "capture.startSumMs" in b["metrics"]:
            t = b["metrics"]["capture.startSumMs"]
            print("%-38s %-24s %8.1f %8.1f %8.1f %8.1f" % ("  its onCreate (capture.start)", "capture.startSumMs", t["minimum"], t["median"], percentile(t.get("runs", []), 95), t["maximum"]))
    print()
    print(
        "%-34s %7s %7s %7s %7s %7s %8s %8s %7s"
        % ("Frames (CPU ms per frame)", "frames", "p50", "p90", "p95", "p99", "max", ">16.7ms", ">32ms")
    )
    for cls, test, what in FRAMES:
        b = results.get((cls, test))
        s = (b or {}).get("sampledMetrics", {}).get("frameDurationCpuMs")
        if not s:
            print("%-34s %s" % (what, "(not measured)"))
            continue
        frames = flat(s.get("runs", []))
        over1 = sum(1 for v in frames if v > VSYNC_MS)
        over2 = sum(1 for v in frames if v > 2 * VSYNC_MS)
        print(
            "%-34s %7d %7.1f %7.1f %7.1f %7.1f %8.1f %7.1f%% %7.1f%%"
            % (
                what,
                len(frames),
                percentile(frames, 50),
                percentile(frames, 90),
                percentile(frames, 95),
                percentile(frames, 99),
                max(frames) if frames else float("nan"),
                100.0 * over1 / max(1, len(frames)),
                100.0 * over2 / max(1, len(frames)),
            )
        )
    print("\nBudgets: cold <= 700 ms and warm <= 200 ms (low-end), capture <= 250 ms warm / 600 ms cold,")
    print("frames p95 <= 16 ms and none > 32 ms with 500 tasks.")


main()
