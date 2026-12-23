"""Run the comparison: python -m detector_eval (after python3 data/generate.py)."""
import itertools
import json
import multiprocessing
from concurrent.futures import ProcessPoolExecutor
from typing import Any

import numpy as np

from detector_eval.data import load_set, split_groups
from detector_eval.metrics import budget_threshold, detection
from detector_eval.models import Detector, FeatureLimits, IsolationForestDetector, OneClassSvm, XgbLr
from detector_eval.pipeline import BUDGET_PER_HOUR, HOURS, ROOT, Part, assess, attack_rows, make_part, normal_client_scores
from detector_eval.windows import event_scores

SEEDS = range(5)
GRID: dict[str, list[dict[str, Any]]] = {
    "One-class SVM": [{"nu": n, "gamma": g} for n, g in itertools.product((0.001, 0.01), (0.02, 0.1))],
    "Isolation Forest": [{"max_samples": s, "max_features": f} for s, f in itertools.product((256, 2048), (0.5, 1.0))],
    "XGBoost + LR": [{"depth": d, "trees": t} for d, t in itertools.product((3, 5), (50, 150))],
    "Feature limits (reference)": [{}],
}
EXPLAINABILITY = {"One-class SVM": 1, "Isolation Forest": 3, "XGBoost + LR": 3, "Feature limits (reference)": 5}


def prepare(name: str) -> dict[str, Part]:
    """Load a data set; validation is returned as two halves, and half A again as tree and regression rows.

    Args:
        name: `train`, `validation` or `test`.

    Returns:
        The prepared parts by name.
    """
    events, labels = load_set(ROOT / "data" / "full", name)
    if name != "validation":
        return {name: make_part(events, labels)}
    half = split_groups(events, labels, 2)
    parts = {}
    for key, wanted in (("a", 0), ("b", 1)):
        keep = [i for i, h in enumerate(half) if h == wanted]
        parts[key] = ([events[i] for i in keep], [labels[i] for i in keep])
    third = split_groups(*parts["a"], 3)
    for key, wanted_parts in (("a_trees", {0, 1}), ("a_lr", {2})):
        keep = [i for i, t in enumerate(third) if t in wanted_parts]
        parts[key] = ([parts["a"][0][i] for i in keep], [parts["a"][1][i] for i in keep])
    del parts["a"]
    return {key: make_part(*value) for key, value in parts.items()}


PARTS: dict[str, Part] = {}


def fit(name: str, settings: dict[str, Any], seed: int) -> Detector:
    """Fit one detector on the data the rubric allows it.

    Args:
        name: Detector name.
        settings: Its settings.
        seed: Random seed.

    Returns:
        The fitted detector.
    """
    normal = PARTS["train"].windows.features
    if name == "One-class SVM":
        return OneClassSvm(normal, seed=seed, **settings)
    if name == "Isolation Forest":
        return IsolationForestDetector(normal, seed=seed, **settings)
    if name == "XGBoost + LR":
        trees, regression = PARTS["a_trees"], PARTS["a_lr"]
        middle = len(normal) * 2 // 3  # windows are grouped by client, so this keeps clients apart
        return XgbLr(np.vstack([normal[:middle], trees.windows.features]),
                     np.concatenate([np.zeros(middle, np.bool_), attack_rows(trees)]),
                     np.vstack([normal[middle:], regression.windows.features]),
                     np.concatenate([np.zeros(len(normal) - middle, np.bool_), attack_rows(regression)]), seed=seed, **settings)
    return FeatureLimits(normal)


def tune(job: tuple[str, dict[str, Any]]) -> tuple[str, dict[str, Any], float]:
    """Measure recall on half B at the alert budget.

    Args:
        job: Detector name and settings.

    Returns:
        The name, the settings and the recall.
    """
    part, model = PARTS["b"], fit(*job, 0)
    scores = event_scores(part.windows, model.score(part.windows.features), len(part.clients))
    # Half B has half of the clients, so it is worth half of the hours
    threshold = budget_threshold(list(normal_client_scores(part, scores).values()), BUDGET_PER_HOUR * HOURS // 2)
    return *job, detection(scores > threshold, part.malicious, part.ignored).recall


def evaluate(job: tuple[str, dict[str, Any], int]) -> dict[str, Any]:
    """Fit with chosen settings, set thresholds on half B and measure on the test set.

    Args:
        job: Detector name, settings and seed.

    Returns:
        Every measurement and breakdown, ready for JSON.
    """
    name, settings, seed = job
    normal = PARTS["train"].windows.features if seed == 0 else None
    return {"name": name, "settings": settings, "seed": seed,
            **assess(fit(name, settings, seed), PARTS["b"], PARTS["test"], EXPLAINABILITY[name], normal)}


def main() -> None:
    """Prepare the data, tune, evaluate and save results/detectors.json."""
    fork = multiprocessing.get_context("fork")  # workers inherit PARTS without copying
    with ProcessPoolExecutor(3, mp_context=fork) as pool:
        for parts in pool.map(prepare, ("train", "validation", "test")):
            PARTS.update(parts)
    with ProcessPoolExecutor(5, mp_context=fork) as pool:
        tuned = list(pool.map(tune, [(name, s) for name, grid in GRID.items() for s in grid]))
        chosen = {name: max((t for t in tuned if t[0] == name), key=lambda t: t[2])[1] for name in GRID}
        results = list(pool.map(evaluate, [(name, s, seed) for name, s in chosen.items() for seed in SEEDS]))
    out = ROOT / "results" / "detectors.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps({"tuning": tuned, "results": results}, indent=1))
    print(f"{len(PARTS['train'].windows.members)} training windows; saved {out.relative_to(ROOT)}")
    for name in GRID:
        rows = [r["budget"] for r in results if r["name"] == name]
        mean = {k: round(float(np.mean([r["measures"][k] for r in rows])), 3) for k in rows[0]["measures"]}
        print(f"{name}: {chosen[name]}\n  {mean}\n  rubric total {np.mean([r['rubric']['total'][1] for r in rows]):.1f}")


if __name__ == "__main__":
    main()
