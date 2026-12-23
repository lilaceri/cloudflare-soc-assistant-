"""Tests for the diversified XGBoost + LR ensemble."""
import itertools

import numpy as np
import pytest

from detector_eval.ensemble import VIEWS, EnsembleXgbLr, Parts, Rows, base_rows, harder_weights, interactions
from detector_eval.features import FEATURES
from detector_eval.models import XgbLr

EVERY_COMBINATION = [Parts(*on) for on in itertools.product((False, True), repeat=3)]


def make_rows(seed: int) -> Rows:
    """Return 800 ordinary rows, then 40 attacks of an easy and 40 of a subtle kind.

    Args:
        seed: Random seed.

    Returns:
        The rows.

    >>> make_rows(0).x.shape
    (880, 17)
    """
    rng = np.random.default_rng(seed)
    x = rng.normal(size=(880, len(FEATURES)))
    x[800:840] += 4
    x[840:, -1] += 1.5
    return Rows(x, np.repeat(["", "easy", "subtle"], [800, 40, 40]))


TREES, LR = make_rows(0), make_rows(1)


def test_rows_know_which_contain_attacks() -> None:
    assert Rows(np.zeros((2, 1)), np.array(["", "xss"])).attack.tolist() == [False, True]


def test_views_cover_every_feature_and_end_with_all_of_them() -> None:
    assert sorted(itertools.chain(*VIEWS[:3])) == list(range(len(FEATURES))) == list(VIEWS[3])


def test_every_base_gets_all_attacks_and_its_own_other_rows() -> None:
    attack = np.arange(1000) % 10 == 0
    shares = base_rows(attack, 4)
    others = [set(s.tolist()) - set(np.flatnonzero(attack).tolist()) for s in shares]
    assert all(set(np.flatnonzero(attack).tolist()) <= set(s.tolist()) for s in shares)
    assert sum(map(len, others)) == 900 == len(set().union(*others))


def test_neighbouring_rows_stay_together() -> None:
    assert base_rows(np.zeros(20, bool), 2, block=5)[0].tolist() == [0, 1, 2, 3, 4, 10, 11, 12, 13, 14]


def test_interactions_multiply_every_pair() -> None:
    assert interactions(np.array([[2.0, 3.0]])).tolist() == [[2.0, 3.0, 4.0, 6.0, 9.0]]


def test_less_found_categories_gain_weight() -> None:
    new = harder_weights({"a": 1.0, "b": 1.0}, {"a": 1.0, "b": 0.0}, {"a": 10, "b": 10})
    assert new["b"] > 1 > new["a"]


def test_total_attack_weight_stays_the_same() -> None:
    counts = {"a": 30, "b": 5}
    new = harder_weights({"a": 1.0, "b": 2.0}, {"a": 0.9, "b": 0.1}, counts)
    assert sum(new[c] * counts[c] for c in counts) == pytest.approx(35)


def test_all_additions_off_equals_the_current_detector() -> None:
    current = XgbLr(TREES.x, TREES.category != "", LR.x, LR.category != "", depth=3, trees=50, seed=4)
    np.testing.assert_array_equal(EnsembleXgbLr(TREES, LR, Parts(), seed=4).score(LR.x), current.score(LR.x))


def test_all_additions_off_has_the_current_size() -> None:
    current = XgbLr(TREES.x, TREES.category != "", LR.x, LR.category != "", depth=3, trees=50, seed=4)
    assert EnsembleXgbLr(TREES, LR, Parts(), seed=4).stored_numbers() == current.stored_numbers()


@pytest.mark.parametrize("parts", EVERY_COMBINATION, ids=str)
def test_every_combination_ranks_easy_attacks_above_ordinary_rows(parts: Parts) -> None:
    fresh = make_rows(2)
    scores = EnsembleXgbLr(TREES, LR, parts, seed=0).score(fresh.x)
    assert np.median(scores[800:840]) > np.quantile(scores[:800], 0.99)


@pytest.mark.parametrize("parts", EVERY_COMBINATION, ids=str)
def test_every_combination_is_repeatable(parts: Parts) -> None:
    first, second = (EnsembleXgbLr(TREES, LR, parts, seed=1).score(LR.x) for _ in range(2))
    np.testing.assert_array_equal(first, second)


def test_reweighting_ends_with_more_weight_on_the_harder_attack() -> None:
    weights = EnsembleXgbLr(TREES, LR, Parts(reweight=True), seed=0).category_weights
    assert weights["subtle"] > 1 > weights["easy"]


def test_categories_are_not_weighted_unless_asked() -> None:
    assert EnsembleXgbLr(TREES, LR, Parts(), seed=0).category_weights == {}


def test_only_the_two_phase_model_can_be_exported() -> None:
    with pytest.raises(ValueError, match="two-phase"):
        EnsembleXgbLr(TREES, LR, Parts(diversify=True), seed=0).export()
