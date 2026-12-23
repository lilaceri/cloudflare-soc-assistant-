"""Measure the exported model, as it runs live, on fresh test sets.

python -m detector_eval.quality 107 108    # needs models/detector.json; about 1 minute and 1.1 GB of memory for each set
"""
import json
import multiprocessing
import sys
from collections.abc import Hashable, Iterable, Sequence
from concurrent.futures import ProcessPoolExecutor
from typing import Any, TypeVar

import numpy as np

from detector_eval.data import Label
from detector_eval.ensemble_run import fresh_test_set
from detector_eval.metrics import Bools, detection
from detector_eval.pipeline import HOURS, ROOT, normal_client_scores
from detector_eval.report import runs_flagged
from detector_eval.windows import event_scores, run_shared_code

Row = tuple[int, int, int, int]
Key = TypeVar("Key", bound=Hashable)
MODEL = ROOT / "models" / "detector.json"


def scenario_rows(flagged: Bools, labels: Sequence[Label]) -> dict[tuple[str, str], Row]:
    """Count what was flagged of each scenario that is not normal traffic.

    Args:
        flagged: Events the detector flagged.
        labels: Label of each event.

    Returns:
        By class and scenario: runs flagged, runs, requests flagged and requests. Cover requests are left out.
    """
    parts: list[dict[tuple[str, str], Row]] = []
    for cls in ("malicious", "benign_anomaly"):
        for (scenario, _), tally in runs_flagged(flagged, labels, cls).items():
            parts.append({(cls, scenario): (tally.flagged, tally.total, 0, 0)})
    for flag, label in zip(flagged.tolist(), labels, strict=True):
        if label["class"] != "normal" and not label["cover"]:
            parts.append({(label["class"], label["scenario"]): (0, 0, int(flag), 1)})
    return add_rows(parts)


def add_rows(parts: Iterable[dict[Key, Row]]) -> dict[Key, Row]:
    """Add up counts under each key.

    Args:
        parts: The counts of each part.

    Returns:
        The sums.
    """
    result: dict[Key, Row] = {}
    for part in parts:
        for key, row in part.items():
            a, b, c, d = result.get(key, (0, 0, 0, 0))
            result[key] = (a + row[0], b + row[1], c + row[2], d + row[3])
    return result


def measure(seed: int) -> dict[str, Any]:
    """Score one new test set with the exported model and its own threshold.

    Args:
        seed: Seed of the new test set.

    Returns:
        Counts by scenario and for all traffic.
    """
    test = fresh_test_set(seed)
    log_odds = np.array(run_shared_code(["score", str(MODEL)], test.windows.features.tolist()))
    scores = event_scores(test.windows, log_odds, len(test.clients))
    threshold = json.loads(MODEL.read_text())["threshold"]
    flagged = scores > threshold
    found = detection(flagged, test.malicious, test.ignored)
    kinds: dict[str, str] = {}
    for client, label in zip(test.clients, test.labels):
        if label["class"] != "normal":
            kinds[client] = label["class"]
    alerted = {client for client, flag in zip(test.clients, flagged.tolist()) if flag}
    normal = sum(score > threshold for score in normal_client_scores(test, scores).values())
    return {"seed": seed, "rows": scenario_rows(flagged, test.labels), "found": found, "normal": normal,
            "alerted": {kind: sum(kinds.get(c, "normal") == kind for c in alerted) for kind in ("malicious", "benign_anomaly", "normal")}}


def main() -> None:
    """Measure two test sets at a time and print the tables of docs/quality-report.md."""
    with ProcessPoolExecutor(2, mp_context=multiprocessing.get_context("spawn")) as pool:
        results = list(pool.map(measure, map(int, sys.argv[1:])))
    for r in results:
        d = r["found"]
        print(f"seed {r['seed']}: precision {d.precision:.3f} recall {d.recall:.3f} F1 {d.f1:.3f}; "
              f"normal clients per hour {r['normal'] / HOURS:.1f}; clients alerted {r['alerted']}")
    print("\n| Class | Scenario | Runs flagged | Requests flagged |\n|---|---|---|---|")
    for (cls, scenario), (runs, all_runs, hits, requests) in sorted(add_rows(r["rows"] for r in results).items(), reverse=True):
        print(f"| {cls} | `{scenario}` | {runs} of {all_runs} ({runs / all_runs:.0%}) | {hits / requests:.0%} of {requests} |")


if __name__ == "__main__":
    main()
