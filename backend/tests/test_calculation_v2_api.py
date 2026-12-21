"""Test API per endpoint secondari di calculation_v2."""

from __future__ import annotations

import uuid
from datetime import date

from app.models.index_import_query import IndexImportQuery, IndexImportQuerySeries
from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries


def _seed_series(db, sid: str) -> bool:
    existing = db.query(IndexSeries).filter(IndexSeries.id == sid).first()
    if existing:
        return False
    db.add(
        IndexSeries(
            id=sid,
            name=f"Serie CalcV2 {sid}",
            source="ISTAT",
            frequency="monthly",
            base_year=2021,
            classification_ref="NIC",
        )
    )
    db.add(
        IndexObservation(
            series_id=sid, ref_period=date(2026, 1, 1), value=100.0, is_definitive=True
        )
    )
    db.add(
        IndexObservation(
            series_id=sid, ref_period=date(2026, 4, 1), value=108.0, is_definitive=True
        )
    )
    db.commit()
    return True


def _cleanup_series(db, sid: str, created: bool, query_id: uuid.UUID | None = None):
    db.rollback()
    if query_id is not None:
        db.query(IndexImportQuerySeries).filter(
            IndexImportQuerySeries.query_id == query_id
        ).delete(synchronize_session=False)
        db.query(IndexImportQuery).filter(IndexImportQuery.id == query_id).delete(
            synchronize_session=False
        )
    db.query(IndexObservation).filter(IndexObservation.series_id == sid).delete(
        synchronize_session=False
    )
    if created:
        db.query(IndexSeries).filter(IndexSeries.id == sid).delete(synchronize_session=False)
    db.commit()


def test_parameters_endpoint_valid_and_invalid(client):
    r = client.get("/api/v1/calculation/v2/parameters/services")
    assert r.status_code == 200
    body = r.json()
    assert "threshold_percent" in body
    assert "recognition_rate_percent" in body

    r_works = client.get("/api/v1/calculation/v2/parameters/works?works_pre_tol=true")
    assert r_works.status_code == 200

    r_bad = client.get("/api/v1/calculation/v2/parameters/unknown_type")
    assert r_bad.status_code == 400


def test_period_coverage_enriches_metadata_and_saved_query(client, db):
    sid = f"TST_CV2_{uuid.uuid4().hex[:6].upper()}"
    created = _seed_series(db, sid)
    q = IndexImportQuery(
        url="https://esploradati.istat.it/SDMXWS/rest/data/167_744_DF_DCSP_NIC1B2021_1/M",
        dataflow_id="167_744_DF_DCSP_NIC1B2021_1",
        key_part="M",
    )
    db.add(q)
    db.flush()
    db.add(IndexImportQuerySeries(query_id=q.id, series_id=sid))
    db.commit()
    try:
        r = client.post(
            "/api/v1/calculation/v2/coverage",
            json={
                "components": {sid: 1.0},
                "base_period": "2026-01-01",
                "comparison_period": "2026-04-01",
            },
        )
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["base_period"] == "2026-01-01"
        assert data["comparison_period"] == "2026-04-01"
        assert len(data["series"]) == 1
        entry = data["series"][0]
        assert entry["series_id"] == sid
        assert entry["series_name"] == f"Serie CalcV2 {sid}"
        assert entry["observation_count"] == 2
        assert entry["saved_query"] is not None
        assert entry["saved_query"]["id"] == str(q.id)
    finally:
        _cleanup_series(db, sid, created, query_id=q.id)


def test_preview_and_composite_calculate(client, db):
    sid = f"TST_PRV_{uuid.uuid4().hex[:6].upper()}"
    created = _seed_series(db, sid)
    try:
        r_prev = client.post(
            "/api/v1/calculation/v2/preview",
            json={
                "contract_type": "services",
                "amount": 10000.0,
                "base_period": "2026-01-01",
                "comparison_period": "2026-04-01",
                "indices_config": {
                    "type": "composite",
                    "method": "weighted_values",
                    "components": {sid: 100.0},
                },
            },
        )
        assert r_prev.status_code == 200, r_prev.text
        assert "revision_amount" in r_prev.json()

        # Missing series returns 400
        r_err = client.post(
            "/api/v1/calculation/v2/calculate",
            json={
                "contract_type": "services",
                "amount": 10000.0,
                "base_period": "2026-01-01",
                "comparison_period": "2026-04-01",
                "indices_config": {
                    "type": "single",
                    "single_series_id": "MISSING_SERIES_XYZ",
                },
            },
        )
        assert r_err.status_code == 400
    finally:
        _cleanup_series(db, sid, created)


def test_multi_component_missing_series_returns_400(client):
    r = client.post(
        "/api/v1/calculation/v2/calculate/multi-component",
        json={
            "contract_type": "services",
            "components": [
                {
                    "description": "Comp A",
                    "amount": 5000.0,
                    "indices_config": {"type": "single", "single_series_id": "MISSING_MC_A"},
                },
                {
                    "description": "Comp B",
                    "amount": 5000.0,
                    "indices_config": {"type": "single", "single_series_id": "MISSING_MC_B"},
                },
            ],
            "base_period": "2026-01-01",
            "comparison_period": "2026-04-01",
        },
    )
    assert r.status_code == 400
