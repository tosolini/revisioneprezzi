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
                "determina_reference": "Det. a contrarre n. 42 del 15/01/2026",
                "clause_reference": "Art. 28 CSA",
                "tender_docs_tabella_c_explicit": True,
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


def test_tabella_c_exact_threshold_zero_revision_type_is_none(db):
    """Al confine esatto +3,00% revision_amount == 0 non deve marcare 'diminuzione'."""
    s_a = _seed_series(db, [(date(2026, 1, 1), 100.0, True), (date(2026, 2, 1), 103.0, True)])
    try:
        res = calculate_works_sal_tabella_c_revision(
            db=db,
            amount=100000.0,
            award_base_period=date(2026, 1, 1),
            sal_period_start=date(2026, 2, 1),
            sal_period_end=date(2026, 2, 1),
            project_components=[{"tol_code": "T1", "series_id": s_a, "weight": 100.0}],
            sal_components=[
                {"tol_code": "T1", "series_id": s_a, "weight": 100.0, "amount": 90000.0}
            ],
            strict_mode=True,
        )
        assert res["activation_status"] == "activated_increase"
        assert res["revision_amount"] == 0.0
        assert res["revision_type"] is None
    finally:
        _cleanup_series(db, [s_a])


def _make_minimal_xlsx(rows: list[list[object]]) -> bytes:
    import io
    import zipfile
    from xml.sax.saxutils import escape

    sheet_rows = []
    for r_i, row in enumerate(rows, start=1):
        cells = []
        for c_i, val in enumerate(row):
            col_ref = f"{chr(65 + c_i)}{r_i}"
            if isinstance(val, (int, float)):
                cells.append(f'<c r="{col_ref}"><v>{val}</v></c>')
            else:
                cells.append(
                    f'<c r="{col_ref}" t="inlineStr"><is><t>{escape(str(val))}</t></is></c>'
                )
        sheet_rows.append(f'<row r="{r_i}">{"".join(cells)}</row>')

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<sheetData>{"".join(sheet_rows)}</sheetData></worksheet>'
    )
    wb_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="CME" sheetId="1" r:id="rId1"/></sheets></workbook>'
    )
    wb_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet1.xml"/></Relationships>'
    )
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="xl/workbook.xml"/></Relationships>'
    )
    ct_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" '
        'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument'
        '.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument'
        '.spreadsheetml.worksheet+xml"/>'
        '</Types>'
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", ct_xml)
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("xl/workbook.xml", wb_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", wb_rels)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return buf.getvalue()


def test_tabella_c_cme_psc_cumulative_sal_and_report_separation(client, db):
    """CME (CSV+XLSX), ripartizione PSC, base_tender vs post-ribasso, SAL cumulativo e Report V2."""
    s_a = _seed_series(
        db,
        [
            (date(2026, 1, 1), 100.0, True),
            (date(2026, 2, 1), 106.0, True),
            (date(2026, 3, 1), 108.0, True),
        ],
    )
    s_b = _seed_series(
        db,
        [
            (date(2026, 1, 1), 100.0, True),
            (date(2026, 2, 1), 102.0, True),
            (date(2026, 3, 1), 102.0, True),
        ],
    )
    tol_a = f"CMA_{uuid.uuid4().hex[:5].upper()}"
    tol_b = f"CMB_{uuid.uuid4().hex[:5].upper()}"
    for seq, (tc, sid) in enumerate([(tol_a, s_a), (tol_b, s_b)], start=110):
        db.add(
            TolMaster(
                code=tc,
                sequence=seq,
                short_description=f"Desc {tc}",
                full_description=f"Full {tc}",
            )
        )
        db.flush()
        db.add(TolIndexSeries(tol_code=tc, series_id=sid, is_active=True))
    db.commit()

    case_id = None
    try:
        r_case = client.post("/api/v1/cases", json={"title": "Test CME PSC Tabella C"})
        assert r_case.status_code in (200, 201)
        case_id = r_case.json()["id"]

        # Campi documentali Art. 5, c. 5 non bloccanti ai fini del calcolo (HTTP 200)
        r_no_mot = client.put(
            f"/api/v1/cases/{case_id}/wizard-v2",
            json={
                "current_step": 3,
                "contract_type": "works",
                "works_pre_tol": False,
                "works_calculation_method": "tabella_c",
                "tol_selections": [
                    {"code": tol_a, "weight": 80.0},
                    {"code": tol_b, "weight": 20.0},
                ],
                "amount": 100000.0,
                "base_period": "2026-01-01",
            },
        )
        assert r_no_mot.status_code == 200

        # Peso TOL == 0 resta bloccato in Tabella C (impatta il calcolo)
        r_zero_wt = client.put(
            f"/api/v1/cases/{case_id}/wizard-v2",
            json={
                "current_step": 3,
                "contract_type": "works",
                "works_pre_tol": False,
                "works_calculation_method": "tabella_c",
                "tabella_c_motivation": "Det. 1/2026",
                "determina_reference": "Det. 1 del 10/01/2026",
                "clause_reference": "Art. 12 CSA",
                "tender_docs_tabella_c_explicit": True,
                "tol_selections": [
                    {"code": tol_a, "weight": 100.0},
                    {"code": tol_b, "weight": 0.0},
                ],
                "amount": 100000.0,
                "base_period": "2026-01-01",
            },
        )
        assert r_zero_wt.status_code == 400

        # Verifica che anche con campi documentali parziali/vuoti il salvataggio resti ammesso
        base_tab_c_payload = {
            "current_step": 3,
            "contract_type": "works",
            "works_pre_tol": False,
            "works_calculation_method": "tabella_c",
            "tabella_c_motivation": "Det. 1/2026",
            "determina_reference": "Det. 1 del 10/01/2026",
            "clause_reference": "Art. 12 CSA",
            "tender_docs_tabella_c_explicit": True,
            "tol_selections": [
                {"code": tol_a, "weight": 80.0},
                {"code": tol_b, "weight": 20.0},
            ],
            "amount": 100000.0,
            "base_period": "2026-01-01",
        }
        assert (
            client.put(
                f"/api/v1/cases/{case_id}/wizard-v2",
                json={**base_tab_c_payload, "determina_reference": "   "},
            ).status_code
            == 200
        )
        assert (
            client.put(
                f"/api/v1/cases/{case_id}/wizard-v2",
                json={**base_tab_c_payload, "tender_docs_tabella_c_explicit": False},
            ).status_code
            == 200
        )
        assert (
            client.put(
                f"/api/v1/cases/{case_id}/wizard-v2",
                json={**base_tab_c_payload, "clause_reference": ""},
            ).status_code
            == 200
        )
        # Validazione boundary: oltre max_length=255 restituisce 422 (evita DataError 500)
        assert (
            client.put(
                f"/api/v1/cases/{case_id}/wizard-v2",
                json={**base_tab_c_payload, "clause_reference": "A" * 256},
            ).status_code
            == 422
        )
        assert (
            client.put(
                f"/api/v1/cases/{case_id}/wizard-v2",
                json={**base_tab_c_payload, "determina_reference": "D" * 256},
            ).status_code
            == 422
        )

        # Preview XLSX parse
        xlsx_bytes = _make_minimal_xlsx([
            [
                "Codice",
                "Descrizione",
                "U.M.",
                "Quantità",
                "Prezzo unitario",
                "Sicurezza PSC",
                "TOL",
            ],
            ["V.01", "Strutture c.a.", "mc", 100, 600, 3000, tol_a],
            ["V.02", "Finiture", "mq", 400, 100, 2000, tol_b],
        ])
        r_parse = client.post(
            f"/api/v1/cases/{case_id}/works-cme/parse",
            files={
                "file": (
                    "computo.xlsx",
                    xlsx_bytes,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
        )
        assert r_parse.status_code == 200, r_parse.text
        assert r_parse.json()["items_count"] == 2

        # Import CSV con sicurezza specifica e ribasso 10%
        csv_text = (
            "Codice;Descrizione;U.M.;Quantita;Prezzo_Unitario;Sicurezza_PSC;TOL\n"
            f"A1;Scavi e murature;mc;100;600,00;6000,00;{tol_a}\n"
            f"B1;Opere complementari;mq;400;100,00;4000,00;{tol_b}\n"
        ).encode("utf-8")
        r_imp = client.post(
            f"/api/v1/cases/{case_id}/works-cme/import?safety_costs_psc=10000&tender_discount_percent=10&psc_allocation_method=proportional&project_weight_basis=base_tender",
            files={"file": ("cme.csv", csv_text, "text/csv")},
        )
        assert r_imp.status_code == 200, r_imp.text
        imp_data = r_imp.json()
        assert imp_data["base_works_amount_total"] == 100000.0
        assert imp_data["safety_costs_psc_total"] == 10000.0
        assert imp_data["contract_total_amount"] == 100000.0  # 100k*0.9 + 10k
        allocs = {a["tol_code"]: a for a in imp_data["tol_allocations"]}
        assert allocs[tol_a]["weight_percent"] == 60.0
        assert allocs[tol_b]["weight_percent"] == 40.0

        # Check specific_incidence + award_post_discount via allocate-weights
        r_alloc = client.post(
            f"/api/v1/cases/{case_id}/works-cme/allocate-weights",
            json={
                "tol_rows": [
                    {"tol_code": tol_a, "works_base_amount": 60000.0, "safety_amount_psc": 8000.0},
                    {"tol_code": tol_b, "works_base_amount": 40000.0, "safety_amount_psc": 2000.0},
                ],
                "safety_costs_psc": 10000.0,
                "tender_discount_percent": 10.0,
                "psc_allocation_method": "specific_incidence",
                "project_weight_basis": "award_post_discount",
            },
        )
        assert r_alloc.status_code == 200, r_alloc.text
        spec_allocs = {a["tol_code"]: a for a in r_alloc.json()["tol_allocations"]}
        # tol_a total = 54k + 8k = 62k; tol_b total = 36k + 2k = 38k -> weights 62% / 38%
        assert spec_allocs[tol_a]["weight_percent"] == 62.0
        assert spec_allocs[tol_b]["weight_percent"] == 38.0

        # Salva wizard-v2 con Tabella C + Allegato I.3 e determina
        assert (
            client.put(
                f"/api/v1/cases/{case_id}/wizard-v2",
                json={
                    "current_step": 5,
                    "contract_type": "works",
                    "works_pre_tol": False,
                    "works_calculation_method": "tabella_c",
                    "tabella_c_motivation": "Opere stradali e strutturali sfasate",
                    "determina_reference": "Det. 99/2026",
                    "clause_reference": "Art. 31 CSA",
                    "tender_docs_tabella_c_explicit": True,
                    "base_works_amount": 100000.0,
                    "safety_costs_psc": 10000.0,
                    "tender_discount_percent": 10.0,
                    "psc_allocation_method": "proportional",
                    "project_weight_basis": "base_tender",
                    "monitoring_cadence": "monthly",
                    "tol_selections": [
                        {
                            "code": tol_a,
                            "weight": 60.0,
                            "works_base_amount": 60000.0,
                            "safety_amount_psc": 6000.0,
                            "safety_incidence_percent": 10.0,
                        },
                        {
                            "code": tol_b,
                            "weight": 40.0,
                            "works_base_amount": 40000.0,
                            "safety_amount_psc": 4000.0,
                            "safety_incidence_percent": 10.0,
                        },
                    ],
                    "amount": 100000.0,
                    "base_period": "2026-01-01",
                },
            ).status_code
            == 200
        )

        cme_item_a = next(i["id"] for i in imp_data["items"] if i["tol_code"] == tol_a)
        cme_item_b = next(i["id"] for i in imp_data["items"] if i["tol_code"] == tol_b)

        # SAL #1 incrementale (cme_items): 50 mc A1 (27.000 post ribasso) + 3.000 PSC = 30.000
        r_s1 = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #1 CME",
                "period_start": "2026-02-01",
                "period_end": "2026-02-01",
                "amount": 30000.0,
                "accounting_mode": "incremental",
                "safety_costs_sal": 3000.0,
                "dl_activation_date": "2026-02-10",
                "tol_breakdown": {
                    "mode": "cme_items",
                    "cme_entries": [{"cme_item_id": cme_item_a, "quantity_period": 50.0}],
                },
            },
        )
        assert r_s1.status_code == 201, r_s1.text
        s1 = r_s1.json()["sal"]
        # IS_px = 0.6*106 + 0.4*102 = 104.40 (+4.40%), ISSAL = 106.0 (+6.00%)
        assert s1["project_variation_percent"] == 4.4
        assert s1["variation_percent"] == 6.0
        assert s1["revision_amount"] == 810.0  # 30000 * 0.9 * 0.03
        assert s1["result"]["economic_reconciliation"]["expected_sal_cpx"] == 30000.0
        assert s1["result"]["economic_reconciliation"]["delta"] == 0.0

        # SAL #2 cumulativo: A1 = 80 (delta 30 mc = 18.000) + B1 = 200 (20.000) -> base = 38.000
        # 38.000*0.9 = 34.200 + sicurezza (6.800-3.000 = 3.800) => periodo 38.000, cum 68.000
        r_s2 = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #2 Cumulativo",
                "period_start": "2026-03-01",
                "period_end": "2026-03-01",
                "cumulative_amount": 68000.0,
                "accounting_mode": "cumulative",
                "tol_breakdown": {
                    "mode": "cme_items",
                    "accounting_mode": "cumulative",
                    "cumulative_safety_costs": 6800.0,
                    "cme_entries": [
                        {"cme_item_id": cme_item_a, "quantity_cumulative": 80.0},
                        {"cme_item_id": cme_item_b, "quantity_cumulative": 200.0},
                    ],
                },
            },
        )
        assert r_s2.status_code == 201, r_s2.text
        s2 = r_s2.json()["sal"]
        assert s2["amount"] == 38000.0
        assert s2["works_net_base_amount"] == 38000.0
        assert s2["safety_costs_sal"] == 3800.0
        assert s2["result"]["economic_reconciliation"]["expected_sal_cpx"] == 38000.0

        # Report V2: separazione netta IS (project_components) vs ISSAL (components) per SAL #1
        r_rep = client.get(f"/api/v1/report/v2/cases/{case_id}?sal_id={s1['id']}")
        assert r_rep.status_code == 200
        secs = {s["title"]: s["data"] for s in r_rep.json()["sections"]}
        assert secs["Dati Contratto"]["determina_reference"] == "Det. 99/2026"
        assert secs["Dati Contratto"]["clause_reference"] == "Art. 31 CSA"
        assert len(secs["Indici ISTAT"]["project_components"]) == 2
        assert len(secs["Indici ISTAT"]["components"]) == 1
        assert secs["Indici ISTAT"]["components"][0]["series_id"] == s_a
        assert secs["Risultato Calcolo"]["dl_activation_date"] == "2026-02-10"
        assert secs["Risultato Calcolo"]["economic_reconciliation"]["delta"] == 0.0
    finally:
        if case_id:
            client.delete(f"/api/v1/cases/{case_id}")
        _cleanup_series(db, [s_a, s_b], [tol_a, tol_b])


