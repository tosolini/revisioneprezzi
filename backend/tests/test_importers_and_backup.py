"""Test per db_backup, backup API, cpv_importer e ateco_importer."""

from __future__ import annotations

import io
import json
import subprocess
import time
import uuid
import zipfile
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from app.models.ateco_catalog import AtecoCatalog
from app.models.cpv_catalog import CpvCatalog
from app.services import ateco_importer, cpv_importer, db_backup


# ---------------------------------------------------------------------------
# db_backup.py
# ---------------------------------------------------------------------------


def test_parse_db_url_and_pg_args(monkeypatch):
    monkeypatch.setattr(
        db_backup.settings,
        "database_url",
        "postgresql://user1:secret@dbhost:5433/revdb",
    )
    info = db_backup._parse_db_url()
    assert info == {
        "host": "dbhost",
        "port": "5433",
        "user": "user1",
        "password": "secret",
        "dbname": "revdb",
    }
    args = db_backup._pg_args(info)
    assert args == [
        "--host",
        "dbhost",
        "--port",
        "5433",
        "--username",
        "user1",
        "--dbname",
        "revdb",
    ]

    monkeypatch.setattr(db_backup.settings, "database_url", "postgres://u2@localhost/mydb")
    info2 = db_backup._parse_db_url()
    assert info2["password"] == ""
    assert info2["port"] == "5432"

    monkeypatch.setattr(db_backup.settings, "database_url", "sqlite:///test.db")
    with pytest.raises(ValueError, match="Unsupported DATABASE_URL scheme"):
        db_backup._parse_db_url()


def test_export_dump_and_suggest_filename(monkeypatch):
    monkeypatch.setattr(
        db_backup.settings,
        "database_url",
        "postgresql://u:p@h:5432/d",
    )
    fake_proc = MagicMock()
    captured = {}

    def fake_popen(args, stdout, stderr, env):
        captured["args"] = args
        captured["env"] = env
        return fake_proc

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    proc = db_backup.export_dump()
    assert proc is fake_proc
    assert captured["args"][0] == "pg_dump"
    assert captured["env"]["PGPASSWORD"] == "p"

    fname = db_backup.suggest_filename()
    assert fname.startswith("revisione_prezzi_") and fname.endswith(".dump")


def test_import_dump_success_and_failure(monkeypatch):
    monkeypatch.setattr(
        db_backup.settings,
        "database_url",
        "postgresql://u:p@h:5432/d",
    )
    ok_res = MagicMock(returncode=0, stderr="  ok restored  ")
    monkeypatch.setattr(subprocess, "run", lambda *a, **kw: ok_res)
    assert db_backup.import_dump(b"fake-dump-bytes") == "ok restored"

    ok_empty = MagicMock(returncode=0, stderr="")
    monkeypatch.setattr(subprocess, "run", lambda *a, **kw: ok_empty)
    assert db_backup.import_dump(b"fake-dump-bytes") == "Import completato con successo"

    fail_res = MagicMock(returncode=1, stderr="boom error")
    monkeypatch.setattr(subprocess, "run", lambda *a, **kw: fail_res)
    with pytest.raises(RuntimeError, match="pg_restore failed"):
        db_backup.import_dump(b"bad-dump")


# ---------------------------------------------------------------------------
# backup API
# ---------------------------------------------------------------------------


def test_backup_export_endpoint(client, monkeypatch):
    fake_proc = MagicMock()
    fake_proc.stdout = io.BytesIO(b"PGDMP-TEST")
    fake_proc.stderr = io.BytesIO(b"")
    fake_proc.wait.return_value = 0
    monkeypatch.setattr(db_backup, "export_dump", lambda: fake_proc)

    r = client.get("/api/v1/backup/export")
    assert r.status_code == 200
    assert r.content == b"PGDMP-TEST"
    assert "attachment;" in r.headers.get("content-disposition", "")


def test_backup_export_failure(client, monkeypatch):
    def boom():
        raise RuntimeError("no pg_dump")

    monkeypatch.setattr(db_backup, "export_dump", boom)
    r = client.get("/api/v1/backup/export")
    assert r.status_code == 500


def test_backup_import_validation_and_success(client, monkeypatch):
    # Bad extension -> 400
    r_bad = client.post(
        "/api/v1/backup/import",
        files={"file": ("backup.txt", b"hello", "text/plain")},
    )
    assert r_bad.status_code == 400

    # Valid .dump -> 200
    monkeypatch.setattr(db_backup, "import_dump", lambda data: f"restored {len(data)} bytes")
    r_ok = client.post(
        "/api/v1/backup/import",
        files={"file": ("test.dump", b"12345", "application/octet-stream")},
    )
    assert r_ok.status_code == 200
    assert r_ok.json() == {"detail": "restored 5 bytes"}

    # RuntimeError -> 500
    def fail_runtime(_data):
        raise RuntimeError("restore error")

    monkeypatch.setattr(db_backup, "import_dump", fail_runtime)
    r_err = client.post(
        "/api/v1/backup/import",
        files={"file": ("test.dump", b"12345", "application/octet-stream")},
    )
    assert r_err.status_code == 500


