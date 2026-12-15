"""Test suite completa per calcolo multi-SAL lavori (Allegato II.2-bis, Tabella B)."""

from __future__ import annotations

import json
import uuid
from datetime import date

from app.models.audit_log import AuditLog
from app.models.case_file import CaseFile
from app.models.contract_context import ContractContext
from app.models.index_import_query import IndexImportQuery, IndexImportQuerySeries
from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries
from app.models.revision_result import RevisionResult
from app.models.tol import TolIndexSeries, TolMaster
from app.models.wizard_answer import WizardAnswer
from app.services.revision_calculation_v2 import calculate_works_sal_revision
from app.services.scheduler_service import process_waiting_works_sals


def _seed_series(
    db,
    values_by_month: list[tuple[date, float, bool]],
    *,
    sid: str | None = None,
    freq: str = "monthly",
) -> str:
    series_id = sid or f"WSAL_{uuid.uuid4().hex[:8]}"
    db.add(
        IndexSeries(
            id=series_id,
            name=f"Serie {series_id}",
            source="TEST",
            normative_category="TOL",
            frequency=freq,
        )
    )
    db.flush()
    for ref, val, definitive in values_by_month:
        db.add(
            IndexObservation(
                series_id=series_id,
                ref_period=ref,
                value=val,
                is_definitive=definitive,
            )
        )
    db.commit()
    return series_id


def _cleanup_series(db, series_ids: list[str], tol_codes: list[str] | None = None) -> None:
    if tol_codes:
        db.query(TolIndexSeries).filter(TolIndexSeries.tol_code.in_(tol_codes)).delete(
            synchronize_session=False
        )
        db.query(TolMaster).filter(TolMaster.code.in_(tol_codes)).delete(
            synchronize_session=False
        )
    if series_ids:
        qids = [
            row[0]
            for row in db.query(IndexImportQuerySeries.query_id)
            .filter(IndexImportQuerySeries.series_id.in_(series_ids))
            .all()
        ]
        db.query(IndexImportQuerySeries).filter(
            IndexImportQuerySeries.series_id.in_(series_ids)
        ).delete(synchronize_session=False)
        if qids:
            db.query(IndexImportQuery).filter(IndexImportQuery.id.in_(qids)).delete(
                synchronize_session=False
            )
        db.query(IndexObservation).filter(IndexObservation.series_id.in_(series_ids)).delete(
            synchronize_session=False
        )
        db.query(IndexSeries).filter(IndexSeries.id.in_(series_ids)).delete(
            synchronize_session=False
        )
    db.commit()


def test_tol_monthly_sal_rounding_half_up_and_decrease(db):
    """Tabella B 6.a & punto 4: SAL mensile, arrotondamento 4 dec. half-up, aumento/diminuzione."""
    sid = _seed_series(
        db,
        [
            (date(2026, 1, 1), 100.0, True),
            (date(2026, 2, 1), 105.434, True),  # coeff 0.05434 -> 0.0543 (5.43%)
            (date(2026, 3, 1), 105.435, True),  # coeff 0.05435 -> 0.0544 (5.44%)
            (date(2026, 4, 1), 94.000, True),   # coeff -0.0600 -> -6.00% (decurtazione)
        ],
    )
    try:
        res_down = calculate_works_sal_revision(
            db=db,
            amount=100000.0,
            award_base_period=date(2026, 1, 1),
            sal_period_start=date(2026, 2, 1),
            sal_period_end=date(2026, 2, 1),
            indices_config={"type": "single", "single_series_id": sid},
            sal_label="SAL Feb",
        )
        assert "error" not in res_down
        assert res_down["sal_detail"]["sal_type"] == "monthly"
        assert res_down["revision_coefficient"] == 0.0543
        assert res_down["variation_percent"] == 5.43
        # 100000 * 0.90 * (0.0543 - 0.03) = 2187.00
        assert res_down["revision_amount"] == 2187.0
        assert res_down["revision_type"] == "aumento"

        res_half_up = calculate_works_sal_revision(
            db=db,
            amount=100000.0,
            award_base_period=date(2026, 1, 1),
            sal_period_start=date(2026, 3, 1),
            sal_period_end=date(2026, 3, 1),
            indices_config={"type": "single", "single_series_id": sid},
            sal_label="SAL Mar",
        )
        assert res_half_up["revision_coefficient"] == 0.0544
        assert res_half_up["variation_percent"] == 5.44
        assert res_half_up["revision_amount"] == 2196.0

        res_dec = calculate_works_sal_revision(
            db=db,
            amount=100000.0,
            award_base_period=date(2026, 1, 1),
            sal_period_start=date(2026, 4, 1),
            sal_period_end=date(2026, 4, 1),
            indices_config={"type": "single", "single_series_id": sid},
            sal_label="SAL Apr",
        )
        assert res_dec["revision_coefficient"] == -0.06
        assert res_dec["variation_percent"] == -6.0
        assert res_dec["threshold_exceeded"] is True
        # 100000 * 0.90 * (-0.06 + 0.03) = -2700.00
        assert res_dec["revision_amount"] == -2700.0
        assert res_dec["revision_type"] == "diminuzione"
    finally:
        _cleanup_series(db, [sid])


