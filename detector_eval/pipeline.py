"""Steps shared by the detector comparisons: prepare data, set thresholds and measure."""
import sys
from collections import Counter
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from detector_eval.data import Label, client_kinds
from detector_eval.features import Event
from detector_eval.metrics import Bools, Floats, best_f1_threshold, bootstrap_f1, budget_threshold, detection, group_max
from detector_eval.models import Detector
from detector_eval.report import ROUTINE, Measures, Tally, flagged_by, main_cause, rubric, runs_flagged
from detector_eval.windows import Windows, any_member, build_windows, event_scores

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "data"))
from sample.make_sample import SCRIPTS  # noqa: E402

BUDGET_PER_HOUR, HOURS = 10, 2
KNOWN_GAPS = {"slow_scan", "distributed_stuffing"}


@dataclass(frozen=True)
class Part:
    """One data set, or half of one. Raw events are not kept, because they need too much memory."""

    clients: list[str]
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
    return Part([sys.intern(e["client_ip"]) for e in events], labels, build_windows(events), malicious, ignored, client_kinds(events, labels, SCRIPTS))


def attack_rows(part: Part) -> Bools:
    """Mark the windows that contain an attack event.

    Args:
        part: A prepared part.

    Returns:
        One flag per window.
    """
    return any_member(part.windows, part.malicious & ~part.ignored)


def attack_categories(part: Part) -> NDArray[np.str_]:
    """Name the attack in each window.

    Args:
        part: A prepared part.

    Returns:
        The scenario of the first attack event in each window, or an empty string when there is none.
    """
    names = [x["scenario"] if attack else "" for x, attack in zip(part.labels, part.malicious & ~part.ignored)]
    return np.array([next((names[i] for i in members if names[i]), "") for members in part.windows.members], dtype=np.str_)


def normal_client_scores(part: Part, scores: Floats) -> dict[str, float]:
    """Return the highest score of each client that sent only normal traffic.

    Args:
        part: The scored part.
        scores: One score per event.

    Returns:
        Scores by client address.
    """
    best = group_max(scores, part.clients)
    return {client: best[client] for client in part.kinds}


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


def assess(model: Detector, b: Part, test: Part, explainability: int, normal: Floats | None = None,
           budget_only: bool = False, threshold: float | None = None) -> dict[str, Any]:
    """Set thresholds on one part and measure a fitted detector on another.

    Args:
        model: The fitted detector.
        b: The part used for thresholds.
        test: The part to measure on.
        explainability: The rubric's explainability score for this kind of model.
        normal: Normal windows. If given, the F1 interval and false-positive causes are added.
        budget_only: Skip the results at the best-F1 threshold.
        threshold: Use this instead of the budget threshold from `b`.

    Returns:
        Every measurement and breakdown, ready for JSON.
    """
    b_scores = event_scores(b.windows, model.score(b.windows.features), len(b.clients))
    window_scores = model.score(test.windows.features)
    scores = event_scores(test.windows, window_scores, len(test.clients))
    clients = test.clients
    seen = {x["scenario"] for x in b.labels}
    if threshold is None:
        threshold = budget_threshold(list(normal_client_scores(b, b_scores).values()), BUDGET_PER_HOUR * HOURS // 2)
    thresholds = {"budget": threshold}
    if not budget_only:
        thresholds["best_f1"] = best_f1_threshold(b_scores, b.malicious, b.ignored)
    result: dict[str, Any] = {"size_bytes": 4 * model.stored_numbers()}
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
                            pooled(benign, lambda s, _: s in ROUTINE).flagged, explainability, result["size_bytes"])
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
        if normal is not None:
            numbers = np.unique(clients, return_inverse=True)[1]
            out["f1_interval"] = bootstrap_f1(flagged, test.malicious, test.ignored, numbers)
            worst: dict[str, int] = {}
            for i, members in enumerate(test.windows.members):
                client = clients[members[0]]
                if client in alerting and (client not in worst or window_scores[i] > window_scores[worst[client]]):
                    worst[client] = i
            out["causes"] = Counter(main_cause(test.windows.features[i], normal) for i in worst.values())
        result[point] = out
    return result