# ---------------------------------------------------------------------------
# cpv_importer.py
# ---------------------------------------------------------------------------


def test_cpv_import_from_xml_and_missing(db, tmp_path: Path, monkeypatch):
    monkeypatch.setattr(cpv_importer, "_write_status", lambda _p: None)
    # Missing file
    cnt, used = cpv_importer.import_from_xml(db, tmp_path / "missing.xml")
    assert cnt == 0
    assert used.endswith("missing.xml")

    tag = uuid.uuid4().hex[:6].upper()
    c_it = f"99{tag[:6]}-1"[:10]
    c_en = f"98{tag[:6]}-2"[:10]
    c_ot = f"97{tag[:6]}-3"[:10]
    xml_content = f"""<?xml version="1.0" encoding="UTF-8"?>
<CPV_CODE>
  <CPV CODE="{c_it}">
    <TEXT LANG="EN">English fallback</TEXT>
    <TEXT LANG="IT">Descrizione italiana</TEXT>
  </CPV>
  <CPV CODE="{c_en}">
    <TEXT LANG="FR">Francais</TEXT>
    <TEXT LANG="EN">English only</TEXT>
  </CPV>
  <CPV CODE="{c_ot}">
    <TEXT LANG="DE">Deutsch only</TEXT>
  </CPV>
  <CPV><TEXT LANG="IT">Senza codice</TEXT></CPV>
</CPV_CODE>
"""
    xml_file = tmp_path / "cpv.xml"
    xml_file.write_text(xml_content, encoding="utf-8")
    try:
        cnt, used = cpv_importer.import_from_xml(db, xml_file)
        assert cnt == 3
        assert used == str(xml_file)
        r_it = db.query(CpvCatalog).filter(CpvCatalog.cpv_code == c_it).first()
        r_en = db.query(CpvCatalog).filter(CpvCatalog.cpv_code == c_en).first()
        r_ot = db.query(CpvCatalog).filter(CpvCatalog.cpv_code == c_ot).first()
        assert r_it and r_it.description == "Descrizione italiana"
        assert r_en and r_en.description == "English only"
        assert r_ot and r_ot.description == "Deutsch only"

        # Re-import updates existing row
        xml_file.write_text(
            f'<CPV_CODE><CPV CODE="{c_it}"><TEXT LANG="IT">Aggiornata</TEXT></CPV></CPV_CODE>',
            encoding="utf-8",
        )
        cnt2, _ = cpv_importer.import_from_xml(db, xml_file)
        assert cnt2 == 1
        db.refresh(r_it)
        assert r_it.description == "Aggiornata"
    finally:
        db.query(CpvCatalog).filter(CpvCatalog.cpv_code.in_([c_it, c_en, c_ot])).delete(
            synchronize_session=False
        )
        db.commit()


def test_cpv_import_from_zip_bytes(db, monkeypatch):
    monkeypatch.setattr(cpv_importer, "_write_status", lambda _p: None)
    # No XML in zip -> ValueError
    buf_empty = io.BytesIO()
    with zipfile.ZipFile(buf_empty, "w") as zf:
        zf.writestr("readme.txt", "hello")
    with pytest.raises(ValueError, match="Nessun file XML"):
        cpv_importer.import_from_zip_bytes(db, buf_empty.getvalue())

    # Valid zip with XML
    code = f"96{uuid.uuid4().hex[:6].upper()}"[:10]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("code_cpv_suppl.xml", "<CPV_CODE/>")
        zf.writestr(
            "cpv_2008.xml",
            f'<CPV_CODE><CPV CODE="{code}"><TEXT LANG="IT">CPV ZIP</TEXT></CPV></CPV_CODE>',
        )
    try:
        cnt, name = cpv_importer.import_from_zip_bytes(db, buf.getvalue())
        assert cnt == 1
        assert name == "cpv_2008.xml"
    finally:
        db.query(CpvCatalog).filter(CpvCatalog.cpv_code == code).delete(synchronize_session=False)
        db.commit()


# ---------------------------------------------------------------------------
# ateco_importer.py
# ---------------------------------------------------------------------------


def test_ateco_extract_codes_from_obj_variants():
    assert ateco_importer._is_code_list([]) is False
    assert ateco_importer._is_code_list([{"foo": 1}]) is False
    assert ateco_importer._is_code_list([{"id": "A"}]) is True

    payload = {
        "codes": [
            {"id": "A1", "Description": [{"#text": "Desc text"}]},
            {"value": "A2", "Description": {"en": "Desc en"}},
            {"@id": "A3", "Description": "Desc str"},
            {"id": "A4", "description": {"it": "Desc it"}},
            {"id": "A5", "name": {"en": "Name en"}},
            {"id": "A6", "names": {"it": "Names it"}},
            {"id": "A7", "label": "Label txt"},
        ]
    }
    codes = ateco_importer._extract_codes_from_obj(payload)
    by_code = {c["code"]: c["description"] for c in codes}
    assert by_code == {
        "A1": "Desc text",
        "A2": "Desc en",
        "A3": "Desc str",
        "A4": "Desc it",
        "A5": "Name en",
        "A6": "Names it",
        "A7": "Label txt",
    }


