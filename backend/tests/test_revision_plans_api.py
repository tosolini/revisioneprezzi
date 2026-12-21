"""Test API per piani di revisione prezzi ricorrenti e cicli."""

from __future__ import annotations

import uuid
from datetime import date

from app.models.audit_log import AuditLog
from app.models.case_file import CaseFile
from app.models.contract_context import ContractContext
from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries
from app.models.revision_cycle import RevisionCycle
from app.models.revision_plan import RevisionPlan
from app.models.revision_result import RevisionResult


def _create_series(db, sid: str, freq: str = "monthly") -> tuple[IndexSeries, bool]:
    existing = db.query(IndexSeries).filter(IndexSeries.id == sid).first()
    if existing:
        return existing, False
    s = IndexSeries(
        id=sid,
        name=f"Serie Test {sid}",
        source="ISTAT",
        frequency=freq,
        base_year=2021,
        classification_ref="NIC",
    )
    db.add(s)
    db.commit()
    return s, True


def _add_obs(db, sid: str, period: date, val: float) -> IndexObservation:
    obs = IndexObservation(
        series_id=sid,
        ref_period=period,
        value=val,
        is_definitive=True,
    )
    db.add(obs)
    db.commit()
    return obs


def _cleanup_case(
    db, case_id: uuid.UUID, series_id: str | None = None, created_series: bool = False
):
    db.rollback()
    db.query(AuditLog).filter(AuditLog.case_id == case_id).delete(synchronize_session=False)
    db.query(RevisionCycle).filter(RevisionCycle.case_id == case_id).update(
        {"result_id": None}, synchronize_session=False
    )
    db.query(RevisionResult).filter(RevisionResult.case_id == case_id).delete(
        synchronize_session=False
    )
    db.query(RevisionCycle).filter(RevisionCycle.case_id == case_id).delete(
        synchronize_session=False
    )
    db.query(RevisionPlan).filter(RevisionPlan.case_id == case_id).delete(
        synchronize_session=False
    )
    db.query(ContractContext).filter(ContractContext.case_id == case_id).delete(
        synchronize_session=False
    )
    db.query(CaseFile).filter(CaseFile.id == case_id).delete(synchronize_session=False)
    if series_id:
        db.query(IndexObservation).filter(IndexObservation.series_id == series_id).delete(
            synchronize_session=False
        )
        if created_series:
            db.query(IndexSeries).filter(IndexSeries.id == series_id).delete(
                synchronize_session=False
            )
    db.commit()


def test_revision_plan_invalid_and_missing_case(client):
    assert client.get("/api/v1/cases/not-a-uuid/revision-plan").status_code == 400
    missing = str(uuid.uuid4())
    assert client.get(f"/api/v1/cases/{missing}/revision-plan").status_code == 404
    assert client.get(f"/api/v1/cases/{missing}/revision-plan/readiness").status_code == 404
    assert client.post(f"/api/v1/cases/{missing}/revision-plan/activate").status_code == 404
    assert client.post(f"/api/v1/cases/{missing}/revision-plan/pause").status_code == 404
    assert client.post(f"/api/v1/cases/{missing}/revision-plan/close").status_code == 404
    assert client.get(f"/api/v1/cases/{missing}/cycles").status_code == 404


def test_revision_plan_not_found_on_existing_case(client, db):
    case = CaseFile(title=f"[TEST] Piano ricorrente - pratica senza piano ({uuid.uuid4().hex[:6]})")
    db.add(case)
    db.commit()
    cid = str(case.id)
    try:
        r = client.get(f"/api/v1/cases/{cid}/revision-plan")
        assert r.status_code == 200
        assert r.json() == {"plan": None}

        assert client.get(f"/api/v1/cases/{cid}/cycles").json() == {"cycles": []}
        assert client.get(f"/api/v1/cases/{cid}/revision-plan/readiness").status_code == 404
        assert client.post(f"/api/v1/cases/{cid}/revision-plan/activate").status_code == 404
        assert client.post(f"/api/v1/cases/{cid}/revision-plan/pause").status_code == 404
        assert client.post(f"/api/v1/cases/{cid}/revision-plan/close").status_code == 404
    finally:
        _cleanup_case(db, case.id)


