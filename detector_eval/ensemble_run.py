"""Run the ensemble evaluation, after python3 data/generate.py.

python -m detector_eval.ensemble_run fit
python -m detector_eval.ensemble_run test 101    # then 102 to 105; each needs up to about 1.5 GB of memory
"""
import argparse
import dataclasses
import itertools
import json
import multiprocessing
import pickle
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np

from detector_eval.__main__ import PARTS, prepare
from detector_eval.data import load_set
from detector_eval.ensemble import EnsembleXgbLr, Parts, Rows
from detector_eval.metrics import budget_threshold, calibration_error, detection, log_loss
from detector_eval.pipeline import (BUDGET_PER_HOUR, HOURS, KNOWN_GAPS, ROOT, Part, assess, attack_categories,
                                    make_part, normal_client_scores, pooled)
from detector_eval.report import runs_flagged
from detector_eval.windows import event_scores

COMBINATIONS = [Parts(*on) for on in itertools.product((False, True), repeat=3)]
MODEL_SEEDS = range(3)
OUT = ROOT / "results" / "ensemble"
FORK = multiprocessing.get_context("fork")  # workers inherit PARTS without copying
HELD_OUT_TYPES = [("brute_force", "path_traversal", "xss"), ("config_probe", "scraping", "voucher_guessing"),
                  ("credential_stuffing", "http_flood", "sql_injection"), ("object_id_enumeration", "path_scanning")]
# Fitted models stay pickled in the main process: if XGBoost runs there, workers forked later can deadlock
MODELS: dict[tuple[str, int], bytes] = {}


def label(parts: Parts) -> str:
    """Name a combination by its letters: D, T, W, or `current` when all are off."""
    return "+".join(c for c, on in zip("DTW", dataclasses.astuple(parts)) if on) or "current"


def training_rows(without: tuple[str, ...] = ()) -> tuple[Rows, Rows]:
    """Return the rows for the trees and for the regression.

    Args:
        without: Attack types to leave out.

    Returns:
        Both sets of rows, split as for the current detector.
    """
    normal = PARTS["train"].windows.features
    middle = len(normal) * 2 // 3
    result = []
    for part, plain in ((PARTS["a_trees"], normal[:middle]), (PARTS["a_lr"], normal[middle:])):
        category = attack_categories(part)
        keep = ~np.isin(category, without)
        result.append(Rows(np.vstack([plain, part.windows.features[keep]]),
                           np.concatenate([np.zeros(len(plain), "<U1"), category[keep]])))
    return result[0], result[1]


def scored(model: EnsembleXgbLr, part: Part) -> tuple[Any, float]:
    """Return a part's event scores and the threshold that meets the alert budget on it.

    Args:
        model: The fitted detector.
        part: Validation half B, or a full test set.

    Returns:
        The event scores and the threshold.
    """
    scores = event_scores(part.windows, model.score(part.windows.features), len(part.clients))
    hours = HOURS // 2 if part is PARTS["b"] else HOURS
    return scores, budget_threshold(list(normal_client_scores(part, scores).values()), BUDGET_PER_HOUR * hours)


def fit(job: tuple[Parts, int]) -> tuple[tuple[str, int], bytes]:
    """Fit one combination with one seed and return it pickled."""
    return (label(job[0]), job[1]), pickle.dumps(EnsembleXgbLr(*training_rows(), job[0], seed=job[1]))


def time_fit(combination: Parts) -> float:
    """Return the seconds needed to fit one combination."""
    rows = training_rows()
    start = time.perf_counter()
    EnsembleXgbLr(*rows, combination, seed=0)
    return time.perf_counter() - start


def leave_types_out(job: tuple[Parts, tuple[str, ...]]) -> dict[str, Any]:
    """Train without some attack types and look for them in half B.

    Args:
        job: The combination and the types to leave out.

    Returns:
        How many of their runs were found.
    """
    parts, types = job
    model, b = EnsembleXgbLr(*training_rows(types), parts, seed=0), PARTS["b"]
    scores, threshold = scored(model, b)
    tally = pooled(runs_flagged(scores > threshold, b.labels, "malicious"), lambda s, _: s in types)
    return {"name": label(parts), "types": types, "flagged": tally.flagged, "total": tally.total}


