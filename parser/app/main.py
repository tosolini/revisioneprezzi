import os
import re
import tempfile
from datetime import date as _date
from typing import Optional

from fastapi import FastAPI, File, UploadFile, HTTPException

from app.extractors import DocxExtractor, PdfExtractor
from app.patterns import PATTERNS
from app.schemas import ExtractionResult, ExtractResponse

app = FastAPI(title="revprezzi-parser", version="0.1.0")

BACKEND_URL = os.getenv("BACKEND_URL", "http://backend:8000")

# Reject oversized uploads to avoid memory exhaustion (DoS). Mirrors the
# backend/nginx 20 MB limit.
MAX_UPLOAD_BYTES = 20 * 1024 * 1024


def detect_format(filename: str) -> str:
    ext = filename.rsplit(".", 1)[-1].lower()
    if ext in ("docx",):
        return "docx"
    if ext in ("pdf",):
        return "pdf"
    raise HTTPException(status_code=400, detail=f"Formato non supportato: .{ext}")


def extract_text(file_path: str, fmt: str) -> str:
    if fmt == "docx":
        return DocxExtractor().extract(file_path)
    if fmt == "pdf":
        return PdfExtractor().extract(file_path)
    raise HTTPException(status_code=400, detail=f"Formato sconosciuto: {fmt}")


def apply_patterns(text: str) -> dict:
    result: dict[str, str | None] = {}
    for field, patterns in PATTERNS.items():
        for pat in patterns:
            m = pat.search(text)
            if m:
                try:
                    result[field] = m.group(1).strip()
                except IndexError:
                    result[field] = m.group(0).strip()
                break
        result.setdefault(field, None)
    return result


def clean_importo(raw: Optional[str]) -> Optional[float]:
    if not raw:
        return None
    s = raw.strip()
    if "," in s:
        cleaned = s.replace(".", "").replace(",", ".")
    elif s.count(".") == 1 and len(s.split(".")[1]) <= 2:
        cleaned = s
    else:
        cleaned = s.replace(".", "")
    try:
        return float(cleaned)
    except ValueError:
        return None


def clean_percent(raw: Optional[str]) -> Optional[float]:
    val = clean_importo(raw)
    if val is None or val < 0 or val >= 100:
        return None
    return round(val, 4)


def clean_durata(raw: Optional[str]) -> Optional[int]:
    if not raw:
        return None
    try:
        return int(raw)
    except ValueError:
        return None

MESE_ISO = {
    "gennaio": "01", "febbraio": "02", "marzo": "03", "aprile": "04",
    "maggio": "05", "giugno": "06", "luglio": "07", "agosto": "08",
    "settembre": "09", "ottobre": "10", "novembre": "11", "dicembre": "12",
}


def clean_data(raw: Optional[str]) -> Optional[str]:
    """'1 gennaio 2024' o ISO → YYYY-MM-DD; resto → None (mai sporco)."""
    if not raw:
        return None
    s = raw.strip()
    if "-" in s and len(s) >= 8 and s[0].isdigit():
        try:
            return _date.fromisoformat(s[:10]).isoformat()
        except ValueError:
            return None
    m = re.match(r"(\d{1,2})\s+([A-Za-zàèéìòù]+)\s+(\d{4})$", s, re.IGNORECASE)
    if not m:
        return None
    month = MESE_ISO.get(m.group(2).lower())
    if not month:
        return None
    try:
        return _date(int(m.group(3)), int(month), int(m.group(1))).isoformat()
    except ValueError:
        return None


def months_between(start_iso: Optional[str], end_iso: Optional[str]) -> Optional[int]:
    """Mesi interi fra due ISO (floor, >=0); None se non confrontabili."""
    if not start_iso or not end_iso:
        return None
    try:
        a = _date.fromisoformat(start_iso[:10])
        b = _date.fromisoformat(end_iso[:10])
    except ValueError:
        return None
    months = (b.year - a.year) * 12 + (b.month - a.month)
    if b.day < a.day:
        months -= 1
    return months if months >= 0 else None

def build_result(raw_text: str, matched: dict) -> ExtractionResult:
    stipula = clean_data(matched.get("data_stipula"))
    inizio = clean_data(matched.get("data_inizio"))
    fine = clean_data(matched.get("data_fine"))
    # Durata esplicita vince; altrimenti mesi interi avvio→termine.
    durata = clean_durata(matched.get("durata_mesi")) or months_between(inizio, fine)
    return ExtractionResult(
        ente=matched.get("ente"),
        cig=matched.get("cig"),
        cup=matched.get("cup"),
        oggetto=matched.get("oggetto"),
        cpv_primary=matched.get("cpv"),
        importo_complessivo=clean_importo(matched.get("importo_complessivo")),
        durata_mesi=durata,
        natura=matched.get("natura"),
        data_stipula=stipula,
        data_inizio=inizio,
        data_fine=fine,
        operatore_economico=matched.get("operatore_economico"),
        importo_lavori_base_gara=clean_importo(matched.get("importo_lavori_base_gara")),
        oneri_sicurezza=clean_importo(matched.get("oneri_sicurezza")),
        ribasso_percent=clean_percent(matched.get("ribasso_percent")),
        determina_a_contrarre=matched.get("determina_a_contrarre"),
        raw_text=raw_text,
    )


@app.post("/extract", response_model=ExtractResponse)
async def extract(file: UploadFile = File(...)):
    if not file.filename:
        raise HTTPException(400, "Nessun file fornito")

    fmt = detect_format(file.filename)

    contents = b""
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        contents += chunk
        if len(contents) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                413,
                f"File troppo grande (limite {MAX_UPLOAD_BYTES // (1024 * 1024)} MB)",
            )

    with tempfile.NamedTemporaryFile(delete=False, suffix=f".{fmt}") as tmp:
        tmp.write(contents)
        tmp_path = tmp.name

    try:
        raw_text = extract_text(tmp_path, fmt)
    finally:
        os.unlink(tmp_path)

    if not raw_text.strip():
        raise HTTPException(422, "Impossibile estrarre testo dal documento")

    matched = apply_patterns(raw_text)
    result = build_result(raw_text, matched)
    return ExtractResponse(fields=result)
