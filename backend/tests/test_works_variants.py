"""Test suite per varianti in corso d'opera dei lavori (Art. 7 Allegato II.2-bis)."""

from __future__ import annotations

import uuid
from datetime import date

from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries
from app.models.tol import TolIndexSeries, TolMaster


def _seed_series(
    db,
    values_by_month: list[tuple[date, float, bool]],
    *,
    sid: str | None = None,
) -> str:
    series_id = sid or f"VAR_{uuid.uuid4().hex[:8]}"
    db.add(
        IndexSeries(
            id=series_id,
            name=f"Serie {series_id}",
            source="TEST",
            normative_category="TOL",
            frequency="monthly",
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


def _seed_custom_tols(db, specs: list[tuple[str, str]]) -> None:
    for seq, (code, sid) in enumerate(specs, start=80):
        db.add(
            TolMaster(
                code=code,
                sequence=seq,
                short_description=f"Test {code}",
                full_description=f"Declaratoria test {code}",
            )
        )
        db.flush()
        db.add(TolIndexSeries(tol_code=code, series_id=sid, is_active=True))
    db.commit()


def _cleanup(db, series_ids: list[str], tol_codes: list[str]) -> None:
    if tol_codes:
        db.query(TolIndexSeries).filter(TolIndexSeries.tol_code.in_(tol_codes)).delete(
            synchronize_session=False
        )
        db.query(TolMaster).filter(TolMaster.code.in_(tol_codes)).delete(
            synchronize_session=False
        )
    if series_ids:
        db.query(IndexObservation).filter(IndexObservation.series_id.in_(series_ids)).delete(
            synchronize_session=False
        )
        db.query(IndexSeries).filter(IndexSeries.id.in_(series_ids)).delete(
            synchronize_session=False
        )
    db.commit()


def test_variants_quantitative_vs_qualitative_and_pre_tol_validation(client, db):
    """Art. 7 c. 1 lett. a-b: regole quantitative vs qualitative, cronologia e blocco Pre-TOL."""
    s_a = _seed_series(db, [(date(2026, 1, 1), 100.0, True), (date(2026, 2, 1), 104.0, True)])
    s_b = _seed_series(db, [(date(2026, 1, 1), 100.0, True), (date(2026, 2, 1), 105.0, True)])
    s_c = _seed_series(db, [(date(2026, 1, 1), 100.0, True), (date(2026, 2, 1), 108.0, True)])
    tol_a = f"VQA_{uuid.uuid4().hex[:5]}"
    tol_b = f"VQB_{uuid.uuid4().hex[:5]}"
    tol_c = f"VQC_{uuid.uuid4().hex[:5]}"
    tols = [tol_a, tol_b, tol_c]
    _seed_custom_tols(db, [(tol_a, s_a), (tol_b, s_b), (tol_c, s_c)])

    case_ids: list[str] = []
    try:
        # 1. Pre-TOL rifiuta creazione variante
        r_pre = client.post("/api/v1/cases", json={"title": "Pre-TOL No Varianti"})
        assert r_pre.status_code in (200, 201)
        pre_id = r_pre.json()["id"]
        case_ids.append(pre_id)
        assert (
            client.put(
                f"/api/v1/cases/{pre_id}/wizard-v2",
                json={
                    "current_step": 5,
                    "contract_type": "works",
                    "works_pre_tol": True,
                    "amount": 100000.0,
                    "base_period": "2026-01-01",
                    "indices_config": {"type": "single", "single_series_id": s_a},
                },
            ).status_code
            == 200
        )
        r_pre_var = client.post(
            f"/api/v1/cases/{pre_id}/works-variants",
            json={
                "variant_type": "quantitative",
                "approval_date": "2026-02-01",
                "tol_selections": [{"code": tol_a, "weight": 100.0}],
            },
        )
        assert r_pre_var.status_code == 400

        # 2. Caso TOL con Originaria [tol_a 60%, tol_b 40%]
        r_case = client.post("/api/v1/cases", json={"title": "Test Validazione Varianti Art. 7"})
        assert r_case.status_code in (200, 201)
        cid = r_case.json()["id"]
        case_ids.append(cid)
        assert (
            client.put(
                f"/api/v1/cases/{cid}/wizard-v2",
                json={
                    "current_step": 5,
                    "contract_type": "works",
                    "works_pre_tol": False,
                    "tol_selections": [
                        {"code": tol_a, "weight": 60.0},
                        {"code": tol_b, "weight": 40.0},
                    ],
                    "amount": 200000.0,
                    "base_period": "2026-01-01",
                },
            ).status_code
            == 200
        )

        # Quantitativa NON puo' aggiungere tol_c
        r_bad_quant = client.post(
            f"/api/v1/cases/{cid}/works-variants",
            json={
                "variant_type": "quantitative",
                "approval_date": "2026-03-01",
                "tol_selections": [
                    {"code": tol_a, "weight": 50.0},
                    {"code": tol_b, "weight": 30.0},
                    {"code": tol_c, "weight": 20.0},
                ],
            },
        )
        assert r_bad_quant.status_code == 400
        assert "quantitativa" in r_bad_quant.json()["detail"].lower()

        # Qualitativa senza nuove TOL fallisce
        r_bad_qual = client.post(
            f"/api/v1/cases/{cid}/works-variants",
            json={
                "variant_type": "qualitative",
                "approval_date": "2026-03-01",
                "tol_selections": [
                    {"code": tol_a, "weight": 30.0},
                    {"code": tol_b, "weight": 70.0},
                ],
            },
        )
        assert r_bad_qual.status_code == 400
        assert "qualitativa" in r_bad_qual.json()["detail"].lower()

        # Data precedente ad aggiudicazione fallisce
        r_bad_date = client.post(
            f"/api/v1/cases/{cid}/works-variants",
            json={
                "variant_type": "quantitative",
                "approval_date": "2025-12-15",
                "tol_selections": [
                    {"code": tol_a, "weight": 30.0},
                    {"code": tol_b, "weight": 70.0},
                ],
            },
        )
        assert r_bad_date.status_code == 400

        # Variante #1 quantitativa valida
        r_v1 = client.post(
            f"/api/v1/cases/{cid}/works-variants",
            json={
                "label": "Variante #1 Quantitativa",
                "variant_type": "quantitative",
                "approval_date": "2026-03-01",
                "approval_reference": "Det. 10/2026",
                "new_contract_amount": 250000.0,
                "tol_selections": [
                    {"code": tol_a, "weight": 20.0},
                    {"code": tol_b, "weight": 80.0},
                ],
            },
        )
        assert r_v1.status_code == 201, r_v1.text
        assert r_v1.json()["variant"]["sequence_no"] == 1
        assert r_v1.json()["summary"]["effective_contract_amount"] == 250000.0

        # Variante #2 con data anteriore a Variante #1 fallisce
        r_v2_old = client.post(
            f"/api/v1/cases/{cid}/works-variants",
            json={
                "variant_type": "qualitative",
                "approval_date": "2026-02-15",
                "tol_selections": [
                    {"code": tol_a, "weight": 20.0},
                    {"code": tol_b, "weight": 30.0},
                    {"code": tol_c, "weight": 50.0},
                ],
            },
        )
        assert r_v2_old.status_code == 400

        # Variante #2 qualitativa valida
        r_v2 = client.post(
            f"/api/v1/cases/{cid}/works-variants",
            json={
                "variant_type": "qualitative",
                "approval_date": "2026-04-01",
                "tol_selections": [
                    {"code": tol_a, "weight": 20.0},
                    {"code": tol_b, "weight": 30.0},
                    {"code": tol_c, "weight": 50.0},
                ],
            },
        )
        assert r_v2.status_code == 201, r_v2.text
        assert r_v2.json()["variant"]["added_tol_codes"] == [tol_c]
    finally:
        for cid in case_ids:
            client.delete(f"/api/v1/cases/{cid}")
        _cleanup(db, [s_a, s_b, s_c], tols)


def test_variants_art7_c2_preserves_approved_and_updates_subsequent_tabella_b(client, db):
    """Art. 7 c. 2: SAL approvate invariate, successive ricalcolate, Report V2 e blocco 409."""
    s_a = _seed_series(
        db,
        [
            (date(2026, 1, 1), 100.0, True),
            (date(2026, 2, 1), 104.0, True),
            (date(2026, 4, 1), 104.0, True),
        ],
    )
    s_b = _seed_series(
        db,
        [
            (date(2026, 1, 1), 100.0, True),
            (date(2026, 2, 1), 106.0, True),
            (date(2026, 4, 1), 106.0, True),
        ],
    )
    s_c = _seed_series(
        db,
        [
            (date(2026, 1, 1), 100.0, True),
            (date(2026, 2, 1), 110.0, True),
            (date(2026, 4, 1), 110.0, True),
        ],
    )
    tol_a = f"VBA_{uuid.uuid4().hex[:5]}"
    tol_b = f"VBB_{uuid.uuid4().hex[:5]}"
    tol_c = f"VBC_{uuid.uuid4().hex[:5]}"
    tols = [tol_a, tol_b, tol_c]
    _seed_custom_tols(db, [(tol_a, s_a), (tol_b, s_b), (tol_c, s_c)])

    case_id = None
    try:
        r_case = client.post("/api/v1/cases", json={"title": "Test Art. 7 Tabella B"})
        assert r_case.status_code in (200, 201)
        case_id = r_case.json()["id"]

        # Originaria: 50% tol_a (104), 50% tol_b (106) => IS = 105.00 (+5%)
        assert (
            client.put(
                f"/api/v1/cases/{case_id}/wizard-v2",
                json={
                    "current_step": 5,
                    "contract_type": "works",
                    "works_pre_tol": False,
                    "tol_selections": [
                        {"code": tol_a, "weight": 50.0},
                        {"code": tol_b, "weight": 50.0},
                    ],
                    "amount": 200000.0,
                    "base_period": "2026-01-01",
                },
            ).status_code
            == 200
        )

        # SAL #1 (Feb): +5% -> 100k * 0.9 * 2% = 1.800,00 -> APPROVA
        r_s1 = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #1",
                "period_start": "2026-02-01",
                "period_end": "2026-02-01",
                "amount": 100000.0,
            },
        )
        assert r_s1.status_code == 201
        s1_id = r_s1.json()["sal"]["id"]
        assert r_s1.json()["sal"]["revision_amount"] == 1800.0
        assert (
            client.post(
                f"/api/v1/cases/{case_id}/works-sals/{s1_id}/approve",
                json={"approved_by": "RUP Rossi"},
            ).status_code
            == 200
        )

        # SAL #2 (Apr, ancora aperta): inizialmente su Originaria = 1.800,00
        r_s2 = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #2",
                "period_start": "2026-04-01",
                "period_end": "2026-04-01",
                "amount": 100000.0,
            },
        )
        assert r_s2.status_code == 201
        s2_id = r_s2.json()["sal"]["id"]
        assert r_s2.json()["sal"]["revision_amount"] == 1800.0

        # Variante #1 qualitativa (appr. 15/03/2026): 20% A (104), 20% B (106), 60% C (110)
        # Nuovo IS_px (Apr, Base 100 a Gen) = 20.8 + 21.2 + 66.0 = 108.00 (+8%)
        # SAL #2 ricalcolata: 100k * 0.9 * (8% - 3%) = 4.500,00!
        # SAL #1 approvata resta 1.800,00 e variant_id=None!
        r_var = client.post(
            f"/api/v1/cases/{case_id}/works-variants",
            json={
                "label": "Variante #1",
                "variant_type": "qualitative",
                "approval_date": "2026-03-15",
                "approval_reference": "Det. 99/2026",
                "new_contract_amount": 250000.0,
                "tol_selections": [
                    {"code": tol_a, "weight": 20.0},
                    {"code": tol_b, "weight": 20.0},
                    {"code": tol_c, "weight": 60.0},
                ],
            },
        )
        assert r_var.status_code == 201, r_var.text
        var_body = r_var.json()
        var1_id = var_body["variant"]["id"]
        assert var_body["recalculated_count"] == 1
        assert var_body["summary"]["contract_amount"] == 200000.0
        assert var_body["summary"]["effective_contract_amount"] == 250000.0
        assert var_body["summary"]["progress_percent"] == 80.0

        sals_by_id = {s["id"]: s for s in var_body["sals"]}
        assert sals_by_id[s1_id]["status"] == "approved"
        assert sals_by_id[s1_id]["variant_id"] is None
        assert sals_by_id[s1_id]["revision_amount"] == 1800.0

        assert sals_by_id[s2_id]["status"] == "calculated"
        assert sals_by_id[s2_id]["variant_id"] == var1_id
        assert sals_by_id[s2_id]["variant_sequence_no"] == 1
        assert sals_by_id[s2_id]["variation_percent"] == 8.0
        assert sals_by_id[s2_id]["revision_amount"] == 4500.0

        # Report V2 per SAL #2 espone variante, base 100 a 3 TOL e step 0 annotato
        r_rep = client.get(f"/api/v1/report/v2/cases/{case_id}?sal_id={s2_id}")
        assert r_rep.status_code == 200
        secs = {s["title"]: s["data"] for s in r_rep.json()["sections"]}
        assert len(secs["Classificazione"]["variants"]) == 1
        assert secs["Classificazione"]["variants"][0]["added_tol_codes"] == [tol_c]
        assert secs["Importi e Date"]["effective_contract_amount"] == 250000.0
        assert len(secs["Indici ISTAT"]["base_100_indices"]) == 3
        assert secs["Indici ISTAT"]["active_variant"]["id"] == var1_id
        assert secs["Risultato Calcolo"]["active_sal_variant"]["id"] == var1_id

        # Approva SAL #2 -> Variante #1 diventa immodificabile (409 su PATCH e DELETE)
        assert (
            client.post(
                f"/api/v1/cases/{case_id}/works-sals/{s2_id}/approve",
                json={"approved_by": "RUP Rossi"},
            ).status_code
            == 200
        )
        r_patch_locked = client.patch(
            f"/api/v1/cases/{case_id}/works-variants/{var1_id}",
            json={"label": "Modifica illecita"},
        )
        assert r_patch_locked.status_code == 409
        r_del_locked = client.delete(f"/api/v1/cases/{case_id}/works-variants/{var1_id}")
        assert r_del_locked.status_code == 409

        # SAL #3 con override esplicito a Originaria nonostante approval_date <= period_start
        r_s3 = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #3 Override Originaria",
                "period_start": "2026-04-01",
                "period_end": "2026-04-01",
                "amount": 50000.0,
                "variant_id": None,
                "variant_override": True,
            },
        )
        assert r_s3.status_code == 201
        assert r_s3.json()["sal"]["variant_override"] is True
        assert r_s3.json()["sal"]["variant_id"] is None
        assert r_s3.json()["sal"]["variation_percent"] == 5.0
        assert r_s3.json()["sal"]["revision_amount"] == 900.0

        # Riapri SAL approvate prima di pulizia in finally
        for sid_app in (s1_id, s2_id):
            client.post(
                f"/api/v1/cases/{case_id}/works-sals/{sid_app}/reopen",
                json={"motivation": "Pulizia test"},
            )
    finally:
        if case_id:
            client.delete(f"/api/v1/cases/{case_id}")
        _cleanup(db, [s_a, s_b, s_c], tols)


