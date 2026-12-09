"""Scheduler sidecar per revisione prezzi ricorrente.

Avvio: ``python -m app.scheduler``

Loop orario (al minuto :00 in Europe/Rome), con catch-up mirato allo slot corrente
all'avvio. Ogni pratica attiva ha uno slot settimanale (weekday, hour) gestito
dal backend, così da diluire le query ISTAT nell'arco della settimana.
"""

from __future__ import annotations

import os
import time
from datetime import datetime, timedelta

import httpx
from zoneinfo import ZoneInfo

TZ = ZoneInfo(os.getenv("SCHEDULER_TZ", "Europe/Rome"))
BACKEND_URL = os.getenv("SCHEDULER_BACKEND_URL", "http://backend:8000")
TOKEN = os.getenv("SCHEDULER_TOKEN", "")


def _next_hour(now: datetime) -> datetime:
    """Restituisce lo scatto dell'ora intera successiva nel fuso configurato."""
    return now.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)


def run_once(target: datetime | None = None) -> None:
    if target is None:
        now = datetime.now(TZ)
    else:
        # Normalize the instant in TZ to handle DST transitions
        # (non-existent/ambiguous local times).
        now = datetime.fromtimestamp(target.timestamp(), TZ)
    url = f"{BACKEND_URL.rstrip('/')}/api/v1/scheduler/run-due"
    headers = {"X-Scheduler-Token": TOKEN}
    params = {
        "weekday": now.weekday(),
        "hour": now.hour,
        "trigger": "cron",
    }
    try:
        with httpx.Client(timeout=600) as client:
            r = client.post(url, headers=headers, params=params)
            print(
                f"[scheduler] run-due (weekday={now.weekday()}, hour={now.hour}) "
                f"-> {r.status_code} {r.text[:500]}"
            )
    except Exception as e:  # noqa: BLE001
        print(f"[scheduler] error: {e}")


def main() -> None:
    print(f"[scheduler] started (weekly-slot hourly mode), tz={TZ}, backend={BACKEND_URL}")
    # catch-up mirato al solo slot corrente all'avvio
    run_once(datetime.now(TZ))
    while True:
        now = datetime.now(TZ)
        nxt = _next_hour(now)
        sleep_seconds = (nxt - now).total_seconds()
        print(f"[scheduler] next tick at {nxt.isoformat()} (in {int(sleep_seconds)}s)")
        time.sleep(max(1, sleep_seconds))
        run_once(nxt)


if __name__ == "__main__":
    main()
