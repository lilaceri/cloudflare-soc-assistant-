"""Tests for the steps shared by the comparisons."""
from typing import Any

from detector_eval.features import FEATURES
from detector_eval.metrics import Floats
from detector_eval.pipeline import Part, assess, attack_categories, make_part
from tests.helpers import make_event, make_label


class ErrorCounter:
    """A detector that scores the number of errors."""

    def score(self, x: Floats) -> Floats:
        """Return the error feature."""
        return x[:, FEATURES.index("errors")]

    def stored_numbers(self) -> int:
        """Return a token size."""
        return 1


def small_part() -> Part:
    """Return 30 quiet shoppers, one shopper with an error, and one attacker with a cover event.

    >>> len(small_part().clients)
    37
    """
    rows: list[tuple[dict[str, Any], dict[str, Any]]] = [
        (make_event(i, f"198.18.0.{i}"), make_label(f"normal-{i}")) for i in range(30)]
    rows.append((make_event(40, "198.18.1.1", status=404), make_label("normal-99")))
    attack = make_label("path_scanning-1", "malicious", "loud")
    rows.append((make_event(50, "198.18.2.1"), attack | {"cover": True}))
    rows += [(make_event(20_000 + i, "198.18.2.1", status=404), attack) for i in range(5)]
    return make_part([e for e, _ in rows], [x for _, x in rows])


def test_attack_categories_ignore_cover_events() -> None:
    part = small_part()
    found = [c for m, c in zip(part.windows.members, attack_categories(part)) if part.clients[m[0]] == "198.18.2.1"]
    assert found == ["", "path_scanning"]


def test_attack_categories_are_empty_for_normal_clients() -> None:
    assert sorted(set(attack_categories(small_part()).tolist())) == ["", "path_scanning"]


def test_assess_counts_attacks_and_false_alerts() -> None:
    part = small_part()
    # The budget allows 10 of these clients, but 30 tie at zero errors, so only the shopper with an error is let through
    result = assess(ErrorCounter(), part, part, explainability=5)["budget"]
    assert result["counts"] == {"true_positives": 5, "false_positives": 1, "false_negatives": 0}
    assert result["measures"]["normal_clients_per_hour"] == 0.5
    assert result["normal_clients"]["shopper"] == {"flagged": 1, "total": 31}


def test_assess_can_skip_the_best_f1_threshold() -> None:
    part = small_part()
    result = assess(ErrorCounter(), part, part, explainability=5, budget_only=True)
    assert "best_f1" not in result
    assert result["budget"] == assess(ErrorCounter(), part, part, explainability=5)["budget"]


def test_a_part_does_not_keep_raw_events() -> None:
    assert not hasattr(small_part(), "events")
