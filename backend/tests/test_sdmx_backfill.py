"""Test per il servizio sdmx_backfill e l'endpoint di backfill query SDMX."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.index_import_query import IndexImportQuerySeries
from app.models.index_series import IndexSeries
from app.services.sdmx_backfill import (
    _code_from_series,
    _extract_ateco_code,
    build_sdmx_url,
)


@pytest.fixture
def client():
    return TestClient(app)


def test_build_sdmx_url_wages_ateco_dimensions():
    """Verifica che la chiave SDMX per IR/wages contenga le 6 dimensioni obbligatorie."""
    # 1. Codice a 4 cifre con zeri iniziali (0011)
    s_0011 = IndexSeries(
        id="ISTAT_WAGES_ATECO_0011",
        name="wages_ateco - 0011",
        classification_ref="wages_ateco",
        frequency="monthly",
    )
    url_0011 = build_sdmx_url(s_0011)
    assert url_0011 is not None
    assert "IT1,155_358_DF_DCSC_RETRATECO1_7,1.0" in url_0011
    assert "/M.IT.WAGE_E_2021.N.10.0011/ALL/" in url_0011

    # 2. Codice a 3 cifre (951)
    s_951 = IndexSeries(
        id="ISTAT_WAGES_ATECO_951",
        name="wages_ateco - 951",
        classification_ref="wages_ateco",
        frequency="M",
    )
    url_951 = build_sdmx_url(s_951)
    assert url_951 is not None
    assert "/M.IT.WAGE_E_2021.N.10.951/ALL/" in url_951

    # 3. Sezione ATECO lettera (A)
    s_a = IndexSeries(
        id="ISTAT_WAGES_ATECO_A",
        name="wages_ateco - A",
        classification_ref="wages_ateco",
        frequency="monthly",
    )
    url_a = build_sdmx_url(s_a)
    assert url_a is not None
    assert "/M.IT.WAGE_E_2021.N.10.A/ALL/" in url_a

    # 4. Frequenza annuale
    s_ann = IndexSeries(
        id="ISTAT_WAGES_ATECO_0011",
        name="wages_ateco - 0011",
        classification_ref="wages_ateco",
        frequency="annual",
    )
    url_ann = build_sdmx_url(s_ann)
    assert url_ann is not None
    assert "/A.IT.WAGE_E_2021.N.10.0011/ALL/" in url_ann


def test_build_sdmx_url_unmappable_legacy_wages():
    """Serie legacy non conformi al prefisso ISTAT_WAGES_ATECO non sono mappabili."""
    s = IndexSeries(
        id="ISTAT_RCO_SETT_N",
        name="Retribuzioni noleggio",
        classification_ref="wages_ateco",
        frequency="monthly",
    )
    assert _extract_ateco_code(s) is None
    assert _code_from_series(s) is None
    assert build_sdmx_url(s) is None


def test_build_sdmx_url_other_explorers_unchanged():
    """Verifica che PPI, PPS e PC mantengano il loro formato originale."""
    s_ppi = IndexSeries(
        id="ISTAT_PPI_263",
        name="PPI 263",
        classification_ref="ppi",
        frequency="monthly",
    )
    assert "/M.IT.IND_PRIC_2021.N.D.263/ALL/" in build_sdmx_url(s_ppi)

    s_pps = IndexSeries(
        id="ISTAT_PS_BUSINESS_49",
        name="PPS 49",
        classification_ref="ps_business",
        frequency="quarterly",
    )
    assert "/Q.IT.N.49/ALL/" in build_sdmx_url(s_pps)

    s_pc = IndexSeries(
        id="ISTAT_NIC_ECOICOP2_01111",
        name="PC 01111",
        classification_ref="nic_ecoicop2",
        frequency="monthly",
    )
    assert "/M.IT.85.4.01111/ALL/" in build_sdmx_url(s_pc)


def test_backfill_endpoint_overwrite(client, db):
    """Test dell'endpoint /backfill-queries con parametro overwrite."""
    series_id = "ISTAT_WAGES_ATECO_TEST_BF"
    db.query(IndexImportQuerySeries).filter(
        IndexImportQuerySeries.series_id == series_id
    ).delete(synchronize_session=False)
    db.query(IndexSeries).filter(IndexSeries.id == series_id).delete(synchronize_session=False)
    db.commit()

    test_series = IndexSeries(
        id=series_id,
        name="Test Wages BF",
        source="ISTAT",
        classification_ref="wages_ateco",
        frequency="monthly",
    )
    db.add(test_series)
    db.commit()

    try:
        # Primo backfill senza overwrite
        res = client.post(
            "/api/v1/indices/backfill-queries?classification_ref=wages_ateco"
        )
        assert res.status_code == 200
        data = res.json()
        assert data["backfilled"] >= 1

        # Secondo backfill senza overwrite: la serie ha già la query, quindi non viene ripulita
        res2 = client.post(
            "/api/v1/indices/backfill-queries?classification_ref=wages_ateco"
        )
        assert res2.status_code == 200
        data2 = res2.json()
        # Se non c'è overwrite, non ci sono nuove serie da backfillare
        assert data2["backfilled"] == 0

        # Terzo backfill con overwrite=true: rifà il backfill
        res3 = client.post(
            "/api/v1/indices/backfill-queries?classification_ref=wages_ateco&overwrite=true"
        )
        assert res3.status_code == 200
        data3 = res3.json()
        assert data3["overwrite"] is True
        assert data3["backfilled"] >= 1
    finally:
        # Pulizia
        db.query(IndexImportQuerySeries).filter(
            IndexImportQuerySeries.series_id == series_id
        ).delete(synchronize_session=False)
        db.query(IndexSeries).filter(IndexSeries.id == series_id).delete(synchronize_session=False)
        db.commit()


