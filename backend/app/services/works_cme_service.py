"""Servizio per gestione Computo Metrico Estimativo (CME), sicurezza PSC e pesi TOL (Tabella C)."""

from __future__ import annotations

import csv
import io
import json
import math
import re
import uuid
import zipfile
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from defusedxml import ElementTree as DefusedET
from sqlalchemy.orm import Session

from app.models.contract_context import ContractContext
from app.models.tol import TolAssignment, TolMaster
from app.models.wizard_answer import WizardAnswer
from app.models.works_cme import WorksCmeItem
from app.models.works_sal import WorksSal, WorksSalStatus


def _r2(val: float) -> float:
    return float(Decimal(str(val)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _r4(val: float) -> float:
    return float(Decimal(str(val)).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))


def normalize_tol_code(raw: Any) -> str:
    """Normalizza codici TOL comuni (es. '1', 'TOL 07', 'T.O.L.14') → 'TOL.14'."""
    s = str(raw or "").strip().upper()
    if not s:
        return ""
    s = s.replace("T.O.L.", "TOL.").replace("T.O.L", "TOL")
    m = re.match(r"^(?:TOL[\s._-]*)?0*(\d{1,2})$", s)
    if m:
        num = int(m.group(1))
        if 1 <= num <= 20:
            return f"TOL.{num}"
    return s


def parse_number_flexible(raw: Any) -> float | None:
    """Parsifica numeri in formato italiano ('1.234,56', '€ 1.234,56') o standard ('1234.56')."""
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        v = float(raw)
        return v if not math.isnan(v) else None
    s = str(raw).strip()
    if not s:
        return None
    s = re.sub(r"[€$\s%]", "", s)
    if "," in s and "." in s:
        # Se l'ultima occorrenza è virgola, '.' è separatore migliaia (formato IT)
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "," in s:
        s = s.replace(",", ".")
    try:
        v = float(s)
        return v if not math.isnan(v) else None
    except ValueError:
        return None


_COL_ALIASES: dict[str, tuple[str, ...]] = {
    "item_code": (
        "codice",
        "codice voce",
        "cod.",
        "cod",
        "articolo",
        "tariffa",
        "codice tariffa",
        "voce",
        "id voce",
    ),
    "description": (
        "descrizione",
        "declaratoria",
        "lavorazione",
        "oggetto",
        "voce di elenco",
        "designazione",
    ),
    "unit": ("u.m.", "um", "u.m", "unita", "unità", "unità di misura", "unita di misura"),
    "quantity_planned": ("quantità", "quantita", "q.tà", "q.ta", "qta", "qty", "quant"),
    "unit_price_base": (
        "prezzo unitario",
        "p.u.",
        "pu",
        "prezzo",
        "prezzo base",
        "prezzo a base di gara",
        "prezzo unitario base",
    ),
    "amount_base": (
        "importo",
        "importo totale",
        "totale",
        "importo netto",
        "importo base",
        "importo lavorazioni",
        "importo a base di gara",
    ),
    "safety_amount_psc": (
        "sicurezza",
        "oneri sicurezza",
        "costi sicurezza",
        "psc",
        "quota sicurezza",
        "sicurezza psc",
    ),
    "tol_code": ("tol", "codice tol", "tipologia", "categoria tol", "t.o.l."),
    "notes": ("note", "annotazioni", "osservazioni"),
}


def _match_column(header: str) -> str | None:
    norm = re.sub(r"[\s_]+", " ", header.strip().lower()).strip()
    if not norm:
        return None
    for field, aliases in _COL_ALIASES.items():
        if norm in aliases:
            return field
    for field, aliases in _COL_ALIASES.items():
        if any(alias in norm for alias in aliases):
            return field
    return None


def _col_letters_to_idx(ref: str) -> int:
    letters = "".join(ch for ch in ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


MAX_XLSX_ENTRY_BYTES = 25 * 1024 * 1024
MAX_XLSX_COLS = 100
MAX_CME_ROWS = 20_000


def _read_zip_entry_bounded(zf: zipfile.ZipFile, name: str) -> bytes:
    """Legge una entry ZIP limitando la dimensione decompressa (difesa zip bomb)."""
    info = zf.getinfo(name)
    if info.file_size > MAX_XLSX_ENTRY_BYTES:
        raise ValueError("File XLSX troppo grande una volta decompresso (limite 25 MB per foglio).")
    with zf.open(info, "r") as fh:
        data = fh.read(MAX_XLSX_ENTRY_BYTES + 1)
    if len(data) > MAX_XLSX_ENTRY_BYTES:
        raise ValueError("File XLSX troppo grande una volta decompresso (limite 25 MB per foglio).")
    return data


def _read_xlsx_rows(content: bytes) -> list[list[str]]:
    """Legge il primo foglio .xlsx tramite zipfile + defusedxml (zero dipendenze extra)."""
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            shared_strings: list[str] = []
            if "xl/sharedStrings.xml" in zf.namelist():
                ss_bytes = _read_zip_entry_bounded(zf, "xl/sharedStrings.xml")
                ss_root = DefusedET.fromstring(ss_bytes)
                for si in ss_root.iter():
                    if si.tag.endswith("}si") or si.tag == "si":
                        parts = [
                            t.text or ""
                            for t in si.iter()
                            if t.tag.endswith("}t") or t.tag == "t"
                        ]
                        shared_strings.append("".join(parts))

            sheet_candidates = sorted(
                n for n in zf.namelist() if re.match(r"^xl/worksheets/sheet\d+\.xml$", n)
            )
            if not sheet_candidates:
                raise ValueError("Nessun foglio di lavoro trovato nel file XLSX.")
            sheet_bytes = _read_zip_entry_bounded(zf, sheet_candidates[0])
            sheet_root = DefusedET.fromstring(sheet_bytes)
    except ValueError:
        raise
    except (zipfile.BadZipFile, zipfile.LargeZipFile, KeyError, OSError, RuntimeError) as exc:
        raise ValueError("File XLSX corrotto o non valido.") from exc
    except Exception as exc:
        if "ParseError" in type(exc).__name__ or "DefusedXml" in type(exc).__name__:
            raise ValueError("Contenuto XML del file XLSX non valido.") from exc
        raise

    rows: list[list[str]] = []
    for row_el in sheet_root.iter():
        if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
            continue
        if len(rows) >= MAX_CME_ROWS:
            raise ValueError(f"Il file CME supera il limite massimo di {MAX_CME_ROWS} righe.")
        row_map: dict[int, str] = {}
        max_idx = -1
        for cell_el in row_el:
            if not (cell_el.tag.endswith("}c") or cell_el.tag == "c"):
                continue
            ref = cell_el.attrib.get("r", "")
            c_idx = _col_letters_to_idx(ref) if ref else (max_idx + 1)
            if c_idx >= MAX_XLSX_COLS:
                continue
            max_idx = max(max_idx, c_idx)
            c_type = cell_el.attrib.get("t", "")
            val_text = ""
            if c_type == "inlineStr":
                val_text = "".join(
                    t.text or ""
                    for t in cell_el.iter()
                    if t.tag.endswith("}t") or t.tag == "t"
                )
            else:
                v_el = next(
                    (ch for ch in cell_el if ch.tag.endswith("}v") or ch.tag == "v"),
                    None,
                )
                if v_el is not None and v_el.text is not None:
                    raw_v = v_el.text
                    if c_type == "s":
                        try:
                            val_text = shared_strings[int(raw_v)]
                        except (ValueError, IndexError):
                            val_text = raw_v
                    else:
                        val_text = raw_v
            row_map[c_idx] = val_text.strip()
        if max_idx >= 0:
            row_vals = [row_map.get(i, "") for i in range(max_idx + 1)]
            if any(v != "" for v in row_vals):
                rows.append(row_vals)
    return rows


def _read_csv_rows(content: bytes) -> list[list[str]]:
    text: str | None = None
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            text = content.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise ValueError("Impossibile decodificare il file CSV (encoding non supportato).")

    sample = text[:4096]
    delim = ";" if sample.count(";") >= sample.count(",") else ","
    if sample.count("\t") > max(sample.count(";"), sample.count(",")):
        delim = "\t"
    reader = csv.reader(io.StringIO(text), delimiter=delim)
    return [[cell.strip() for cell in row] for row in reader if any(c.strip() for c in row)]


def parse_cme_file(filename: str, content: bytes) -> dict[str, Any]:
    """Parsifica un file CSV o XLSX di Computo Metrico Estimativo in voci CME normalizzate."""
    ext = (filename.rsplit(".", 1)[-1] if "." in filename else "").lower()
    if ext == "csv":
        raw_rows = _read_csv_rows(content)
    elif ext == "xlsx":
        raw_rows = _read_xlsx_rows(content)
    else:
        raise ValueError("Formato CME non supportato: caricare un file .csv o .xlsx.")

    if len(raw_rows) < 2:
        raise ValueError(
            "Il file CME deve contenere almeno una riga di intestazione e una voce di computo."
        )

    header_row_idx = 0
    col_map: dict[int, str] = {}
    for idx, row in enumerate(raw_rows[:10]):
        candidate: dict[int, str] = {}
        for col_i, cell in enumerate(row):
            matched = _match_column(cell)
            if matched and matched not in candidate.values():
                candidate[col_i] = matched
        if "description" in candidate.values() or "tol_code" in candidate.values():
            header_row_idx = idx
            col_map = candidate
            break

    if not col_map:
        raise ValueError(
            "Intestazioni colonne CME non riconosciute. Colonne attese: "
            "Codice, Descrizione, U.M., Quantità, Prezzo unitario, Importo, Sicurezza, TOL."
        )

    items: list[dict[str, Any]] = []
    warnings: list[str] = []
    for row_num, row in enumerate(raw_rows[header_row_idx + 1 :], start=header_row_idx + 2):
        rec: dict[str, Any] = {}
        for col_i, field in col_map.items():
            rec[field] = row[col_i] if col_i < len(row) else ""

        desc = str(rec.get("description") or "").strip()
        code = str(rec.get("item_code") or "").strip()
        tol_raw = normalize_tol_code(rec.get("tol_code"))
        if not desc and not code:
            continue
        if not tol_raw:
            warnings.append(f"Riga {row_num} ({code or desc[:25]}): codice TOL mancante.")
            continue

        qty = parse_number_flexible(rec.get("quantity_planned"))
        pu = parse_number_flexible(rec.get("unit_price_base"))
        amt = parse_number_flexible(rec.get("amount_base"))
        safety = parse_number_flexible(rec.get("safety_amount_psc"))

        if qty is None and pu is None and amt is not None and amt > 0:
            qty = 1.0
            pu = amt
        elif qty is not None and pu is not None and (amt is None or amt == 0):
            amt = _r2(qty * pu)
        elif qty is not None and qty > 0 and pu is None and amt is not None:
            pu = round(amt / qty, 6)

        items.append(
            {
                "line_no": len(items) + 1,
                "item_code": code or f"V.{len(items) + 1:03d}",
                "description": desc or code,
                "unit": str(rec.get("unit") or "").strip() or None,
                "quantity_planned": float(qty or 0.0),
                "unit_price_base": float(pu or 0.0),
                "amount_base": _r2(float(amt or 0.0)),
                "safety_amount_psc": _r2(float(safety)) if safety is not None else None,
                "tol_code": tol_raw,
                "notes": str(rec.get("notes") or "").strip() or None,
            }
        )

    if not items:
        raise ValueError("Nessuna voce CME valida estratta dal file.")

    return {
        "items": items,
        "warnings": warnings,
        "detected_columns": col_map,
    }


_SPECIALIZED_HINTS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bscav[oi]\s+archeolog|restaur", re.I), "TOL.3"),
    (re.compile(r"\bmovimento\s+terra|sbancamento|demolizion|verde\s+urbano", re.I), "TOL.4"),
    (re.compile(r"\bcarpenteria\s+metallica|strutture?\s+in\s+acciaio", re.I), "TOL.6"),
    (re.compile(r"\bcalcestruzzo\s+armato|c\.a\.p\.|cemento\s+armato", re.I), "TOL.7"),
    (re.compile(r"\bstrutture?\s+in\s+legno|legno\s+lamellare", re.I), "TOL.8"),
    (re.compile(r"\bimpiant[oi]\s+elettric|antintrusione|illuminazione\s+intern", re.I), "TOL.14"),
    (re.compile(r"\bimpiant[oi]\s+(?:meccanic|termic|condizionament|idrico)", re.I), "TOL.15"),
    (re.compile(r"\bpali|micropali|palancol|fondazioni\s+speciali", re.I), "TOL.19"),
    (re.compile(r"\bsmaltiment|conferimento\s+rifiut|discarica", re.I), "TOL.20"),
]


def _check_cme_normative_warnings(
    items: list[dict[str, Any]],
    masters_by_code: dict[str, TolMaster],
) -> list[str]:
    warnings: list[str] = []
    assigned_tols = {it["tol_code"] for it in items}
    waste_triggers = sorted(assigned_tols & {"TOL.4", "TOL.9", "TOL.10", "TOL.18", "TOL.19"})
    if waste_triggers and "TOL.20" not in assigned_tols:
        warnings.append(
            f"Art. 4, c. 4 Allegato II.2-bis: presenti {', '.join(waste_triggers)} senza TOL.20 "
            "per l'elemento di costo rifiuti."
        )
    for it in items:
        tm = masters_by_code.get(it["tol_code"])
        if tm and not tm.is_specialized:
            desc = it.get("description") or ""
            for pat, spec_code in _SPECIALIZED_HINTS:
                if pat.search(desc):
                    warnings.append(
                        f"Voce '{it['item_code']}' assegnata alla TOL generale {it['tol_code']}, "
                        f"ma la descrizione richiama {spec_code} "
                        "(Tabella C lett. a: precedenza TOL specializzate)."
                    )
                    break
    return warnings[:15]


def compute_project_tol_weights(
    db: Session,
    tol_rows: list[dict[str, Any]],
    *,
    safety_costs_psc: float = 0.0,
    tender_discount_percent: float = 0.0,
    psc_allocation_method: str = "proportional",
    project_weight_basis: str = "base_tender",
    items_count_by_tol: dict[str, int] | None = None,
) -> dict[str, Any]:
    """Calcola allocazione PSC e pesi percentuali di progetto p_i (Tabella C lett. b-c e p. 2)."""
    if not tol_rows:
        raise ValueError("Inserire almeno una TOL con relativo importo lavorazioni a base di gara.")

    discount = float(tender_discount_percent or 0.0)
    if discount < 0.0 or discount >= 100.0:
        raise ValueError("Il ribasso d'asta deve essere compreso tra 0% e 99,99%.")

    method = (
        "specific_incidence"
        if psc_allocation_method == "specific_incidence"
        else "proportional"
    )
    basis = (
        "award_post_discount"
        if project_weight_basis == "award_post_discount"
        else "base_tender"
    )

    codes = [normalize_tol_code(r["tol_code"]) for r in tol_rows]
    masters = {
        m.code: m for m in db.query(TolMaster).filter(TolMaster.code.in_(codes)).all()
    }
    missing = sorted(set(codes) - set(masters.keys()))
    if missing:
        raise ValueError(f"Codici TOL inesistenti in catalogo: {', '.join(missing)}")

    normalized_rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in tol_rows:
        code = normalize_tol_code(raw["tol_code"])
        if code in seen:
            raise ValueError(f"Codice TOL duplicato nella ripartizione progetto: {code}")
        seen.add(code)
        wb = _r2(float(raw.get("works_base_amount") or 0.0))
        if wb < 0:
            raise ValueError(f"Importo lavorazioni negativo per {code}.")
        sp = raw.get("safety_amount_psc")
        sp_val = _r2(float(sp)) if sp is not None else 0.0
        if sp_val < 0:
            raise ValueError(f"Quota sicurezza PSC negativa per {code}.")
        normalized_rows.append(
            {
                "tol_code": code,
                "works_base_amount": wb,
                "safety_amount_psc_input": sp_val,
            }
        )

    base_works_total = _r2(sum(r["works_base_amount"] for r in normalized_rows))
    if base_works_total <= 0:
        raise ValueError(
            "L'importo complessivo delle lavorazioni a base di gara deve essere > 0 €."
        )
    if any(
        r["works_base_amount"] <= 0 and r["safety_amount_psc_input"] <= 0
        for r in normalized_rows
    ):
        raise ValueError(
            "Tabella C p. 2: tutte le TOL individuate nel progetto devono avere importo > 0 €."
        )

    psc_total_input = _r2(float(safety_costs_psc or 0.0))
    if method == "proportional":
        max_idx = max(
            range(len(normalized_rows)), key=lambda i: normalized_rows[i]["works_base_amount"]
        )
        running_psc = 0.0
        for idx, row in enumerate(normalized_rows):
            if psc_total_input > 0:
                s_val = _r2(psc_total_input * (row["works_base_amount"] / base_works_total))
            else:
                s_val = 0.0
            row["safety_amount_psc"] = s_val
            running_psc = _r2(running_psc + s_val)
        if psc_total_input > 0 and abs(psc_total_input - running_psc) > 0:
            normalized_rows[max_idx]["safety_amount_psc"] = _r2(
                normalized_rows[max_idx]["safety_amount_psc"] + (psc_total_input - running_psc)
            )
        psc_total = psc_total_input
    else:
        for row in normalized_rows:
            row["safety_amount_psc"] = row["safety_amount_psc_input"]
        psc_total = _r2(sum(r["safety_amount_psc"] for r in normalized_rows))
        if psc_total_input > 0 and abs(psc_total_input - psc_total) > 0.05:
            raise ValueError(
                f"La somma delle quote sicurezza PSC per TOL ({psc_total:.2f} €) non coincide "
                f"con i costi della sicurezza PSC totali ({psc_total_input:.2f} €)."
            )

    discount_factor = 1.0 - (discount / 100.0)
    allocations: list[dict[str, Any]] = []
    for row in normalized_rows:
        code = row["tol_code"]
        wb = row["works_base_amount"]
        wc = _r2(wb * discount_factor)
        sa = row["safety_amount_psc"]
        eff_works = wc if basis == "award_post_discount" else wb
        tot_tol = _r2(eff_works + sa)
        inc_pct = _r4((sa / wb) * 100.0) if wb > 0 else 0.0
        tm = masters.get(code)
        allocations.append(
            {
                "tol_code": code,
                "short_description": tm.short_description if tm else code,
                "is_specialized": bool(tm.is_specialized) if tm else False,
                "items_count": (items_count_by_tol or {}).get(code, 0),
                "works_base_amount": wb,
                "works_contract_amount": wc,
                "safety_amount_psc": sa,
                "safety_incidence_percent": inc_pct,
                "total_amount": tot_tol,
                "weight_percent": 0.0,
            }
        )

    grand_total_for_weights = sum(a["total_amount"] for a in allocations)
    if grand_total_for_weights <= 0:
        raise ValueError("L'importo complessivo progetto (lavori + PSC) deve essere > 0 €.")

    max_w_idx = max(range(len(allocations)), key=lambda i: allocations[i]["total_amount"])
    sum_weights = 0.0
    for a in allocations:
        w = _r4((a["total_amount"] / grand_total_for_weights) * 100.0)
        a["weight_percent"] = w
        sum_weights = _r4(sum_weights + w)
    residual = _r4(100.0 - sum_weights)
    if abs(residual) > 0:
        allocations[max_w_idx]["weight_percent"] = _r4(
            allocations[max_w_idx]["weight_percent"] + residual
        )

    contract_works_amount = _r2(base_works_total * discount_factor)
    contract_total_amount = _r2(contract_works_amount + psc_total)

    return {
        "tol_allocations": allocations,
        "base_works_amount_total": base_works_total,
        "safety_costs_psc_total": psc_total,
        "tender_discount_percent": discount,
        "contract_works_amount": contract_works_amount,
        "contract_total_amount": contract_total_amount,
        "psc_allocation_method": method,
        "project_weight_basis": basis,
    }


def _has_approved_sals(db: Session, case_id: uuid.UUID, variant_id: uuid.UUID | None) -> bool:
    q = db.query(WorksSal.id).filter(
        WorksSal.case_id == case_id,
        WorksSal.status == WorksSalStatus.approved.value,
    )
    if variant_id is None:
        q = q.filter(WorksSal.variant_id.is_(None))
    else:
        q = q.filter(WorksSal.variant_id == variant_id)
    return q.first() is not None


def _sync_wizard_tol_and_economics(
    db: Session,
    case_id: uuid.UUID,
    computed: dict[str, Any],
) -> None:
    """Sincronizza TolAssignment, ContractContext e wizard_v2_state con i pesi derivati dal CME."""
    db.query(TolAssignment).filter(TolAssignment.case_id == case_id).delete()
    for alloc in computed["tol_allocations"]:
        db.add(
            TolAssignment(
                case_id=case_id,
                tol_code=alloc["tol_code"],
                weight_percent=alloc["weight_percent"],
                amount_allocated=alloc["total_amount"],
                works_base_amount=alloc["works_base_amount"],
                safety_amount_psc=alloc["safety_amount_psc"],
                safety_incidence_percent=alloc["safety_incidence_percent"],
            )
        )

    contract = db.query(ContractContext).filter(ContractContext.case_id == case_id).first()
    if not contract:
        contract = ContractContext(case_id=case_id, contract_type="works")
        db.add(contract)
    contract.base_works_amount = computed["base_works_amount_total"]
    contract.safety_costs_psc = computed["safety_costs_psc_total"]
    contract.tender_discount_percent = computed["tender_discount_percent"]
    contract.psc_allocation_method = computed["psc_allocation_method"]
    contract.project_weight_basis = computed["project_weight_basis"]
    contract.contract_amount_total = computed["contract_total_amount"]
    contract.amount_subject_to_revision = computed["contract_total_amount"]

    wiz_row = (
        db.query(WizardAnswer)
        .filter(
            WizardAnswer.case_id == case_id,
            WizardAnswer.step == 0,
            WizardAnswer.field_key == "wizard_v2_state",
        )
        .first()
    )
    if wiz_row and wiz_row.field_value:
        try:
            state = json.loads(wiz_row.field_value)
            if isinstance(state, dict):
                state["tol_selections"] = [
                    {
                        "code": a["tol_code"],
                        "weight": a["weight_percent"],
                        "works_base_amount": a["works_base_amount"],
                        "safety_amount_psc": a["safety_amount_psc"],
                        "safety_incidence_percent": a["safety_incidence_percent"],
                    }
                    for a in computed["tol_allocations"]
                ]
                state["base_works_amount"] = computed["base_works_amount_total"]
                state["safety_costs_psc"] = computed["safety_costs_psc_total"]
                state["tender_discount_percent"] = computed["tender_discount_percent"]
                state["psc_allocation_method"] = computed["psc_allocation_method"]
                state["project_weight_basis"] = computed["project_weight_basis"]
                state["amount"] = computed["contract_total_amount"]
                wiz_row.field_value = json.dumps(state)
        except (json.JSONDecodeError, TypeError):
            # Keep synchronization non-fatal if persisted wizard state is malformed or incompatible.
            # In this case we skip updating `wizard_v2_state` and continue with DB updates above.
            pass


def list_cme_items_with_summary(
    db: Session,
    case_id: uuid.UUID,
    variant_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    q = db.query(WorksCmeItem).filter(WorksCmeItem.case_id == case_id)
    if variant_id is None:
        q = q.filter(WorksCmeItem.variant_id.is_(None))
    else:
        q = q.filter(WorksCmeItem.variant_id == variant_id)
    rows = q.order_by(WorksCmeItem.line_no.asc()).all()

    contract = db.query(ContractContext).filter(ContractContext.case_id == case_id).first()
    psc_total = float(contract.safety_costs_psc or 0.0) if contract else 0.0
    discount = float(contract.tender_discount_percent or 0.0) if contract else 0.0
    psc_method = (contract.psc_allocation_method if contract else None) or "proportional"
    weight_basis = (contract.project_weight_basis if contract else None) or "base_tender"

    items_out = [
        {
            "id": r.id,
            "case_id": r.case_id,
            "variant_id": r.variant_id,
            "line_no": r.line_no,
            "item_code": r.item_code,
            "description": r.description,
            "unit": r.unit,
            "quantity_planned": r.quantity_planned,
            "unit_price_base": r.unit_price_base,
            "amount_base": r.amount_base,
            "safety_amount_psc": r.safety_amount_psc,
            "tol_code": r.tol_code,
            "notes": r.notes,
            "created_at": r.created_at,
            "updated_at": r.updated_at,
        }
        for r in rows
    ]

    if not rows:
        return {
            "case_id": case_id,
            "variant_id": variant_id,
            "items_count": 0,
            "items": [],
            "tol_allocations": [],
            "base_works_amount_total": (
                float(contract.base_works_amount or 0.0) if contract else 0.0
            ),
            "safety_costs_psc_total": psc_total,
            "tender_discount_percent": discount,
            "contract_works_amount": (
                float(contract.contract_amount_total or 0.0) if contract else 0.0
            ),
            "contract_total_amount": (
                float(contract.contract_amount_total or 0.0) if contract else 0.0
            ),
            "psc_allocation_method": psc_method,
            "project_weight_basis": weight_basis,
            "warnings": [],
        }

    grouped: dict[str, dict[str, Any]] = {}
    counts: dict[str, int] = {}
    for r in rows:
        counts[r.tol_code] = counts.get(r.tol_code, 0) + 1
        bucket = grouped.setdefault(
            r.tol_code,
            {"tol_code": r.tol_code, "works_base_amount": 0.0, "safety_amount_psc": 0.0},
        )
        bucket["works_base_amount"] = _r2(bucket["works_base_amount"] + float(r.amount_base or 0.0))
        bucket["safety_amount_psc"] = _r2(
            bucket["safety_amount_psc"] + float(r.safety_amount_psc or 0.0)
        )

    eff_psc_total = (
        psc_total
        if psc_method == "proportional"
        else _r2(sum(b["safety_amount_psc"] for b in grouped.values()))
    )
    computed = compute_project_tol_weights(
        db,
        list(grouped.values()),
        safety_costs_psc=eff_psc_total,
        tender_discount_percent=discount,
        psc_allocation_method=psc_method,
        project_weight_basis=weight_basis,
        items_count_by_tol=counts,
    )
    masters = {
        m.code: m
        for m in db.query(TolMaster).filter(TolMaster.code.in_(list(grouped.keys()))).all()
    }
    warnings = _check_cme_normative_warnings(
        [
            {"item_code": r.item_code, "description": r.description, "tol_code": r.tol_code}
            for r in rows
        ],
        masters,
    )
    if (
        psc_method == "specific_incidence"
        and psc_total > 0
        and abs(psc_total - eff_psc_total) > 0.05
    ):
        warnings.insert(
            0,
            f"Scostamento sicurezza PSC: il totale delle voci CME ({eff_psc_total:.2f} €) "
            f"differisce dai costi PSC contrattuali ({psc_total:.2f} €).",
        )
    return {
        "case_id": case_id,
        "variant_id": variant_id,
        "items_count": len(items_out),
        "items": items_out,
        "warnings": warnings,
        **computed,
    }


def replace_cme_items(
    db: Session,
    case_id: uuid.UUID,
    *,
    variant_id: uuid.UUID | None = None,
    items: list[dict[str, Any]],
    safety_costs_psc: float | None = None,
    tender_discount_percent: float | None = None,
    psc_allocation_method: str = "proportional",
    project_weight_basis: str = "base_tender",
    sync_tol_assignments: bool = True,
) -> dict[str, Any]:
    """Sostituisce le voci CME della pratica/variante, ricalcola l'allocazione PSC e i pesi TOL."""
    if _has_approved_sals(db, case_id, variant_id):
        raise PermissionError(
            "Impossibile modificare il CME: esistono già SAL approvate "
            "collegate a questa configurazione."
        )

    codes = [normalize_tol_code(it.get("tol_code")) for it in items]
    masters = {
        m.code: m for m in db.query(TolMaster).filter(TolMaster.code.in_(codes)).all()
    }
    missing = sorted({c for c in codes if c} - set(masters.keys()))
    if missing:
        raise ValueError(f"Codici TOL inesistenti nelle voci CME: {', '.join(missing)}")

    del_q = db.query(WorksCmeItem).filter(WorksCmeItem.case_id == case_id)
    if variant_id is None:
        del_q = del_q.filter(WorksCmeItem.variant_id.is_(None))
    else:
        del_q = del_q.filter(WorksCmeItem.variant_id == variant_id)
    del_q.delete(synchronize_session=False)

    if not items:
        db.commit()
        return list_cme_items_with_summary(db, case_id, variant_id=variant_id)

    grouped: dict[str, dict[str, Any]] = {}
    counts: dict[str, int] = {}
    new_rows: list[WorksCmeItem] = []

    for idx, raw in enumerate(items, start=1):
        tol_code = normalize_tol_code(raw.get("tol_code"))
        if not tol_code:
            raise ValueError(f"Voce CME #{idx}: codice TOL obbligatorio.")
        qty = float(raw.get("quantity_planned") or 0.0)
        pu = float(raw.get("unit_price_base") or 0.0)
        amt_raw = raw.get("amount_base")
        amt = _r2(float(amt_raw)) if amt_raw is not None and float(amt_raw) > 0 else _r2(qty * pu)
        if amt <= 0 and qty > 0 and pu > 0:
            amt = _r2(qty * pu)
        safety_raw = raw.get("safety_amount_psc")
        safety_val = _r2(float(safety_raw)) if safety_raw is not None else None

        row = WorksCmeItem(
            case_id=case_id,
            variant_id=variant_id,
            line_no=int(raw.get("line_no") or idx),
            item_code=str(raw.get("item_code") or f"V.{idx:03d}").strip(),
            description=str(raw.get("description") or "").strip(),
            unit=(str(raw.get("unit") or "").strip() or None),
            quantity_planned=qty,
            unit_price_base=pu,
            amount_base=amt,
            safety_amount_psc=safety_val,
            tol_code=tol_code,
            notes=(str(raw.get("notes") or "").strip() or None),
        )
        new_rows.append(row)
        db.add(row)

        counts[tol_code] = counts.get(tol_code, 0) + 1
        bucket = grouped.setdefault(
            tol_code,
            {"tol_code": tol_code, "works_base_amount": 0.0, "safety_amount_psc": 0.0},
        )
        bucket["works_base_amount"] = _r2(bucket["works_base_amount"] + amt)
        bucket["safety_amount_psc"] = _r2(bucket["safety_amount_psc"] + float(safety_val or 0.0))

    contract = db.query(ContractContext).filter(ContractContext.case_id == case_id).first()
    eff_psc = (
        float(safety_costs_psc)
        if safety_costs_psc is not None
        else (
            float(contract.safety_costs_psc or 0.0)
            if (contract and psc_allocation_method == "proportional")
            else sum(b["safety_amount_psc"] for b in grouped.values())
        )
    )
    eff_discount = (
        float(tender_discount_percent)
        if tender_discount_percent is not None
        else (float(contract.tender_discount_percent or 0.0) if contract else 0.0)
    )

    computed = compute_project_tol_weights(
        db,
        list(grouped.values()),
        safety_costs_psc=eff_psc,
        tender_discount_percent=eff_discount,
        psc_allocation_method=psc_allocation_method,
        project_weight_basis=project_weight_basis,
        items_count_by_tol=counts,
    )

    if sync_tol_assignments and variant_id is None:
        _sync_wizard_tol_and_economics(db, case_id, computed)

    db.commit()
    return list_cme_items_with_summary(db, case_id, variant_id=variant_id)
