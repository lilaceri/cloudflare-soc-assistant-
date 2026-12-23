"""Tests for window features."""
import math

import pytest

from detector_eval.features import FEATURES, payload_stats, value_stats, window_features
from tests.helpers import make_event


def features(*events: dict) -> dict[str, float]:
    """Return named features for a window.

    >>> features(make_event())["errors"]
    0.0
    """
    return dict(zip(FEATURES, window_features(events, [payload_stats(e) for e in events]), strict=True))


def test_value_stats_decodes_before_measuring() -> None:
    length, entropy, specials, encoded = value_stats("a%27+b")
    assert (length, specials, encoded) == (4, 1, 1)
    assert entropy == pytest.approx(2.0)


def test_value_stats_of_empty_text_is_zero() -> None:
    assert value_stats("") == (0, 0, 0, 0)


def test_payload_stats_uses_values_not_parameter_names() -> None:
    assert payload_stats(make_event(query="a_very_long_parameter_name=ab&x=abc"))[0] == 3


def test_payload_stats_measures_a_body_without_parameters_whole() -> None:
    assert payload_stats(make_event(body_excerpt="[[[["))[2] == 4


def test_payload_stats_without_payload_is_zero() -> None:
    assert payload_stats(make_event()) == (0, 0, 0, 0)


def test_window_features_count_statuses() -> None:
    f = features(make_event(0, status=401), make_event(1, status=404), make_event(2, status=503), make_event(3))
    assert f["errors"] == pytest.approx(math.log1p(3))
    assert f["failed_logins"] == pytest.approx(math.log1p(1))
    assert f["denied_or_missing"] == pytest.approx(math.log1p(1))
    assert f["server_errors"] == pytest.approx(math.log1p(1))


def test_error_ratio_of_one_failed_request_is_not_extreme() -> None:
    assert features(make_event(status=404))["error_ratio"] < 0.5


def test_window_features_measure_bursts_within_ten_seconds() -> None:
    f = features(*[make_event(t) for t in (0, 1_000, 9_999, 30_000)])
    assert f["burst_10s"] == pytest.approx(math.log1p(3))


def test_window_features_ignore_artificial_clues() -> None:
    plain = make_event(country="GB")
    clue = make_event(country="BR", asn=64513, referer="https://shop.example/", session_id="x")
    assert features(plain) == features(clue)


def test_regular_timing_has_low_gap_variation() -> None:
    regular = features(*[make_event(t) for t in (0, 1000, 2000, 3000)])
    uneven = features(*[make_event(t) for t in (0, 10, 20, 3000)])
    assert regular["gap_variation"] == pytest.approx(0)
    assert uneven["gap_variation"] > 1