def test_variants_with_tabella_c_qualitative_and_issal_breakdown(client, db):
    """Art. 7 + Tabella C: dopo variante qualitativa il SAL può rendicontare le nuove TOL."""
    s_a = _seed_series(
        db,
        [(date(2026, 1, 1), 100.0, True), (date(2026, 3, 1), 104.0, True)],
    )
    s_b = _seed_series(
        db,
        [(date(2026, 1, 1), 100.0, True), (date(2026, 3, 1), 102.0, True)],
    )
    s_c = _seed_series(
        db,
        [(date(2026, 1, 1), 100.0, True), (date(2026, 3, 1), 110.0, True)],
    )
    tol_a = f"VCA_{uuid.uuid4().hex[:5]}"
    tol_b = f"VCB_{uuid.uuid4().hex[:5]}"
    tol_c = f"VCC_{uuid.uuid4().hex[:5]}"
    tols = [tol_a, tol_b, tol_c]
    _seed_custom_tols(db, [(tol_a, s_a), (tol_b, s_b), (tol_c, s_c)])

    case_id = None
    try:
        r_case = client.post("/api/v1/cases", json={"title": "Test Art. 7 + Tabella C"})
        assert r_case.status_code in (200, 201)
        case_id = r_case.json()["id"]

        assert (
            client.put(
                f"/api/v1/cases/{case_id}/wizard-v2",
                json={
                    "current_step": 5,
                    "contract_type": "works",
                    "works_pre_tol": False,
                    "works_calculation_method": "tabella_c",
                    "tabella_c_motivation": "Det. 7/2026",
                    "determina_reference": "Det. 7 del 05/01/2026",
                    "clause_reference": "Art. 20 CSA",
                    "tender_docs_tabella_c_explicit": True,
                    "tol_selections": [
                        {"code": tol_a, "weight": 70.0},
                        {"code": tol_b, "weight": 30.0},
                    ],
                    "amount": 200000.0,
                    "base_period": "2026-01-01",
                },
            ).status_code
            == 200
        )

        # Variante #1 qualitativa (appr. 01/03/2026) introduce tol_c:
        # Progetto post-variante = 40% A (104), 20% B (102), 40% C (110) => IS = 106.00 (+6%)
        r_v1 = client.post(
            f"/api/v1/cases/{case_id}/works-variants",
            json={
                "label": "Variante #1 Qualitativa",
                "variant_type": "qualitative",
                "approval_date": "2026-03-01",
                "tol_selections": [
                    {"code": tol_a, "weight": 40.0},
                    {"code": tol_b, "weight": 20.0},
                    {"code": tol_c, "weight": 40.0},
                ],
            },
        )
        assert r_v1.status_code == 201, r_v1.text
        var1_id = r_v1.json()["variant"]["id"]

        # SAL Mar: rendiconta tol_c (80k) e tol_a (20k) => 80%/20% => ISSAL = 88 + 20.8 = 108.80
        # Revisione su SAL_cpx=100k => 100k * 0.9 * (8.80% - 3%) = 5.220,00
        r_sal = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #1 Post-Variante",
                "period_start": "2026-03-01",
                "period_end": "2026-03-01",
                "amount": 100000.0,
                "tol_breakdown": {
                    "mode": "amounts",
                    "items": [
                        {"tol_code": tol_a, "amount": 20000.0},
                        {"tol_code": tol_b, "amount": 0.0},
                        {"tol_code": tol_c, "amount": 80000.0},
                    ],
                },
            },
        )
        assert r_sal.status_code == 201, r_sal.text
        sal = r_sal.json()["sal"]
        assert sal["calculation_method"] == "tabella_c"
        assert sal["variant_id"] == var1_id
        assert sal["project_variation_percent"] == 6.0
        assert sal["variation_percent"] == 8.8
        assert sal["revision_amount"] == 5220.0

        # Tabella C: vieta espunzione TOL o peso 0% sia in quantitativa che in qualitativa
        r_qual_drop = client.post(
            f"/api/v1/cases/{case_id}/works-variants",
            json={
                "label": "Qualitativa illegittima drop TOL",
                "variant_type": "qualitative",
                "approval_date": "2026-03-15",
                "tol_selections": [
                    {"code": tol_a, "weight": 60.0},
                    {"code": tol_c, "weight": 40.0},
                ],
            },
        )
        assert r_qual_drop.status_code == 400

        r_quant_zero = client.post(
            f"/api/v1/cases/{case_id}/works-variants",
            json={
                "label": "Quantitativa illegittima peso zero",
                "variant_type": "quantitative",
                "approval_date": "2026-03-15",
                "tol_selections": [
                    {"code": tol_a, "weight": 60.0},
                    {"code": tol_b, "weight": 0.0},
                    {"code": tol_c, "weight": 40.0},
                ],
            },
        )
        assert r_quant_zero.status_code == 400
    finally:
        if case_id:
            client.delete(f"/api/v1/cases/{case_id}")
        _cleanup(db, [s_a, s_b, s_c], tols)
