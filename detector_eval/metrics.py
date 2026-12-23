"""Thresholds, detection metrics and rubric points."""
from collections.abc import Hashable, Sequence
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

Floats = NDArray[np.float64]
Bools = NDArray[np.bool_]


@dataclass(frozen=True)
class Detection:
    """Precision, recall and F1 with the counts behind them."""

    true_positives: int
    false_positives: int
    false_negatives: int

    @property
    def precision(self) -> float:
        """Share of flagged events that are malicious, or 0 when nothing is flagged."""
        flagged = self.true_positives + self.false_positives
        return self.true_positives / flagged if flagged else 0.0

    @property
    def recall(self) -> float:
        """Share of malicious events that are flagged, or 0 when there are none."""
        actual = self.true_positives + self.false_negatives
        return self.true_positives / actual if actual else 0.0

    @property
    def f1(self) -> float:
        """Harmonic mean of precision and recall, or 0 when both are 0."""
        total = 2 * self.true_positives + self.false_positives + self.false_negatives
        return 2 * self.true_positives / total if total else 0.0


def detection(flagged: Bools, malicious: Bools, ignored: Bools) -> Detection:
    """Count detections, leaving out ignored events.

    Args:
        flagged: Events the detector flagged.
        malicious: Events that are attacks.
        ignored: Events counted neither way, such as an attacker's ordinary page views.

    Returns:
        The counts.
    """
    counted = ~ignored
    return Detection(true_positives=int((flagged & malicious & counted).sum()),
                     false_positives=int((flagged & ~malicious & counted).sum()),
                     false_negatives=int((~flagged & malicious & counted).sum()))


def group_max(scores: Floats, groups: Sequence[Hashable]) -> dict[Hashable, float]:
    """Return the highest score in each group.

    Args:
        scores: One score per event.
        groups: The group of each event, such as its client or scenario run.

    Returns:
        The highest score by group.
    """
    result: dict[Hashable, float] = {}
    for group, score in zip(groups, scores.tolist(), strict=True):
        result[group] = max(score, result.get(group, score))
    return result


def budget_threshold(client_scores: Sequence[float], allowed: int) -> float:
    """Return the lowest threshold that at most `allowed` clients exceed.

    Args:
        client_scores: The highest score of each normal client.
        allowed: How many normal clients may alert.

    Returns:
        A threshold; a score alerts only when it is strictly above it.

    Raises:
        ValueError: If `allowed` is negative or not below the number of clients.
    """
    if not 0 <= allowed < len(client_scores):
        raise ValueError(f"allowed must be from 0 to {len(client_scores) - 1}, got {allowed}")
    return sorted(client_scores, reverse=True)[allowed]


def best_f1_threshold(scores: Floats, malicious: Bools, ignored: Bools) -> float:
    """Return the threshold with the highest event F1.

    Args:
        scores: One score per event.
        malicious: Events that are attacks.
        ignored: Events counted neither way.

    Returns:
        A threshold; a score alerts only when it is strictly above it.
    """
    kept = ~ignored
    order = np.argsort(-scores[kept], kind="stable")
    ranked, attacks = scores[kept][order], malicious[kept][order]
    f1 = 2 * np.cumsum(attacks) / (np.arange(1, len(ranked) + 1) + attacks.sum())
    last_of_equal = np.append(ranked[1:] != ranked[:-1], True)  # equal scores are flagged together
    best = int(np.argmax(np.where(last_of_equal, f1, -1.0)))
    return float(np.nextafter(ranked[best], -np.inf))


def bootstrap_f1(flagged: Bools, malicious: Bools, ignored: Bools, clients: NDArray[np.int64],
                 rounds: int = 1000, seed: int = 0) -> tuple[float, float]:
    """Estimate a 95% interval for F1 by resampling whole clients.

    Args:
        flagged: Events the detector flagged.
        malicious: Events that are attacks.
        ignored: Events counted neither way.
        clients: Client number of each event, from 0 upwards.
        rounds: Number of resamples.
        seed: Random seed.

    Returns:
        The lower and upper bounds.
    """
    kept = ~ignored
    size = int(clients.max()) + 1
    tp, fp, fn = (np.bincount(clients[kept & mask], minlength=size).astype(np.float64)
                  for mask in (flagged & malicious, flagged & ~malicious, ~flagged & malicious))
    rng = np.random.default_rng(seed)
    values = []
    for _ in range(rounds):
        weight = np.bincount(rng.integers(0, size, size), minlength=size)
        hits = 2 * float(weight @ tp)
        total = hits + float(weight @ fp) + float(weight @ fn)
        values.append(hits / total if total else 0.0)
    low, high = np.quantile(values, [0.025, 0.975])
    return float(low), float(high)


def band(value: float, limits: Sequence[float], higher_is_better: bool = True) -> int:
    """Convert a measurement to a rubric score.

    Args:
        value: The measurement.
        limits: Five limits, from the one needed for a score of 5 to the one needed for a score of 1.
        higher_is_better: Whether the value must reach a limit from above.

    Returns:
        A score from 0 to 5.
    """
    for points, limit in zip((5, 4, 3, 2, 1), limits, strict=True):
        if value >= limit if higher_is_better else value <= limit:
            return points
    return 0


def log_loss(log_odds: Floats, actual: Bools) -> float:
    """Return the mean log loss of predicted probabilities.

    Args:
        log_odds: Predicted log-odds.
        actual: Whether each case was positive.

    Returns:
        The loss; lower is better.
    """
    # log(1 + exp(-z)) for the true class, computed without overflow
    return float(np.logaddexp(0.0, np.where(actual, -log_odds, log_odds)).mean())


def calibration_error(log_odds: Floats, actual: Bools, bins: int = 10) -> float:
    """Return the expected calibration error.

    Args:
        log_odds: Predicted log-odds.
        actual: Whether each case was positive.
        bins: Number of equal-width probability bins.

    Returns:
        The mean gap between predicted and actual rates, weighted by cases in each bin.
    """
    probability = 1 / (1 + np.exp(-np.clip(log_odds, -500, 500)))
    which = np.minimum((probability * bins).astype(np.int64), bins - 1)
    gaps = np.bincount(which, weights=probability - actual, minlength=bins)
    return float(np.abs(gaps).sum() / len(actual))


def paired_interval(differences: NDArray[np.float64], rounds: int = 2000, seed: int = 0) -> tuple[float, float, float]:
    """Summarise paired differences between two detectors.

    Args:
        differences: One row per test set and one column per model seed.
        rounds: Number of resamples of the test sets.
        seed: Random seed.

    Returns:
        The mean difference and its 95% interval.
    """
    by_set = differences.mean(axis=1)
    picks = np.random.default_rng(seed).integers(0, len(by_set), (rounds, len(by_set)))
    low, high = np.quantile(by_set[picks].mean(axis=1), [0.025, 0.975])
    return float(by_set.mean()), float(low), float(high)
