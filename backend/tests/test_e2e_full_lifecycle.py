"""Test E2E completi del ciclo 5 step: apertura → dati → indici → calcolo → report V2.

Ogni test:
- usa un titolo esplicito e univoco che identifica scenario e funzione;
- esegue realmente tutti i 5 step del wizard_v2 con calcolo reale;
- verifica il report finale `/api/v1/report/v2/cases/{case_id}` in tutte le sezioni;
- rimuove integralmente i dati creati dal DB nel `finally`.
"""

from __future__ import annotations

import uuid
from datetime import date

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog
from app.models.case_file import CaseFile
from app.models.contract_context import ContractContext
from app.models.cpv_assignment import CpvAssignment
from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries
from app.models.revision_cycle import RevisionCycle
from app.models.revision_plan import RevisionPlan
from app.models.revision_result import RevisionResult
from app.models.tol import TolAssignment
from app.models.wizard_answer import WizardAnswer


def _seed_series_with_obs(
    db: Session,
    sid: str,
    name: str,
    observations: list[tuple[date, float]],
    classification_ref: str = "NIC",
) -> None:
    db.add(
        IndexSeries(
            id=sid,
            name=name,
            source="ISTAT",
            frequency="monthly",
            base_year=2021,
            classification_ref=classification_ref,
        )
    )
    for period, value in observations:
        db.add(
            IndexObservation(
                series_id=sid,
                ref_period=period,
                value=value,
                is_definitive=True,
            )
        )
    db.commit()


def _cleanup_e2e_case(db: Session, case_id: uuid.UUID | None, series_ids: list[str]) -> None:
    db.rollback()
    if case_id is not None:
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
        db.query(CpvAssignment).filter(CpvAssignment.case_id == case_id).delete(
            synchronize_session=False
        )
        db.query(TolAssignment).filter(TolAssignment.case_id == case_id).delete(
            synchronize_session=False
        )
        db.query(WizardAnswer).filter(WizardAnswer.case_id == case_id).delete(
            synchronize_session=False
        )
        db.query(ContractContext).filter(ContractContext.case_id == case_id).delete(
            synchronize_session=False
        )
        db.query(CaseFile).filter(CaseFile.id == case_id).delete(synchronize_session=False)
    for sid in series_ids:
        db.query(IndexObservation).filter(IndexObservation.series_id == sid).delete(
            synchronize_session=False
        )
        db.query(IndexSeries).filter(IndexSeries.id == sid).delete(synchronize_session=False)
    db.commit()