def test_multi_tol_plurimensile_disjoint_sal_windows(db):
    """Tabella B 6.b: SAL 1 (Feb-Apr) e SAL 2 (Mag-Lug) mediano SOLO i propri mesi."""
    # Serie A: 2026-01 = 120.0 -> Base 100
    # Feb=126.0 (105), Mar=127.2 (106), Apr=128.4 (107) -> media SAL1 = 106.0
    # Mag=132.0 (110), Giu=134.4 (112), Lug=136.8 (114) -> media SAL2 = 112.0
    s_a = _seed_series(
        db,
        [
            (date(2026, 1, 1), 120.0, True),
            (date(2026, 2, 1), 126.0, True),
            (date(2026, 3, 1), 127.2, True),
            (date(2026, 4, 1), 128.4, True),
            (date(2026, 5, 1), 132.0, True),
            (date(2026, 6, 1), 134.4, True),
            (date(2026, 7, 1), 136.8, True),
        ],
    )
    # Serie B: 2026-01 = 100.0 -> Base 100
    # Feb=102, Mar=102, Apr=105 -> media SAL1 = 103.0
    # Mag=104, Giu=106, Lug=108 -> media SAL2 = 106.0
    s_b = _seed_series(
        db,
        [
            (date(2026, 1, 1), 100.0, True),
            (date(2026, 2, 1), 102.0, True),
            (date(2026, 3, 1), 102.0, True),
            (date(2026, 4, 1), 105.0, True),
            (date(2026, 5, 1), 104.0, True),
            (date(2026, 6, 1), 106.0, True),
            (date(2026, 7, 1), 108.0, True),
        ],
    )
    try:
        cfg = {"type": "composite", "components": {s_a: 60.0, s_b: 40.0}}
        # SAL 1: 0.6 * 106.0 + 0.4 * 103.0 = 63.6 + 41.2 = 104.8000 -> coeff 0.0480 (4.80%)
        r1 = calculate_works_sal_revision(
            db=db,
            amount=50000.0,
            award_base_period=date(2026, 1, 1),
            sal_period_start=date(2026, 2, 1),
            sal_period_end=date(2026, 4, 1),
            indices_config=cfg,
            sal_label="SAL #1",
        )
        assert "error" not in r1
        assert r1["sal_detail"]["sal_type"] == "plurimensile"
        assert r1["sal_detail"]["months_count"] == 3
        assert [p["period"] for p in r1["sal_detail"]["synthetic_monthly_points"]] == [
            "2026-02-01",
            "2026-03-01",
            "2026-04-01",
        ]
        assert r1["comparison_value"] == 104.8
        assert r1["revision_coefficient"] == 0.048
        # 50000 * 0.90 * (0.048 - 0.03) = 810.00
        assert r1["revision_amount"] == 810.0

        # SAL 2: 0.6 * 112.0 + 0.4 * 106.0 = 67.2 + 42.4 = 109.6000 -> coeff 0.0960 (9.60%)
        # Importante: NON include gennaio 2026 ne Feb-Apr di SAL 1
        r2 = calculate_works_sal_revision(
            db=db,
            amount=80000.0,
            award_base_period=date(2026, 1, 1),
            sal_period_start=date(2026, 5, 1),
            sal_period_end=date(2026, 7, 1),
            indices_config=cfg,
            sal_label="SAL #2",
        )
        assert [p["period"] for p in r2["sal_detail"]["synthetic_monthly_points"]] == [
            "2026-05-01",
            "2026-06-01",
            "2026-07-01",
        ]
        assert r2["comparison_value"] == 109.6
        assert r2["revision_coefficient"] == 0.096
        # 80000 * 0.90 * (0.096 - 0.03) = 4752.00
        assert r2["revision_amount"] == 4752.0
    finally:
        _cleanup_series(db, [s_a, s_b])


