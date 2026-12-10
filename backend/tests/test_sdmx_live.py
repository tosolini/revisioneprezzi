"""Test live opt-in contro esploradati.istat.it per verificare le query SDMX generate.

Eseguito solo quando RUN_ISTAT_LIVE_TESTS=1:
    docker compose exec -e RUN_ISTAT_LIVE_TESTS=1 backend \\
        python -m pytest tests/test_sdmx_live.py -v -s -m istat_live
"""

from __future__ import annotations

import os
from collections import defaultdict
from dataclasses import dataclass

import httpx
import pytest

from app.api.v1.indices import _validate_sdmx_url
from app.models.index_series import IndexSeries
from app.services.sdmx_backfill import _explorer_for_series, build_sdmx_url
from app.services.sdmx_rate_limit import wait_for_slot
from app.services.sdmx_url_utils import resolve_sdmx_url_dates_both

EXPECTED_TYPES = ("IR", "PPS", "PPI", "PC", "TOL")
SAMPLES_PER_TYPE = 2

pytestmark = [
    pytest.mark.istat_live,
    pytest.mark.skipif(
        os.getenv("RUN_ISTAT_LIVE_TESTS") != "1",
        reason="Test live ISTAT disabilitato (imposta RUN_ISTAT_LIVE_TESTS=1 per eseguirlo)",
    ),
]


@dataclass
class LiveQueryResult:
    explorer_type: str
    series_id: str
    classification_ref: str | None
    url: str
    status_code: int | None
    data_rows: int
    ok: bool
    detail: str


def _pick_diverse_samples(items: list[IndexSeries], limit: int) -> list[IndexSeries]:
    """Seleziona fino a `limit` serie distribuite lungo la lista ordinata."""
    if len(items) <= limit:
        return items
    if limit == 2:
        return [items[0], items[len(items) // 2]]
    step = max(1, len(items) // limit)
    return [items[i * step] for i in range(limit)]


def _sample_series_by_type(db) -> tuple[list[tuple[str, IndexSeries]], list[str]]:
    """Campione dinamico dal DB: fino a 2 serie mappabili per ciascuna tipologia."""
    by_type: dict[str, list[IndexSeries]] = defaultdict(list)
    for series in db.query(IndexSeries).order_by(IndexSeries.id).all():
        explorer = _explorer_for_series(series)
        if explorer in EXPECTED_TYPES and build_sdmx_url(series):
            by_type[explorer].append(series)

    samples: list[tuple[str, IndexSeries]] = []
    missing_types: list[str] = []
    for explorer in EXPECTED_TYPES:
        candidates = by_type.get(explorer, [])
        if not candidates:
            missing_types.append(explorer)
            continue
        for s in _pick_diverse_samples(candidates, SAMPLES_PER_TYPE):
            samples.append((explorer, s))
    return samples, missing_types


def _check_single_series(
    http_client: httpx.Client, explorer: str, series: IndexSeries
) -> LiveQueryResult:
    """Valida localmente, attende il rate limit ISTAT e verifica la risposta HTTP + CSV."""
    raw_url = build_sdmx_url(series)
    if not raw_url:
        return LiveQueryResult(
            explorer_type=explorer,
            series_id=series.id,
            classification_ref=series.classification_ref,
            url="",
            status_code=None,
            data_rows=0,
            ok=False,
            detail="build_sdmx_url ha restituito None",
        )

    try:
        normalized_url, _, _ = _validate_sdmx_url(raw_url)
        resolved_url, _ = resolve_sdmx_url_dates_both(normalized_url, "last_month_end", "fixed")
    except Exception as exc:
        return LiveQueryResult(
            explorer_type=explorer,
            series_id=series.id,
            classification_ref=series.classification_ref,
            url=raw_url,
            status_code=None,
            data_rows=0,
            ok=False,
            detail=f"Validazione locale fallita: {exc}",
        )

    wait_for_slot(max_wait=45.0)
    try:
        resp = http_client.get(resolved_url, headers={"Accept": "text/csv, */*"})
    except Exception as exc:
        return LiveQueryResult(
            explorer_type=explorer,
            series_id=series.id,
            classification_ref=series.classification_ref,
            url=resolved_url,
            status_code=None,
            data_rows=0,
            ok=False,
            detail=f"Errore HTTP: {exc}",
        )

    lines = [ln for ln in (resp.text or "").splitlines() if ln.strip()]
    header = lines[0] if lines else ""
    data_rows = max(0, len(lines) - 1) if resp.status_code == 200 else 0
    has_sdmx_cols = "TIME_PERIOD" in header and "OBS_VALUE" in header

    if resp.status_code != 200:
        snippet = (resp.text or "").strip().replace("\n", " ")[:180]
        return LiveQueryResult(
            explorer_type=explorer,
            series_id=series.id,
            classification_ref=series.classification_ref,
            url=resolved_url,
            status_code=resp.status_code,
            data_rows=0,
            ok=False,
            detail=f"HTTP {resp.status_code}: {snippet}",
        )
    if not has_sdmx_cols or data_rows < 1:
        return LiveQueryResult(
            explorer_type=explorer,
            series_id=series.id,
            classification_ref=series.classification_ref,
            url=resolved_url,
            status_code=resp.status_code,
            data_rows=data_rows,
            ok=False,
            detail=f"CSV inatteso (header={header[:80]!r}, rows={data_rows})",
        )

    return LiveQueryResult(
        explorer_type=explorer,
        series_id=series.id,
        classification_ref=series.classification_ref,
        url=resolved_url,
        status_code=resp.status_code,
        data_rows=data_rows,
        ok=True,
        detail=f"OK ({data_rows} righe)",
    )


def _format_report(results: list[LiveQueryResult], missing_types: list[str]) -> str:
    lines = ["", "=== REPORT LIVE SDMX (esploradati.istat.it) ==="]
    for r in results:
        tag = "PASS" if r.ok else "FAIL"
        lines.append(
            f"[{tag}] {r.explorer_type:<3} | {r.series_id} ({r.classification_ref}) "
            f"| status={r.status_code} | {r.detail}"
        )
        if not r.ok and r.url:
            lines.append(f"       URL: {r.url}")
    if missing_types:
        lines.append(f"Tipologie assenti nel DB corrente: {', '.join(missing_types)}")
    passed = sum(1 for r in results if r.ok)
    lines.append(f"Totale: {passed}/{len(results)} query valide")
    return "\n".join(lines)


def test_generated_sdmx_queries_live_from_db(db):
    """Verifica su esploradati.istat.it fino a 2 query per ogni tipologia presente in DB."""
    samples, missing_types = _sample_series_by_type(db)
    assert samples, "Nessuna serie mappabile trovata nel DB corrente"

    timeout = httpx.Timeout(30.0, connect=15.0)
    results: list[LiveQueryResult] = []
    with httpx.Client(timeout=timeout, follow_redirects=True) as http_client:
        for explorer, series in samples:
            results.append(_check_single_series(http_client, explorer, series))

    report = _format_report(results, missing_types)
    print(report)

    failures = [r for r in results if not r.ok]
    assert not failures, f"{len(failures)} query fallite su esploradati.istat.it:\n{report}"