def test_e2e_5steps_services_single_index_above_threshold(client: TestClient, db: Session):
    """Servizi (singolo indice NIC): 5 step completi, variazione +10% (>5%), report V2 coerente."""
    tag = uuid.uuid4().hex[:6].upper()
    sid = f"E2E_SRV_{tag}"
    case_id: uuid.UUID | None = None
    _seed_series_with_obs(
        db,
        sid,
        name=f"Indice E2E Servizi {tag}",
        observations=[(date(2025, 1, 1), 100.0), (date(2026, 1, 1), 110.0)],
    )
    try:
        # STEP 1: Apertura pratica e metadati amministrativi
        create = client.post(
            "/api/v1/cases",
            json={
                "title": f"[E2E] Servizi 5-step - singolo indice oltre soglia ({tag})",
                "created_by": "RUP E2E",
                "cig": "A123456789",
                "cup": "B12C25000010001",
                "stazione_appaltante": "Comune E2E",
                "notes": "Test E2E ciclo completo 5 step servizi",
            },
        )
        assert create.status_code == 201, create.text
        cid = create.json()["id"]
        case_id = uuid.UUID(cid)

        meta = client.put(
            f"/api/v1/cases/{cid}/practice-meta",
            json={"lotto": "Lotto Unico", "operatore_economico": "Servizi Italia S.r.l."},
        )
        assert meta.status_code == 200, meta.text

        # STEP 1 salva tipologia contratto
        r1 = client.put(
            f"/api/v1/cases/{cid}/wizard-v2",
            json={
                "current_step": 1,
                "contract_type": "services",
                "is_duration_contract": True,
                "instant_execution": False,
            },
        )
        assert r1.status_code == 200, r1.text

        # STEP 2: Classificazione CPV
        r2 = client.put(
            f"/api/v1/cases/{cid}/wizard-v2",
            json={
                "current_step": 2,
                "contract_type": "services",
                "is_duration_contract": True,
                "instant_execution": False,
                "cpv_code": "90910000-9",
                "cpv_description": "Servizi di pulizia",
                "cpv_selections": [
                    {"cpv_code": "90910000-9", "description": "Servizi di pulizia", "weight": 100.0}
                ],
            },
        )
        assert r2.status_code == 200, r2.text

        # STEP 3: Importi e date contrattuali
        state_step3 = {
            "current_step": 3,
            "contract_type": "services",
            "is_duration_contract": True,
            "instant_execution": False,
            "cpv_code": "90910000-9",
            "cpv_description": "Servizi di pulizia",
            "cpv_selections": [
                {"cpv_code": "90910000-9", "description": "Servizi di pulizia", "weight": 100.0}
            ],
            "amount": 100000.0,
            "stipulation_date": "2024-12-15",
            "award_date": "2024-12-20",
            "execution_start_date": "2025-01-01",
            "contract_end_date": "2026-12-31",
            "duration_months": 24,
            "base_period": "2025-01-01",
            "comparison_period": "2026-01-01",
        }
        r3 = client.put(f"/api/v1/cases/{cid}/wizard-v2", json=state_step3)
        assert r3.status_code == 200, r3.text

        # STEP 4: Copertura periodi + selezione indice + calcolo reale
        cov = client.post(
            "/api/v1/calculation/v2/coverage",
            json={
                "components": {sid: 100.0},
                "base_period": "2025-01-01",
                "comparison_period": "2026-01-01",
            },
        )
        assert cov.status_code == 200, cov.text
        assert cov.json()["series"][0]["observation_count"] == 2

        indices_cfg = {"type": "single", "single_series_id": sid}
        calc = client.post(
            "/api/v1/calculation/v2/calculate",
            json={
                "contract_type": "services",
                "amount": 100000.0,
                "base_period": "2025-01-01",
                "comparison_period": "2026-01-01",
                "indices_config": indices_cfg,
            },
        )
        assert calc.status_code == 200, calc.text
        calc_body = calc.json()
        # Servizi: variazione +10%, soglia 5%, eccedenza 5%, riconoscimento 80% => 4.000 EUR
        assert calc_body["variation_percent"] == 10.0
        assert calc_body["threshold_percent"] == 5.0
        assert calc_body["recognition_percent"] == 80.0
        assert calc_body["revision_amount"] == 4000.0

        r4 = client.put(
            f"/api/v1/cases/{cid}/wizard-v2",
            json={
                **state_step3,
                "current_step": 4,
                "indices_config": indices_cfg,
            },
        )
        assert r4.status_code == 200, r4.text

        # STEP 5: Salvataggio risultato reale in RevisionResult + wizard step 5
        save_calc = client.post(
            f"/api/v1/report/v2/cases/{cid}/calculation",
            json={
                "base_value": calc_body.get("base_value"),
                "comparison_value": calc_body.get("comparison_value"),
                "variation_percent": calc_body["variation_percent"],
                "threshold_percent": calc_body["threshold_percent"],
                "excess_percent": calc_body.get("excess_percent"),
                "recognition_percent": calc_body["recognition_percent"],
                "revision_amount": calc_body["revision_amount"],
                "steps": calc_body.get("steps", []),
            },
        )
        assert save_calc.status_code == 200, save_calc.text

        r5 = client.put(
            f"/api/v1/cases/{cid}/wizard-v2",
            json={
                **state_step3,
                "current_step": 5,
                "indices_config": indices_cfg,
                "result": calc_body,
            },
        )
        assert r5.status_code == 200, r5.text

        saved = client.get(f"/api/v1/cases/{cid}/wizard-v2")
        assert saved.status_code == 200
        assert saved.json()["state"]["current_step"] == 5
        assert saved.json()["state"]["result"]["revision_amount"] == 4000.0

        # REPORT FINALE V2: verifica completa delle sezioni chiave
        rep = client.get(f"/api/v1/report/v2/cases/{cid}")
        assert rep.status_code == 200, rep.text
        by_title = {s["title"]: s["data"] for s in rep.json()["sections"]}

        assert by_title["Dati Contratto"]["lotto"] == "Lotto Unico"
        assert by_title["Dati Contratto"]["operatore_economico"] == "Servizi Italia S.r.l."
        assert by_title["Dati Contratto"]["is_duration_contract"] is True
        assert by_title["Importi e Date"]["contract_end_date"] == "2026-12-31"
        assert by_title["Importi e Date"]["duration_months"] == 24
        assert by_title["Parametri Normativi"]["threshold_percent"] == 5.0
        assert by_title["Parametri Normativi"]["recognition_rate_percent"] == 80.0

        calc_sec = by_title["Risultato Calcolo"]
        assert calc_sec["variation_percent"] == 10.0
        assert calc_sec["threshold_exceeded"] is True
        assert calc_sec["revision_amount"] == 4000.0
        assert calc_sec["revision_type"] == "aumento"
        assert len(calc_sec["formula_steps"]) >= 3
    finally:
        _cleanup_e2e_case(db, case_id, [sid])