def fresh_test_set(seed: int) -> Part:
    """Generate and prepare a new test set.

    Args:
        seed: Seed for the new data.

    Returns:
        The prepared test set.
    """
    from generate import build_set  # found through the path set in pipeline
    with tempfile.TemporaryDirectory() as folder:
        build_set("test", seed, Path(folder))
        return make_part(*load_set(Path(folder), "test"))


def test_on_fresh_data(seed: int) -> list[dict[str, Any]]:
    """Generate one new test set and measure every fitted model on it.

    Args:
        seed: Seed for the new data.

    Returns:
        One result per model.
    """
    test = fresh_test_set(seed)
    actual = attack_categories(test) != ""
    seen = {x["scenario"] for x in PARTS["b"].labels}
    results = []
    for (name, model_seed), pickled in MODELS.items():
        model: EnsembleXgbLr = pickle.loads(pickled)
        log_odds = model.score(test.windows.features)
        scores, equal_threshold = scored(model, test)
        flagged = scores > equal_threshold
        unseen = pooled(runs_flagged(flagged, test.labels, "malicious"), lambda s, _: s not in seen and s not in KNOWN_GAPS)
        result = assess(model, PARTS["b"], test, explainability=3, budget_only=True)["budget"]
        results.append({"name": name, "model_seed": model_seed, "test_seed": seed, **result,
                        "log_loss": log_loss(log_odds, actual), "calibration_error": calibration_error(log_odds, actual),
                        "equal_f1": detection(flagged, test.malicious, test.ignored).f1, "equal_unseen": unseen.share,
                        "equal_normal_per_hour": sum(s > equal_threshold for s in normal_client_scores(test, scores).values()) / HOURS,
                        "weights": model.category_weights})
    return results


def fit_everything() -> None:
    """Fit every combination, and save the models, timings and left-out results in results/ensemble/."""
    with ProcessPoolExecutor(2, mp_context=FORK) as pool:
        for parts in pool.map(prepare, ("train", "validation")):
            PARTS.update(parts)
    PARTS["train"] = dataclasses.replace(PARTS["train"], clients=[], labels=[])  # only its windows are needed
    with ProcessPoolExecutor(1, mp_context=FORK) as pool:  # one at a time, so that timings are not distorted
        timing = dict(zip(map(label, COMBINATIONS), pool.map(time_fit, COMBINATIONS)))
    with ProcessPoolExecutor(3, mp_context=FORK) as pool:
        models = dict(pool.map(fit, itertools.product(COMBINATIONS, MODEL_SEEDS)))
        left_out = list(pool.map(leave_types_out, itertools.product(COMBINATIONS, HELD_OUT_TYPES)))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "models.pickle").write_bytes(pickle.dumps(models))
    (OUT / "fit.json").write_text(json.dumps({"fit_seconds": timing, "left_out": left_out}, indent=1))
    print(f"fitted {len(models)} models")


def main() -> None:
    """Fit all models, or measure them on one new test set. Each step is separate to limit memory use."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("step", choices=("fit", "test"))
    parser.add_argument("seed", type=int, nargs="?", help="seed of the new test set")
    args = parser.parse_args()
    if args.step == "fit":
        fit_everything()
        return
    if args.seed is None:
        parser.error("test needs a seed")
    PARTS["b"] = prepare("validation")["b"]
    MODELS.update(pickle.loads((OUT / "models.pickle").read_bytes()))  # written by the fit step on this computer
    (OUT / f"test-{args.seed}.json").write_text(json.dumps(test_on_fresh_data(args.seed), indent=1))
    print(f"measured test set {args.seed}")


if __name__ == "__main__":
    main()
