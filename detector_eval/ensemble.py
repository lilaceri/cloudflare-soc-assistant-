"""XGBoost + LR with three optional additions, described in docs/ensemble-evaluation.md."""
import json
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from xgboost import Booster, DMatrix, XGBClassifier

from detector_eval.features import FEATURES

Floats = NDArray[np.float64]
Ints = NDArray[np.int64]
Bools = NDArray[np.bool_]

_VOLUME = ("requests", "burst_10s", "distinct_paths", "top_path_repeats", "posts", "user_agents", "gap_variation")
_ERRORS = ("errors", "error_ratio", "failed_logins", "denied_or_missing", "server_errors", "accounts")
_PAYLOAD = ("value_length", "value_entropy", "value_specials", "value_encoded")
VIEWS: tuple[tuple[int, ...], ...] = tuple(
    tuple(FEATURES.index(name) for name in names) for names in (_VOLUME, _ERRORS, _PAYLOAD, FEATURES))


@dataclass(frozen=True)
class Rows:
    """Training rows.

    Attributes:
        x: One row of features per window.
        category: The attack scenario in each window, or an empty string when there is none.
    """

    x: Floats
    category: NDArray[np.str_]

    @property
    def attack(self) -> Bools:
        """Whether each row contains an attack."""
        result: Bools = self.category != ""
        return result


@dataclass(frozen=True)
class Parts:
    """Which additions are switched on."""

    diversify: bool = False
    two_phase: bool = False
    reweight: bool = False


def base_rows(attack: Bools, bases: int, block: int = 50) -> list[Ints]:
    """Choose the rows for each base model.

    Every model gets all attack rows and its own share of the others. Shares are dealt in blocks, because
    neighbouring rows come from the same client.

    Args:
        attack: Whether each row contains an attack.
        bases: Number of models.
        block: Number of neighbouring rows kept together.

    Returns:
        Sorted row positions for each model.
    """
    others = np.flatnonzero(~attack)
    share = np.arange(len(others)) // block % bases
    return [np.sort(np.concatenate([np.flatnonzero(attack), others[share == k]])) for k in range(bases)]


def interactions(margins: Floats) -> Floats:
    """Add the squares and pairwise products of the base scores.

    Args:
        margins: One column per base model.

    Returns:
        The original columns followed by every product of two columns, including each with itself.
    """
    first, second = np.triu_indices(margins.shape[1])
    return np.hstack([margins, margins[:, first] * margins[:, second]])


def harder_weights(weights: dict[str, float], recall: dict[str, float], counts: dict[str, int]) -> dict[str, float]:
    """Give more weight to attack categories that were found less often.

    Args:
        weights: Current weight of each category.
        recall: Share of each category's rows that were found.
        counts: Number of rows in each category.

    Returns:
        New weights, scaled so that the total weight of all attack rows equals their number.
    """
    raised = {c: w * float(np.exp(1 - recall[c])) for c, w in weights.items()}
    scale = sum(counts.values()) / sum(raised[c] * counts[c] for c in counts)
    return {c: w * scale for c, w in raised.items()}


