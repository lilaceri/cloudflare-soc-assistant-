#!/usr/bin/env python3
"""Check the full dataset against docs/dataset-spec.md. Exits non-zero on failure.

Usage: python3 data/check_full.py   (after python3 data/generate.py)
"""
import gzip
import hashlib
import ipaddress
import json
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from generate import (BENIGN_SHARE, CHUNK_MS, DURATION_MS, EVENTS_PER_SET, MALICIOUS_SHARE, PAYLOADS, ROUTINE, SCENARIOS,
                      SCRIPTS, SETS)

HERE = Path(__file__).resolve().parent
FULL = HERE / "full"
REQUIRED = {"schema_version", "event_id", "offset_ms", "client_ip", "country", "asn", "user_agent",
            "method", "host", "path", "req_bytes", "status", "resp_bytes", "duration_ms"}
ALLOWED = REQUIRED | {"session_id", "query", "referer", "content_type", "body_excerpt", "user_ref"}
MAX_FILE = 25 * 1024 * 1024  # Cloudflare static asset limit
NETWORK = ipaddress.ip_network("198.18.0.0/15")


def read(path):
    return [json.loads(line) for line in gzip.decompress(path.read_bytes()).splitlines()]


def valid(e):
    return (REQUIRED <= e.keys() <= ALLOWED and ipaddress.ip_address(e["client_ip"]) in NETWORK
            and 64512 <= e["asn"] <= 65534 and e["host"].endswith(".example") and len(e.get("body_excerpt", "")) <= 512)