def test_tabella_c_allegato_i3_and_manual_weights_flag(client, db):
    """Deroga Allegato I.3 Base 100 e flag Stima manuale quando mode='weights'."""
    s_a = _seed_series(
        db,
        [
            (date(2026, 1, 1), 98.0, True),
            (date(2026, 2, 1), 100.0, True),
            (date(2026, 4, 1), 105.0, True),
        ],
    )
    tol_a = f"I3A_{uuid.uuid4().hex[:5]}"
    db.add(
        TolMaster(
            code=tol_a,
            sequence=120,
            short_description="Allegato I.3",
            full_description="Full",
        )
    )
    db.flush()
    db.add(TolIndexSeries(tol_code=tol_a, series_id=s_a, is_active=True))
    db.commit()

    case_id = None
    try:
        r_case = client.post("/api/v1/cases", json={"title": "Test Allegato I.3 + Stima Manuale"})
        case_id = r_case.json()["id"]
        assert (
            client.put(
                f"/api/v1/cases/{case_id}/wizard-v2",
                json={
                    "current_step": 5,
                    "contract_type": "works",
                    "works_pre_tol": False,
                    "works_calculation_method": "tabella_c",
                    "tabella_c_motivation": "Det. Allegato I.3",
                    "determina_reference": "Det. I.3/2026",
                    "clause_reference": "Art. 15 CSA",
                    "tender_docs_tabella_c_explicit": True,
                    "allegato_i3_enabled": True,
                    "allegato_i3_max_term_month": "2026-02-01",
                    "tol_selections": [{"code": tol_a, "weight": 100.0}],
                    "amount": 100000.0,
                    "base_period": "2026-01-01",
                },
            ).status_code
            == 200
        )
        r_s1 = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #1 Stima Manuale",
                "period_start": "2026-04-01",
                "period_end": "2026-04-01",
                "amount": 50000.0,
                "tol_breakdown": {
                    "mode": "weights",
                    "items": [{"tol_code": tol_a, "weight_percent": 100.0}],
                },
            },
        )
        assert r_s1.status_code == 201, r_s1.text
        sal = r_s1.json()["sal"]
        # Base 100 ancorata a 2026-02 (valore 100 -> aprile 105 => +5.0%)
        assert sal["base_period"] == "2026-02-01"
        assert sal["variation_percent"] == 5.0
        assert sal["result"]["is_manual_estimate"] is True
        assert sal["result"]["allegato_i3_max_term_month"] == "2026-02-01"
    finally:
        if case_id:
            client.delete(f"/api/v1/cases/{case_id}")
        _cleanup_series(db, [s_a], [tol_a])


