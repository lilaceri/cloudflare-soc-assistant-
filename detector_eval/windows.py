"""Rolling windows per client, as the Window Durable Object would see them."""
from bisect import bisect_left
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from detector_eval.features import Event, payload_stats, window_features

Floats = NDArray[np.float64]
Ints = NDArray[np.int64]


@dataclass(frozen=True)
class Windows:
    """Every scored window in a data set.

    Attributes:
        features: One row per window.
        members: For each window, the positions of its events in the original event list.
    """

    features: Floats
    members: list[Ints]


def build_windows(events: Sequence[Event], window_ms: int = 60_000, hop_ms: int = 5_000) -> Windows:
    """Build the windows scored for each client.

    A client is scored at the end of each hop in which it sent something, using its events from the
    preceding `window_ms`.

    Args:
        events: All events in time order.
        window_ms: Window length.
        hop_ms: Time between scoring rounds.

    Returns:
        The windows of all clients.
    """
    by_client: dict[str, list[int]] = defaultdict(list)
    for i, event in enumerate(events):
        by_client[event["client_ip"]].append(i)
    payloads = [payload_stats(e) for e in events]
    rows: list[list[float]] = []
    members: list[Ints] = []
    for positions in by_client.values():
        times = [events[i]["offset_ms"] for i in positions]
        for end in sorted({(t // hop_ms + 1) * hop_ms for t in times}):
            inside = positions[bisect_left(times, end - window_ms):bisect_left(times, end)]
            rows.append(window_features([events[i] for i in inside], [payloads[i] for i in inside]))
            members.append(np.array(inside, dtype=np.int64))
    return Windows(np.array(rows, dtype=np.float64), members)


def event_scores(windows: Windows, scores: Floats, event_count: int) -> Floats:
    """Give each event the highest score of any window that contained it.

    Args:
        windows: The scored windows.
        scores: One score per window; higher means more suspicious.
        event_count: Number of events in the data set.

    Returns:
        One score per event.
    """
    result = np.full(event_count, -np.inf)
    for positions, score in zip(windows.members, scores):
        result[positions] = np.maximum(result[positions], score)
    return result


def any_member(windows: Windows, flags: NDArray[np.bool_]) -> NDArray[np.bool_]:
    """Say for each window whether any of its events is flagged.

    Args:
        windows: The windows to test.
        flags: One flag per event.

    Returns:
        One flag per window.
    """
    return np.array([flags[positions].any() for positions in windows.members], dtype=np.bool_)
