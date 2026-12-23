"""Names of the features that src/features.ts calculates for one client's window."""
from typing import Any

Event = dict[str, Any]

FEATURES: tuple[str, ...] = (
    "requests", "burst_10s", "errors", "error_ratio", "failed_logins", "denied_or_missing", "server_errors",
    "distinct_paths", "top_path_repeats", "posts", "accounts", "user_agents", "gap_variation",
    "value_length", "value_entropy", "value_specials", "value_encoded",
)