def test_strict_missing_or_provisional_month_returns_waiting_data(db):
    """Strict mode: mese intermedio mancante o provvisorio (p) blocca il calcolo in waiting_data."""
    sid = _seed_series(
        db,
        [
            (date(2026, 1, 1), 100.0, True),
            (date(2026, 2, 1), 104.0, True),
            (date(2026, 3, 1), 106.0, False),  # provvisorio
            (date(2026, 4, 1), 108.0, True),
        ],
    )
    try:
        res = calculate_works_sal_revision(
            db=db,
            amount=100000.0,
            award_base_period=date(2026, 1, 1),
            sal_period_start=date(2026, 2, 1),
            sal_period_end=date(2026, 4, 1),
            indices_config={"type": "single", "single_series_id": sid},
            strict_mode=True,
        )
        assert "error" in res
        assert res["missing_data"] is True
        assert "2026-03" in res["missing_by_series"][sid]
    finally:
        _cleanup_series(db, [sid])


def test_base_link_homogenization_across_works_sal(db):
    """SAL a cavallo del cambio base 2015->2025 applica il raccordo omogeneizzando su Base 100."""
    res = calculate_works_sal_revision(
        db=db,
        amount=100000.0,
        award_base_period=date(2025, 10, 1),
        sal_period_start=date(2026, 1, 1),
        sal_period_end=date(2026, 2, 1),
        indices_config={"type": "single", "single_series_id": "ISTAT_NIC_ECOICOP2_00"},
        works_pre_tol=True,
        reference_date=date(2025, 10, 1),
        strict_mode=False,
    )
    assert "error" not in res
    assert res["base_link_applied"] is True
    assert 98.0 < res["comparison_value"] < 105.0
    assert abs(res["variation_percent"]) < 5.0


def test_pre_tol_normative_regimes_multi_sal(db):
    """Pre-TOL: verifica soglia/riconoscimento per Correttivo 209/2024, 36/2023 orig e 50/2016."""
    sid = _seed_series(
        db,
        [
            (date(2023, 2, 1), 100.0, True),
            (date(2023, 5, 1), 106.0, True),  # +6% rispetto a 2023-02
            (date(2024, 2, 1), 100.0, True),
            (date(2024, 5, 1), 106.0, True),  # +6% rispetto a 2024-02
            (date(2025, 2, 1), 100.0, True),
            (date(2025, 5, 1), 106.0, True),  # +6% rispetto a 2025-02
        ],
    )
    try:
        # 1) D.Lgs. 209/2024 (>= 2024-12-31): 3% / 90% -> +6%: 100000*0.9*(0.06-0.03) = 2700
        r_209 = calculate_works_sal_revision(
            db=db,
            amount=100000.0,
            award_base_period=date(2025, 2, 1),
            sal_period_start=date(2025, 5, 1),
            sal_period_end=date(2025, 5, 1),
            indices_config={"type": "single", "single_series_id": sid},
            works_pre_tol=True,
            reference_date=date(2025, 2, 1),
        )
        assert r_209["threshold_percent"] == 3.0
        assert r_209["recognition_percent"] == 90.0
        assert r_209["revision_amount"] == 2700.0

        # 2) D.Lgs. 36/2023 orig (2023-07-01..2024-12-30): 5% / 80% -> 100000*0.8*(0.06-0.05) = 800
        r_36 = calculate_works_sal_revision(
            db=db,
            amount=100000.0,
            award_base_period=date(2024, 2, 1),
            sal_period_start=date(2024, 5, 1),
            sal_period_end=date(2024, 5, 1),
            indices_config={"type": "single", "single_series_id": sid},
            works_pre_tol=True,
            reference_date=date(2024, 2, 1),
        )
        assert r_36["threshold_percent"] == 5.0
        assert r_36["recognition_percent"] == 80.0
        assert r_36["revision_amount"] == 800.0

        # 3) D.Lgs. 50/2016 (<= 2023-06-30) con override (2% / 85%): 100000*0.85*(0.06-0.02) = 3400
        r_50 = calculate_works_sal_revision(
            db=db,
            amount=100000.0,
            award_base_period=date(2023, 2, 1),
            sal_period_start=date(2023, 5, 1),
            sal_period_end=date(2023, 5, 1),
            indices_config={"type": "single", "single_series_id": sid},
            works_pre_tol=True,
            reference_date=date(2023, 2, 1),
            threshold_override=2.0,
            recognition_override=85.0,
        )
        assert r_50["threshold_percent"] == 2.0
        assert r_50["recognition_percent"] == 85.0
        assert r_50["revision_amount"] == 3400.0
    finally:
        _cleanup_series(db, [sid])


