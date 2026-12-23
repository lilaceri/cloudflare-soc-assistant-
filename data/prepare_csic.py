#!/usr/bin/env python3
"""Reserve CSIC 2010 as an external held-out test for the request detector.

Usage: python3 data/prepare_csic.py   (needs data/csic_database.csv)

Output in data/csic/ (ignored by Git, because the usage terms are unconfirmed):
  calibration.ndjson.gz   half of the normal requests, only for setting the threshold
  test.ndjson.gz          the other normal requests and every anomalous one
  labels.ndjson.gz        test labels: never give these to the detector

Repeated requests are merged and every request keeps to one file. Status, timing and
client fields do not exist in CSIC, so they are left out and not invented.
"""
import csv
import gzip
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "csic_database.csv"
SOURCE_SHA256 = "c420f0bc0464376de75b6c419a0ac226fe69fe12c8ac4908843273721e44e637"


def convert(row):
    url = row["URL"].rsplit(" HTTP/", 1)[0]
    path, _, query = url.split("://", 1)[1].partition("/")[2].partition("?")
    key = "\n".join((row["Method"], url, row["content"]))
    # The host is replaced because one port appears only on anomalous requests
    event = {"event_id": hashlib.sha256(key.encode()).hexdigest()[:16], "method": row["Method"], "host": "csic.example",
             "path": "/" + path, "query": query, "content_type": row["content-type"], "body_excerpt": row["content"][:512]}
    return {k: v for k, v in event.items() if v}, int(row["classification"])


def save(name, items):
    (HERE / "csic").mkdir(exist_ok=True)
    raw = "".join(json.dumps(x, separators=(",", ":")) + "\n" for x in items).encode()
    (HERE / "csic" / name).write_bytes(gzip.compress(raw, 6, mtime=0))
    print(f"{name}: {len(items)} rows")


def main():
    if hashlib.sha256(SOURCE.read_bytes()).hexdigest() != SOURCE_SHA256:
        raise SystemExit("csic_database.csv is not the version this script was written for")
    unique = {}
    with open(SOURCE, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            event, label = convert(row)
            assert unique.setdefault(event["event_id"], (event, label))[1] == label, "conflicting labels"
    rows = [unique[k] for k in sorted(unique)]  # sorted by hash, which mixes the classes
    # The last hex digit gives a fixed, arbitrary split of the normal requests
    calibration = [e for e, y in rows if y == 0 and int(e["event_id"][-1], 16) < 8]
    held = {e["event_id"] for e in calibration}
    test = [(e, y) for e, y in rows if e["event_id"] not in held]
    save("calibration.ndjson.gz", calibration)
    save("test.ndjson.gz", [e for e, _ in test])
    save("labels.ndjson.gz", [{"event_id": e["event_id"], "class": "anomalous" if y else "normal"} for e, y in test])


if __name__ == "__main__":
    main()
