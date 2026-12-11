"""Test per normalizzazione base 100 e media plurimensile SAL (Allegato II.2-bis)."""

import uuid
from datetime import date

from fastapi.testclient import TestClient

from app.main import app
from app.models.case_file import CaseFile
from app.models.contract_context import ContractContext
from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries
from app.models.revision_cycle import RevisionCycle
from app.models.revision_plan import RevisionPlan, RevisionPlanSeries
from app.services.revision_calculation_v2 import calculate_price_revision
from app.services.revision_plan_service import calculate_cycle, cycle_strict_check


def _seed_series(db, values_by_month: list[tuple[date, float]], freq: str = "monthly") -> str:
    sid = f"PLURI_{uuid.uuid4().hex[:8]}"
    db.add(IndexSeries(id=sid, name=f"Serie {sid}", source="TEST", frequency=freq))
    db.flush()
    for ref, val in values_by_month:
        db.add(
            IndexObservation(
                series_id=sid,
                ref_period=ref,
                value=val,
                is_definitive=True,
            )
        )
    db.commit()
    return sid


def test_plurimensile_single_normalization_base_100_and_mean(db):
    """Primo indice 113,4 -> base 100; mesi successivi +1%, +2%, +5% -> media 102,0."""
    sid = _seed_series(
        db,
        [
            (date(2025, 1, 1), 113.4),
            (date(2025, 2, 1), 114.534),  # 101.0
            (date(2025, 3, 1), 115.668),  # 102.0
            (date(2025, 4, 1), 119.07),   # 105.0
        ],
    )
    res = calculate_price_revision(
        db=db,
        contract_type="works",
        amount=100000.0,
        base_period=date(2025, 1, 1),
        comparison_period=date(2025, 4, 1),
        indices_config={"type": "single", "single_series_id": sid},
        averaging_mode="plurimensile_mean",
    )
    assert "error" not in res
    assert res["averaging_mode"] == "plurimensile_mean"
    assert res["base_value"] == 100.0
    assert res["comparison_value"] == 102.0
    assert res["variation_percent"] == 2.0
    assert res["threshold_exceeded"] is False
    assert res["revision_amount"] == 0.0

    detail = res["plurimensile_detail"]
    assert detail["raw_base_value"] == 113.4
    assert detail["periods_count"] == 4
    pts = detail["monthly_points"]
    assert [p["normalized_value"] for p in pts] == [100.0, 101.0, 102.0, 105.0]
    assert [p["delta_percent"] for p in pts] == [0.0, 1.0, 2.0, 5.0]


def test_plurimensile_single_threshold_exceeded_calculation(db):
    """Media 104,0 (+4,0%) su lavori (soglia 3%, coeff 90%) -> eccedenza 1,0% -> 900 €."""
    sid = _seed_series(
        db,
        [
            (date(2025, 1, 1), 113.4),
            (date(2025, 2, 1), 115.668),  # 102.0
            (date(2025, 3, 1), 117.936),  # 104.0
            (date(2025, 4, 1), 124.74),   # 110.0 -> media = 416/4 = 104.0
        ],
    )
    res = calculate_price_revision(
        db=db,
        contract_type="works",
        amount=100000.0,
        base_period=date(2025, 1, 1),
        comparison_period=date(2025, 4, 1),
        indices_config={"type": "single", "single_series_id": sid},
        averaging_mode="plurimensile_mean",
    )
    assert res["variation_percent"] == 4.0
    assert res["threshold_exceeded"] is True
    assert res["excess_percent"] == 1.0
    assert res["revision_amount"] == 900.0


def test_plurimensile_composite_different_raw_levels(db):
    """Due serie con livelli grezzi diversi (113,4 e 200) normalizzate entrambe a 100."""
    s1 = _seed_series(
        db,
        [
            (date(2025, 1, 1), 113.4),
            (date(2025, 2, 1), 115.668),  # 102.0
            (date(2025, 3, 1), 117.936),  # 104.0 -> media = 102.0 (+2%)
        ],
    )
    s2 = _seed_series(
        db,
        [
            (date(2025, 1, 1), 200.0),
            (date(2025, 2, 1), 212.0),    # 106.0
            (date(2025, 3, 1), 224.0),    # 112.0 -> media = 106.0 (+6%)
        ],
    )
    res = calculate_price_revision(
        db=db,
        contract_type="works",
        amount=100000.0,
        base_period=date(2025, 1, 1),
        comparison_period=date(2025, 3, 1),
        indices_config={
            "type": "composite",
            "method": "weighted_values",
            "components": {s1: 50.0, s2: 50.0},
        },
        averaging_mode="plurimensile_mean",
    )
    assert "error" not in res
    assert res["base_value"] == 100.0
    assert res["comparison_value"] == 104.0  # 0.5*102 + 0.5*106
    assert res["variation_percent"] == 4.0
    assert res["threshold_exceeded"] is True
    assert res["excess_percent"] == 1.0
    assert res["revision_amount"] == 900.0
    assert len(res["plurimensile_detail"]["components"]) == 2


