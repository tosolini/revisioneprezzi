import uuid
from datetime import date

from app.core.database import SessionLocal
from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries


def test_health_endpoint(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["app"] == "ok"
    assert resp.json()["database"] == "ok"


def _make_case(client, title="[TEST] test_api - pratica generica", track_case=None):
    resp = client.post("/api/v1/cases", json={"title": title})
    assert resp.status_code == 201
    cid = resp.json()["id"]
    if track_case is not None:
        track_case(cid)
    return cid


def test_create_case(client, track_case):
    title = "[TEST] test_api - creazione pratica"
    cid = _make_case(client, title=title, track_case=track_case)
    resp = client.get(f"/api/v1/cases/{cid}")
    assert resp.status_code == 200
    assert resp.json()["title"] == title


def test_get_case_not_found(client):
    resp = client.get("/api/v1/cases/00000000-0000-0000-0000-000000000000")
    assert resp.status_code == 404


def test_update_case(client, track_case):
    cid = _make_case(client, title="[TEST] test_api - update pratica", track_case=track_case)
    resp = client.patch(
        f"/api/v1/cases/{cid}",
        json={"title": "[TEST] test_api - update pratica (aggiornata)", "current_step": 3},
    )
    assert resp.status_code == 200
    assert resp.json()["title"] == "[TEST] test_api - update pratica (aggiornata)"
    assert resp.json()["current_step"] == 3


def test_delete_case(client):
    cid = _make_case(client, title="[TEST] test_api - delete pratica")
    resp = client.delete(f"/api/v1/cases/{cid}")
    assert resp.status_code == 204
    resp = client.get(f"/api/v1/cases/{cid}")
    assert resp.status_code == 404


def test_wizard_save_and_read(client, track_case):
    cid = _make_case(client, title="[TEST] test_api - salvataggio wizard", track_case=track_case)
    save = client.put(
        f"/api/v1/cases/{cid}/wizard-v2",
        json={"current_step": 2, "contract_type": "services", "amount": 50000.0},
    )
    assert save.status_code == 200
    read = client.get(f"/api/v1/cases/{cid}/wizard-v2")
    assert read.status_code == 200
    body = read.json()
    assert body["state"]["contract_type"] == "services"
    assert body["state"]["amount"] == 50000.0
    assert body["state"]["current_step"] == 2


def test_duplicate_case_preserves_opening_and_step1(client, track_case):
    create = client.post(
        "/api/v1/cases",
        json={
            "title": "[TEST] test_api - Appalto Mensa (duplicazione)",
            "created_by": "Mario Rossi",
            "cig": "Z12345678A",
            "stazione_appaltante": "Comune Test",
            "cup": "B12C24000010001",
            "notes": "Nota originale",
        },
    )
    assert create.status_code == 201
    cid = track_case(create.json()["id"])

    meta_put = client.put(
        f"/api/v1/cases/{cid}/practice-meta",
        json={"lotto": "Lotto 1", "operatore_economico": "Acme Srl"},
    )
    assert meta_put.status_code == 200

    wiz_put = client.put(
        f"/api/v1/cases/{cid}/wizard-v2",
        json={
            "current_step": 4,
            "contract_type": "services",
            "is_duration_contract": True,
            "instant_execution": False,
            "amount": 120000.0,
        },
    )
    assert wiz_put.status_code == 200

    dup_resp = client.post(f"/api/v1/cases/{cid}/duplicate")
    assert dup_resp.status_code == 201
    dup = dup_resp.json()
    track_case(dup["id"])
    assert dup["id"] != cid
    assert dup["title"] == "[TEST] test_api - Appalto Mensa (duplicazione) (copia)"
    assert dup["cig"] == "Z12345678A"
    assert dup["stazione_appaltante"] == "Comune Test"
    assert dup["cup"] == "B12C24000010001"
    assert dup["status"] == "draft"
    assert dup["current_step"] == 2

    dup_meta = client.get(f"/api/v1/cases/{dup['id']}/practice-meta").json()
    assert dup_meta["lotto"] == "Lotto 1"
    assert dup_meta["operatore_economico"] == "Acme Srl"

    dup_wiz = client.get(f"/api/v1/cases/{dup['id']}/wizard-v2").json()["state"]
    assert dup_wiz["current_step"] == 2
    assert dup_wiz["contract_type"] == "services"
    assert dup_wiz["is_duration_contract"] is True
    assert dup_wiz["instant_execution"] is False
    assert dup_wiz["amount"] == 0.0


def test_report_v2_pre_tol_classification(client, track_case):
    db = SessionLocal()
    sid = f"PRETOL_{uuid.uuid4().hex[:6]}"
    db.add(
        IndexSeries(
            id=sid,
            name="Costo costruzione fabbricato test",
            source="ISTAT",
            classification_ref="works",
            frequency="monthly",
            normative_category="works",
        )
    )
    db.commit()
    db.close()

    cid = _make_case(
        client,
        title="[TEST] test_api - classificazione lavori pre-TOL",
        track_case=track_case,
    )
    wiz_put = client.put(
        f"/api/v1/cases/{cid}/wizard-v2",
        json={
            "current_step": 5,
            "contract_type": "works",
            "works_pre_tol": True,
            "amount": 100000.0,
            "indices_config": {"type": "single", "single_series_id": sid},
        },
    )
    assert wiz_put.status_code == 200

    rep = client.get(f"/api/v1/report/v2/cases/{cid}")
    assert rep.status_code == 200
    sections = rep.json()["sections"]
    cls_sec = next(s for s in sections if s["title"] == "Classificazione")["data"]
    assert cls_sec["type"] == "PRE_TOL"
    assert cls_sec["series_id"] == sid
    assert cls_sec["total_weight"] == 100.0
    assert cls_sec["total_amount"] == 100000.0
    assert len(cls_sec["items"]) == 1
    assert cls_sec["items"][0]["code"] == sid
    assert "Costo costruzione fabbricato test" in cls_sec["items"][0]["description"]
    assert cls_sec["items"][0]["weight_percent"] == 100.0
    assert cls_sec["items"][0]["amount"] == 100000.0


def test_report_v2_pre_tol_composite_classification(client, track_case):
    db = SessionLocal()
    sid1 = f"PRETOL_A_{uuid.uuid4().hex[:5]}"
    sid2 = f"PRETOL_B_{uuid.uuid4().hex[:5]}"
    db.add_all(
        [
            IndexSeries(
                id=sid1,
                name="Costo costruzione fabbricato test",
                source="ISTAT",
                classification_ref="works",
                frequency="monthly",
                normative_category="works",
            ),
            IndexSeries(
                id=sid2,
                name="Costo costruzione tronco stradale test",
                source="ISTAT",
                classification_ref="works",
                frequency="monthly",
                normative_category="works",
            ),
        ]
    )
    db.commit()
    db.close()

    cid = _make_case(
        client,
        title="[TEST] test_api - classificazione lavori pre-TOL composito",
        track_case=track_case,
    )
    wiz_put = client.put(
        f"/api/v1/cases/{cid}/wizard-v2",
        json={
            "current_step": 5,
            "contract_type": "works",
            "works_pre_tol": True,
            "amount": 200000.0,
            "indices_config": {
                "type": "composite",
                "method": "weighted_values",
                "components": {sid1: 60.0, sid2: 40.0},
            },
        },
    )
    assert wiz_put.status_code == 200

    rep = client.get(f"/api/v1/report/v2/cases/{cid}")
    assert rep.status_code == 200
    sections = rep.json()["sections"]
    cls_sec = next(s for s in sections if s["title"] == "Classificazione")["data"]
    assert cls_sec["type"] == "PRE_TOL"
    assert cls_sec["series_id"] is None
    assert cls_sec["total_weight"] == 100.0
    assert cls_sec["total_amount"] == 200000.0
    assert len(cls_sec["items"]) == 2
    by_code = {it["code"]: it for it in cls_sec["items"]}
    assert by_code[sid1]["weight_percent"] == 60.0
    assert by_code[sid1]["amount"] == 120000.0
    assert "Costo costruzione fabbricato test" in by_code[sid1]["description"]
    assert by_code[sid2]["weight_percent"] == 40.0
    assert by_code[sid2]["amount"] == 80000.0
    assert "Costo costruzione tronco stradale test" in by_code[sid2]["description"]


def test_calculate_works_pre_tol_regimes(client, track_case):
    from datetime import date
    from app.models.index_observation import IndexObservation

    db = SessionLocal()
    sid = f"PRETOL_CAP_{uuid.uuid4().hex[:5]}"
    db.add(
        IndexSeries(
            id=sid,
            name="Costo costruzione capannone industriale",
            source="ISTAT",
            classification_ref="works",
            frequency="monthly",
            normative_category="works",
        )
    )
    db.add_all(
        [
            IndexObservation(
                series_id=sid,
                ref_period=date(2023, 6, 1),
                value=100.0,
                is_definitive=True,
            ),
            IndexObservation(
                series_id=sid,
                ref_period=date(2024, 5, 1),
                value=100.0,
                is_definitive=True,
            ),
            IndexObservation(
                series_id=sid,
                ref_period=date(2025, 2, 1),
                value=100.0,
                is_definitive=True,
            ),
            IndexObservation(
                series_id=sid,
                ref_period=date(2026, 1, 1),
                value=110.0,
                is_definitive=True,
            ),
        ]
    )
    db.commit()
    db.close()

    # 1. Dal 01/07/2023 al 30/12/2024 -> 5% soglia, 80% riconoscimento
    resp_orig = client.post(
        "/api/v1/calculation/v2/calculate",
        json={
            "contract_type": "works",
            "amount": 100000.0,
            "base_period": "2024-05-01",
            "comparison_period": "2026-01-01",
            "indices_config": {"type": "single", "single_series_id": sid},
            "works_pre_tol": True,
            "reference_date": "2024-05-01",
        },
    )
    assert resp_orig.status_code == 200
    body_orig = resp_orig.json()
    assert body_orig["threshold_percent"] == 5.0
    assert body_orig["recognition_percent"] == 80.0
    assert body_orig["normative_regime"] == "works_pre_tol_originario"
    assert body_orig["art60_applicable"] is True
    assert body_orig["revision_amount"] == 4000.0

    # 2. Dal 31/12/2024 al 26/04/2026 -> 3% soglia, 90% riconoscimento
    resp_corr = client.post(
        "/api/v1/calculation/v2/calculate",
        json={
            "contract_type": "works",
            "amount": 100000.0,
            "base_period": "2025-02-01",
            "comparison_period": "2026-01-01",
            "indices_config": {"type": "single", "single_series_id": sid},
            "works_pre_tol": True,
            "reference_date": "2025-02-01",
        },
    )
    assert resp_corr.status_code == 200
    body_corr = resp_corr.json()
    assert body_corr["threshold_percent"] == 3.0
    assert body_corr["recognition_percent"] == 90.0
    assert body_corr["normative_regime"] == "works_pre_tol_post_correttivo"
    assert body_corr["art60_applicable"] is True
    assert body_corr["revision_amount"] == 6300.0

    # 3. Fino al 30/06/2023 (D.Lgs. 50/2016) -> art60_applicable False, override 0% / 90%
    resp_50 = client.post(
        "/api/v1/calculation/v2/calculate",
        json={
            "contract_type": "works",
            "amount": 100000.0,
            "base_period": "2023-06-01",
            "comparison_period": "2026-01-01",
            "indices_config": {"type": "single", "single_series_id": sid},
            "works_pre_tol": True,
            "reference_date": "2023-06-01",
            "threshold_percent_override": 0.0,
            "recognition_rate_percent_override": 90.0,
        },
    )
    assert resp_50.status_code == 200
    body_50 = resp_50.json()
    assert body_50["threshold_percent"] == 0.0
    assert body_50["recognition_percent"] == 90.0
    assert body_50["normative_regime"] == "works_dlgs_50_2016"
    assert body_50["art60_applicable"] is False
    assert body_50["revision_amount"] == 9000.0

    # 4. Report V2 riflette 5% / 80% per pratica pre-TOL aggiudicata nel 2024-05-01
    cid = _make_case(
        client,
        title="[TEST] test_api - regimi lavori pre-TOL 2024",
        track_case=track_case,
    )
    wiz_put = client.put(
        f"/api/v1/cases/{cid}/wizard-v2",
        json={
            "current_step": 5,
            "contract_type": "works",
            "works_pre_tol": True,
            "base_period": "2024-05-01",
            "comparison_period": "2026-01-01",
            "amount": 100000.0,
            "indices_config": {"type": "single", "single_series_id": sid},
            "result": body_orig,
        },
    )
    assert wiz_put.status_code == 200
    rep = client.get(f"/api/v1/report/v2/cases/{cid}")
    assert rep.status_code == 200
    norm_sec = next(
        s for s in rep.json()["sections"] if s["title"] == "Parametri Normativi"
    )["data"]
    assert norm_sec["threshold_percent"] == 5.0
    assert norm_sec["recognition_rate_percent"] == 80.0
    assert norm_sec["regime"] == "works_pre_tol_originario"


def test_classify_endpoint(client):
    resp = client.post(
        "/api/v1/classify", json={"cpv_primary": "90910000-9", "contract_type": "service"}
    )
    assert resp.status_code == 200
    data = resp.json()
    assert "candidates" in data
    assert "overall_confidence" in data


def test_indices_list(client):
    resp = client.get("/api/v1/indices")
    assert resp.status_code == 200


def test_indices_search(client):
    db = SessionLocal()
    sid = f"SRC_{uuid.uuid4().hex[:6]}"
    db.add(
        IndexSeries(
            id=sid,
            name="Indice Ricerca Unica",
            source="TEST",
            classification_ref="tol",
            frequency="annual",
            normative_category="test_search",
        )
    )
    db.commit()
    db.close()

    hit_by_name = client.get(f"/api/v1/indices/search?q={sid.lower()[:6]}")
    assert hit_by_name.status_code == 200
    assert any(h["id"] == sid for h in hit_by_name.json())

    hit_by_group = client.get("/api/v1/indices/search?q=Ricerca&group=tol")
    assert hit_by_group.status_code == 200
    assert any(h["id"] == sid for h in hit_by_group.json())

    no_hit = client.get("/api/v1/indices/search?q=zzz_nonesiste_xyz")
    assert no_hit.status_code == 200
    assert all(h["id"] != sid for h in no_hit.json())


def test_calculate_endpoint(client, track_case):
    db = SessionLocal()
    sid = f"TST_API_{uuid.uuid4().hex[:6]}"
    db.add(IndexSeries(id=sid, name="API Test", source="TEST"))
    db.add(
        IndexObservation(
            series_id=sid, ref_period=date(2023, 1, 1), value=100.0, is_definitive=True
        )
    )
    db.add(
        IndexObservation(
            series_id=sid, ref_period=date(2025, 1, 1), value=110.0, is_definitive=True
        )
    )
    db.commit()
    db.close()

    cid = _make_case(
        client,
        title="[TEST] test_api - calcolo v1 singolo",
        track_case=track_case,
    )
    resp = client.post(
        "/api/v1/calculate",
        json={
            "case_id": cid,
            "series_id": sid,
            "base_period": "2023-01-01",
            "comparison_period": "2025-01-01",
            "amount": 100000.0,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["revision_amount"] == 4000.0


def test_report_generation(client, track_case):
    db = SessionLocal()
    sid = f"TST_RPT_{uuid.uuid4().hex[:6]}"
    db.add(IndexSeries(id=sid, name="Report Test", source="TEST"))
    db.add(
        IndexObservation(
            series_id=sid, ref_period=date(2023, 1, 1), value=100.0, is_definitive=True
        )
    )
    db.add(
        IndexObservation(
            series_id=sid, ref_period=date(2025, 1, 1), value=110.0, is_definitive=True
        )
    )
    db.commit()
    db.close()

    cid = _make_case(
        client,
        title="[TEST] test_api - calcolo v1 singolo",
        track_case=track_case,
    )
    client.post(
        "/api/v1/calculate",
        json={
            "case_id": cid,
            "series_id": sid,
            "base_period": "2023-01-01",
            "comparison_period": "2025-01-01",
            "amount": 100000.0,
        },
    )
    resp = client.post(f"/api/v1/cases/{cid}/report")
    assert resp.status_code == 200
    assert "report" in resp.json()
