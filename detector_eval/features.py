"""Turn one client's recent events into numbers a detector can use."""
import math
from bisect import bisect_left
from collections import Counter
from collections.abc import Sequence
from statistics import pstdev
from typing import Any
from urllib.parse import unquote_plus

Event = dict[str, Any]

FEATURES: tuple[str, ...] = (
    "requests", "burst_10s", "errors", "error_ratio", "failed_logins", "denied_or_missing", "server_errors",
    "distinct_paths", "top_path_repeats", "posts", "accounts", "user_agents", "gap_variation",
    "value_length", "value_entropy", "value_specials", "value_encoded",
)


def value_stats(text: str) -> tuple[float, float, float, float]:
    """Describe one parameter value.

    Args:
        text: The value as sent, possibly percent-encoded.

    Returns:
        Decoded length, entropy in bits, count of special characters, and count of percent signs as sent.
    """
    decoded = unquote_plus(text)
    if not decoded:
        return 0.0, 0.0, 0.0, 0.0
    size = len(decoded)
    entropy = -sum(n / size * math.log2(n / size) for n in Counter(decoded).values())
    specials = sum(not (c.isalnum() or c.isspace()) for c in decoded)
    return float(size), entropy, float(specials), float(text.count("%"))


def payload_stats(event: Event) -> tuple[float, float, float, float]:
    """Return the largest of each value statistic across an event's query and body.

    Args:
        event: One traffic event.

    Returns:
        The four `value_stats` figures, each the maximum over all parameter values, or zeros without a payload.
    """
    values = [value if equals else name
              for part in (event.get("query", ""), event.get("body_excerpt", "")) if part
              for name, equals, value in (pair.partition("=") for pair in part.split("&"))]
    stats = [value_stats(v) for v in values] or [(0.0, 0.0, 0.0, 0.0)]
    return (max(s[0] for s in stats), max(s[1] for s in stats), max(s[2] for s in stats), max(s[3] for s in stats))


def window_features(events: Sequence[Event], payloads: Sequence[tuple[float, float, float, float]]) -> list[float]:
    """Summarise one client's window as the numbers named in `FEATURES`.

    Args:
        events: The client's events in time order. Must not be empty.
        payloads: The `payload_stats` of each event, in the same order.

    Returns:
        One number per feature. Counts are log-scaled so that large values do not dominate.
    """
    times = [e["offset_ms"] for e in events]
    statuses = [e["status"] for e in events]
    paths = Counter(e["path"] for e in events)
    burst = max(bisect_left(times, t + 10_000) - i for i, t in enumerate(times))
    errors = sum(s >= 400 for s in statuses)
    gaps = [b - a for a, b in zip(times, times[1:])]
    mean_gap = sum(gaps) / len(gaps) if gaps else 0.0
    # With fewer than three gaps, regularity means nothing, so use 1: ordinary irregular traffic
    variation = pstdev(gaps) / mean_gap if len(gaps) >= 3 and mean_gap else 1.0
    length, entropy, specials, encoded = (max(p[i] for p in payloads) for i in range(4))
    counts = (len(events), burst, errors)
    more_counts = (statuses.count(401), statuses.count(403) + statuses.count(404), sum(s >= 500 for s in statuses),
                   len(paths), max(paths.values()), sum(e["method"] == "POST" for e in events),
                   len({e["user_ref"] for e in events if "user_ref" in e}), len({e["user_agent"] for e in events}))
    # Adding 2 stops one failed request from looking like a 100% error rate
    return [*map(math.log1p, counts), errors / (len(events) + 2), *map(math.log1p, more_counts), variation,
            math.log1p(length), entropy, math.log1p(specials), math.log1p(encoded)]
