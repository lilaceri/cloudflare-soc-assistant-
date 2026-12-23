"""Tests for loading and splitting data."""
import gzip
import json
from pathlib import Path

import pytest

from detector_eval.data import client_kinds, load_set, split_groups
from tests.helpers import make_event, make_label


def write_lines(path: Path, rows: list[dict]) -> None:
    """Write gzipped NDJSON.

    >>> import tempfile
    >>> with tempfile.TemporaryDirectory() as folder:
    ...     write_lines(Path(folder) / "a" / "b.gz", [{"x": 1}])
    ...     gzip.decompress((Path(folder) / "a" / "b.gz").read_bytes())
    b'{"x": 1}'
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress("\n".join(map(json.dumps, rows)).encode()))


def test_load_set_joins_chunks_in_order(tmp_path: Path) -> None:
    write_lines(tmp_path / "stream/test/events-001.ndjson.gz", [{"event_id": "b"}])
    write_lines(tmp_path / "stream/test/events-000.ndjson.gz", [{"event_id": "a"}])
    write_lines(tmp_path / "labels/test.ndjson.gz", [{"event_id": "a"}, {"event_id": "b"}])
    events, labels = load_set(tmp_path, "test")
    assert [e["event_id"] for e in events] == ["a", "b"] == [x["event_id"] for x in labels]


def test_load_set_rejects_misaligned_labels(tmp_path: Path) -> None:
    write_lines(tmp_path / "stream/test/events-000.ndjson.gz", [{"event_id": "a"}])
    write_lines(tmp_path / "labels/test.ndjson.gz", [{"event_id": "b"}])
    with pytest.raises(ValueError, match="labels"):
        load_set(tmp_path, "test")


def test_split_keeps_runs_and_clients_whole() -> None:
    events = [make_event(i, f"198.18.0.{i % 7}") for i in range(70)]
    labels = [make_label(f"normal-{i}") for i in range(70)]
    # A flash sale has many clients but is one run
    events += [make_event(i, f"198.18.1.{i}") for i in range(5)]
    labels += [make_label("flash_sale-1", "benign_anomaly")] * 5
    part = split_groups(events, labels, 2)
    assert len(set(part[70:])) == 1
    assert all(len({p for p, e in zip(part, events) if e["client_ip"] == f"198.18.0.{c}"}) == 1 for c in range(7))


def test_split_shares_out_the_runs_of_each_scenario_and_variant() -> None:
    labels = [make_label(f"xss-{i}", "malicious", v) for i, v in enumerate(["loud", "quiet"] * 4)]
    part = split_groups([make_event(i, f"198.18.0.{i}") for i in range(8)], labels, 2)
    assert sorted(part[::2]) == sorted(part[1::2]) == [0, 0, 1, 1]


def test_client_kinds() -> None:
    rows = [("a", {"user_agent": "curl"}, "normal-1"), ("b", {"user_agent": "ShopApp/5.2 (iOS)"}, "normal-2"),
            ("c", {}, "normal-3"), ("c", {}, "normal-4"), ("d", {"status": 401}, "normal-5"), ("e", {}, "normal-6"),
            ("f", {}, "xss-1")]
    events = [make_event(0, ip, **changes) for ip, changes, _ in rows]
    labels = [make_label(run, "malicious" if run == "xss-1" else "normal") for *_, run in rows]
    assert client_kinds(events, labels, ["curl"]) == {
        "a": "customer script", "b": "mobile app", "c": "shared or returning address",
        "d": "shopper with failed login", "e": "shopper"}