def test_e2e_5steps_supplies_composite_below_threshold(client: TestClient, db: Session):
    """Forniture (composito 60/40): 5 step completi, variazione sotto soglia, revisione 0 EUR."""
    tag = uuid.uuid4().hex[:6].upper()
    s1 = f"E2E_SUP1_{tag}"
    s2 = f"E2E_SUP2_{tag}"
    case_id: uuid.UUID | None = None
    _seed_series_with_obs(
        db,
        s1,
        f"Indice E2E Forniture A {tag}",
        [(date(2025, 1, 1), 100.0), (date(2026, 1, 1), 102.0)],
    )
    _seed_series_with_obs(
        db,
        s2,
        f"Indice E2E Forniture B {tag}",
        [(date(2025, 1, 1), 100.0), (date(2026, 1, 1), 105.0)],
    )
    try:
        create = client.post(
            "/api/v1/cases",
            json={
                "title": f"[E2E] Forniture 5-step - indice composito sotto soglia ({tag})",
                "created_by": "RUP E2E",
                "stazione_appaltante": "Azienda Sanitaria E2E",
            },
        )
        assert create.status_code == 201, create.text
        cid = create.json()["id"]
        case_id = uuid.UUID(cid)

        indices_cfg = {
            "type": "composite",
            "method": "weighted_values",
            "components": {s1: 60.0, s2: 40.0},
        }
        calc = client.post(
            "/api/v1/calculation/v2/calculate",
            json={
                "contract_type": "supplies",
                "amount": 50000.0,
                "base_period": "2025-01-01",
                "comparison_period": "2026-01-01",
                "indices_config": indices_cfg,
            },
        )
        assert calc.status_code == 200, calc.text
        calc_body = calc.json()
        # Media ponderata: 0.6*102 + 0.4*105 = 103.2 => +3.2% < 5% => 0 EUR
        assert calc_body["variation_percent"] == 3.2
        assert calc_body["threshold_exceeded"] is False
        assert calc_body["revision_amount"] == 0.0

        # STEP 5: Salvataggio risultato reale in RevisionResult + chiusura wizard
        save_calc = client.post(
            f"/api/v1/report/v2/cases/{cid}/calculation",
            json={
                "base_value": calc_body.get("base_value"),
                "comparison_value": calc_body.get("comparison_value"),
                "variation_percent": calc_body["variation_percent"],
                "threshold_percent": calc_body["threshold_percent"],
                "excess_percent": calc_body.get("excess_percent"),
                "recognition_percent": calc_body["recognition_percent"],
                "revision_amount": calc_body["revision_amount"],
                "steps": calc_body.get("steps", []),
            },
        )
        assert save_calc.status_code == 200, save_calc.text

        # Salvataggio completo step 5
        r5 = client.put(
            f"/api/v1/cases/{cid}/wizard-v2",
            json={
                "current_step": 5,
                "contract_type": "supplies",
                "amount": 50000.0,
                "base_period": "2025-01-01",
                "comparison_period": "2026-01-01",
                "indices_config": indices_cfg,
                "result": calc_body,
            },
        )
        assert r5.status_code == 200, r5.text

        rep = client.get(f"/api/v1/report/v2/cases/{cid}")
        assert rep.status_code == 200, rep.text
        by_title = {s["title"]: s["data"] for s in rep.json()["sections"]}
        assert by_title["Parametri Normativi"]["threshold_percent"] == 5.0
        calc_sec = by_title["Risultato Calcolo"]
        assert calc_sec["variation_percent"] == 3.2
        assert calc_sec["threshold_exceeded"] is False
        assert calc_sec["revision_amount"] == 0.0
    finally:
        _cleanup_e2e_case(db, case_id, [s1, s2])


