"""Small builders for test events."""
from typing import Any


def make_event(t: int = 0, ip: str = "198.18.0.1", **changes: Any) -> dict[str, Any]:
    """Return a plain successful request, with any fields changed.

    Args:
        t: Offset in milliseconds.
        ip: Client address.
        **changes: Fields to add or replace.

    Returns:
        One event.

    >>> make_event(5, status=404)["status"]
    404
    >>> make_event(5)["offset_ms"]
    5
    """
    return {"offset_ms": t, "client_ip": ip, "method": "GET", "path": "/", "status": 200, "user_agent": "Browser", **changes}


def make_label(run: str = "normal-1", cls: str = "normal", variant: str | None = None) -> dict[str, Any]:
    """Return a label for a scenario run.

    Args:
        run: Scenario run ID, such as `xss-1`.
        cls: Event class.
        variant: `loud`, `quiet` or None.

    Returns:
        One label.

    >>> make_label("xss-1", "malicious")["scenario"]
    'xss'
    """
    return {"scenario_run_id": run, "scenario": run.rsplit("-", 1)[0], "class": cls, "variant": variant, "cover": False}
