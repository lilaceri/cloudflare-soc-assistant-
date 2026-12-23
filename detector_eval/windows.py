"""Rolling windows per client, as the Window Durable Object would see them."""
import contextlib
import json
import subprocess
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from detector_eval.features import FEATURES, Event

Floats = NDArray[np.float64]
Ints = NDArray[np.int64]
CLI = Path(__file__).resolve().parent.parent / "src" / "cli.ts"


@dataclass(frozen=True)
class Windows:
    """Every scored window in a data set.

    Attributes:
        features: One row per window.
        members: For each window, the positions of its events in the original event list.
    """

    features: Floats
    members: list[Ints]


def run_shared_code(arguments: list[str], rows: Iterable[Any]) -> list[Any]:
    """Run the TypeScript code that the Window Durable Object also uses.

    Args:
        arguments: The command for `src/cli.ts`.
        rows: Its input, sent as one JSON value per line.

    Returns:
        The parsed output lines.

    Raises:
        subprocess.CalledProcessError: If the command fails.
    """
    command = ["node", "--experimental-strip-types", "--no-warnings", str(CLI), *arguments]
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8") as process:
        assert process.stdin and process.stdout
        with contextlib.suppress(BrokenPipeError):  # the command stopped early; its exit code is checked below
            with process.stdin as pipe:
                pipe.writelines(json.dumps(row) + "\n" for row in rows)
        result = [json.loads(line) for line in process.stdout]  # the command reads all its input before it prints
    if process.returncode:
        raise subprocess.CalledProcessError(process.returncode, command)
    return result


def build_windows(events: Sequence[Event]) -> Windows:
    """Build the windows scored for each client.

    A client is scored at the end of each 5 s hop in which it sent something, using its events from the
    preceding 60 s. `buildWindows` in src/features.ts does the work.

    Args:
        events: All events in time order.

    Returns:
        The windows of all clients.

    Raises:
        ValueError: If the TypeScript code returns other features than `FEATURES`.
    """
    names, *rows = run_shared_code(["features"], events)
    if tuple(names) != FEATURES:
        raise ValueError(f"feature names differ from src/features.ts: {names}")
    return Windows(np.array([row["features"] for row in rows], dtype=np.float64),
                   [np.array(row["members"], dtype=np.int64) for row in rows])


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
    np.maximum.at(result, np.concatenate(windows.members), np.repeat(scores, [len(m) for m in windows.members]))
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
