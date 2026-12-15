"""Test suite completa per metodologia alternativa Tabella C (Allegato II.2-bis, Art. 5 c. 5)."""

from __future__ import annotations

import uuid
from datetime import date

from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries
from app.models.tol import TolIndexSeries, TolMaster
from app.services.revision_calculation_v2 import calculate_works_sal_tabella_c_revision


def _seed_series(
    db,
    values_by_month: list[tuple[date, float, bool]],
    *,
    sid: str | None = None,
) -> str:
    series_id = sid or f"TC_{uuid.uuid4().hex[:8]}"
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


def _cleanup_series(db, series_ids: list[str], tol_codes: list[str] | None = None) -> None:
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


def test_tabella_c_dual_condition_all_scenarios(db):
    """Tabella C p. 1 lett. f & p. 2: attivazione IS progetto + ISSAL, plurimensile, segni."""
    mo = date(2026, 1, 1)
    m_feb = date(2026, 2, 1)
    m_mar = date(2026, 3, 1)
    m_apr = date(2026, 4, 1)
    m_may = date(2026, 5, 1)

    # S1: lineare moderato (+2% feb, +4% mar, +6% apr, -4% may)
    s1 = _seed_series(
        db,
        [
            (mo, 100.0, True),
            (m_feb, 102.0, True),
            (m_mar, 104.0, True),
            (m_apr, 106.0, True),
            (m_may, 96.0, True),
        ],
    )
    # S2: alta crescita / crollo (+5% feb, +1% mar, +1% apr, -6% may)
    s2 = _seed_series(
        db,
        [
            (mo, 100.0, True),
            (m_feb, 105.0, True),
            (m_mar, 101.0, True),
            (m_apr, 101.0, True),
            (m_may, 94.0, True),
        ],
    )
    # S_small: TOL <= 4% nel progetto (peso 3%) con escursione estrema
    s_small = _seed_series(
        db,
        [
            (mo, 100.0, True),
            (m_feb, 90.0, True),
            (m_mar, 120.0, True),
            (m_apr, 150.0, True),
            (m_may, 140.0, True),
        ],
    )
    # S_low: moderato +1.5% in apr
    s_low = _seed_series(
        db,
        [
            (mo, 100.0, True),
            (m_feb, 101.0, True),
            (m_mar, 101.5, True),
            (m_apr, 101.5, True),
            (m_may, 104.0, True),
        ],
    )
    all_sids = [s1, s2, s_small, s_low]

    try:
        # Progetto comprende s1 (47%), s2 (50%), s_small (3% <= 4%, inclusa per Tab. C p. 2)
        proj = [
            {"tol_code": "T1", "series_id": s1, "weight": 47.0},
            {"tol_code": "T2", "series_id": s2, "weight": 50.0},
            {"tol_code": "TS", "series_id": s_small, "weight": 3.0},
        ]

        # A) Aumento attivato su Feb (mensile):
        # IS_proj = 0.47*102 + 0.50*105 + 0.03*90 = 47.94 + 52.50 + 2.70 = 103.14 (+3.14% >= 3%)
        # SAL usa 80% s2 (105) + 20% s1 (102) => ISSAL = 84 + 20.4 = 104.40 (+4.40%)
        # Revisione su SAL_cpx=100k => 100k * 0.90 * (0.0440 - 0.03) = 1.260,00
        res_a = calculate_works_sal_tabella_c_revision(
            db=db,
            amount=100000.0,
            award_base_period=mo,
            sal_period_start=m_feb,
            sal_period_end=m_feb,
            project_components=proj,
            sal_components=[
                {"tol_code": "T2", "series_id": s2, "weight": 80.0},
                {"tol_code": "T1", "series_id": s1, "weight": 20.0},
                {"tol_code": "TS", "series_id": s_small, "weight": 0.0},
            ],
            tabella_c_motivation="Det. 12/2026",
        )
        assert res_a["calculation_method"] == "tabella_c"
        assert res_a["project_comparison_value"] == 103.14
        assert res_a["project_variation_percent"] == 3.14
        assert res_a["project_threshold_exceeded"] is True
        assert res_a["comparison_value"] == 104.4
        assert res_a["variation_percent"] == 4.4
        assert res_a["threshold_exceeded"] is True
        assert res_a["activation_status"] == "activated_increase"
        assert res_a["revision_amount"] == 1260.0
        assert res_a["revision_type"] == "aumento"

        # B) Indice di progetto NON supera +-3% su Mar -> 0 € anche con SAL > +3%!
        # Mar: 47%*104 + 50%*101 + 3%*120 = 48.88 + 50.50 + 3.60 = 102.98 (+2.98% < 3%)
        # SAL 100% T1 (104.00 => +4.00%): bloccata perche' progetto < 3%!
        res_b = calculate_works_sal_tabella_c_revision(
            db=db,
            amount=100000.0,
            award_base_period=mo,
            sal_period_start=m_mar,
            sal_period_end=m_mar,
            project_components=proj,
            sal_components=[{"tol_code": "T1", "series_id": s1, "weight": 100.0}],
        )
        assert res_b["project_variation_percent"] == 2.98
        assert res_b["project_threshold_exceeded"] is False
        assert res_b["variation_percent"] == 4.0
        assert res_b["threshold_exceeded"] is False
        assert res_b["activation_status"] == "project_not_exceeded"
        assert res_b["revision_amount"] == 0.0

        # C) Indice progetto > +3% ma SAL specifico < +3% -> 0 €!
        # Apr con progetto (s1=106, s_low=101.5, s_small=150):
        # 50%*106 + 47%*101.5 + 3%*150 = 53 + 47.705 + 4.5 = 105.205 (+5.21%)
        # SAL solo s_low (101.50 => +1.50%) -> 0 €
        proj_c = [
            {"tol_code": "T1", "series_id": s1, "weight": 50.0},
            {"tol_code": "TL", "series_id": s_low, "weight": 47.0},
            {"tol_code": "TS", "series_id": s_small, "weight": 3.0},
        ]
        res_c = calculate_works_sal_tabella_c_revision(
            db=db,
            amount=100000.0,
            award_base_period=mo,
            sal_period_start=m_apr,
            sal_period_end=m_apr,
            project_components=proj_c,
            sal_components=[{"tol_code": "TL", "series_id": s_low, "weight": 100.0}],
        )
        assert res_c["project_threshold_exceeded"] is True
        assert res_c["threshold_exceeded"] is False
        assert res_c["activation_status"] == "sal_not_exceeded"
        assert res_c["revision_amount"] == 0.0

        # D) Segni discordi su May (progetto -4% con T2=-6% & T1=-4%, ma SAL solo TL=+4%) -> 0 €
        proj_d = [
            {"tol_code": "T2", "series_id": s2, "weight": 90.0},
            {"tol_code": "TL", "series_id": s_low, "weight": 10.0},
        ]
        # May: 0.90*94 + 0.10*104 = 84.6 + 10.4 = 95.00 (-5.00% <= -3%)
        # SAL 100% TL (+4.00%) -> sign_mismatch -> 0 €
        res_d = calculate_works_sal_tabella_c_revision(
            db=db,
            amount=100000.0,
            award_base_period=mo,
            sal_period_start=m_may,
            sal_period_end=m_may,
            project_components=proj_d,
            sal_components=[{"tol_code": "TL", "series_id": s_low, "weight": 100.0}],
        )
        assert res_d["project_variation_percent"] == -5.0
        assert res_d["variation_percent"] == 4.0
        assert res_d["activation_status"] == "sign_mismatch"
        assert res_d["revision_amount"] == 0.0

        # E) Diminuzione attivata (progetto -5% e SAL 100% T2 = -6%) -> -2.700,00
        # 100000 * 0.90 * (-0.06 + 0.03) = -2.700,00
        res_e = calculate_works_sal_tabella_c_revision(
            db=db,
            amount=100000.0,
            award_base_period=mo,
            sal_period_start=m_may,
            sal_period_end=m_may,
            project_components=proj_d,
            sal_components=[{"tol_code": "T2", "series_id": s2, "weight": 100.0}],
        )
        assert res_e["activation_status"] == "activated_decrease"
        assert res_e["threshold_exceeded"] is True
        assert res_e["revision_amount"] == -2700.0
        assert res_e["revision_type"] == "diminuzione"

        # F) Plurimensile (Feb-Mar): media su soli 2 mesi per progetto e SAL + blocco Pre-TOL
        # T1 mean(102, 104)=103.0; T2 mean(105, 101)=103.0; TS mean(90, 120)=105.0
        # IS_proj = 0.47*103 + 0.50*103 + 0.03*105 = 103.06 (+3.06%)
        # SAL = 50% T1 + 50% TS => 0.5*103 + 0.5*105 = 104.00 (+4.00%) -> 900,00
        res_f = calculate_works_sal_tabella_c_revision(
            db=db,
            amount=100000.0,
            award_base_period=mo,
            sal_period_start=m_feb,
            sal_period_end=m_mar,
            project_components=proj,
            sal_components=[
                {"tol_code": "T1", "series_id": s1, "weight": 50.0},
                {"tol_code": "TS", "series_id": s_small, "weight": 50.0},
            ],
        )
        assert res_f["sal_detail"]["sal_type"] == "plurimensile"
        assert res_f["project_variation_percent"] == 3.06
        assert res_f["variation_percent"] == 4.0
        assert res_f["revision_amount"] == 900.0

        res_pre = calculate_works_sal_tabella_c_revision(
            db=db,
            amount=100000.0,
            award_base_period=mo,
            sal_period_start=m_feb,
            sal_period_end=m_feb,
            project_components=proj,
            sal_components=[{"tol_code": "T1", "series_id": s1, "weight": 100.0}],
            works_pre_tol=True,
        )
        assert "error" in res_pre
    finally:
        _cleanup_series(db, all_sids)


