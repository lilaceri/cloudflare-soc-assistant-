"""Measure the time from an attack's first request to its incident in the list, on the live site.

python3 data/demo/measure_latency.py    # about 75 seconds; needs data/full/. Adds eight attacks to the shared live stream
"""
import gzip
import json
import statistics
import time
import urllib.request
from pathlib import Path
from typing import Any

API = "https://soc-assistant.pages.dev/api"
FULL = Path(__file__).resolve().parent.parent / "full"
ATTACKS = ("xss", "ssrf", "sql_injection", "brute_force", "credential_stuffing", "path_scanning", "command_injection", "config_probe")
GAP = 4
LONGEST = 75


def call(path: str, body: dict[str, Any] | None = None) -> Any:
    """Send a request to the live site and return its reply."""
    headers = {"user-agent": "latency-check", "content-type": "application/json"}
    data = json.dumps(body).encode() if body is not None else None
    with urllib.request.urlopen(urllib.request.Request(API + path, data, headers), timeout=20) as reply:
        return json.load(reply)


def recorded(scenario: str) -> tuple[str, float]:
    """Return a recorded attack's client address, and when its first hostile request comes, in seconds.

    Some attackers first visit ordinary pages, which the labels mark as cover.
    """
    with gzip.open(FULL / "labels" / "scenarios.ndjson.gz", "rt", encoding="utf-8") as lines:
        cover = {label["event_id"] for label in map(json.loads, lines) if label["cover"]}
    with gzip.open(FULL / "scenarios" / f"{scenario}.ndjson.gz", "rt", encoding="utf-8") as lines:
        first = next(event for event in map(json.loads, lines) if event["event_id"] not in cover)
    return str(first["client_ip"]), first["offset_ms"] / 1000


def main() -> None:
    """Inject the attacks into the live stream and wait for their incidents. A stream that already runs is left running."""
    attacks = {name: recorded(name) for name in ATTACKS}
    clients = {client: name for name, (client, _) in attacks.items()}
    began = time.time()
    before = call("/stream")["simulator"]
    if before["running"] and before["speed"] != 1:
        raise SystemExit("someone is playing the stream faster; try again later")
    if not before["running"]:
        call("/stream/start", {"speed": 1})
    injected: dict[str, float] = {}
    seen: dict[str, float] = {}
    while len(seen) < len(ATTACKS) and time.time() - began < LONGEST:
        if len(injected) < len(ATTACKS) and time.time() - began >= GAP * (len(injected) + 1):
            name = ATTACKS[len(injected)]
            injected[name] = time.time()
            call("/stream/inject", {"scenario": name})
        for incident in call(f"/incidents?from={int(began * 1000)}")["incidents"]:
            name = clients.get(incident["client_ip"], "")
            if name in injected:
                seen.setdefault(name, time.time() - injected[name] - attacks[name][1])
        time.sleep(0.5)
    if not before["running"]:
        call("/stream/stop", {})
    for name in ATTACKS:
        print(f"{name}: {seen[name]:.1f} s" if name in seen else f"{name}: not seen within {LONGEST} s")
    if seen:
        print(f"median {statistics.median(seen.values()):.1f} s, slowest {max(seen.values()):.1f} s, {len(seen)} of {len(ATTACKS)}")


if __name__ == "__main__":
    main()
