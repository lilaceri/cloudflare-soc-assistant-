"""Load a data set and split it without separating related events."""
import gzip
import json
import sys
from collections import Counter, defaultdict
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from detector_eval.features import Event

Label = dict[str, Any]


def read_events(path: Path) -> list[dict[str, Any]]:
    """Read events or labels from NDJSON.

    Args:
        path: The file to read, gzipped if its name ends in `.gz`.

    Returns:
        One dictionary per line.
    """
    def share_text(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        """Reuse repeated text, which cuts memory use several times over."""
        return {sys.intern(k): sys.intern(v) if isinstance(v, str) else v for k, v in pairs}

    with (gzip.open if path.suffix == ".gz" else open)(path, "rt", encoding="utf-8") as lines:
        return [json.loads(line, object_pairs_hook=share_text) for line in lines]


def load_set(root: Path, name: str) -> tuple[list[Event], list[Label]]:
    """Read one data set and check that labels line up with events.

    Args:
        root: The folder written by `data/generate.py`.
        name: `train`, `validation` or `test`.

    Returns:
        The events and their labels, in the same order.

    Raises:
        ValueError: If a label does not belong to the event in the same position.
    """
    events: list[Event] = []
    for path in sorted((root / "stream" / name).glob("*.ndjson.gz")):
        events += read_events(path)
    labels: list[Label] = read_events(root / "labels" / f"{name}.ndjson.gz")
    if [e["event_id"] for e in events] != [x["event_id"] for x in labels]:
        raise ValueError(f"labels do not match events in {name}")
    return events, labels


def split_groups(events: Sequence[Event], labels: Sequence[Label], parts: int) -> list[int]:
    """Assign events to parts, keeping each scenario run and each normal client whole.

    Runs of the same scenario and variant are dealt out in turn, so every part gets a similar mix.

    Args:
        events: The events to split.
        labels: Their labels.
        parts: Number of parts.

    Returns:
        The part number of each event.
    """
    # A client's anomaly run, if it has one, decides the group; otherwise the client does
    run_of_client: dict[str, str] = {e["client_ip"]: x["scenario_run_id"] for e, x in zip(events, labels) if x["class"] != "normal"}
    part_of: dict[str, int] = {}
    dealt: Counter[tuple[str, str | None]] = Counter()
    result = []
    for event, label in zip(events, labels, strict=True):
        client: str = event["client_ip"]
        group = run_of_client.get(client, client)
        if group not in part_of:
            kind = (label["scenario"], label["variant"])
            part_of[group] = dealt[kind] % parts
            dealt[kind] += 1
        result.append(part_of[group])
    return result


def client_kinds(events: Sequence[Event], labels: Sequence[Label], scripts: Sequence[str]) -> dict[str, str]:
    """Describe each normal client by its behaviour, for the false-positive breakdown.

    Args:
        events: The events of a data set.
        labels: Their labels.
        scripts: User agents of scripts.

    Returns:
        For each client address with normal traffic only: `customer script`, `mobile app`, `shared or returning address`,
        `shopper with failed login` or `shopper`.
    """
    sessions: dict[str, set[str]] = defaultdict(set)
    agents: dict[str, str] = {}
    failed, abnormal = set(), set()
    for event, label in zip(events, labels, strict=True):
        client = event["client_ip"]
        sessions[client].add(label["scenario_run_id"])
        agents.setdefault(client, event["user_agent"])
        if event["status"] == 401:
            failed.add(client)
        if label["class"] != "normal":
            abnormal.add(client)

    def kind(client: str) -> str:
        """Name the first description that fits a client."""
        if agents[client] in scripts:
            return "customer script"
        if agents[client].startswith("ShopApp/"):
            return "mobile app"
        if len(sessions[client]) > 1:
            return "shared or returning address"
        return "shopper with failed login" if client in failed else "shopper"

    return {client: kind(client) for client in sessions if client not in abnormal}
