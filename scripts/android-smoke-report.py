#!/usr/bin/env python3
"""The device smoke suite's bookkeeping (scripts/android-smoke.sh): reads `am instrument -r` output, keeps the results
of each round, and prints the pass/fail table with every failure's and crash's stack retraced through the build's
mapping files (each frame names its mapping by `r8-map-id-…`: the app's or the test APK's).

  android-smoke-report.py list LIST_OUTPUT                                  -> Class#method per line
  android-smoke-report.py round RUN_OUTPUT CRASH_LOG REMAINING RESULTS_TSV   (rewrites REMAINING)
  android-smoke-report.py report RESULTS_TSV APP_MAPPING TEST_MAPPING SDK ELAPSED_S
"""
import json
import os
import re
import subprocess
import sys
import tempfile

START, OK, ERROR, FAILURE, IGNORED, ASSUMPTION = 1, 0, -1, -2, -3, -4


def statuses(text):
    """The instrumentation's status blocks: one dict per INSTRUMENTATION_STATUS_CODE, in order."""
    blocks, cur, key = [], {}, None
    for line in text.splitlines():
        m = re.match(r"INSTRUMENTATION_STATUS: (\w+)=(.*)", line)
        if m:
            key = m.group(1)
            cur[key] = m.group(2)
            continue
        m = re.match(r"INSTRUMENTATION_STATUS_CODE: (-?\d+)", line)
        if m:
            cur["code"] = int(m.group(1))
            blocks.append(cur)
            cur, key = {}, None
            continue
        if line.startswith("INSTRUMENTATION_"):
            key = None
            continue
        if key is not None:
            cur[key] += "\n" + line
    return blocks


def name(b):
    return "%s#%s" % (b.get("class", "?"), b.get("test", "?"))


def cmd_list(path):
    seen = []
    for b in statuses(open(path, errors="replace").read()):
        if b["code"] == START and name(b) not in seen:
            seen.append(name(b))
    print("\n".join(seen))


def cmd_round(run_path, crash_path, remaining_path, results_path):
    text = open(run_path, errors="replace").read()
    remaining = [l.strip() for l in open(remaining_path) if l.strip()]
    started, finished, out = {}, set(), []
    for b in statuses(text):
        n = name(b)
        if b["code"] == START:
            started[n] = b
            continue
        finished.add(n)
        result = {OK: "PASS", FAILURE: "FAIL", ERROR: "FAIL", IGNORED: "SKIP", ASSUMPTION: "SKIP"}.get(b["code"], "FAIL")
        out.append({"test": n, "result": result, "stack": b.get("stack", "").strip()})
    crashed = "Process crashed" in text or "INSTRUMENTATION_FAILED" in text or "INSTRUMENTATION_ABORTED" in text
    unfinished = [n for n in started if n not in finished]
    crash_log = open(crash_path, errors="replace").read().strip() if os.path.exists(crash_path) else ""
    if crashed or unfinished:
        victim = unfinished[0] if unfinished else next((n for n in remaining if n not in finished), None)
        if victim:
            finished.add(victim)
            detail = crash_log or re.sub(r"(?s).*?(INSTRUMENTATION_RESULT|INSTRUMENTATION_FAILED)", r"\1", text).strip()
            out.append({"test": victim, "result": "CRASH", "stack": detail})
    left = [n for n in remaining if n not in finished]
    if not crashed and not unfinished and left:
        # Nothing ran them and nothing crashed: record them instead of looping.
        for n in left:
            out.append({"test": n, "result": "NOT RUN", "stack": text[-2000:]})
        left = []
    with open(results_path, "a") as f:
        for r in out:
            f.write(json.dumps(r) + "\n")
    with open(remaining_path, "w") as f:
        f.write("".join(n + "\n" for n in left))


def map_id(path):
    with open(path, errors="replace") as f:
        for _ in range(20):
            m = re.match(r"# pg_map_id: (\w+)", f.readline())
            if m:
                return m.group(1)
    return None


def retrace(stack, maps, sdk):
    """Each frame through the mapping its `r8-map-id-…` names; other lines (the exception lines) through the app's."""
    if not stack:
        return stack
    tool = os.path.join(sdk, "cmdline-tools", "latest", "bin", "retrace")
    if not os.path.exists(tool):
        return stack + "\n(no retrace tool at %s)" % tool
    lines = stack.splitlines()
    groups = {}
    for i, line in enumerate(lines):
        m = re.search(r"r8-map-id-(\w+)", line)
        mid = m.group(1) if m and m.group(1) in maps else "app"
        groups.setdefault(mid, []).append(i)
    out = list(lines)
    for mid, idx in groups.items():
        mapping = maps.get(mid, maps.get("app"))
        if mapping is None:
            continue
        with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as t:
            t.write("\n".join(lines[i] for i in idx) + "\n")
        try:
            res = subprocess.run([tool, mapping, t.name], capture_output=True, text=True, timeout=300)
            got = res.stdout.splitlines()
        finally:
            os.unlink(t.name)
        if len(got) == len(idx):
            for i, line in zip(idx, got):
                out[i] = line
        elif got:
            # Retrace expanded inlined frames: keep the group's lines together, in place of its first line.
            out[idx[0]] = "\n".join(got)
            for i in idx[1:]:
                out[i] = None
    return "\n".join(l for l in out if l is not None)


def cmd_report(results_path, app_map, test_map, sdk, elapsed):
    rows = [json.loads(l) for l in open(results_path)] if os.path.exists(results_path) else []
    maps = {}
    for p in (app_map, test_map):
        if os.path.exists(p):
            mid = map_id(p)
            if mid:
                maps[mid] = p
    if os.path.exists(app_map):
        maps["app"] = app_map
    width = max([len(r["test"].split(".")[-1]) for r in rows] + [8])
    print()
    print("%-*s  %s" % (width, "scenario", "result"))
    print("-" * (width + 8))
    for r in rows:
        print("%-*s  %s" % (width, r["test"].split(".")[-1], r["result"]))
    bad = [r for r in rows if r["result"] not in ("PASS", "SKIP")]
    passed = sum(1 for r in rows if r["result"] == "PASS")
    print("-" * (width + 8))
    print("%d passed, %d failed or crashed, %d in total; %s s" % (passed, len(bad), len(rows), elapsed))
    for r in bad:
        print()
        print("==== %s: %s" % (r["result"], r["test"]))
        print(retrace(r.get("stack", ""), maps, sdk))
    sys.exit(1 if bad or not rows else 0)


def main():
    cmd = sys.argv[1]
    if cmd == "list":
        cmd_list(sys.argv[2])
    elif cmd == "round":
        cmd_round(*sys.argv[2:6])
    elif cmd == "report":
        cmd_report(*sys.argv[2:7])
    else:
        sys.exit("unknown command " + cmd)


if __name__ == "__main__":
    main()
