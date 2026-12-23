"""Tests for breakdowns and rubric scoring."""
import dataclasses

import numpy as np
import pytest

from detector_eval.features import FEATURES
from detector_eval.report import Measures, Tally, flagged_by, main_cause, rubric, runs_flagged
from tests.helpers import make_label

PERFECT = Measures(f1=1, precision=1, recall=1, unseen_run_recall=1, normal_clients_per_hour=0, held_out_benign_share=0,
                   routine_benign_alerts=0, explainability=5, size_bytes=1000)


def test_a_run_is_detected_by_any_one_event() -> None:
    labels = [make_label("xss-1", "malicious", "loud")] * 2 + [make_label("xss-2", "malicious", "loud")]
    result = runs_flagged(np.array([False, True, False]), labels, "malicious")
    assert result == {("xss", "loud"): Tally(1, 2)}


def test_flagged_cover_events_do_not_count_as_detection() -> None:
    labels = [make_label("xss-1", "malicious", "loud") | {"cover": True}, make_label("xss-1", "malicious", "loud")]
    assert runs_flagged(np.array([True, False]), labels, "malicious") == {("xss", "loud"): Tally(0, 1)}


def test_runs_of_other_classes_are_left_out() -> None:
    labels = [make_label("flash_sale-1", "benign_anomaly"), make_label()]
    assert runs_flagged(np.array([True, True]), labels, "benign_anomaly") == {("flash_sale", None): Tally(1, 1)}


def test_flagged_by_skips_items_without_a_key() -> None:
    assert flagged_by(np.array([True, False, True]), ["a", "a", None]) == {"a": Tally(1, 2)}


def test_main_cause_names_the_unusual_feature() -> None:
    normal = np.random.default_rng(0).normal(size=(500, len(FEATURES)))
    row = np.zeros(len(FEATURES))
    row[4] = 9
    assert main_cause(row, normal) == FEATURES[4]


def test_perfect_detector_scores_one_hundred() -> None:
    assert rubric(PERFECT)["total"][1] == pytest.approx(100)


def test_points_are_weight_times_score_over_five() -> None:
    assert rubric(dataclasses.replace(PERFECT, f1=0.66))["f1"] == (3, pytest.approx(12))


def test_routine_alerts_cap_the_benign_score() -> None:
    assert rubric(dataclasses.replace(PERFECT, routine_benign_alerts=1))["benign"][0] == 2


def test_flagging_every_held_out_benign_run_scores_zero() -> None:
    assert rubric(dataclasses.replace(PERFECT, held_out_benign_share=1.0))["benign"][0] == 0