def test_e2e_5steps_works_pre_tol_2024_report(client: TestClient, db: Session):
    """Lavori pre-TOL (2024): 5 step completi, regime originario 5% / 80%, report V2."""
    tag = uuid.uuid4().hex[:6].upper()
    sid = f"E2E_WRK_{tag}"
    case_id: uuid.UUID | None = None
    _seed_series_with_obs(
        db,
        sid,
        name=f"Indice E2E Lavori {tag}",
        observations=[(date(2024, 5, 1), 100.0), (date(2026, 1, 1), 110.0)],
        classification_ref="cost_index",
    )
    try:
        create = client.post(
            "/api/v1/cases",
            json={
                "title": f"[E2E] Lavori pre-TOL 5-step - regime 2024 (5% / 80%) ({tag})",
                "created_by": "RUP E2E",
                "stazione_appaltante": "Provincia E2E",
            },
        )
        assert create.status_code == 201, create.text
        cid = create.json()["id"]
        case_id = uuid.UUID(cid)

        indices_cfg = {"type": "single", "single_series_id": sid}
        calc = client.post(
            "/api/v1/calculation/v2/calculate",
            json={
                "contract_type": "works",
                "amount": 200000.0,
                "base_period": "2024-05-01",
                "comparison_period": "2026-01-01",
                "indices_config": indices_cfg,
                "works_pre_tol": True,
                "reference_date": "2024-05-01",
            },
        )
        assert calc.status_code == 200, calc.text
        calc_body = calc.json()
        # (10% - 5%) * 80% * 200.000 = 8.000 EUR
        assert calc_body["threshold_percent"] == 5.0
        assert calc_body["recognition_percent"] == 80.0
        assert calc_body["revision_amount"] == 8000.0

        save_calc = client.post(
            f"/api/v1/report/v2/cases/{cid}/calculation",
            json={
                "base_value": calc_body.get("base_value"),
                "comparison_value": calc_body.get("comparison_value"),
                "variation_percent": calc_body["variation_percent"],
                "threshold_percent": calc_body["threshold_percent"],
                "excess_percent": calc_body.get("excess_percent"),
                "recognition_percent": calc_body["recognition_percent"],
                "revision_amount": calc_body["revision_amount"],
                "steps": calc_body.get("steps", []),
            },
        )
        assert save_calc.status_code == 200, save_calc.text

        r5 = client.put(
            f"/api/v1/cases/{cid}/wizard-v2",
            json={
                "current_step": 5,
                "contract_type": "works",
                "works_pre_tol": True,
                "award_date": "2024-05-01",
                "amount": 200000.0,
                "base_period": "2024-05-01",
                "comparison_period": "2026-01-01",
                "indices_config": indices_cfg,
                "result": calc_body,
            },
        )
        assert r5.status_code == 200, r5.text

        rep = client.get(f"/api/v1/report/v2/cases/{cid}")
        assert rep.status_code == 200, rep.text
        by_title = {s["title"]: s["data"] for s in rep.json()["sections"]}
        assert by_title["Parametri Normativi"]["regime"] == "works_pre_tol_originario"
        assert by_title["Parametri Normativi"]["threshold_percent"] == 5.0
        assert by_title["Parametri Normativi"]["recognition_rate_percent"] == 80.0
        assert by_title["Risultato Calcolo"]["revision_amount"] == 8000.0
    finally:
        _cleanup_e2e_case(db, case_id, [sid])