def test_works_sal_full_api_lifecycle_and_deletion(client, db, monkeypatch):
    """Ciclo API completo: wizard-v2, CRUD, approve/reopen/void, refresh SDMX, report, delete."""
    tol_code = f"T{uuid.uuid4().hex[:5].upper()}"
    sid = _seed_series(
        db,
        [
            (date(2026, 1, 1), 100.0, True),
            (date(2026, 2, 1), 104.0, True),
            (date(2026, 3, 1), 106.0, True),
            # 2026-04 inizialmente assente per testare waiting_data -> refresh SDMX
        ],
    )
    db.add(
        TolMaster(
            code=tol_code,
            sequence=99,
            short_description="Test TOL",
            full_description="Test TOL full",
        )
    )
    db.flush()
    db.add(TolIndexSeries(tol_code=tol_code, series_id=sid, is_active=True))
    q = IndexImportQuery(
        id=uuid.uuid4(),
        url=f"https://example.test/sdmx/{sid}?startPeriod=2026-01-01",
        dataflow_id="TEST_FLOW",
        key_part=sid,
        end_period_strategy="last_month_end",
        start_period_strategy="fixed",
    )
    db.add(q)
    db.flush()
    db.add(IndexImportQuerySeries(query_id=q.id, series_id=sid))
    db.commit()

    case_ids: list[str] = []
    try:
        # 1. Crea pratica
        r_case = client.post("/api/v1/cases", json={"title": "Test Lavori Multi-SAL API"})
        assert r_case.status_code in (200, 201)
        case_id = r_case.json()["id"]
        case_ids.append(case_id)

        # 2. Salva wizard-v2 passo 5 senza risultato singolo -> completed e contract_amount_total
        r_wiz = client.put(
            f"/api/v1/cases/{case_id}/wizard-v2",
            json={
                "current_step": 5,
                "contract_type": "works",
                "tol_selections": [{"code": tol_code, "weight": 100.0}],
                "works_pre_tol": False,
                "amount": 200000.0,
                "base_period": "2026-01-01",
                "indices_config": {"type": "single", "single_series_id": sid},
                "sal1_label": "SAL #1",
                "sal1_period_start": "2026-02-01",
                "sal1_period_end": "2026-03-01",
                "sal1_amount": 80000.0,
            },
        )
        assert r_wiz.status_code == 200
        r_get_case = client.get(f"/api/v1/cases/{case_id}")
        assert r_get_case.json()["status"] == "completed"
        assert r_get_case.json()["contract_type"] == "works"

        # 3. Crea SAL #1 (plurimensile Feb-Mar: media 105.0 -> +5% -> 80000*0.9*0.02 = 1440)
        r_s1 = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #1",
                "period_start": "2026-02-01",
                "period_end": "2026-03-01",
                "amount": 80000.0,
            },
        )
        assert r_s1.status_code == 201
        sal1_id = r_s1.json()["sal"]["id"]
        assert r_s1.json()["sal"]["status"] == "calculated"
        assert r_s1.json()["sal"]["variation_percent"] == 5.0
        assert r_s1.json()["sal"]["revision_amount"] == 1440.0

        # 4. Crea SAL #2 (manca 2026-04 -> waiting_data)
        r_s2 = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #2",
                "period_start": "2026-04-01",
                "period_end": "2026-04-01",
                "amount": 50000.0,
            },
        )
        assert r_s2.status_code == 201
        sal2_id = r_s2.json()["sal"]["id"]
        assert r_s2.json()["sal"]["status"] == "waiting_data"

        # 5. Summary & listing
        r_list = client.get(f"/api/v1/cases/{case_id}/works-sals")
        assert r_list.status_code == 200
        body = r_list.json()
        assert body["summary"]["sals_count"] == 2
        assert body["summary"]["total_sal_amount"] == 130000.0
        assert body["summary"]["progress_percent"] == 65.0
        assert body["summary"]["total_revision_amount"] == 1440.0

        # 6. Approvazione SAL #1 -> immutabile (409 su PATCH e DELETE)
        r_app = client.post(
            f"/api/v1/cases/{case_id}/works-sals/{sal1_id}/approve",
            json={"approved_by": "RUP Rossi"},
        )
        assert r_app.status_code == 200
        assert r_app.json()["sal"]["status"] == "approved"
        r_patch_locked = client.patch(
            f"/api/v1/cases/{case_id}/works-sals/{sal1_id}", json={"amount": 90000.0}
        )
        assert r_patch_locked.status_code == 409
        r_del_locked = client.delete(f"/api/v1/cases/{case_id}/works-sals/{sal1_id}")
        assert r_del_locked.status_code == 409

        # 7. Refresh SDMX + recalculate-all promuove SAL #2 da waiting_data a calculated
        from app.api.v1 import indices as indices_api
        from app.services import works_sal_service

        monkeypatch.setattr(indices_api, "_fetch_sdmx_csv", lambda _url: "CSV")

        def _fake_import(_content, sess, group_key="", freq_param=""):
            sess.add(
                IndexObservation(
                    series_id=sid, ref_period=date(2026, 4, 1), value=108.0, is_definitive=True
                )
            )
            sess.commit()
            return {"added": 1, "updated": 0}

        monkeypatch.setattr("app.services.indices_import.import_sdmx_content", _fake_import)
        assert hasattr(works_sal_service, "refresh_and_recalculate_sals")
        r_ref = client.post(f"/api/v1/cases/{case_id}/works-sals/refresh-and-recalculate")
        assert r_ref.status_code == 200
        s2_after = next(s for s in r_ref.json()["sals"] if s["id"] == sal2_id)
        assert s2_after["status"] == "calculated"
        assert s2_after["variation_percent"] == 8.0
        assert s2_after["revision_amount"] == 2250.0  # 50000 * 0.90 * (0.08 - 0.03)

        # 8. Report V2 con sal_id mostra SAL selezionata + base_100_indices
        r_rep = client.get(f"/api/v1/report/v2/cases/{case_id}?sal_id={sal2_id}")
        assert r_rep.status_code == 200
        sec_idx = next(s["data"] for s in r_rep.json()["sections"] if s["title"] == "Indici ISTAT")
        sec_calc = next(
            s["data"] for s in r_rep.json()["sections"] if s["title"] == "Risultato Calcolo"
        )
        assert sec_idx["works_sal_mode"] is True
        assert sec_idx["base_100_indices"][0]["raw_base_value"] == 100.0
        assert sec_calc["active_sal_id"] == sal2_id
        assert sec_calc["revision_amount"] == 2250.0

        # 9. Cambio config wizard -> SAL #1 approved resta invariata, SAL #2 diventa planned
        client.put(
            f"/api/v1/cases/{case_id}/wizard-v2",
            json={
                "current_step": 5,
                "contract_type": "works",
                "tol_selections": [{"code": tol_code, "weight": 100.0}],
                "amount": 200000.0,
                "base_period": "2026-02-01",
                "indices_config": {"type": "single", "single_series_id": sid},
            },
        )
        r_after_cfg = client.get(f"/api/v1/cases/{case_id}/works-sals").json()["sals"]
        by_id = {s["id"]: s for s in r_after_cfg}
        assert by_id[sal1_id]["status"] == "approved"
        assert by_id[sal2_id]["status"] == "planned"

        # 10. Riapertura SAL #1 con audit log + void SAL #2 + delete SAL #2
        r_reopen = client.post(
            f"/api/v1/cases/{case_id}/works-sals/{sal1_id}/reopen",
            json={"motivation": "Verifica RUP"},
        )
        assert r_reopen.status_code == 200
        assert r_reopen.json()["sal"]["status"] == "calculated"
        audit_row = (
            db.query(AuditLog)
            .filter(
                AuditLog.case_id == uuid.UUID(case_id),
                AuditLog.event_type == "works_sal.reopened",
            )
            .first()
        )
        assert audit_row is not None
        r_void = client.post(
            f"/api/v1/cases/{case_id}/works-sals/{sal2_id}/void",
            json={"reason": "SAL errata"},
        )
        assert r_void.status_code == 200
        r_del_sal2 = client.delete(f"/api/v1/cases/{case_id}/works-sals/{sal2_id}")
        assert r_del_sal2.status_code == 204

        # 11. Eliminazione pratica con FK circolare works_sal <-> revision_result va a buon fine
        r_del = client.delete(f"/api/v1/cases/{case_id}")
        assert r_del.status_code == 204
        case_ids.clear()
    finally:
        for cid in case_ids:
            client.delete(f"/api/v1/cases/{cid}")
        _cleanup_series(db, [sid], [tol_code])