def test_backfill_endpoint_empty_group_returns_overwrite(client):
    """Verifica che quando total == 0 la risposta includa comunque il campo overwrite."""
    res = client.post("/api/v1/indices/backfill-queries?classification_ref=nic&overwrite=true")
    assert res.status_code == 200
    data = res.json()
    assert data["total"] == 0
    assert "overwrite" in data
    assert data["overwrite"] is True


def test_backfill_endpoint_rollback_on_save_error(client, db, monkeypatch):
    """Verifica che un errore di salvataggio esegua il rollback e non corrompa la sessione."""
    from app.api.v1 import indices

    def faulty_save(*args, **kwargs):
        raise RuntimeError("Simulated DB failure")

    series_id = "ISTAT_WAGES_ATECO_ROLLBACK_TEST"
    test_series = IndexSeries(
        id=series_id,
        name="Test Wages Rollback",
        source="ISTAT",
        classification_ref="wages_ateco",
        frequency="monthly",
    )
    db.add(test_series)
    db.commit()

    monkeypatch.setattr(indices, "_save_import_query", faulty_save)
    try:
        res = client.post(
            "/api/v1/indices/backfill-queries?classification_ref=wages_ateco&overwrite=true"
        )
        assert res.status_code == 200
        data = res.json()
        assert data["backfilled"] == 0
        assert len(data["skipped"]) > 0
        # Verifica che la sessione sia utilizzabile dopo il rollback
        assert db.query(IndexSeries).filter(IndexSeries.id == series_id).first() is not None
    finally:
        db.rollback()
        db.query(IndexImportQuerySeries).filter(
            IndexImportQuerySeries.series_id == series_id
        ).delete(synchronize_session=False)
        db.query(IndexSeries).filter(IndexSeries.id == series_id).delete(synchronize_session=False)
        db.commit()


