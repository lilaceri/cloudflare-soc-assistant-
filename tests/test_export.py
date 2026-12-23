"""Tests for exporting the detector, including the score comparison with TypeScript."""
import json
from pathlib import Path

import numpy as np
import pytest

from detector_eval.data import read_events
from detector_eval.ensemble import EnsembleXgbLr, Parts, Rows
from detector_eval.export import SAMPLE, TOLERANCE, alert_threshold, package, save_checked
from detector_eval.features import FEATURES
from detector_eval.pipeline import Part, attack_categories, make_part
from detector_eval.windows import run_shared_code

NORMAL = np.arange(len(FEATURES), dtype=np.float64)


def sample_part() -> Part:
    """Return the committed sample data set, prepared for scoring.

    >>> len(sample_part().clients)
    3023
    """
    labels = [{"cover": False, "variant": None, **x} for x in read_events(SAMPLE.with_name("labels.ndjson"))]
    return make_part(read_events(SAMPLE), labels)


@pytest.fixture(scope="module")
def part() -> Part:
    """The committed sample data set."""
    return sample_part()


@pytest.fixture(scope="module")
def model(part: Part) -> EnsembleXgbLr:
    """The chosen kind of detector, fitted on the sample for speed."""
    rows = Rows(part.windows.features, attack_categories(part))
    return EnsembleXgbLr(rows, rows, Parts(diversify=True, two_phase=True), seed=0)


def test_typescript_gives_the_same_scores_as_python(part: Part, model: EnsembleXgbLr, tmp_path: Path) -> None:
    path, rows = tmp_path / "model.json", part.windows.features
    path.write_text(json.dumps(package(model, 0.0, {}, NORMAL)))
    scores = np.array(run_shared_code(["score", str(path)], rows.tolist()))
    np.testing.assert_allclose(scores, model.score(rows), rtol=0, atol=TOLERANCE)


def test_package_holds_what_scoring_and_tracing_need(model: EnsembleXgbLr) -> None:
    exported = package(model, 1.5, {"f1": 0.8}, NORMAL)
    assert exported["features"] == list(FEATURES)
    assert exported["normal"] == NORMAL.tolist()
    assert (exported["threshold"], exported["evaluation"]) == (1.5, {"f1": 0.8})
    assert exported["version"].startswith("1.1.0+")


def test_version_changes_with_the_numbers_used_for_scoring(model: EnsembleXgbLr) -> None:
    first = package(model, 1.5, {}, NORMAL)["version"]
    assert package(model, 1.5, {"f1": 0.8}, NORMAL)["version"] == first != package(model, 1.6, {}, NORMAL)["version"]


def test_a_model_that_scores_differently_is_not_saved(part: Part, model: EnsembleXgbLr, tmp_path: Path) -> None:
    rows = part.windows.features
    with pytest.raises(ValueError, match="differ"):
        save_checked(package(model, 0.0, {}, NORMAL), rows, model.score(rows) + 1e-3, tmp_path / "model.json")
    assert list(tmp_path.iterdir()) == []


def test_a_model_that_scores_the_same_is_saved(part: Part, model: EnsembleXgbLr, tmp_path: Path) -> None:
    exported, rows = package(model, 0.0, {}, NORMAL), part.windows.features
    assert save_checked(exported, rows, model.score(rows), tmp_path / "models" / "model.json") <= TOLERANCE
    assert json.loads((tmp_path / "models" / "model.json").read_text()) == exported


def test_clients_tied_at_the_threshold_do_not_alert_after_rounding_errors(part: Part) -> None:
    tied = np.full(len(part.clients), 1 / 3)
    threshold = alert_threshold(part, tied, allowed=1)
    assert 1 / 3 + 1e-9 < threshold < 1 / 3 + 1e-5