def test_revision_plan_upsert_validation(client, db):
    case = CaseFile(
        title=f"[TEST] Piano ricorrente - validazione frequenza e serie ({uuid.uuid4().hex[:6]})"
    )
    db.add(case)
    db.commit()
    cid = str(case.id)
    try:
        r_bad_freq = client.put(
            f"/api/v1/cases/{cid}/revision-plan",
            json={
                "frequency": "weekly",
                "anchor_period": "2026-01-01",
                "series": [{"series_id": "S1", "weight": 1.0}],
            },
        )
        assert r_bad_freq.status_code == 400

        r_no_series = client.put(
            f"/api/v1/cases/{cid}/revision-plan",
            json={
                "frequency": "quarterly",
                "anchor_period": "2026-01-01",
                "series": [],
            },
        )
        assert r_no_series.status_code == 400
    finally:
        _cleanup_case(db, case.id)


def test_revision_plan_full_lifecycle_and_cycles(client, db):
    sid = f"TST_RP_{uuid.uuid4().hex[:6].upper()}"
    _, created_series = _create_series(db, sid)
    _add_obs(db, sid, date(2026, 1, 1), 100.0)
    _add_obs(db, sid, date(2026, 2, 1), 103.0)
    _add_obs(db, sid, date(2026, 3, 1), 106.0)
    _add_obs(db, sid, date(2026, 4, 1), 110.0)

    case = CaseFile(
        title=(
            "[TEST] Piano ricorrente - ciclo completo attivo/approvato/chiuso "
            f"({uuid.uuid4().hex[:6]})"
        )
    )
    db.add(case)
    db.flush()
    ctx = ContractContext(
        case_id=case.id,
        contract_type="services",
        amount_subject_to_revision=10000.0,
        contract_end_date=date(2026, 10, 1),
    )
    db.add(ctx)
    db.commit()
    cid = str(case.id)
    try:
        # Upsert plan
        r_put = client.put(
            f"/api/v1/cases/{cid}/revision-plan",
            json={
                "frequency": "quarterly",
                "anchor_period": "2026-01-01",
                "first_comparison_period": "2026-04-01",
                "amount_policy": "period",
                "series": [{"series_id": sid, "weight": 100.0}],
            },
        )
        assert r_put.status_code == 200, r_put.text
        plan_body = r_put.json()["plan"]
        assert plan_body["frequency"] == "quarterly"
        assert plan_body["series"][0]["series_id"] == sid

        # Get plan (creates cycles if missing)
        r_get = client.get(f"/api/v1/cases/{cid}/revision-plan")
        assert r_get.status_code == 200
        assert r_get.json()["plan"]["id"] == plan_body["id"]

        # Readiness
        r_rd = client.get(f"/api/v1/cases/{cid}/revision-plan/readiness")
        assert r_rd.status_code == 200
        assert "ready" in r_rd.json()
        assert "series" in r_rd.json()

        # Activate
        r_act = client.post(f"/api/v1/cases/{cid}/revision-plan/activate")
        assert r_act.status_code == 200, r_act.text
        assert r_act.json()["plan"]["status"] == "active"

        # List cycles
        r_cyc = client.get(f"/api/v1/cases/{cid}/cycles")
        assert r_cyc.status_code == 200
        cycles = r_cyc.json()["cycles"]
        assert len(cycles) >= 1
        cycle_id = cycles[0]["id"]

        # Invalid cycle_id / not found
        assert client.post(
            f"/api/v1/cases/{cid}/cycles/bad-uuid/calculate", json={"amount": 10000}
        ).status_code == 400
        assert client.post(
            f"/api/v1/cases/{cid}/cycles/{uuid.uuid4()}/calculate", json={"amount": 10000}
        ).status_code == 404
        assert client.post(
            f"/api/v1/cases/{cid}/cycles/bad-uuid/approve", json={"approved_by": "rup"}
        ).status_code == 400
        assert client.post(
            f"/api/v1/cases/{cid}/cycles/{uuid.uuid4()}/approve", json={"approved_by": "rup"}
        ).status_code == 404
        assert client.post(
            f"/api/v1/cases/{cid}/cycles/bad-uuid/reopen", json={"motivation": "test"}
        ).status_code == 400
        assert client.post(
            f"/api/v1/cases/{cid}/cycles/{uuid.uuid4()}/reopen", json={"motivation": "test"}
        ).status_code == 404
        assert client.post(
            f"/api/v1/cases/{cid}/cycles/bad-uuid/void", json={"reason": "test"}
        ).status_code == 400
        assert client.post(
            f"/api/v1/cases/{cid}/cycles/{uuid.uuid4()}/void", json={"reason": "test"}
        ).status_code == 404

        # Calculate cycle
        r_calc = client.post(
            f"/api/v1/cases/{cid}/cycles/{cycle_id}/calculate",
            json={"amount": 10000.0},
        )
        assert r_calc.status_code == 200, r_calc.text
        assert r_calc.json().get("status") == "calculated", r_calc.json()

        # Approve cycle
        r_app = client.post(
            f"/api/v1/cases/{cid}/cycles/{cycle_id}/approve",
            json={"approved_by": "RUP Test"},
        )
        assert r_app.status_code == 200, r_app.text
        assert r_app.json()["cycle"]["status"] == "approved"
        assert r_app.json()["cycle"]["approved_by"] == "RUP Test"

        # List cycles includes calculated result metadata
        r_cyc2 = client.get(f"/api/v1/cases/{cid}/cycles")
        assert r_cyc2.status_code == 200
        c0 = r_cyc2.json()["cycles"][0]
        assert c0["result_id"] is not None

        # Reopen cycle
        r_re = client.post(
            f"/api/v1/cases/{cid}/cycles/{cycle_id}/reopen",
            json={"motivation": "rettifica dato"},
        )
        assert r_re.status_code == 200, r_re.text

        # Recalculate all (uses ContractContext.amount_subject_to_revision when amount=None)
        r_recalc = client.post(
            f"/api/v1/cases/{cid}/cycles/recalculate-all",
            json={},
        )
        assert r_recalc.status_code == 200, r_recalc.text

        # Void cycle
        r_void = client.post(
            f"/api/v1/cases/{cid}/cycles/{cycle_id}/void",
            json={"reason": "annullato per test"},
        )
        assert r_void.status_code == 200, r_void.text
        assert r_void.json()["cycle"]["status"] == "void"
        assert r_void.json()["cycle"]["void_reason"] == "annullato per test"

        # Pause & Close
        r_pause = client.post(f"/api/v1/cases/{cid}/revision-plan/pause")
        assert r_pause.status_code == 200
        assert r_pause.json()["plan"]["status"] == "paused"

        r_close = client.post(f"/api/v1/cases/{cid}/revision-plan/close")
        assert r_close.status_code == 200
        assert r_close.json()["plan"]["status"] == "closed"
    finally:
        _cleanup_case(db, case.id, sid, created_series)


def test_indices_missing_queries_and_suggested_query(client, db):
    sid = f"TST_MQ_{uuid.uuid4().hex[:6].upper()}"
    _, created_series = _create_series(db, sid)
    try:
        r_mq = client.get("/api/v1/indices/missing-queries?classification_ref=NIC")
        assert r_mq.status_code == 200
        body = r_mq.json()
        assert "series" in body and "count" in body
        assert any(s["series_id"] == sid for s in body["series"])

        r_sug = client.get(f"/api/v1/indices/{sid}/suggested-query")
        assert r_sug.status_code == 200
        assert r_sug.json()["series_id"] == sid
        assert "mappable" in r_sug.json()

        r_404 = client.get(f"/api/v1/indices/NON_EXISTENT_{uuid.uuid4().hex[:6]}/suggested-query")
        assert r_404.status_code == 404
    finally:
        if created_series:
            db.query(IndexSeries).filter(IndexSeries.id == sid).delete(synchronize_session=False)
            db.commit()