def test_backfill_and_by_group_altro_handles_null_classification_ref(client, db):
    """Il gruppo 'altro' corrisponde a classification_ref IS NULL e non deve dare 422."""
    series_id = "ISTAT_PPI_TESTALTRO99"
    db.query(IndexImportQuerySeries).filter(
        IndexImportQuerySeries.series_id == series_id
    ).delete(synchronize_session=False)
    db.query(IndexSeries).filter(IndexSeries.id == series_id).delete(synchronize_session=False)
    db.commit()

    db.add(
        IndexSeries(
            id=series_id,
            name="Test Altro Null",
            source="ISTAT",
            classification_ref=None,
            frequency="monthly",
        )
    )
    db.commit()

    try:
        r_grp = client.get("/api/v1/indices/by-group/altro")
        assert r_grp.status_code == 200
        items = r_grp.json()
        hit = next((x for x in items if x["id"] == series_id), None)
        assert hit is not None
        assert hit["sdmx_mappable"] is True

        r_bf = client.post("/api/v1/indices/backfill-queries?classification_ref=altro&dry_run=true")
        assert r_bf.status_code == 200
        body = r_bf.json()
        assert body["dry_run"] is True
        assert body["backfilled"] >= 1
    finally:
        db.query(IndexImportQuerySeries).filter(
            IndexImportQuerySeries.series_id == series_id
        ).delete(synchronize_session=False)
        db.query(IndexSeries).filter(IndexSeries.id == series_id).delete(synchronize_session=False)
        db.commit()


def test_run_saved_queries_batch_sequential(client, db, monkeypatch):
    """Il batch esegue le query in sequenza tramite _execute_sdmx_import senza errori."""
    import time
    from app.api.v1 import indices
    from app.models.index_import_query import IndexImportQuery

    q = IndexImportQuery(
        url="https://esploradati.istat.it/SDMXWS/rest/data/IT1,145_360_DF_DCSC_PREZZPIND_1_4,1.0/M.IT.263/ALL/?detail=full&startPeriod=2024-01-01&dimensionAtObservation=TIME_PERIOD&format=csv",
        dataflow_id="145_360_DF_DCSC_PREZZPIND_1_4",
        key_part="M.IT.263",
        end_period_strategy="last_month_end",
        start_period_strategy="fixed",
    )
    db.add(q)
    db.commit()
    db.refresh(q)

    called_urls: list[str] = []

    def fake_exec(url, dataflow_id, key_part, session, **kwargs):
        called_urls.append(url)
        return {
            "details": {
                "added": 2,
                "updated": 1,
                "skipped": 0,
                "errors": 0,
                "series_created": 0,
            }
        }

    monkeypatch.setattr(indices, "_execute_sdmx_import", fake_exec)
    try:
        res = client.post(
            "/api/v1/indices/saved-queries/run-batch",
            json={"query_ids": [str(q.id)]},
        )
        assert res.status_code == 202
        job_id = res.json()["job_id"]
        for _ in range(30):
            jr = client.get(f"/api/v1/indices/import-jobs/{job_id}").json()
            if jr["status"] in ("done", "error"):
                break
            time.sleep(0.05)
        assert jr["status"] == "done"
        assert jr["result"]["succeeded"] == 1
        assert jr["result"]["added"] == 2
        assert jr["result"]["updated"] == 1
        assert len(called_urls) == 1
    finally:
        db.query(IndexImportQuery).filter(IndexImportQuery.id == q.id).delete(
            synchronize_session=False
        )
        db.commit()