def inspect_set(name):
    """Return (checks, summary, ids, client addresses) for one set."""
    checks, events, in_chunk = [], [], True
    chunks = sorted((FULL / "stream" / name).glob("*.gz"))
    for i, path in enumerate(chunks):
        chunk = read(path)
        in_chunk &= all(i * CHUNK_MS <= e["offset_ms"] < (i + 1) * CHUNK_MS for e in chunk)
        events += chunk
    labels = read(FULL / f"labels/{name}.ndjson.gz")
    offsets, ids = [e["offset_ms"] for e in events], [e["event_id"] for e in events]
    classes, scenarios = Counter(x["class"] for x in labels), Counter(x["scenario"] for x in labels)
    cfg = SETS[name]
    checks += [
        (f"{name}: exact event count", len(events) == EVENTS_PER_SET, len(events)),
        (f"{name}: every event is valid and uses reserved addresses", all(map(valid, events)), ""),
        (f"{name}: in time order, each event in its 5-minute chunk",
         in_chunk and offsets == sorted(offsets) and len(chunks) == DURATION_MS // CHUNK_MS, ""),
        (f"{name}: labels match events one to one", ids == [x["event_id"] for x in labels] and len(set(ids)) == len(ids), ""),
        (f"{name}: contains exactly the planned scenarios",
         set(scenarios) == {"normal", *ROUTINE, *cfg["benign"], *cfg["malicious"]}, f"{len(scenarios)} kinds"),
    ]
    sent = i = 0
    batches = []
    for due in range(2_000, DURATION_MS + 1, 2_000):  # replay in 2 s batches
        first = i
        while i < len(events) and events[i]["offset_ms"] < due:
            i += 1
        batches.append(i - first)
        sent += i - first
    checks.append((f"{name}: 2 s replay sends everything once", sent == len(events), f"largest batch {max(batches)}"))

    runs = defaultdict(set)
    for x in labels:
        runs[x["scenario"]].add((x["scenario_run_id"], x["variant"]))
    if cfg["malicious"]:
        for cls, share in (("malicious", MALICIOUS_SHARE), ("benign_anomaly", BENIGN_SHARE)):
            actual = classes[cls] / len(events)
            checks.append((f"{name}: {cls} share is close to {share:.0%}", abs(actual - share) < 0.005, f"{actual:.1%}"))
        two_sided = [s for s in cfg["malicious"] if s not in ("slow_scan", "distributed_stuffing")]
        checks.append((f"{name}: attacks have loud and quiet runs",
                       all({v for _, v in runs[s]} == {"loud", "quiet"} for s in two_sided),
                       f"{min(len(runs[s]) for s in cfg['malicious'])}+ runs each"))

    # Shares of each class with traits a model could use as a shortcut
    traits = {"error": lambda e: e["status"] >= 400, "referer": lambda e: "referer" in e,
              "script_agent": lambda e: e["user_agent"] in SCRIPTS, "session": lambda e: "session_id" in e}
    share = {c: {t: round(sum(f(e) for e, x in zip(events, labels) if x["class"] == c) / n, 3) for t, f in traits.items()}
             for c, n in classes.items()}
    if cfg["malicious"]:
        checks.append((f"{name}: attack error rate is below the sample's 73%", share["malicious"]["error"] < 0.6, share["malicious"]["error"]))
        # Request metadata alone, in any combination, should not separate attacks from normal traffic
        combos = defaultdict(Counter)
        for e, x in zip(events, labels):
            combos[tuple(traits[t](e) for t in ("referer", "session", "script_agent"))][x["class"]] += 1
        worst = max(c["malicious"] / (c["malicious"] + c["normal"]) for c in combos.values() if c["malicious"])
        checks.append((f"{name}: referer, session and user agent do not give attacks away", worst < 0.5, f"at most {worst:.0%} malicious"))
        loaders = {x["scenario_run_id"] for e, x in zip(events, labels) if x["class"] == "malicious" and e["path"].startswith("/static/")}
        total = sum(len(runs[s]) for s in cfg["malicious"])
        checks.append((f"{name}: some attackers load pages normally, some do not", 0.2 < len(loaders) / total < 0.8, f"{len(loaders)} of {total} runs"))
    summary = {"classes": dict(classes), "runs": {s: len(r) for s, r in sorted(runs.items()) if s != "normal"}, "traits": share}
    return checks, summary, set(ids), {e["client_ip"] for e in events}


def inspect_scenarios():
    labels = {x["event_id"]: x["scenario"] for x in read(FULL / "labels/scenarios.ndjson.gz")}
    files = {p.name.split(".")[0]: read(p) for p in (FULL / "scenarios").glob("*.gz")}
    ok = all(ev[0]["offset_ms"] == 0 and all(map(valid, ev)) and all(labels[e["event_id"]] == s for e in ev) for s, ev in files.items())
    checks = [("demo: one valid file per scenario, starting at 0", ok and set(files) == set(SCENARIOS) - {"normal"}, f"{len(files)} files")]
    return checks, None, set(labels), {e["client_ip"] for ev in files.values() for e in ev}


def reproducible():
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run([sys.executable, str(HERE / "generate.py"), "--out", tmp], check=True, stdout=subprocess.DEVNULL)
        rebuilt = json.loads((Path(tmp) / "manifest.json").read_text())
    saved = json.loads((FULL / "manifest.json").read_text())

    def content(m):  # compressed size may vary between zlib versions
        return {k: (v["lines"], v["sha256"]) for k, v in m["files"].items()}
    on_disk = all(hashlib.sha256(gzip.decompress((FULL / p).read_bytes())).hexdigest() == v["sha256"]
                  and (FULL / p).stat().st_size < MAX_FILE for p, v in saved["files"].items())
    extra = {str(p.relative_to(FULL)) for p in FULL.rglob("*.gz")} - set(saved["files"])
    return [("same seed rebuilds identical content", content(rebuilt) == content(saved), f"{len(saved['files'])} files"),
            ("files match the manifest and are under 25 MiB", on_disk and not extra, "")]


def main():
    with ProcessPoolExecutor(5) as pool:
        rebuild = pool.submit(reproducible)
        parts = [pool.submit(inspect_set, name) for name in SETS] + [pool.submit(inspect_scenarios)]
        parts = [p.result() for p in parts]
        checks = [c for p in parts for c in p[0]] + rebuild.result()
    for what, col in (("event", 2), ("client", 3)):
        groups = [p[col] for p in parts]
        checks.append((f"no {what} appears in two sets", len(set().union(*groups)) == sum(map(len, groups)), ""))
    checks.append(("validation and test payloads differ",
                   not any(set(p.get("validation", [])) & set(p["test"]) for p in PAYLOADS.values()), ""))
    for name, ok, detail in checks:
        print(f"{'PASS' if ok else 'FAIL'}  {name}{f'  ({detail})' if detail != '' else ''}")
    for name, part in zip(SETS, parts):
        print(f"\n{name}: {len(part[3])} clients, {part[1]['classes']}\n  runs: {part[1]['runs']}")
        for cls, traits in part[1]["traits"].items():
            print(f"  {cls}: {traits}")
    sys.exit(0 if all(ok for _, ok, _ in checks) else 1)


if __name__ == "__main__":
    main()