def test_legacy_works_single_result_migration_and_scheduler_tick(client, db):
    """Verifica migrazione pratica v1.4.x + passata scheduler su WorksSal waiting_data."""
    sid = _seed_series(
        db,
        [
            (date(2025, 1, 1), 100.0, True),
            (date(2025, 2, 1), 105.0, True),
            (date(2025, 3, 1), 107.0, True),
        ],
    )
    case = CaseFile(title="Legacy Works Single", status="completed", current_step=5)
    db.add(case)
    db.flush()
    case_id = case.id
    db.add(
        ContractContext(
            case_id=case_id,
            contract_type="works",
            amount_subject_to_revision=120000.0,
            contract_amount_total=120000.0,
        )
    )
    db.add(
        WizardAnswer(
            case_id=case_id,
            step=0,
            field_key="wizard_v2_state",
            field_value=json.dumps(
                {
                    "current_step": 5,
                    "contract_type": "works",
                    "works_pre_tol": True,
                    "amount": 120000.0,
                    "base_period": "2025-01-01",
                    "comparison_period": "2025-03-01",
                    "indices_config": {"type": "single", "single_series_id": sid},
                }
            ),
        )
    )
    db.add(
        RevisionResult(
            case_id=case_id,
            variation_percent=7.0,
            threshold_percent=3.0,
            excess_percent=4.0,
            recognition_percent=90.0,
            revision_amount=4320.0,
        )
    )
    db.commit()

    try:
        # 1. Prima della migrazione report segnala legacy_works_single_result
        r_leg = client.get(f"/api/v1/report/v2/cases/{case_id}")
        assert r_leg.status_code == 200
        calc_leg = next(
            s["data"] for s in r_leg.json()["sections"] if s["title"] == "Risultato Calcolo"
        )
        assert calc_leg["legacy_works_single_result"] is True

        # 2. Migrazione a multi-SAL
        r_mig = client.post(f"/api/v1/cases/{case_id}/works-sals/migrate-legacy")
        assert r_mig.status_code == 200
        assert r_mig.json()["migrated_count"] == 1
        assert len(r_mig.json()["sals"]) == 1

        # 3. Crea SAL waiting_data con periodo scaduto (<= today) e testa run_due scheduler
        r_w = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL Apr 2025",
                "period_start": "2025-04-01",
                "period_end": "2025-04-01",
                "amount": 30000.0,
            },
        )
        assert r_w.status_code == 201
        assert r_w.json()["sal"]["status"] == "waiting_data"
        sal_w_id = r_w.json()["sal"]["id"]

        db.add(
            IndexObservation(
                series_id=sid, ref_period=date(2025, 4, 1), value=109.0, is_definitive=True
            )
        )
        db.commit()

        sched_res = process_waiting_works_sals(db)
        assert sched_res["queries_failed"] == 0
        assert any(d.get("works_case") == str(case_id) for d in sched_res["details"])

        r_after = client.get(f"/api/v1/cases/{case_id}/works-sals").json()["sals"]
        migrated_w = next(s for s in r_after if s["id"] == sal_w_id)
        assert migrated_w["status"] == "calculated"
        assert migrated_w["variation_percent"] == 9.0
    finally:
        client.delete(f"/api/v1/cases/{case_id}")
        _cleanup_series(db, [sid])
