"""Train the chosen detector and export it for the Window Durable Object.

python -m detector_eval.export    # after python3 data/generate.py; writes models/detector.json
"""
import hashlib
import json
import math
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np

from detector_eval.__main__ import PARTS, prepare
from detector_eval.data import read_events
from detector_eval.ensemble import EnsembleXgbLr, Floats, Parts
from detector_eval.ensemble_run import FORK, fresh_test_set, training_rows
from detector_eval.features import FEATURES
from detector_eval.metrics import budget_threshold
from detector_eval.pipeline import BUDGET_PER_HOUR, HOURS, ROOT, Part, assess, normal_client_scores
from detector_eval.windows import build_windows, event_scores, run_shared_code

VERSION = "1.1.0"  # raise when the model's format, features or training method change
TEST_SEED = 106  # already used for 1.0.0; 1.1.0 is the same detector. Choose a new seed after retraining
TOLERANCE = 1e-9
SAMPLE = ROOT / "data" / "sample" / "events.ndjson"
OUT = ROOT / "models" / "detector.json"


def alert_threshold(part: Part, scores: Floats, allowed: int) -> float:
    """Return the threshold that at most `allowed` normal clients exceed.

    Many clients can tie exactly at the limit, so it is rounded up to keep tiny rounding differences between
    Python and TypeScript from making them all alert.

    Args:
        part: The part used for the threshold.
        scores: One score per event.
        allowed: How many normal clients may alert.

    Returns:
        A threshold; a score alerts only when it is strictly above it.
    """
    exact = budget_threshold(list(normal_client_scores(part, scores).values()), allowed)
    return (math.floor(exact * 1e6) + 2) / 1e6


def package(model: EnsembleXgbLr, threshold: float, evaluation: dict[str, Any], normal: Floats) -> dict[str, Any]:
    """Combine a fitted model with its threshold, metrics and version.

    Args:
        model: The fitted detector.
        threshold: The alert threshold.
        evaluation: The metrics to record.
        normal: The typical value of each feature, for explaining alerts.

    Returns:
        The exported model. Its version ends in a hash of the numbers used for scoring.
    """
    scoring = {"features": list(FEATURES), "normal": normal.tolist(), "threshold": threshold, **model.export()}
    digest = hashlib.sha256(json.dumps(scoring).encode()).hexdigest()[:8]
    return {"version": f"{VERSION}+{digest}", "evaluation": evaluation, **scoring}


def save_checked(exported: dict[str, Any], rows: Floats, expected: Floats, path: Path) -> float:
    """Save a model only if the TypeScript code scores it like Python.

    Args:
        exported: The exported model.
        rows: Windows to score.
        expected: Python's scores for them.
        path: Where to save the model.

    Returns:
        The largest score difference.

    Raises:
        ValueError: If a score differs by more than `TOLERANCE`, or an alert decision differs.
    """
    with tempfile.TemporaryDirectory() as folder:
        candidate = Path(folder) / "model.json"
        candidate.write_text(json.dumps(exported))
        scores = np.array(run_shared_code(["score", str(candidate)], rows.tolist()))
    largest = float(np.abs(scores - expected).max())
    if largest > TOLERANCE or ((scores > exported["threshold"]) != (expected > exported["threshold"])).any():
        raise ValueError(f"TypeScript and Python scores differ by up to {largest}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(exported))
    return largest


def main() -> None:
    """Train, set the threshold, measure on a fresh test set, compare with TypeScript and save."""
    with ProcessPoolExecutor(2, mp_context=FORK) as pool:  # finish loading before XGBoost starts, or it can deadlock
        fresh = pool.submit(fresh_test_set, TEST_SEED)
        for parts in pool.map(prepare, ("train", "validation")):
            PARTS.update(parts)
        test = fresh.result()
    model = EnsembleXgbLr(*training_rows(), Parts(diversify=True, two_phase=True), seed=0)
    b = PARTS["b"]
    b_scores = event_scores(b.windows, model.score(b.windows.features), len(b.clients))
    threshold = alert_threshold(b, b_scores, BUDGET_PER_HOUR * HOURS // 2)  # half B holds half the clients
    measures = assess(model, b, test, explainability=3, budget_only=True, threshold=threshold)["budget"]["measures"]
    exported = package(model, threshold, {"test_seed": TEST_SEED, "alert_budget_per_hour": BUDGET_PER_HOUR, **measures},
                       np.median(PARTS["train"].windows.features, axis=0))
    rows = np.vstack([build_windows(read_events(SAMPLE)).features, b.windows.features])
    difference = save_checked(exported, rows, model.score(rows), OUT)
    print(f"saved {OUT.relative_to(ROOT)}, version {exported['version']}, {OUT.stat().st_size:,} bytes")
    print(f"largest score difference from TypeScript on {len(rows):,} windows: {difference:.1e}")
    print(json.dumps({"threshold": threshold, **exported["evaluation"]}, indent=1))


if __name__ == "__main__":
    main()