def test_tabella_c_api_lifecycle_amounts_and_immutability(client, db):
    """Ciclo API completo Tabella C: wizard, mode=amounts, Report V2 e blocco Art. 5 c. 5."""
    s_a = _seed_series(
        db, [(date(2026, 1, 1), 100.0, True), (date(2026, 2, 1), 106.0, True)]
    )
    s_b = _seed_series(
        db, [(date(2026, 1, 1), 100.0, True), (date(2026, 2, 1), 102.0, True)]
    )
    s_c = _seed_series(
        db, [(date(2026, 1, 1), 100.0, True), (date(2026, 2, 1), 104.0, True)]
    )
    tol_a = f"TCA_{uuid.uuid4().hex[:5]}"
    tol_b = f"TCB_{uuid.uuid4().hex[:5]}"
    tol_c = f"TCC_{uuid.uuid4().hex[:5]}"
    custom_tols = [tol_a, tol_b, tol_c]
    for seq, (tc, sid) in enumerate([(tol_a, s_a), (tol_b, s_b), (tol_c, s_c)], start=90):
        db.add(
            TolMaster(
                code=tc,
                sequence=seq,
                short_description=f"Test {tc}",
                full_description=f"Test full {tc}",
            )
        )
        db.flush()
        db.add(TolIndexSeries(tol_code=tc, series_id=sid, is_active=True))
    db.commit()

    case_id = None
    try:
        r_case = client.post("/api/v1/cases", json={"title": "Test Lavori Tabella C API"})
        assert r_case.status_code in (200, 201)
        case_id = r_case.json()["id"]

        # Progetto: 47% A (+6%), 50% B (+2%), 3% C (+4%) => IS_px = 49.82 + 51.0 + 3.12 = 103.94
        r_wiz = client.put(
            f"/api/v1/cases/{case_id}/wizard-v2",
            json={
                "current_step": 5,
                "contract_type": "works",
                "works_pre_tol": False,
                "works_calculation_method": "tabella_c",
                "tabella_c_motivation": "Det. a contrarre n. 42/2026",
                "tol_selections": [
                    {"code": tol_a, "weight": 47.0},
                    {"code": tol_b, "weight": 50.0},
                    {"code": tol_c, "weight": 3.0},
                ],
                "amount": 200000.0,
                "base_period": "2026-01-01",
            },
        )
        assert r_wiz.status_code == 200, r_wiz.text

        # Creazione SAL senza breakdown in Tabella C fallisce con 400
        r_missing = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL Senza TOL",
                "period_start": "2026-02-01",
                "period_end": "2026-02-01",
                "amount": 54000.0,
            },
        )
        assert r_missing.status_code == 400

        # SAL #1 con importi netti (€ 30.000 tol_a = 75%, € 10.000 tol_c = 25%, tol_b = 0)
        # L'importo SAL_cpx comprensivo di sicurezza (€ 4.000) e' € 54.000
        # ISSAL = 0.75 * 106 + 0.25 * 104 = 79.5 + 26.0 = 105.50 (+5.50%)
        # SAL_rpx = 54.000 * 0.90 * (0.0550 - 0.03) = 1.215,00
        r_s1 = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #1 Tabella C",
                "period_start": "2026-02-01",
                "period_end": "2026-02-01",
                "amount": 54000.0,
                "tol_breakdown": {
                    "mode": "amounts",
                    "items": [
                        {"tol_code": tol_a, "amount": 30000.0},
                        {"tol_code": tol_b, "amount": 0.0},
                        {"tol_code": tol_c, "amount": 10000.0},
                    ],
                },
            },
        )
        assert r_s1.status_code == 201, r_s1.text
        s1 = r_s1.json()["sal"]
        assert s1["calculation_method"] == "tabella_c"
        assert s1["project_variation_percent"] == 3.94
        assert s1["variation_percent"] == 5.5
        assert s1["revision_amount"] == 1215.0
        assert s1["tol_breakdown"]["total_net_amount"] == 40000.0
        weights_by_code = {i["tol_code"]: i["weight_percent"] for i in s1["tol_breakdown"]["items"]}
        assert weights_by_code[tol_a] == 75.0
        assert weights_by_code[tol_b] == 0.0
        assert weights_by_code[tol_c] == 25.0

        # Report V2 espone i dati Tabella C
        r_rep = client.get(f"/api/v1/report/v2/cases/{case_id}?sal_id={s1['id']}")
        assert r_rep.status_code == 200
        sections = {s["title"]: s["data"] for s in r_rep.json()["sections"]}
        assert sections["Dati Contratto"]["works_calculation_method"] == "tabella_c"
        assert sections["Parametri Normativi"]["works_calculation_method"] == "tabella_c"
        assert (
            sections["Parametri Normativi"]["tabella_c_motivation"]
            == "Det. a contrarre n. 42/2026"
        )
        assert sections["Risultato Calcolo"]["calculation_method"] == "tabella_c"
        assert sections["Risultato Calcolo"]["project_variation_percent"] == 3.94
        assert sections["Risultato Calcolo"]["activation_status"] == "activated_increase"

        # Approva SAL #1 -> cambio metodologia Tabella C -> Tabella B bloccato (409 Art. 5 c. 5)
        r_app = client.post(
            f"/api/v1/cases/{case_id}/works-sals/{s1['id']}/approve",
            json={"approved_by": "RUP Bianchi"},
        )
        assert r_app.status_code == 200

        r_switch = client.put(
            f"/api/v1/cases/{case_id}/wizard-v2",
            json={
                "current_step": 2,
                "contract_type": "works",
                "works_pre_tol": False,
                "works_calculation_method": "tabella_b",
                "tol_selections": [
                    {"code": tol_a, "weight": 47.0},
                    {"code": tol_b, "weight": 50.0},
                    {"code": tol_c, "weight": 3.0},
                ],
                "amount": 200000.0,
                "base_period": "2026-01-01",
            },
        )
        assert r_switch.status_code == 409

        # Riapri SAL #1 prima della pulizia
        client.post(
            f"/api/v1/cases/{case_id}/works-sals/{s1['id']}/reopen",
            json={"motivation": "Pulizia test"},
        )
    finally:
        if case_id:
            client.delete(f"/api/v1/cases/{case_id}")
        _cleanup_series(db, [s_a, s_b, s_c], custom_tols)