def test_plurimensile_quarterly_cycle_requires_all_intermediate_months(db):
    """Ciclo trimestrale resta waiting_data se manca un mese intermedio, poi calcola."""
    sid = f"PLURI_CYC_{uuid.uuid4().hex[:8]}"
    db.add(IndexSeries(id=sid, name="Serie Ciclo", source="TEST", frequency="monthly"))
    db.add(
        IndexObservation(
            series_id=sid, ref_period=date(2025, 1, 1), value=113.4, is_definitive=True
        )
    )
    # Manca febbraio 2025-02
    db.add(
        IndexObservation(
            series_id=sid, ref_period=date(2025, 3, 1), value=117.936, is_definitive=True
        )
    )
    db.add(
        IndexObservation(
            series_id=sid, ref_period=date(2025, 4, 1), value=124.74, is_definitive=True
        )
    )

    case = CaseFile(title="Test SAL Plurimensile", status="draft")
    db.add(case)
    db.flush()
    db.add(ContractContext(case_id=case.id, contract_type="works"))
    plan = RevisionPlan(
        case_id=case.id,
        frequency="quarterly",
        anchor_period=date(2025, 1, 1),
        first_comparison_period=date(2025, 4, 1),
        status="active",
    )
    db.add(plan)
    db.flush()
    db.add(RevisionPlanSeries(plan_id=plan.id, series_id=sid, weight=100.0, frequency="monthly"))
    cyc = RevisionCycle(
        plan_id=plan.id,
        case_id=case.id,
        sequence_no=1,
        base_period=date(2025, 1, 1),
        comparison_period=date(2025, 4, 1),
        amount=100000.0,
        status="planned",
    )
    db.add(cyc)
    db.commit()

    ok, reason = cycle_strict_check(db, cyc, {"type": "composite", "components": {sid: 100.0}})
    assert ok is False
    assert reason is not None and "2025-02" in reason

    # Aggiungi febbraio e calcola
    db.add(
        IndexObservation(
            series_id=sid, ref_period=date(2025, 2, 1), value=115.668, is_definitive=True
        )
    )
    db.commit()

    out = calculate_cycle(db, cyc)
    assert out["status"] == "calculated"
    assert out["result"]["averaging_mode"] == "plurimensile_mean"
    assert out["result"]["base_value"] == 100.0
    assert out["result"]["comparison_value"] == 104.0
    assert out["result"]["variation_percent"] == 4.0
    assert out["result"]["revision_amount"] == 900.0


def test_calculate_v2_api_plurimensile_mode(db):
    """Verifica endpoint /api/v1/calculation/v2/calculate con averaging_mode=plurimensile_mean."""
    sid = _seed_series(
        db,
        [
            (date(2025, 1, 1), 113.4),
            (date(2025, 2, 1), 114.534),
            (date(2025, 3, 1), 115.668),
            (date(2025, 4, 1), 119.07),
        ],
    )
    client = TestClient(app)
    resp = client.post(
        "/api/v1/calculation/v2/calculate",
        json={
            "contract_type": "works",
            "amount": 100000.0,
            "base_period": "2025-01-01",
            "comparison_period": "2025-04-01",
            "indices_config": {"type": "single", "single_series_id": sid},
            "averaging_mode": "plurimensile_mean",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["averaging_mode"] == "plurimensile_mean"
    assert body["base_value"] == 100.0
    assert body["comparison_value"] == 102.0
    assert body["variation_percent"] == 2.0


def test_monthly_plan_inherits_wizard_plurimensile_mode(db):
    """Un piano mensile con averaging_mode=plurimensile_mean nel wizard usa base 100 e media."""
    import json
    from app.models.wizard_answer import WizardAnswer

    sid = _seed_series(
        db,
        [
            (date(2025, 1, 1), 113.4),
            (date(2025, 2, 1), 115.668),  # 102.0
            (date(2025, 3, 1), 120.204),  # 106.0 -> media(100,102,106) = 102.6667
        ],
    )
    case = CaseFile(title="Test Mensile Base 100", status="draft")
    db.add(case)
    db.flush()
    db.add(ContractContext(case_id=case.id, contract_type="works"))
    db.add(
        WizardAnswer(
            case_id=case.id,
            step=0,
            field_key="wizard_v2_state",
            field_value=json.dumps({"averaging_mode": "plurimensile_mean"}),
        )
    )
    plan = RevisionPlan(
        case_id=case.id,
        frequency="monthly",
        anchor_period=date(2025, 1, 1),
        first_comparison_period=date(2025, 2, 1),
        status="active",
    )
    db.add(plan)
    db.flush()
    db.add(RevisionPlanSeries(plan_id=plan.id, series_id=sid, weight=100.0, frequency="monthly"))
    cyc = RevisionCycle(
        plan_id=plan.id,
        case_id=case.id,
        sequence_no=2,
        base_period=date(2025, 1, 1),
        comparison_period=date(2025, 3, 1),
        amount=100000.0,
        status="planned",
    )
    db.add(cyc)
    db.commit()

    out = calculate_cycle(db, cyc)
    assert out["status"] == "calculated"
    assert out["result"]["averaging_mode"] == "plurimensile_mean"
    assert out["result"]["base_value"] == 100.0
    assert out["result"]["comparison_value"] == 102.6667
    assert out["result"]["variation_percent"] == 2.6667
