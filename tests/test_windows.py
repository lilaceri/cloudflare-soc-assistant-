"""Tests for rolling windows."""
import subprocess

import numpy as np
import pytest

from detector_eval import windows as windows_module
from detector_eval.windows import any_member, build_windows, event_scores, run_shared_code
from tests.helpers import make_event


def members(*events: dict) -> list[list[int]]:
    """Return the event positions in each window.

    >>> members(make_event(0), make_event(1))
    [[0, 1]]
    """
    return [m.tolist() for m in build_windows(events).members]


def test_clients_never_share_a_window() -> None:
    assert sorted(members(make_event(0, "198.18.0.1"), make_event(1, "198.18.0.2"))) == [[0], [1]]


def test_client_is_scored_only_in_hops_where_it_sent_something() -> None:
    assert members(make_event(0), make_event(1), make_event(20_000)) == [[0, 1], [0, 1, 2]]


def test_events_older_than_the_window_are_dropped() -> None:
    # Scored at 65,000 ms, so the window starts at 5,000 ms
    assert members(make_event(4_999), make_event(5_000), make_event(64_999))[-1] == [1, 2]


def test_no_window_contains_a_later_event() -> None:
    events = [make_event(t) for t in range(0, 100_000, 1_700)]
    for m in members(*events):
        end = (events[m[-1]]["offset_ms"] // 5_000 + 1) * 5_000
        assert all(end - 60_000 <= events[i]["offset_ms"] < end for i in m)


def test_event_score_is_the_highest_of_its_windows() -> None:
    windows = build_windows([make_event(0), make_event(20_000)])
    assert event_scores(windows, np.array([1.0, 5.0]), 2).tolist() == [5.0, 5.0]
    assert event_scores(windows, np.array([5.0, 1.0]), 2).tolist() == [5.0, 1.0]


def test_window_is_marked_when_it_holds_a_flagged_event() -> None:
    windows = build_windows([make_event(0), make_event(20_000)])
    assert any_member(windows, np.array([False, True])).tolist() == [False, True]


def test_a_different_feature_list_in_typescript_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(windows_module, "FEATURES", ("requests",), raising=False)
    with pytest.raises(ValueError, match="feature names"):
        build_windows([make_event()])


def test_a_failing_command_is_reported() -> None:
    with pytest.raises(subprocess.CalledProcessError):
        run_shared_code(["unknown"], [])