def test_ateco_cache_read_write(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(ateco_importer, "CACHE_DIR", tmp_path)
    assert ateco_importer._read_cache("IT1", "TEST", "1.0", 60) is None

    ateco_importer._write_cache("IT1", "TEST", "1.0", {"ok": True})
    assert ateco_importer._read_cache("IT1", "TEST", "1.0", 60) == {"ok": True}

    # Expired cache
    p = ateco_importer._cache_path("IT1", "TEST", "1.0")
    p.write_text(json.dumps({"fetched_at": int(time.time()) - 1000, "payload": {"old": 1}}))
    assert ateco_importer._read_cache("IT1", "TEST", "1.0", 60) is None

    # Corrupt cache
    p.write_text("{not-json", encoding="utf-8")
    assert ateco_importer._read_cache("IT1", "TEST", "1.0", 60) is None


def test_ateco_import_from_sdmx_mocked(db, tmp_path: Path, monkeypatch):
    monkeypatch.setattr(ateco_importer, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(ateco_importer.time, "sleep", lambda _s: None)

    code = f"Z{uuid.uuid4().hex[:4].upper()}"
    sample_payload = {"codes": [{"id": code, "name": {"en": "Test ATECO"}}]}

    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = sample_payload
    monkeypatch.setattr(ateco_importer.httpx, "get", lambda *a, **kw: fake_resp)

    try:
        cnt, tried = ateco_importer.import_from_sdmx(db, artifact_id="CUSTOM_ART", use_cache=True)
        assert cnt == 1
        assert tried == ["CUSTOM_ART"]
        row = db.query(AtecoCatalog).filter(AtecoCatalog.ateco_code == code).first()
        assert row is not None and row.description == "Test ATECO"

        # Second call hits cache and updates existing row
        monkeypatch.setattr(
            ateco_importer.httpx,
            "get",
            lambda *a, **kw: (_ for _ in ()).throw(AssertionError("should use cache")),
        )
        cnt2, _ = ateco_importer.import_from_sdmx(db, artifact_id="CUSTOM_ART", use_cache=True)
        assert cnt2 == 1
    finally:
        db.query(AtecoCatalog).filter(AtecoCatalog.ateco_code == code).delete(
            synchronize_session=False
        )
        db.commit()

    # Network error skips fallback candidates
    def net_fail(*a, **kw):
        raise RuntimeError("offline")

    monkeypatch.setattr(ateco_importer.httpx, "get", net_fail)
    cnt3, tried3 = ateco_importer.import_from_sdmx(db, use_cache=False)
    assert cnt3 == 0
    assert tried3 == ["ATECO2025"]


def test_ateco_import_from_zip(db):
    # No XML -> ValueError
    empty_buf = io.BytesIO()
    with zipfile.ZipFile(empty_buf, "w") as zf:
        zf.writestr("notes.txt", "none")
    with pytest.raises(ValueError, match="Nessun file XML"):
        ateco_importer.import_from_zip(db, empty_buf.getvalue())

    tag = uuid.uuid4().hex[:2].upper()
    sez = f"X{tag[0]}"
    div = f"{tag}"
    xml_data = f"""<Ateco>
  <Sezione>
    <Codice>{sez}</Codice>
    <Titolo>Sezione Test</Titolo>
    <Divisione>
      <Codice>{div}</Codice>
      <Titolo>Divisione Test</Titolo>
      <Gruppo>
        <Codice>.1</Codice>
        <Titolo>Gruppo Test</Titolo>
        <Classe>
          <Codice>1</Codice>
          <Titolo>Classe Test</Titolo>
          <Categoria>
            <Codice>.1</Codice>
            <Titolo>Categoria Test</Titolo>
            <Sottocategoria>
              <Codice>1</Codice>
              <Titolo>Sottocategoria Test</Titolo>
            </Sottocategoria>
          </Categoria>
        </Classe>
      </Gruppo>
    </Divisione>
  </Sezione>
</Ateco>"""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("ateco.xml", xml_data)
    expected_codes = [
        sez,
        div,
        f"{div}.1",
        f"{div}.11",
        f"{div}.11.1",
        f"{div}.11.11",
    ]
    try:
        cnt = ateco_importer.import_from_zip(db, buf.getvalue())
        assert cnt == 6
    finally:
        db.query(AtecoCatalog).filter(AtecoCatalog.ateco_code.in_(expected_codes)).delete(
            synchronize_session=False
        )
        db.commit()
