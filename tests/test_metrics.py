"""Tests for thresholds, metrics and rubric points."""
import numpy as np
import pytest

from detector_eval.metrics import (
    Detection, band, best_f1_threshold, bootstrap_f1, budget_threshold, calibration_error, detection, group_max, log_loss,
    paired_interval)


def test_detection_ignores_cover_events() -> None:
    result = detection(np.array([1, 1, 0, 1], bool), np.array([1, 0, 1, 1], bool), np.array([0, 0, 0, 1], bool))
    assert result == Detection(true_positives=1, false_positives=1, false_negatives=1)


def test_precision_recall_and_f1() -> None:
    result = Detection(true_positives=6, false_positives=2, false_negatives=6)
    assert (result.precision, result.recall) == (0.75, 0.5)
    assert result.f1 == pytest.approx(0.6)


def test_metrics_are_zero_when_nothing_is_found() -> None:
    result = Detection(0, 0, 0)
    assert (result.precision, result.recall, result.f1) == (0, 0, 0)


def test_group_max() -> None:
    assert group_max(np.array([1.0, 3.0, 2.0]), ["a", "a", "b"]) == {"a": 3.0, "b": 2.0}


def test_budget_threshold_lets_exactly_the_allowed_number_through() -> None:
    scores = [1.0, 2.0, 3.0, 4.0, 5.0]
    assert sum(s > budget_threshold(scores, 2) for s in scores) == 2


def test_budget_threshold_never_exceeds_the_budget_on_ties() -> None:
    scores = [1.0, 4.0, 4.0, 4.0]
    assert sum(s > budget_threshold(scores, 2) for s in scores) <= 2


def test_budget_threshold_rejects_an_impossible_budget() -> None:
    with pytest.raises(ValueError, match="allowed"):
        budget_threshold([1.0], 1)


def test_best_f1_threshold_separates_clean_classes() -> None:
    threshold = best_f1_threshold(np.array([0.1, 0.2, 0.8, 0.9]), np.array([0, 0, 1, 1], bool), np.zeros(4, bool))
    assert 0.2 <= threshold < 0.8


def test_best_f1_threshold_ignores_cover_events() -> None:
    # Without the ignored rows at 0.8, the best cut is between 0.5 and 0.9
    scores = np.array([0.1, 0.5, 0.9, 0.8, 0.8, 0.8])
    malicious, ignored = np.array([0, 0, 1, 0, 0, 0], bool), np.array([0, 0, 0, 1, 1, 1], bool)
    assert detection(scores > best_f1_threshold(scores, malicious, ignored), malicious, ignored).f1 == 1


def test_best_f1_threshold_treats_equal_scores_alike() -> None:
    scores, malicious = np.array([0.5, 0.5, 0.5, 0.1]), np.array([1, 0, 0, 0], bool)
    threshold = best_f1_threshold(scores, malicious, np.zeros(4, bool))
    assert (scores > threshold).tolist() == [True, True, True, False]


def test_bootstrap_interval_contains_the_estimate_and_is_repeatable() -> None:
    rng = np.random.default_rng(1)
    malicious = rng.random(2000) < 0.3
    flagged = malicious ^ (rng.random(2000) < 0.1)
    args = (flagged, malicious, np.zeros(2000, bool), np.repeat(np.arange(200), 10))
    low, high = bootstrap_f1(*args, rounds=200)
    assert low < detection(*args[:3]).f1 < high
    assert (low, high) == bootstrap_f1(*args, rounds=200)


@pytest.mark.parametrize(("value", "expected"), [(0.95, 5), (0.90, 5), (0.89, 4), (0.30, 1), (0.29, 0)])
def test_band_when_higher_is_better(value: float, expected: int) -> None:
    assert band(value, (0.90, 0.80, 0.65, 0.50, 0.30)) == expected


@pytest.mark.parametrize(("value", "expected"), [(5, 5), (6, 4), (40, 1), (41, 0)])
def test_band_when_lower_is_better(value: float, expected: int) -> None:
    assert band(value, (5, 10, 15, 25, 40), higher_is_better=False) == expected


def test_log_loss_of_even_odds_is_log_two() -> None:
    assert log_loss(np.zeros(4), np.array([0, 1, 0, 1], bool)) == pytest.approx(np.log(2))


def test_log_loss_stays_finite_when_certain_and_wrong() -> None:
    assert np.isfinite(log_loss(np.array([1000.0]), np.array([False])))


def test_calibration_error_is_zero_when_rates_match() -> None:
    assert calibration_error(np.zeros(4), np.array([0, 1, 0, 1], bool)) == pytest.approx(0)


def test_calibration_error_measures_overconfidence() -> None:
    assert calibration_error(np.full(4, 50.0), np.array([0, 1, 0, 1], bool)) == pytest.approx(0.5)


def test_paired_interval_surrounds_the_mean_and_ignores_seed_spread() -> None:
    mean, low, high = paired_interval(np.array([[0.1, 0.3], [0.2, 0.4], [0.3, 0.5]]))
    assert mean == pytest.approx(0.3)
    assert low == pytest.approx(0.2) and high == pytest.approx(0.4)