def test_cme_xlsx_hardening_rejects_corrupt_and_caps_columns(client):
    """XLSX corrotto -> 400 (mai 500); celle con colonna oltre MAX_XLSX_COLS ignorate."""
    import io
    import zipfile

    r_case = client.post("/api/v1/cases", json={"title": "Test XLSX Hardening"})
    assert r_case.status_code in (200, 201)
    case_id = r_case.json()["id"]
    xlsx_mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    try:
        # 1. File .xlsx non valido / corrotto -> HTTP 400 pulito
        r_bad = client.post(
            f"/api/v1/cases/{case_id}/works-cme/parse",
            files={"file": ("corrupt.xlsx", b"not-a-zip-file", xlsx_mime)},
        )
        assert r_bad.status_code == 400

        # 2. Cella con riferimento colonna enorme (r="ZZZZZ1") non provoca allocazione DoS
        buf = io.BytesIO()
        sheet_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            "<sheetData>"
            '<row r="1">'
            '<c r="A1" t="inlineStr"><is><t>Descrizione</t></is></c>'
            '<c r="B1" t="inlineStr"><is><t>TOL</t></is></c>'
            '<c r="ZZZZZ1" t="inlineStr"><is><t>BOMB</t></is></c>'
            "</row>"
            '<row r="2">'
            '<c r="A2" t="inlineStr"><is><t>Scavi</t></is></c>'
            '<c r="B2" t="inlineStr"><is><t>TOL.1</t></is></c>'
            "</row>"
            "</sheetData></worksheet>"
        )
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
        r_ok = client.post(
            f"/api/v1/cases/{case_id}/works-cme/parse",
            files={"file": ("huge_col.xlsx", buf.getvalue(), xlsx_mime)},
        )
        assert r_ok.status_code == 200, r_ok.text
        assert r_ok.json()["items_count"] == 1
    finally:
        client.delete(f"/api/v1/cases/{case_id}")
