"""The candidate detectors behind one small interface. Higher scores are more suspicious."""
from typing import Protocol

import numpy as np
from numpy.typing import NDArray
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.svm import OneClassSVM
from xgboost import XGBClassifier

Floats = NDArray[np.float64]
Bools = NDArray[np.bool_]


class Detector(Protocol):
    """What the evaluation needs from a detector."""

    def score(self, x: Floats) -> Floats:
        """Return one suspicion score per row."""

    def stored_numbers(self) -> int:
        """Return how many numbers an exported copy must hold."""


class OneClassSvm:
    """RBF one-class SVM on standardised features."""

    def __init__(self, normal: Floats, nu: float, gamma: float, seed: int, sample: int = 10_000) -> None:
        """Fit on a random sample of normal rows, because fitting time grows with the square of the rows.

        Args:
            normal: Rows without attacks.
            nu: Upper bound on the share of training rows left outside the boundary.
            gamma: Kernel width; larger values follow the data more tightly.
            seed: Random seed for the sample.
            sample: Largest number of rows to fit.
        """
        rows = np.random.default_rng(seed).choice(len(normal), min(sample, len(normal)), replace=False)
        self._scaler = StandardScaler().fit(normal)
        self._svm = OneClassSVM(kernel="rbf", nu=nu, gamma=gamma).fit(self._scaler.transform(normal[rows]))

    def score(self, x: Floats) -> Floats:
        """Return the distance outside the boundary; negative values are inside."""
        result: Floats = -self._svm.decision_function(self._scaler.transform(x))
        return result

    def stored_numbers(self) -> int:
        """Return the size of the support vectors, their weights, the offset and the scaling."""
        vectors, features = self._svm.support_vectors_.shape
        return int(vectors * (features + 1) + 1 + 2 * features)


class IsolationForestDetector:
    """Isolation Forest."""

    def __init__(self, normal: Floats, max_samples: int, max_features: float, seed: int, trees: int = 200) -> None:
        """Fit on normal rows.

        Args:
            normal: Rows without attacks.
            max_samples: Rows used for each tree.
            max_features: Share of features used for each tree.
            seed: Random seed.
            trees: Number of trees.
        """
        self._forest = IsolationForest(n_estimators=trees, max_samples=max_samples, max_features=max_features,
                                       random_state=seed).fit(normal)

    def score(self, x: Floats) -> Floats:
        """Return the anomaly score, between 0 and 1."""
        result: Floats = -self._forest.score_samples(x)
        return result

    def stored_numbers(self) -> int:
        """Return five numbers per tree node: feature, limit, two children and row count."""
        return int(5 * sum(tree.tree_.node_count for tree in self._forest.estimators_))


class XgbLr:
    """Boosted trees whose leaves feed a logistic regression."""

    def __init__(self, tree_x: Floats, tree_y: Bools, lr_x: Floats, lr_y: Bools, depth: int, trees: int, seed: int) -> None:
        """Fit the trees and the regression on different rows, so the regression does not trust overfitted leaves.

        Args:
            tree_x: Rows for the trees.
            tree_y: Whether each of those rows contains an attack.
            lr_x: Rows for the regression.
            lr_y: Whether each of those rows contains an attack.
            depth: Depth of each tree.
            trees: Number of trees.
            seed: Random seed.
        """
        self._trees = XGBClassifier(n_estimators=trees, max_depth=depth, learning_rate=0.2, subsample=0.8,
                                    colsample_bytree=0.8, random_state=seed, n_jobs=2).fit(tree_x, tree_y)
        self._leaves = OneHotEncoder(handle_unknown="ignore").fit(self._trees.apply(tree_x))
        self._regression = LogisticRegression(max_iter=2000).fit(self._leaves.transform(self._trees.apply(lr_x)), lr_y)

    def score(self, x: Floats) -> Floats:
        """Return the log-odds that a row contains an attack."""
        result: Floats = self._regression.decision_function(self._leaves.transform(self._trees.apply(x)))
        return result

    def stored_numbers(self) -> int:
        """Return four numbers per tree node, plus one weight per leaf and the intercept."""
        nodes = sum(tree.count("\n") for tree in self._trees.get_booster().get_dump())
        return int(4 * nodes + self._regression.coef_.size + 1)


class FeatureLimits:
    """Reference method: how rare is the most extreme single feature?"""

    def __init__(self, normal: Floats) -> None:
        """Remember the sorted normal values of each feature.

        Args:
            normal: Rows without attacks.
        """
        middle, self._limit = np.quantile(normal, [0.5, 0.999], axis=0)
        spread = self._limit - middle
        self._spread = np.where(spread > 0, spread, 1.0)  # a constant feature has no spread

    def score(self, x: Floats) -> Floats:
        """Return the largest excess over the 99.9th percentile, in units of the 50th-to-99.9th spread."""
        result: Floats = ((x - self._limit) / self._spread).max(axis=1)
        return result

    def stored_numbers(self) -> int:
        """Return two numbers per feature."""
        return int(2 * len(self._limit))
