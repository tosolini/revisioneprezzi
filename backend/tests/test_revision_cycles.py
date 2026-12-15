"""Test per revisione prezzi ricorrente: integrità dati e periodi."""

from datetime import date


from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries
from app.models.revision_result import RevisionResult
from app.services.revision_calculation_v2 import get_strict_index_observation
from app.services.revision_plan_service import generate_comparison_periods


def test_obs_status_lowercase_p_is_not_definitive(db, monkeypatch, tmp_path):
    from app.services import indices_import
    from tests.test_sdmx_import import _point_import_config

    _point_import_config(monkeypatch, tmp_path)

    csv_text = (
        "DATAFLOW,FREQ,REF_AREA,ECON_ACTIVITY_NACE_2007,TIME_PERIOD,OBS_VALUE,OBS_STATUS\n"
        "IT1:145_376_DF_DCSC_PREZPRODSERV_1_7(1.0),Q,IT,49,2024-Q1,111.7,p\n"
    )

    indices_import.import_sdmx_content(csv_text, db, group_key="test_sdmx", freq_param="Q")
    db.commit()

    sid = "ISTAT_TEST_SDMX_49"
    obs = db.query(IndexObservation).filter(
        IndexObservation.series_id == sid, IndexObservation.ref_period == date(2024, 1, 1)
    ).first()
    assert obs is not None
    assert obs.is_definitive is False

    # cleanup: rimuovi le righe create
    db.query(IndexObservation).filter(
        IndexObservation.series_id == sid
    ).delete(synchronize_session=False)
    db.query(IndexSeries).filter(IndexSeries.id == sid).delete(synchronize_session=False)
    db.commit()


def test_strict_lookup_returns_none_when_missing(db):
    import uuid
    sid = f"NONEXISTENT_SERIES_{uuid.uuid4().hex[:8]}"
    db.add(IndexSeries(id=sid, name="x", source="t", normative_category="t", frequency="monthly"))
    db.commit()
    assert get_strict_index_observation(db, sid, date(2024, 1, 1)) is None
    db.query(IndexSeries).filter(IndexSeries.id == sid).delete(synchronize_session=False)
    db.commit()


def test_generate_comparison_periods_annual():
    periods = generate_comparison_periods(date(2023, 3, 1), "annual", date(2025, 3, 1))
    assert periods == [date(2024, 3, 1), date(2025, 3, 1)]


def test_generate_comparison_periods_monthly_cap():
    periods = generate_comparison_periods(date(2023, 1, 1), "monthly", date(2023, 4, 1))
    assert periods == [date(2023, 2, 1), date(2023, 3, 1), date(2023, 4, 1)]


