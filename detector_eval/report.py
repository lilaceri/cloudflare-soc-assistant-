"""Breakdowns and rubric scoring for one detector."""
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from detector_eval.data import Label
from detector_eval.features import FEATURES
from detector_eval.metrics import band

Floats = NDArray[np.float64]
Bools = NDArray[np.bool_]
ROUTINE = frozenset({"search_crawler", "uptime_monitor", "partner_polling"})


@dataclass
class Tally:
    """How many of something were flagged."""

    flagged: int = 0
    total: int = 0

    @property
    def share(self) -> float:
        """Flagged share, or 0 when there are none."""
        return self.flagged / self.total if self.total else 0.0


@dataclass(frozen=True)
class Measures:
    """The measurements the rubric scores."""

    f1: float
    precision: float
    recall: float
    unseen_run_recall: float
    normal_clients_per_hour: float
    held_out_benign_share: float
    routine_benign_alerts: int
    explainability: int
    size_bytes: int


def runs_flagged(flagged: Bools, labels: Sequence[Label], cls: str) -> dict[tuple[str, str | None], Tally]:
    """Count detected runs of each scenario and variant.

    Args:
        flagged: Events the detector flagged.
        labels: Label of each event.
        cls: The event class to report, such as `malicious`.

    Returns:
        A tally by scenario and variant. Cover events do not count as detection.
    """
    detected: dict[tuple[str, str | None, str], bool] = {}
    for flag, label in zip(flagged.tolist(), labels, strict=True):
        if label["class"] == cls and not label["cover"]:
            run = (label["scenario"], label["variant"], label["scenario_run_id"])
            detected[run] = detected.get(run, False) or flag
    result: dict[tuple[str, str | None], Tally] = {}
    for (scenario, variant, _), hit in detected.items():
        tally = result.setdefault((scenario, variant), Tally())
        tally.flagged += hit
        tally.total += 1
    return result


def flagged_by(flagged: Bools, keys: Sequence[str | None]) -> dict[str, Tally]:
    """Count flagged items under each key.

    Args:
        flagged: One flag per item.
        keys: One key per item; items with None are left out.

    Returns:
        A tally by key.
    """
    totals = Counter(k for k in keys if k is not None)
    hits = Counter(k for k, flag in zip(keys, flagged.tolist(), strict=True) if flag and k is not None)
    return {key: Tally(hits[key], total) for key, total in totals.items()}


def main_cause(row: Floats, normal: Floats) -> str:
    """Name the feature that lies furthest above normal.

    Args:
        row: One window's features.
        normal: Windows of normal traffic.

    Returns:
        The feature with the highest percentile rank in normal traffic; ties go to the larger distance from the
        median in standard deviations.
    """
    rank = (normal < row).mean(axis=0)
    distance = (row - np.median(normal, axis=0)) / np.maximum(normal.std(axis=0), 1e-9)
    return FEATURES[max(range(len(FEATURES)), key=lambda i: (rank[i], distance[i]))]


def rubric(m: Measures) -> dict[str, tuple[int, float]]:
    """Score a detector with the bands in docs/detector-evaluation.md.

    Args:
        m: The measurements.

    Returns:
        For each criterion, its score from 0 to 5 and its weighted points. `total` holds the sum of points.
    """
    benign = 0 if m.held_out_benign_share >= 1 else band(m.held_out_benign_share, (0.2, 0.4, 0.6, 0.8, 1.0), False)
    scores = {
        "f1": (20, band(m.f1, (0.90, 0.80, 0.65, 0.50, 0.30))),
        "precision": (10, band(m.precision, (0.95, 0.85, 0.70, 0.50, 0.30))),
        "recall": (10, band(m.recall, (0.90, 0.75, 0.60, 0.45, 0.30))),
        "unseen": (15, band(m.unseen_run_recall, (0.90, 0.75, 0.60, 0.45, 0.30))),
        "normal": (15, band(m.normal_clients_per_hour, (5, 10, 15, 25, 40), False)),
        "benign": (10, min(benign, 2) if m.routine_benign_alerts else benign),
        "explainability": (10, m.explainability),
        "size": (10, band(m.size_bytes, (100e3, 500e3, 1e6, 5e6, 20e6), False)),
    }
    result = {name: (score, weight * score / 5) for name, (weight, score) in scores.items()}
    result["total"] = (0, sum(points for _, points in result.values()))
    return result
