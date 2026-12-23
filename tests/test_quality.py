"""Tests for the quality report's detection part."""
import numpy as np

from detector_eval.quality import add_rows, scenario_rows
from tests.helpers import make_label

LABELS = [make_label("xss-1", "malicious", "loud"), make_label("xss-1", "malicious", "loud"), make_label("xss-2", "malicious", "quiet"),
          make_label("flash_sale-1", "benign_anomaly"), make_label()]
FLAGGED = np.array([True, False, False, True, False])


def test_each_scenario_counts_its_runs_and_requests() -> None:
    """Variants are added up, and normal traffic has no row."""
    rows = scenario_rows(FLAGGED, LABELS)
    assert rows == {("malicious", "xss"): (1, 2, 1, 3), ("benign_anomaly", "flash_sale"): (1, 1, 1, 1)}


def test_cover_requests_are_not_counted() -> None:
    """An attacker's ordinary page views count neither for nor against the detector."""
    labels = [LABELS[0], LABELS[1] | {"cover": True}, *LABELS[2:]]
    assert scenario_rows(FLAGGED, labels)[("malicious", "xss")] == (1, 2, 1, 2)


def test_sets_are_added_up() -> None:
    """Counts of several test sets are summed, also if a set lacks a scenario."""
    assert add_rows([{"a": (1, 2, 1, 3)}, {"a": (2, 2, 4, 5), "b": (0, 1, 0, 1)}]) == {"a": (3, 4, 5, 8), "b": (0, 1, 0, 1)}
