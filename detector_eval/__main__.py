"""Run the comparison: python -m detector_eval (after python3 data/generate.py)."""
import itertools
import json
import multiprocessing
import sys
from collections import Counter
from collections.abc import Callable
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np

from detector_eval.data import Label, client_kinds, load_set, split_groups
from detector_eval.features import Event
from detector_eval.metrics import Bools, Floats, best_f1_threshold, bootstrap_f1, budget_threshold, detection, group_max
from detector_eval.models import Detector, FeatureLimits, IsolationForestDetector, OneClassSvm, XgbLr
from detector_eval.report import ROUTINE, Measures, Tally, flagged_by, main_cause, rubric, runs_flagged
from detector_eval.windows import Windows, any_member, build_windows, event_scores

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "data"))
from sample.make_sample import SCRIPTS  # noqa: E402

BUDGET_PER_HOUR, HOURS, SEEDS = 10, 2, range(5)
KNOWN_GAPS = {"slow_scan", "distributed_stuffing"}
GRID: dict[str, list[dict[str, Any]]] = {
    "One-class SVM": [{"nu": n, "gamma": g} for n, g in itertools.product((0.001, 0.01), (0.02, 0.1))],
    "Isolation Forest": [{"max_samples": s, "max_features": f} for s, f in itertools.product((256, 2048), (0.5, 1.0))],
    "XGBoost + LR": [{"depth": d, "trees": t} for d, t in itertools.product((3, 5), (50, 150))],
    "Feature limits (reference)": [{}],
}
EXPLAINABILITY = {"One-class SVM": 1, "Isolation Forest": 3, "XGBoost + LR": 3, "Feature limits (reference)": 5}


@dataclass(frozen=True)
class Part:
    """Events, labels and windows of one data set or half of one."""

    events: list[Event]
    labels: list[Label]
    windows: Windows
    malicious: Bools
    ignored: Bools
    kinds: dict[str, str]


def make_part(events: list[Event], labels: list[Label]) -> Part:
    """Prepare events for scoring.

    Args:
        events: Events in time order.
        labels: Their labels.

    Returns:
        The prepared part.
    """
    malicious = np.array([x["class"] == "malicious" for x in labels], dtype=np.bool_)
    ignored = np.array([x["cover"] for x in labels], dtype=np.bool_)
    return Part(events, labels, build_windows(events), malicious, ignored, client_kinds(events, labels, SCRIPTS))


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


def attack_rows(part: Part) -> Bools:
    """Mark the windows that contain an attack event.

    Args:
        part: A prepared part.

    Returns:
        One flag per window.
    """
    return any_member(part.windows, part.malicious & ~part.ignored)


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


def normal_client_scores(part: Part, scores: Floats) -> dict[str, float]:
    """Return the highest score of each client that sent only normal traffic.

    Args:
        part: The scored part.
        scores: One score per event.

    Returns:
        Scores by client address.
    """
    best = group_max(scores, [e["client_ip"] for e in part.events])
    return {client: best[client] for client in part.kinds}