def test_report_v2_uses_selected_cycle_periods_and_amount(db):
    import json
    import uuid
    from app.api.v1.report_v2 import generate_report_v2
    from app.models.case_file import CaseFile
    from app.models.revision_cycle import RevisionCycle
    from app.models.revision_plan import RevisionPlan
    from app.models.wizard_answer import WizardAnswer

    case = CaseFile(title="Test ciclo report", status="draft")
    db.add(case)
    db.flush()

    db.add(
        WizardAnswer(
            case_id=case.id,
            step=0,
            field_key="wizard_v2_state",
            field_value=json.dumps(
                {
                    "amount": 100000,
                    "base_period": "2024-01",
                    "comparison_period": "2025-01",
                    "result": {"base_value": 99.9, "comparison_value": 111.1},
                }
            ),
        )
    )
    plan = RevisionPlan(
        case_id=case.id,
        frequency="annual",
        anchor_period=date(2024, 1, 1),
        first_comparison_period=date(2025, 1, 1),
    )
    db.add(plan)
    db.flush()

    cyc = RevisionCycle(
        id=uuid.uuid4(),
        plan_id=plan.id,
        case_id=case.id,
        sequence_no=2,
        base_period=date(2024, 1, 1),
        comparison_period=date(2026, 1, 1),
        amount=45000.0,
        status="planned",
    )
    db.add(cyc)
    db.commit()

    try:
        rep = generate_report_v2(case.id, cycle=str(cyc.id), db=db)
        amounts = next(s.data for s in rep.sections if s.title == "Importi e Date")
        indices = next(s.data for s in rep.sections if s.title == "Indici ISTAT")
        assert amounts["base_period"] == "2024-01-01"
        assert amounts["comparison_period"] == "2026-01-01"
        assert amounts["revisable_amount"] == 45000.0
        assert indices["synthetic_index_base"] is None
        assert indices["synthetic_index_comparison"] is None
    finally:
        db.query(RevisionResult).filter(RevisionResult.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionCycle).filter(RevisionCycle.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionPlan).filter(RevisionPlan.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(WizardAnswer).filter(WizardAnswer.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(CaseFile).filter(CaseFile.id == case.id).delete(synchronize_session=False)
        db.commit()


def test_report_v2_cycle_formula_steps_fallback_from_snapshot(db):
    import uuid
    from app.api.v1.report_v2 import generate_report_v2
    from app.models.case_file import CaseFile
    from app.models.revision_cycle import RevisionCycle
    from app.models.revision_plan import RevisionPlan
    from app.models.revision_result import RevisionResult

    case = CaseFile(title="Test ciclo steps", status="draft")
    db.add(case)
    db.flush()

    plan = RevisionPlan(
        case_id=case.id,
        frequency="annual",
        anchor_period=date(2024, 1, 1),
        first_comparison_period=date(2025, 1, 1),
    )
    db.add(plan)
    db.flush()

    cyc_id = uuid.uuid4()
    sample_steps = [
        {
            "step": 1,
            "description": "Acquisizione indici",
            "formula": "It / I0",
            "result": "110 / 100",
        }
    ]
    cyc = RevisionCycle(
        id=cyc_id,
        plan_id=plan.id,
        case_id=case.id,
        sequence_no=1,
        base_period=date(2024, 1, 1),
        comparison_period=date(2025, 1, 1),
        amount=50000.0,
        status="calculated",
        snapshot_json={
            "result": {"base_value": 100.0, "comparison_value": 110.0, "steps": sample_steps}
        },
    )
    db.add(cyc)
    db.flush()

    rr = RevisionResult(
        case_id=case.id,
        cycle_id=cyc.id,
        base_value=100.0,
        comparison_value=110.0,
        variation_percent=10.0,
        threshold_percent=5.0,
        excess_percent=5.0,
        recognition_percent=80.0,
        revision_amount=2000.0,
        formula_detail="Passo 1: testo legacy non JSON",
        result_version=1,
    )
    db.add(rr)
    db.commit()

    try:
        rep = generate_report_v2(case.id, cycle=str(cyc.id), db=db)
        calc = next(s.data for s in rep.sections if s.title == "Risultato Calcolo")
        assert len(calc["formula_steps"]) == 1
        assert calc["formula_steps"][0]["step"] == 1
        assert calc["formula_steps"][0]["description"] == "Acquisizione indici"
    finally:
        db.query(RevisionResult).filter(RevisionResult.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionCycle).filter(RevisionCycle.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionPlan).filter(RevisionPlan.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(CaseFile).filter(CaseFile.id == case.id).delete(synchronize_session=False)
        db.commit()


def test_composite_cycle_uses_weighted_variations_and_preserves_weights_in_report(db):
    import uuid
    from datetime import date
    from app.api.v1.report_v2 import generate_report_v2
    from app.models.case_file import CaseFile
    from app.models.contract_context import ContractContext
    from app.models.index_observation import IndexObservation
    from app.models.index_series import IndexSeries
    from app.models.revision_cycle import RevisionCycle
    from app.models.revision_plan import RevisionPlan, RevisionPlanSeries
    from app.models.revision_result import RevisionResult
    from app.services.revision_plan_service import calculate_cycle

    s1 = f"TEST_W1_{uuid.uuid4().hex[:6]}"
    s2 = f"TEST_W2_{uuid.uuid4().hex[:6]}"
    db.add_all(
        [
            IndexSeries(id=s1, name="Serie W1", source="TEST"),
            IndexSeries(id=s2, name="Serie W2", source="TEST"),
            IndexObservation(
                series_id=s1, ref_period=date(2025, 1, 1), value=100.0, is_definitive=True
            ),
            IndexObservation(
                series_id=s1, ref_period=date(2025, 8, 1), value=110.0, is_definitive=True
            ),
            IndexObservation(
                series_id=s2, ref_period=date(2025, 1, 1), value=200.0, is_definitive=True
            ),
            IndexObservation(
                series_id=s2, ref_period=date(2025, 8, 1), value=240.0, is_definitive=True
            ),
        ]
    )

    case = CaseFile(title="Composite cycle test", status="draft")
    db.add(case)
    db.flush()
    db.add(ContractContext(case_id=case.id, contract_type="mixed"))
    plan = RevisionPlan(
        case_id=case.id,
        frequency="monthly",
        anchor_period=date(2025, 1, 1),
        first_comparison_period=date(2025, 8, 1),
        status="active",
    )
    db.add(plan)
    db.flush()
    db.add_all([
        RevisionPlanSeries(plan_id=plan.id, series_id=s1, weight=70.0),
        RevisionPlanSeries(plan_id=plan.id, series_id=s2, weight=30.0),
    ])
    cyc = RevisionCycle(
        plan_id=plan.id,
        case_id=case.id,
        sequence_no=1,
        base_period=date(2025, 1, 1),
        comparison_period=date(2025, 8, 1),
        amount=50000.0,
        status="planned",
    )
    db.add(cyc)
    db.commit()

    try:
        res = calculate_cycle(db, cyc)
        assert res["status"] == "calculated"
        # 0.70 * 10% + 0.30 * 20% = 13.0% (weighted_variations)
        assert res["result"]["variation_percent"] == 13.0
        assert res["result"]["weighted_component_variations"] is not None

        rep = generate_report_v2(case.id, cycle=str(cyc.id), db=db)
        indices_sec = next(s.data for s in rep.sections if s.title == "Indici ISTAT")
        comps = {c["series_id"]: c for c in indices_sec["components"]}
        assert comps[s1]["weight"] == 70.0
        assert comps[s2]["weight"] == 30.0
    finally:
        db.query(RevisionCycle).filter(RevisionCycle.case_id == case.id).update(
            {"result_id": None}, synchronize_session=False
        )
        db.query(RevisionResult).filter(RevisionResult.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionCycle).filter(RevisionCycle.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionPlanSeries).filter(RevisionPlanSeries.plan_id == plan.id).delete(
            synchronize_session=False
        )
        db.query(RevisionPlan).filter(RevisionPlan.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(ContractContext).filter(ContractContext.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(CaseFile).filter(CaseFile.id == case.id).delete(synchronize_session=False)
        db.query(IndexObservation).filter(IndexObservation.series_id.in_([s1, s2])).delete(
            synchronize_session=False
        )
        db.query(IndexSeries).filter(IndexSeries.id.in_([s1, s2])).delete(
            synchronize_session=False
        )
        db.commit()


def test_report_v2_uncalculated_cycle_preserves_plan_series_components(db):
    import uuid
    from app.api.v1.report_v2 import generate_report_v2
    from app.models.case_file import CaseFile
    from app.models.contract_context import ContractContext
    from app.models.index_series import IndexSeries
    from app.models.revision_cycle import RevisionCycle
    from app.models.revision_plan import RevisionPlan, RevisionPlanSeries

    uid = uuid.uuid4().hex[:6]
    s1 = f"TEST_P1_{uid}"
    s2 = f"TEST_P2_{uid}"
    db.add_all([
        IndexSeries(id=s1, name="Serie P1", source="ISTAT", frequency="M"),
        IndexSeries(id=s2, name="Serie P2", source="ISTAT", frequency="M"),
    ])
    case = CaseFile(title="Test uncalculated cycle components")
    db.add(case)
    db.flush()
    db.add(ContractContext(case_id=case.id, contract_type="services"))
    plan = RevisionPlan(
        case_id=case.id,
        frequency="monthly",
        anchor_period=date(2025, 1, 1),
        first_comparison_period=date(2025, 2, 1),
        next_comparison_period=date(2025, 2, 1),
        status="active",
    )
    db.add(plan)
    db.flush()
    db.add_all([
        RevisionPlanSeries(plan_id=plan.id, series_id=s1, weight=60.0),
        RevisionPlanSeries(plan_id=plan.id, series_id=s2, weight=40.0),
    ])
    cyc = RevisionCycle(
        plan_id=plan.id,
        case_id=case.id,
        sequence_no=1,
        base_period=date(2025, 1, 1),
        comparison_period=date(2025, 2, 1),
        amount=50000.0,
        status="waiting_data",
    )
    db.add(cyc)
    db.commit()

    try:
        rep = generate_report_v2(case.id, cycle=str(cyc.id), db=db)
        indices_sec = next(s.data for s in rep.sections if s.title == "Indici ISTAT")
        comps = {c["series_id"]: c for c in indices_sec["components"]}
        assert comps[s1]["weight"] == 60.0
        assert comps[s2]["weight"] == 40.0
        assert indices_sec["synthetic_index_base"] is None
        assert indices_sec["synthetic_index_comparison"] is None
    finally:
        db.query(RevisionResult).filter(RevisionResult.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionCycle).filter(RevisionCycle.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionPlanSeries).filter(RevisionPlanSeries.plan_id == plan.id).delete(
            synchronize_session=False
        )
        db.query(RevisionPlan).filter(RevisionPlan.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(ContractContext).filter(ContractContext.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(CaseFile).filter(CaseFile.id == case.id).delete(synchronize_session=False)
        db.query(IndexSeries).filter(IndexSeries.id.in_([s1, s2])).delete(
            synchronize_session=False
        )
        db.commit()


def test_report_v2_weighted_values_cycle_preserves_components_from_steps(db):
    import uuid
    from app.api.v1.report_v2 import generate_report_v2
    from app.models.case_file import CaseFile
    from app.models.contract_context import ContractContext
    from app.models.index_series import IndexSeries
    from app.models.revision_cycle import RevisionCycle
    from app.models.revision_plan import RevisionPlan, RevisionPlanSeries

    uid = uuid.uuid4().hex[:6]
    s1 = f"TEST_L1_{uid}"
    s2 = f"TEST_L2_{uid}"
    db.add_all([
        IndexSeries(id=s1, name="Serie L1", source="ISTAT", frequency="M"),
        IndexSeries(id=s2, name="Serie L2", source="ISTAT", frequency="M"),
    ])
    case = CaseFile(title="Test weighted_values cycle components")
    db.add(case)
    db.flush()
    db.add(ContractContext(case_id=case.id, contract_type="works"))
    plan = RevisionPlan(
        case_id=case.id,
        frequency="monthly",
        anchor_period=date(2025, 1, 1),
        first_comparison_period=date(2025, 2, 1),
        next_comparison_period=date(2025, 2, 1),
        status="active",
    )
    db.add(plan)
    db.flush()
    db.add_all([
        RevisionPlanSeries(plan_id=plan.id, series_id=s1, weight=25.0),
        RevisionPlanSeries(plan_id=plan.id, series_id=s2, weight=75.0),
    ])
    cyc = RevisionCycle(
        plan_id=plan.id,
        case_id=case.id,
        sequence_no=1,
        base_period=date(2025, 1, 1),
        comparison_period=date(2025, 2, 1),
        amount=50000.0,
        status="calculated",
        snapshot_json={
            "result": {
                "base_value": 110.0,
                "comparison_value": 112.0,
                "variation_percent": 1.8182,
                "steps": [
                    {"step": 0, "description": "Parametri"},
                    {
                        "step": 1,
                        "description": "Calcolo indice sintetico ponderato",
                        "details": {
                            "componenti": {s1: 25.0, s2: 75.0},
                            "indice_sintetico_base": 110.0,
                            "indice_sintetico_confronto": 112.0,
                        },
                    },
                ],
            }
        },
    )
    db.add(cyc)
    db.commit()

    try:
        rep = generate_report_v2(case.id, cycle=str(cyc.id), db=db)
        indices_sec = next(s.data for s in rep.sections if s.title == "Indici ISTAT")
        assert indices_sec["synthetic_index_base"] == 110.0
        assert indices_sec["synthetic_index_comparison"] == 112.0
        comps = {c["series_id"]: c for c in indices_sec["components"]}
        assert comps[s1]["weight"] == 25.0
        assert comps[s2]["weight"] == 75.0
    finally:
        db.query(RevisionResult).filter(RevisionResult.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionCycle).filter(RevisionCycle.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionPlanSeries).filter(RevisionPlanSeries.plan_id == plan.id).delete(
            synchronize_session=False
        )
        db.query(RevisionPlan).filter(RevisionPlan.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(ContractContext).filter(ContractContext.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(CaseFile).filter(CaseFile.id == case.id).delete(synchronize_session=False)
        db.query(IndexSeries).filter(IndexSeries.id.in_([s1, s2])).delete(
            synchronize_session=False
        )
        db.commit()


def test_non_works_plurimensile_frequency_plan_uses_point_mode(db):
    import json
    import uuid
    from app.models.case_file import CaseFile
    from app.models.contract_context import ContractContext
    from app.models.revision_cycle import RevisionCycle
    from app.models.revision_plan import RevisionPlan, RevisionPlanSeries
    from app.models.wizard_answer import WizardAnswer
    from app.services.revision_plan_service import (
        calculate_cycle,
        resolve_plan_averaging_mode,
    )

    uid = uuid.uuid4().hex[:6]
    sid = f"TEST_SRV_{uid}"
    db.add(IndexSeries(id=sid, name="Serie Servizi", source="ISTAT", frequency="M"))
    db.flush()
    # Solo base (2025-01) e confronto trimestrale (2025-04): nessun mese intermedio
    db.add_all([
        IndexObservation(
            series_id=sid, ref_period=date(2025, 1, 1), value=100.0, is_definitive=True
        ),
        IndexObservation(
            series_id=sid, ref_period=date(2025, 4, 1), value=106.0, is_definitive=True
        ),
    ])

    case = CaseFile(title="Test services quarterly point mode")
    db.add(case)
    db.flush()
    db.add(ContractContext(case_id=case.id, contract_type="services"))
    # Anche se lo stato wizard legacy contenesse plurimensile_mean, servizi resta point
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
        frequency="quarterly",
        anchor_period=date(2025, 1, 1),
        first_comparison_period=date(2025, 4, 1),
        next_comparison_period=date(2025, 4, 1),
        status="active",
    )
    db.add(plan)
    db.flush()
    db.add(RevisionPlanSeries(plan_id=plan.id, series_id=sid, weight=100.0))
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

    try:
        assert resolve_plan_averaging_mode(db, plan, case.id) == "point"
        out = calculate_cycle(
            db,
            cyc,
            indices_config={"type": "single", "single_series_id": sid},
        )
        assert out["status"] == "calculated"
        assert out["result"]["averaging_mode"] == "point"
        assert out["result"]["variation_percent"] == 6.0
    finally:
        db.query(RevisionCycle).filter(RevisionCycle.case_id == case.id).update(
            {RevisionCycle.result_id: None}, synchronize_session=False
        )
        db.query(RevisionResult).filter(RevisionResult.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionCycle).filter(RevisionCycle.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(RevisionPlanSeries).filter(RevisionPlanSeries.plan_id == plan.id).delete(
            synchronize_session=False
        )
        db.query(RevisionPlan).filter(RevisionPlan.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(WizardAnswer).filter(WizardAnswer.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(ContractContext).filter(ContractContext.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(CaseFile).filter(CaseFile.id == case.id).delete(synchronize_session=False)
        db.query(IndexObservation).filter(IndexObservation.series_id == sid).delete(
            synchronize_session=False
        )
        db.query(IndexSeries).filter(IndexSeries.id == sid).delete(synchronize_session=False)
        db.commit()