class EnsembleXgbLr:
    """Boosted trees followed by a logistic regression, with optional additions."""

    def __init__(self, trees_on: Rows, lr_on: Rows, parts: Parts, seed: int, depth: int = 3, trees: int = 50,
                 views: Sequence[Sequence[int]] = VIEWS, rounds: int = 3) -> None:
        """Fit the detector.

        Args:
            trees_on: Rows for the trees.
            lr_on: Rows for the regression, from other clients.
            parts: Which additions to use.
            seed: Random seed.
            depth: Depth of each tree.
            trees: Trees in each base model.
            views: Feature positions for each base model when diversifying.
            rounds: Re-weighting rounds.
        """
        self._two_phase = parts.two_phase
        self.category_weights: dict[str, float] = {}  # final weights, when re-weighting
        everything = tuple(range(trees_on.x.shape[1]))
        self._views = [list(v) for v in views] if parts.diversify else [list(everything)]
        rows = base_rows(trees_on.attack, len(self._views)) if parts.diversify else [np.arange(len(trees_on.x))]
        settings = {"n_estimators": trees, "max_depth": depth, "learning_rate": 0.2, "subsample": 0.8,
                    "colsample_bytree": 0.8, "random_state": seed, "n_jobs": 1 if parts.diversify else 2}
        if not parts.reweight:
            self._fit(trees_on, lr_on, rows, settings, None)
            return
        names, sizes = np.unique(trees_on.category[trees_on.attack], return_counts=True)
        counts = dict(zip(names.tolist(), sizes.tolist()))
        weights = dict.fromkeys(counts, 1.0)
        for _ in range(rounds):
            self._fit(trees_on, lr_on, rows, settings, weights)
            scores = self.score(lr_on.x)
            found = scores > np.quantile(scores[~lr_on.attack], 0.999)
            recall = {c: float(found[lr_on.category == c].mean()) for c in counts if (lr_on.category == c).any()}
            average = sum(recall.values()) / len(recall)
            weights = harder_weights(weights, {c: recall.get(c, average) for c in counts}, counts)
        self._fit(trees_on, lr_on, rows, settings, weights)
        self.category_weights = weights

    def _fit(self, trees_on: Rows, lr_on: Rows, rows: list[Ints], settings: dict[str, Any],
             weights: dict[str, float] | None) -> None:
        """Fit the base models side by side, then the regression.

        Args:
            trees_on: Rows for the trees.
            lr_on: Rows for the regression.
            rows: Row positions for each base model.
            settings: XGBoost settings.
            weights: Weight of each attack category, or None to weigh every row equally.
        """
        def weigh(category: NDArray[np.str_]) -> Floats | None:
            """Return a weight per row: 1 for ordinary rows and unknown categories."""
            return None if weights is None else np.array([weights.get(c, 1.0) for c in category.tolist()])

        def fit_base(view: list[int], keep: Ints) -> XGBClassifier:
            """Fit one base model on its rows and features."""
            return XGBClassifier(**settings).fit(trees_on.x[keep][:, view], trees_on.attack[keep],
                                                 sample_weight=weigh(trees_on.category[keep]))

        with ThreadPoolExecutor(len(rows)) as pool:  # XGBoost releases Python's lock while it trains
            self._bases = list(pool.map(fit_base, self._views, rows))
        if self._two_phase:
            self._scaler = StandardScaler().fit(interactions(self._margins(trees_on.x)))
        else:
            self._leaves = OneHotEncoder(handle_unknown="ignore").fit(self._leaf_positions(trees_on.x))
        self._regression = LogisticRegression(max_iter=2000).fit(
            self._second_phase(lr_on.x), lr_on.attack, sample_weight=weigh(lr_on.category))

    def _margins(self, x: Floats) -> Floats:
        """Return one score column per base model."""
        return np.column_stack([m.predict(x[:, v], output_margin=True) for m, v in zip(self._bases, self._views)]).astype(np.float64)

    def _leaf_positions(self, x: Floats) -> Floats:
        """Return the leaf each row reaches in every tree."""
        return np.hstack([m.apply(x[:, v]) for m, v in zip(self._bases, self._views)])

    def _second_phase(self, x: Floats) -> Any:
        """Return the regression's inputs."""
        if self._two_phase:
            return self._scaler.transform(interactions(self._margins(x)))
        return self._leaves.transform(self._leaf_positions(x))

    def score(self, x: Floats) -> Floats:
        """Return the log-odds that a row contains an attack."""
        result: Floats = self._regression.decision_function(self._second_phase(x))
        return result

    def stored_numbers(self) -> int:
        """Return four numbers per tree node, plus the regression's weights, scaling and intercept."""
        nodes = sum(dump.count("\n") for model in self._bases for dump in model.get_booster().get_dump())
        scaling = 2 * self._scaler.n_features_in_ if self._two_phase else 0
        return int(4 * nodes + self._regression.coef_.size + 1 + scaling)

    def export(self) -> dict[str, Any]:
        """Return everything needed to score a row, in the layout of `Model` in src/score.ts.

        Raises:
            ValueError: If the model is not two-phase, which is the only kind the TypeScript code scores.
        """
        if not self._two_phase:
            raise ValueError("only a two-phase model can be exported")
        bases = []
        for model, view in zip(self._bases, self._views):
            learner = json.loads(model.get_booster().save_raw("json"))["learner"]
            start = float(learner["learner_model_param"]["base_score"].strip("[]"))  # a probability
            nothing = DMatrix(np.zeros((1, 1)))
            # Let XGBoost convert it to log-odds, because its rounding decides the last digits of every score
            empty = Booster({"objective": "binary:logistic", "base_score": start}, [nothing])
            bias = float(empty.predict(nothing, output_margin=True)[0])
            trees = [{"feature": t["split_indices"], "split": t["split_conditions"], "left": t["left_children"],
                      "right": t["right_children"]} for t in learner["gradient_booster"]["model"]["trees"]]
            bases.append({"view": view, "bias": bias, "trees": trees})
        return {"bases": bases, "regression": {
            "mean": self._scaler.mean_.tolist(), "scale": self._scaler.scale_.tolist(),
            "weights": self._regression.coef_[0].tolist(), "intercept": float(self._regression.intercept_[0])}}