def tune(job: tuple[str, dict[str, Any]]) -> tuple[str, dict[str, Any], float]:
    """Measure recall on half B at the alert budget.

    Args:
        job: Detector name and settings.

    Returns:
        The name, the settings and the recall.
    """
    part, model = PARTS["b"], fit(*job, 0)
    scores = event_scores(part.windows, model.score(part.windows.features), len(part.events))
    # Half B has half of the clients, so it is worth half of the hours
    threshold = budget_threshold(list(normal_client_scores(part, scores).values()), BUDGET_PER_HOUR * HOURS // 2)
    return *job, detection(scores > threshold, part.malicious, part.ignored).recall


def pooled(tallies: dict[tuple[str, str | None], Tally], keep: Callable[[str, str | None], bool]) -> Tally:
    """Add up the tallies whose scenario and variant are wanted.

    Args:
        tallies: Tallies by scenario and variant.
        keep: Decides which to include.

    Returns:
        The combined tally.
    """
    chosen = [t for key, t in tallies.items() if keep(*key)]
    return Tally(sum(t.flagged for t in chosen), sum(t.total for t in chosen))


def evaluate(job: tuple[str, dict[str, Any], int]) -> dict[str, Any]:
    """Fit with chosen settings, set thresholds on half B and measure on the test set.

    Args:
        job: Detector name, settings and seed.

    Returns:
        Every measurement and breakdown, ready for JSON.
    """
    name, settings, seed = job
    model, b, test = fit(name, settings, seed), PARTS["b"], PARTS["test"]
    b_scores = event_scores(b.windows, model.score(b.windows.features), len(b.events))
    window_scores = model.score(test.windows.features)
    scores = event_scores(test.windows, window_scores, len(test.events))
    clients = [e["client_ip"] for e in test.events]
    seen = {x["scenario"] for x in b.labels}
    thresholds = {"budget": budget_threshold(list(normal_client_scores(b, b_scores).values()), BUDGET_PER_HOUR * HOURS // 2),
                  "best_f1": best_f1_threshold(b_scores, b.malicious, b.ignored)}
    result: dict[str, Any] = {"name": name, "settings": settings, "seed": seed, "size_bytes": 4 * model.stored_numbers()}
    for point, threshold in thresholds.items():
        flagged = scores > threshold
        found = detection(flagged, test.malicious, test.ignored)
        gap = np.array([x["scenario"] in KNOWN_GAPS for x in test.labels])
        attacks = runs_flagged(flagged, test.labels, "malicious")
        benign = runs_flagged(flagged, test.labels, "benign_anomaly")
        alerting = {c for c, s in normal_client_scores(test, scores).items() if s > threshold}
        unseen = pooled(attacks, lambda s, _: s not in seen and s not in KNOWN_GAPS)
        measures = Measures(found.f1, found.precision, found.recall, unseen.share, len(alerting) / HOURS,
                            pooled(benign, lambda s, _: s not in ROUTINE).share,
                            pooled(benign, lambda s, _: s in ROUTINE).flagged, EXPLAINABILITY[name], result["size_bytes"])
        out: dict[str, Any] = {
            "measures": asdict(measures), "counts": asdict(found), "rubric": rubric(measures),
            "f1_without_gaps": detection(flagged, test.malicious, test.ignored | gap).f1,
            "recall_without_gaps": detection(flagged, test.malicious, test.ignored | gap).recall,
            "seen_runs": asdict(pooled(attacks, lambda s, _: s in seen and s not in KNOWN_GAPS)), "unseen_runs": asdict(unseen),
            "loud_runs": asdict(pooled(attacks, lambda _, v: v == "loud")),
            "quiet_runs": asdict(pooled(attacks, lambda s, v: v == "quiet" and s not in KNOWN_GAPS)),
            "attacks": {f"{s}|{v}": asdict(t) for (s, v), t in sorted(attacks.items(), key=str)},
            "benign_runs": {s: asdict(t) for (s, _), t in sorted(benign.items())},
            "benign_events": {k: asdict(t) for k, t in sorted(flagged_by(
                flagged, [x["scenario"] if x["class"] == "benign_anomaly" else None for x in test.labels]).items())},
            "normal_clients": {k: asdict(t) for k, t in sorted(flagged_by(
                np.array([c in alerting for c in test.kinds]), list(test.kinds.values())).items())},
            "normal_events": {k: asdict(t) for k, t in sorted(flagged_by(
                flagged, [test.kinds.get(c) if x["class"] == "normal" else None for c, x in zip(clients, test.labels)]).items())},
        }
        if seed == 0:
            numbers = np.unique(clients, return_inverse=True)[1]
            out["f1_interval"] = bootstrap_f1(flagged, test.malicious, test.ignored, numbers)
            worst: dict[str, int] = {}
            for i, members in enumerate(test.windows.members):
                client = clients[members[0]]
                if client in alerting and (client not in worst or window_scores[i] > window_scores[worst[client]]):
                    worst[client] = i
            normal = PARTS["train"].windows.features
            out["causes"] = Counter(main_cause(test.windows.features[i], normal) for i in worst.values())
        result[point] = out
    return result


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
