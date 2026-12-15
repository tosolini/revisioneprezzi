"""Unit test per helper report_v2 e fallback osservazioni ISTAT."""

from datetime import date, datetime
from types import SimpleNamespace

from app.api.v1.report_v2 import (
    _as_flag,
    _as_int,
    _as_iso,
    _extract_contract_dates,
    _first_present,
)
from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries
from app.services.revision_calculation_v2 import _get_index_observation


def test_first_present_preserves_falsy_and_skips_none():
    assert _first_present(None, None) is None
    assert _first_present(None, False, True) is False
    assert _first_present(None, 0, 42) == 0
    assert _first_present(None, "", "fallback") == ""
    assert _first_present("primary", "fallback") == "primary"


def test_as_iso_handles_none_whitespace_date_and_datetime():
    assert _as_iso(None) is None
    assert _as_iso("") is None
    assert _as_iso("   ") is None
    assert _as_iso(date(2026, 3, 15)) == "2026-03-15"
    assert _as_iso(datetime(2026, 3, 15, 14, 30, 0)) == "2026-03-15"
    assert _as_iso(" 2026-04-01 ") == "2026-04-01"


def test_as_flag_and_as_int_edge_cases():
    assert _as_flag(None) is None
    assert _as_flag("") is None
    assert _as_flag(True) is True
    assert _as_flag(False) is False
    assert _as_flag("true") is True
    assert _as_flag("1") is True
    assert _as_flag("false") is False

    assert _as_int(None) is None
    assert _as_int("") is None
    assert _as_int(True) is None
    assert _as_int("not-a-number") is None
    assert _as_int("24") == 24
    assert _as_int("24.0") == 24


def test_extract_contract_dates_precedence():
    contract = SimpleNamespace(
        stipulation_date=date(2026, 1, 10),
        execution_start_date=None,
        contract_end_date=datetime(2027, 1, 10, 9, 0),
        duration_months=12,
    )
    v2_state = {
        "stipulation_date": "2025-12-01",
        "execution_start_date": "2026-02-01",
        "contract_end_date": "2026-12-31",
        "duration_months": "24",
    }
    assert _extract_contract_dates(contract, v2_state) == {
        "stipulation_date": "2026-01-10",
        "execution_start_date": "2026-02-01",
        "contract_end_date": "2027-01-10",
        "duration_months": 12,
    }
    assert _extract_contract_dates(None, {}) == {
        "stipulation_date": None,
        "execution_start_date": None,
        "contract_end_date": None,
        "duration_months": None,
    }


def test_get_index_observation_exact_and_fallbacks(db):
    sid = "TEST_HELPER_OBS_SERIES"
    db.add(IndexSeries(id=sid, name="Test Helper Series", source="TEST", frequency="monthly"))
    db.flush()
    db.add_all(
        [
            IndexObservation(
                series_id=sid,
                ref_period=date(2026, 1, 1),
                value=101.5,
                is_definitive=True,
            ),
            IndexObservation(
                series_id=sid,
                ref_period=date(2026, 2, 1),
                value=999.0,
                is_definitive=False,
            ),
            IndexObservation(
                series_id=sid,
                ref_period=date(2026, 4, 1),
                value=104.0,
                is_definitive=True,
            ),
        ]
    )
    db.flush()

    assert _get_index_observation(db, sid, date(2026, 1, 15), "monthly") == (
        101.5,
        date(2026, 1, 1),
        True,
    )
    assert _get_index_observation(db, sid, date(2026, 2, 1), "monthly") == (
        101.5,
        date(2026, 1, 1),
        False,
    )
    assert _get_index_observation(db, sid, date(2025, 11, 1), "monthly") == (
        101.5,
        date(2026, 1, 1),
        False,
    )
    assert _get_index_observation(db, "MISSING_SERIES_ID", date(2026, 1, 1), "monthly") == (
        None,
        None,
        False,
    )


def test_report_markdown_execution_start_label_by_contract_type():
    from app.services.report_service import env

    tmpl = env.get_template("report.md.j2")
    base_ctx = {
        "case": SimpleNamespace(id="case-1", title="Pratica Test", created_at=datetime(2026, 1, 1)),
        "cpv_assignments": [],
        "classification": None,
        "indices": {},
        "revision_input": None,
        "revision_result": None,
        "override_reasons": [],
        "audit_logs": [],
        "generated_at": datetime(2026, 6, 1),
    }

    for ct in ("services", "supplies", "mixed"):
        rendered = tmpl.render(
            **base_ctx,
            contract=SimpleNamespace(
                contract_type=ct,
                is_duration_contract=True,
                instant_execution=False,
                stipulation_date=date(2026, 1, 10),
                execution_start_date=date(2026, 2, 1),
                contract_end_date=date(2027, 2, 1),
                duration_months=12,
                contract_amount_total=100000.0,
                amount_subject_to_revision=100000.0,
            ),
        )
        assert "| Data avvio esecuzione | 01/02/2026 |" in rendered
        assert "Data emissione SAL" not in rendered

    rendered_works = tmpl.render(
        **base_ctx,
        contract=SimpleNamespace(
            contract_type="works",
            is_duration_contract=True,
            instant_execution=False,
            stipulation_date=date(2026, 1, 10),
            execution_start_date=date(2026, 2, 1),
            contract_end_date=date(2027, 2, 1),
            duration_months=12,
            contract_amount_total=100000.0,
            amount_subject_to_revision=100000.0,
        ),
    )
    assert "| Data avvio lavori | 01/02/2026 |" in rendered_works
    assert "Data emissione SAL" not in rendered_works


def test_generate_report_v2_amounts_includes_contract_type_for_non_works(db):
    from app.api.v1.report_v2 import generate_report_v2
    from app.models.case_file import CaseFile
    from app.models.contract_context import ContractContext

    case = CaseFile(title="Test report_v2 amounts contract_type")
    db.add(case)
    db.flush()
    db.add(
        ContractContext(
            case_id=case.id,
            contract_type="supplies",
            execution_start_date=date(2026, 3, 1),
        )
    )
    db.commit()

    try:
        rep = generate_report_v2(case.id, db=db)
        amounts_sec = next(s.data for s in rep.sections if s.title == "Importi e Date")
        assert amounts_sec["contract_type"] == "supplies"
        assert amounts_sec["execution_start_date"] == "2026-03-01"
    finally:
        db.query(ContractContext).filter(ContractContext.case_id == case.id).delete(
            synchronize_session=False
        )
        db.query(CaseFile).filter(CaseFile.id == case.id).delete(synchronize_session=False)
        db.commit()
