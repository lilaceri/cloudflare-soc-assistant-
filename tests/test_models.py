"""Tests for the detectors, on small made-up data."""
from collections.abc import Callable

import numpy as np
import pytest

from detector_eval.models import Detector, FeatureLimits, IsolationForestDetector, OneClassSvm, XgbLr

RNG = np.random.default_rng(0)
NORMAL = RNG.normal(size=(600, 4))
ODD = RNG.normal(loc=8, size=(20, 4))
MIXED, IS_ATTACK = np.vstack([NORMAL, ODD]), np.repeat([False, True], [600, 20])

BUILDERS: dict[str, Callable[[int], Detector]] = {
    "svm": lambda seed: OneClassSvm(NORMAL, nu=0.01, gamma=0.1, seed=seed, sample=300),
    "forest": lambda seed: IsolationForestDetector(NORMAL, max_samples=128, max_features=1.0, seed=seed, trees=50),
    "xgb_lr": lambda seed: XgbLr(MIXED[::2], IS_ATTACK[::2], MIXED[1::2], IS_ATTACK[1::2], depth=2, trees=10, seed=seed),
    "limits": lambda seed: FeatureLimits(NORMAL),
}


@pytest.mark.parametrize("name", BUILDERS)
def test_odd_rows_score_higher_than_normal_rows(name: str) -> None:
    model = BUILDERS[name](0)
    assert model.score(ODD).min() > np.quantile(model.score(NORMAL), 0.99)


@pytest.mark.parametrize("name", BUILDERS)
def test_same_seed_gives_same_scores(name: str) -> None:
    np.testing.assert_array_equal(BUILDERS[name](3).score(MIXED), BUILDERS[name](3).score(MIXED))


@pytest.mark.parametrize("name", BUILDERS)
def test_a_row_scores_the_same_alone_and_in_a_batch(name: str) -> None:
    model = BUILDERS[name](0)
    np.testing.assert_allclose(model.score(MIXED[:1]), model.score(MIXED)[:1], rtol=1e-6)


@pytest.mark.parametrize("name", BUILDERS)
def test_exported_size_is_positive(name: str) -> None:
    assert BUILDERS[name](0).stored_numbers() > 0


def test_limits_react_to_one_extreme_feature() -> None:
    row = np.median(NORMAL, axis=0)
    row[2] = 50
    assert FeatureLimits(NORMAL).score(row[None])[0] > 1


def test_limits_cope_with_a_constant_feature() -> None:
    assert np.isfinite(FeatureLimits(np.zeros((10, 2))).score(np.array([[0.0, 1.0]]))).all()
