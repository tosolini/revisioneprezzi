"""Test di conformità normativa D.Lgs. 36/2023 Allegato II.2-bis (audit attuativo)."""

from __future__ import annotations

import uuid
from datetime import date

from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries
from app.models.tol import TolMaster
from app.services.revision_calculation_v2 import calculate_multi_component_revision


def _seed_series(
    db,
    values_by_month: list[tuple[date, float, bool]],
    *,
    sid: str | None = None,
) -> str:
    series_id = sid or f"COMP_{uuid.uuid4().hex[:8]}"
    db.add(
        IndexSeries(
            id=series_id,
            name=f"Serie {series_id}",
            source="TEST",
            normative_category="CPV",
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


def _cleanup_series(db, series_ids: list[str]) -> None:
    if not series_ids:
        return
    db.query(IndexObservation).filter(IndexObservation.series_id.in_(series_ids)).delete(
        synchronize_session=False
    )
    db.query(IndexSeries).filter(IndexSeries.id.in_(series_ids)).delete(
        synchronize_session=False
    )
    db.commit()


def test_tol_16_17_18_are_general_per_tabella_a2(client, db):
    """Tabella A.2: TOL.16, TOL.17, TOL.18 sono generali (9 specializzate, 11 generali)."""
    rows = {r.code: r.is_specialized for r in db.query(TolMaster).all()}
    assert len(rows) == 20
    for code in ("TOL.16", "TOL.17", "TOL.18"):
        assert rows[code] is False

    expected_specialized = {
        "TOL.3",
        "TOL.4",
        "TOL.6",
        "TOL.7",
        "TOL.8",
        "TOL.14",
        "TOL.15",
        "TOL.19",
        "TOL.20",
    }
    actual_specialized = {code for code, is_spec in rows.items() if is_spec}
    assert actual_specialized == expected_specialized

    resp = client.get("/api/v1/tol/list?include_specialized=false")
    assert resp.status_code == 200
    general_codes = {item["code"] for item in resp.json()}
    assert len(general_codes) == 11
    assert {"TOL.16", "TOL.17", "TOL.18"}.issubset(general_codes)


def test_tol_20_art4_c4_warnings(client):
    """Art. 4 c. 4: avviso TOL.20 per TOL.18 senza bloccare e assenza falso alert specializzata."""
    case_id = None
    try:
        r_case = client.post("/api/v1/cases", json={"title": "Audit TOL.20 Art. 4 c. 4"})
        assert r_case.status_code in (200, 201)
        case_id = r_case.json()["id"]

        r_assign = client.post(
            f"/api/v1/tol/case/{case_id}/assignments",
            json={
                "assignments": [
                    {"tol_code": "TOL.1", "weight_percent": 50.0},
                    {"tol_code": "TOL.18", "weight_percent": 50.0},
                ]
            },
        )
        assert r_assign.status_code == 200

        r_val = client.post(f"/api/v1/tol/case/{case_id}/assignments/validate")
        assert r_val.status_code == 200
        body = r_val.json()
        assert body["is_valid"] is True
        warnings = body["warnings"]
        assert not any("TOL.18" in w and "specializzat" in w.lower() for w in warnings)
        assert any("TOL.20" in w and "TOL.18" in w for w in warnings)

        r_assign_20 = client.post(
            f"/api/v1/tol/case/{case_id}/assignments",
            json={
                "assignments": [
                    {"tol_code": "TOL.1", "weight_percent": 50.0},
                    {"tol_code": "TOL.20", "weight_percent": 50.0},
                ]
            },
        )
        assert r_assign_20.status_code == 200

        r_val_20 = client.post(f"/api/v1/tol/case/{case_id}/assignments/validate")
        assert r_val_20.status_code == 200
        body_20 = r_val_20.json()
        assert body_20["is_valid"] is True
        assert any(
            "già ricompresi" in w.lower() and "rifiuti" in w.lower() for w in body_20["warnings"]
        )
    finally:
        if case_id:
            client.delete(f"/api/v1/cases/{case_id}")


def test_art13_multi_component_overall_and_exceeding_modes(client, db):
    """Art. 13 c. 1 lett. c-e: media ponderata variazioni su soglia 5% e modalità lett. e)."""
    base = date(2025, 4, 1)
    comp = date(2026, 4, 1)
    s_p8 = _seed_series(db, [(base, 100.0, True), (comp, 108.0, True)])
    s_p4 = _seed_series(db, [(base, 100.0, True), (comp, 104.0, True)])
    s_m2 = _seed_series(db, [(base, 100.0, True), (comp, 98.0, True)])
    s_m8 = _seed_series(db, [(base, 100.0, True), (comp, 92.0, True)])
    s_m4 = _seed_series(db, [(base, 100.0, True), (comp, 96.0, True)])
    all_series = [s_p8, s_p4, s_m2, s_m8, s_m4]

    try:
        # 1A: 50% a +8% e 50% a +4% -> V_compl = +6% (> 5%) -> standard 200k * 1% * 80% = 1.600
        comps_a = [
            {
                "amount": 100000.0,
                "description": "CPV +8%",
                "indices_config": {"type": "single", "single_series_id": s_p8},
            },
            {
                "amount": 100000.0,
                "description": "CPV +4%",
                "indices_config": {"type": "single", "single_series_id": s_p4},
            },
        ]
        svc_std = calculate_multi_component_revision(
            db, "services", comps_a, base, comp, apply_only_exceeding_components=False
        )
        assert svc_std["overall_variation_percent"] == 6.0
        assert svc_std["threshold_exceeded"] is True
        assert svc_std["excess_percent"] == 1.0
        assert svc_std["revision_amount"] == 1600.0
        assert svc_std["revision_type"] == "aumento"

        r_std = client.post(
            "/api/v1/calculation/v2/calculate/multi-component",
            json={
                "contract_type": "services",
                "base_period": "2025-04-01",
                "comparison_period": "2026-04-01",
                "apply_only_exceeding_components": False,
                "components": comps_a,
            },
        )
        assert r_std.status_code == 200, r_std.text
        j_std = r_std.json()
        assert j_std["overall_variation_percent"] == 6.0
        assert j_std["threshold_exceeded"] is True
        assert j_std["revision_amount"] == 1600.0

        # 1B: opzione Art. 13 c. 1 lett. e) -> solo |V_i| > 5%: 100k * 3% * 80% = 2.400
        r_exc = client.post(
            "/api/v1/calculation/v2/calculate/multi-component",
            json={
                "contract_type": "services",
                "base_period": "2025-04-01",
                "comparison_period": "2026-04-01",
                "apply_only_exceeding_components": True,
                "components": comps_a,
            },
        )
        assert r_exc.status_code == 200, r_exc.text
        j_exc = r_exc.json()
        assert j_exc["overall_variation_percent"] == 6.0
        assert j_exc["threshold_exceeded"] is True
        assert j_exc["revision_amount"] == 2400.0
        assert j_exc["apply_only_exceeding_components"] is True
        assert j_exc["components"][0]["result"]["revision_amount"] == 2400.0
        assert j_exc["components"][1]["result"]["revision_amount"] == 0.0

        # 2: 50% a +8% e 50% a -2% -> V_compl = +3% (<= 5%): non attivata -> 0 anche per CPV +8%
        r_sub = client.post(
            "/api/v1/calculation/v2/calculate/multi-component",
            json={
                "contract_type": "services",
                "base_period": "2025-04-01",
                "comparison_period": "2026-04-01",
                "apply_only_exceeding_components": True,
                "components": [
                    comps_a[0],
                    {
                        "amount": 100000.0,
                        "description": "CPV -2%",
                        "indices_config": {"type": "single", "single_series_id": s_m2},
                    },
                ],
            },
        )
        assert r_sub.status_code == 200, r_sub.text
        j_sub = r_sub.json()
        assert j_sub["overall_variation_percent"] == 3.0
        assert j_sub["threshold_exceeded"] is False
        assert j_sub["revision_amount"] == 0.0

        # 3: variazione negativa complessiva -6% (-8% e -4%) -> diminuzione -1.600
        r_neg = client.post(
            "/api/v1/calculation/v2/calculate/multi-component",
            json={
                "contract_type": "services",
                "base_period": "2025-04-01",
                "comparison_period": "2026-04-01",
                "components": [
                    {
                        "amount": 100000.0,
                        "description": "CPV -8%",
                        "indices_config": {"type": "single", "single_series_id": s_m8},
                    },
                    {
                        "amount": 100000.0,
                        "description": "CPV -4%",
                        "indices_config": {"type": "single", "single_series_id": s_m4},
                    },
                ],
            },
        )
        assert r_neg.status_code == 200, r_neg.text
        j_neg = r_neg.json()
        assert j_neg["overall_variation_percent"] == -6.0
        assert j_neg["threshold_exceeded"] is True
        assert j_neg["revision_amount"] == -1600.0
        assert j_neg["revision_type"] == "diminuzione"
    finally:
        _cleanup_series(db, all_series)


def test_works_pre_tol_uses_procedure_start_date_over_base_period(client, db):
    """Art. 16 Pre-TOL: procedure_start_date <= 2024-12-31 usa 5% / 80% (non 3% / 90%)."""
    sid = _seed_series(
        db,
        [
            (date(2025, 3, 1), 100.0, True),
            (date(2025, 4, 1), 103.0, True),
            (date(2025, 5, 1), 106.0, True),
        ],
    )
    case_id = None
    try:
        r_case = client.post("/api/v1/cases", json={"title": "Audit Pre-TOL 2024 vs 2025"})
        assert r_case.status_code in (200, 201)
        case_id = r_case.json()["id"]

        r_wiz = client.put(
            f"/api/v1/cases/{case_id}/wizard-v2",
            json={
                "current_step": 5,
                "contract_type": "works",
                "works_pre_tol": True,
                "procedure_start_date": "2024-11-15",
                "award_date": "2025-03-10",
                "base_period": "2025-03-01",
                "amount": 200000.0,
                "indices_config": {"type": "single", "single_series_id": sid},
                "cpv_override_reasons": {"0": "Motivo tecnico Art. 11 c. 5"},
            },
        )
        assert r_wiz.status_code == 200, r_wiz.text

        # Verifica persistenza nuovi campi in WizardV2 GET
        r_wiz_get = client.get(f"/api/v1/cases/{case_id}/wizard-v2")
        assert r_wiz_get.status_code == 200
        wiz_state = r_wiz_get.json()["state"]
        assert wiz_state["procedure_start_date"] == "2024-11-15"
        assert wiz_state["award_date"] == "2025-03-10"
        assert wiz_state["cpv_override_reasons"] == {"0": "Motivo tecnico Art. 11 c. 5"}

        # SAL 2025-05 (+6%): con regime originario (5% / 80%) = 100k * (6% - 5%) * 80% = 800,00
        # Se usasse erroneamente base_period (2025-03-01 -> 3% / 90%) darebbe 2.700,00.
        r_sal = client.post(
            f"/api/v1/cases/{case_id}/works-sals",
            json={
                "label": "SAL #1",
                "period_start": "2025-05-01",
                "period_end": "2025-05-01",
                "amount": 100000.0,
            },
        )
        assert r_sal.status_code == 201, r_sal.text
        sal = r_sal.json()["sal"]
        assert sal["status"] == "calculated"
        assert sal["variation_percent"] == 6.0
        assert sal["revision_amount"] == 800.0

        r_rep = client.get(f"/api/v1/report/v2/cases/{case_id}?sal_id={sal['id']}")
        assert r_rep.status_code == 200, r_rep.text
        sec_norm = next(
            s["data"] for s in r_rep.json()["sections"] if s["title"] == "Parametri Normativi"
        )
        assert sec_norm["threshold_percent"] == 5.0
        assert sec_norm["recognition_rate_percent"] == 80.0
    finally:
        if case_id:
            client.delete(f"/api/v1/cases/{case_id}")
        _cleanup_series(db, [sid])