def test_sample_saved_queries_status_check(client, db, monkeypatch):
    """Il test a campione limita a max 3 query e riporta status_code/ok per ciascuna."""
    import time
    from types import SimpleNamespace
    from app.api.v1 import indices
    from app.models.index_import_query import IndexImportQuery

    q = IndexImportQuery(
        url="https://esploradati.istat.it/SDMXWS/rest/data/IT1,145_360_DF_DCSC_PREZZPIND_1_4,1.0/M.IT.263/ALL/?detail=full&startPeriod=2024-01-01&dimensionAtObservation=TIME_PERIOD&format=csv",
        dataflow_id="145_360_DF_DCSC_PREZZPIND_1_4",
        key_part="M.IT.263",
        end_period_strategy="last_month_end",
        start_period_strategy="fixed",
    )
    db.add(q)
    db.commit()
    db.refresh(q)

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url, headers=None):
            return SimpleNamespace(status_code=200, text="TIME_PERIOD,OBS_VALUE\n2026-01,105.2\n")

    monkeypatch.setattr(indices, "_wait_rate_slot", lambda max_wait=45.0: None)
    monkeypatch.setattr(indices.httpx, "Client", FakeClient)

    try:
        res = client.post(
            "/api/v1/indices/saved-queries/test-sample",
            json={"query_ids": [str(q.id)], "sample_size": 3},
        )
        assert res.status_code == 202
        job_id = res.json()["job_id"]
        for _ in range(30):
            jr = client.get(f"/api/v1/indices/import-jobs/{job_id}").json()
            if jr["status"] in ("done", "error"):
                break
            time.sleep(0.05)
        assert jr["status"] == "done"
        assert jr["result"]["ok_count"] == 1
        assert jr["result"]["results"][0]["status_code"] == 200
        assert jr["result"]["results"][0]["ok"] is True
    finally:
        db.query(IndexImportQuery).filter(IndexImportQuery.id == q.id).delete(
            synchronize_session=False
        )
        db.commit()


def test_build_sdmx_url_tol_dimensions():
    """Verifica che la chiave SDMX per TOL contenga INDTOL_CST_2022.N.{code} e copra tutte le 20 TOL."""
    from app.services.sdmx_backfill import TOL_FABABB_TO_ISTAT, TOL_ISTAT_TO_FABABB

    assert len(TOL_FABABB_TO_ISTAT) == 20
    assert len(TOL_ISTAT_TO_FABABB) == 20

    cases = [
        ("FABABB101", "BUIL_ART_NOHEPROT"),
        ("FABABB102", "BUIL_ART_HEPROT"),
        ("FABABB103", "ARC_RES_HE"),
        ("FABABB105", "PAV_BITCONG"),
    ]
    for fababb_id, istat_code in cases:
        s = IndexSeries(
            id=fababb_id,
            name=f"TOL {fababb_id}",
            classification_ref="tol",
            frequency="monthly",
        )
        url = build_sdmx_url(s)
        assert url is not None
        assert "IT1,145_362_DCSC_INDICITOL_1,1.0" in url
        assert f"/M.IT.INDTOL_CST_2022.N.{istat_code}/ALL/" in url
        assert "startPeriod=2022-01-01" in url


@pytest.mark.parametrize(
    "series_id,classification_ref,frequency",
    [
        ("ISTAT_WAGES_ATECO_0010", "wages_ateco", "monthly"),
        ("ISTAT_WAGES_ATECO_41", "wages_ateco", "monthly"),
        ("ISTAT_PS_BUSINESS_49", "ps_business", "quarterly"),
        ("ISTAT_PS_BUSINESS_105", "ps_business", "monthly"),
        ("ISTAT_PPI_0020_D", "ppi", "monthly"),
        ("ISTAT_PPI_263", "ppi", "monthly"),
        ("ISTAT_NIC_ECOICOP2_00", "nic_ecoicop2", "monthly"),
        ("ISTAT_NIC_ECOICOP2_01111", "nic_ecoicop2", "monthly"),
        ("FABABB101", "tol", "monthly"),
        ("FABABB102", "tol", "monthly"),
    ],
)
def test_build_sdmx_url_passes_local_validation_all_types(
    series_id: str, classification_ref: str, frequency: str
):
    """Ogni tipologia (IR, PPS, PPI, PC, TOL) produce un URL valido per _validate_sdmx_url."""
    from app.api.v1.indices import _validate_sdmx_url

    s = IndexSeries(
        id=series_id,
        name=f"Test {series_id}",
        classification_ref=classification_ref,
        frequency=frequency,
    )
    url = build_sdmx_url(s)
    assert url is not None
    normalized, dataflow_id, key_part = _validate_sdmx_url(url)
    assert normalized.startswith("https://esploradati.istat.it/SDMXWS/rest/data/")
    assert dataflow_id
    assert key_part
