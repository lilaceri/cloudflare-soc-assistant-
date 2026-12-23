#!/usr/bin/env python3
"""Check the traffic sample against docs/dataset-spec.md. Exits non-zero on failure."""
import gzip
import ipaddress
import json
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import unquote_plus

from make_sample import DURATION_MS, SCENARIOS

HERE = Path(__file__).resolve().parent
FILES = ("events.ndjson", "labels.ndjson")
REQUIRED = {"schema_version", "event_id", "offset_ms", "client_ip", "country", "asn", "user_agent",
            "method", "host", "path", "req_bytes", "status", "resp_bytes", "duration_ms"}
OPTIONAL = {"session_id", "query", "referer", "content_type", "body_excerpt", "user_ref"}
failures = 0


def check(name, ok, detail=""):
    global failures
    failures += not ok
    print(f"{'PASS' if ok else 'FAIL'}  {name}{'  ' + str(detail) if detail != '' else ''}")


events, labels = ([json.loads(line) for line in open(HERE / f, encoding="utf-8")] for f in FILES)

with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
    procs = [subprocess.Popen([sys.executable, str(HERE / "make_sample.py"), d], stdout=subprocess.DEVNULL) for d in (a, b)]
    codes = [p.wait() for p in procs]
    same = codes == [0, 0] and all((Path(a) / f).read_bytes() == (Path(b) / f).read_bytes() == (HERE / f).read_bytes() for f in FILES)
check("same seed gives identical files, matching the saved ones", same)

check("required fields present, no unknown fields",
      all(REQUIRED <= e.keys() <= REQUIRED | OPTIONAL for e in events))
offsets = [e["offset_ms"] for e in events]
check("offsets in order and in range", offsets == sorted(offsets) and 0 <= offsets[0] and offsets[-1] < DURATION_MS)
check("body excerpts within 512 characters", all(len(e.get("body_excerpt", "")) <= 512 for e in events))

ids = [e["event_id"] for e in events]
check("events and labels match one to one", len(set(ids)) == len(ids) and ids == [x["event_id"] for x in labels])
label_words = {"class", "scenario", "scenario_run_id", "owasp", "expected_detector", "expected_alert"}
check("no label fields in events", not any(label_words & e.keys() for e in events))
counts = Counter(x["scenario"] for x in labels)
check("every scenario appears", set(counts) == set(SCENARIOS), sorted(set(SCENARIOS) - set(counts)) or "")

net = ipaddress.ip_network("198.18.0.0/15")
check("only reserved IPs, private ASNs and .example hosts",
      all(ipaddress.ip_address(e["client_ip"]) in net and 64512 <= e["asn"] <= 65534 and e["host"].endswith(".example") for e in events))

# Simple signals, using the largest 60 s window for each client
by_client = defaultdict(list)
for e, x in zip(events, labels):
    by_client[e["client_ip"]].append((e, x["scenario"]))


def peak(rows, wanted):
    ts = [e["offset_ms"] for e, _ in rows if wanted(e)]
    best = start = 0
    for end, t in enumerate(ts):
        while t - ts[start] >= 60_000:
            start += 1
        best = max(best, end - start + 1)
    return best


def highest(wanted):
    result = defaultdict(int)
    for rows in by_client.values():
        result[rows[0][1]] = max(result[rows[0][1]], peak(rows, wanted))
    return result


failed = highest(lambda e: e["path"] == "/login" and e["status"] == 401)
total = highest(lambda e: True)
missing = highest(lambda e: e["status"] in (403, 404))
for name, m, scenarios in (("failed logins", failed, ["credential_stuffing", "brute_force"]),
                           ("requests", total, ["http_flood"]),
                           ("403/404 responses", missing, ["path_scanning", "forced_browsing", "config_probe"])):
    check(f"peak {name} per client per 60 s is above normal", all(m[s] > m["normal"] for s in scenarios),
          {s: m[s] for s in ["normal", *scenarios]})
check("known gaps stay hidden from a 60 s client window",
      failed["distributed_stuffing"] <= max(1, failed["normal"]) and missing["slow_scan"] <= max(1, missing["normal"]))
normal_text = " ".join(unquote_plus(e.get("query", "")) for e, x in zip(events, labels) if x["class"] == "normal")
check("normal traffic includes attack-like text", all(w in normal_text for w in ("O'Brien", "select a union", "drop table", "script <3")))

# Replay in 2 s batches
sent, i, sizes = [], 0, []
for due in range(2_000, DURATION_MS + 1, 2_000):
    first = i
    while i < len(events) and events[i]["offset_ms"] < due:
        i += 1
    sent += ids[first:i]
    sizes.append(i - first)
check("2 s replay loses and repeats nothing", sent == ids, f"{len(sizes)} batches, largest {max(sizes)} events")

raw = (HERE / "events.ndjson").read_bytes()
print(f"\n{len(events)} events, {len(by_client)} clients, {len(raw) / 1e6:.2f} MB raw, {len(gzip.compress(raw)) / 1e6:.2f} MB gzipped, {len(raw) / len(events):.0f} bytes/event")
print("by class:", dict(Counter(x["class"] for x in labels)))
print("by scenario:", dict(counts))
sys.exit(1 if failures else 0)
