"""
API endpoint per generazione report revisione prezzi v2
Ritorna dati strutturati per sezioni per visualizzazione UI
"""

import json
import math
from uuid import UUID
import uuid as _uuid_mod
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.case_file import CaseFile
from app.models.contract_context import ContractContext
from app.models.tol import TolAssignment, TolMaster, TolIndexSeries
from app.models.cpv_assignment import CpvAssignment
from app.models.cpv_catalog import CpvCatalog
from app.models.index_series import IndexSeries
from app.models.revision_result import RevisionResult
from app.models.wizard_answer import WizardAnswer
from app.services.revision_calculation_v2 import resolve_normative_params

router = APIRouter(prefix="/report/v2", tags=["report-v2"])


class ReportSection(BaseModel):
    """Sezione generica del report"""

    title: str
    data: dict
    order: int


class ReportResponse(BaseModel):
    """Risposta strutturata per report v2"""

    case_id: str
    sections: list[ReportSection]
    calculation_result: Optional[dict] = None
    generated_at: str


@router.get("/cases/{case_id}")
def generate_report_v2(
    case_id: UUID,
    cycle: str | None = None,
    db: Session = Depends(get_db),
) -> ReportResponse:
    """
    Genera report strutturato per sezioni per wizard v2

    Sezioni ritornate:
    1. Dati Contratto (contract_data)
    2. Classificazione (classification)
    3. Importi e Date (amounts_dates)
    4. Indici ISTAT (indices)
    5. Risultato Calcolo (calculation)
    """
    case = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    # Immutabilità: se esiste uno snapshot con report per il ciclo, restituiscilo
    if cycle:
        try:
            rr = (
                db.query(RevisionResult)
                .filter(
                    RevisionResult.case_id == case_id,
                    RevisionResult.cycle_id == _uuid_mod.UUID(cycle),
                )
                .order_by(RevisionResult.created_at.desc())
                .first()
            )
            if (
                rr is not None
                and isinstance(rr.snapshot_json, dict)
                and "report" in rr.snapshot_json
            ):
                return ReportResponse(**rr.snapshot_json["report"])
        except (ValueError, Exception):
            # UUID non valido o snapshot corrotto: ignora la cache e rigenera
            pass  # noqa: S110

    contract = db.query(ContractContext).filter(ContractContext.case_id == case_id).first()

    sections = []

    # Pratica 1.2.0: lotto/operatore vivono come righe KV step 0
    # scritte dal modale pratica.
    step0_answers = {
        a.field_key: a.field_value
        for a in db.query(WizardAnswer)
        .filter(
            WizardAnswer.case_id == case_id,
            WizardAnswer.step == 0,
            WizardAnswer.field_key.notin_(["wizard_v2_state", "wizard_version"]),
        )
        .all()
    }
    # Stato wizard (step 0): importi/periodi/serie e risultato di calcolo.
    v2_state: dict = {}
    v2_state_row = (
        db.query(WizardAnswer)
        .filter(
            WizardAnswer.case_id == case_id,
            WizardAnswer.step == 0,
            WizardAnswer.field_key == "wizard_v2_state",
        )
        .first()
    )
    if v2_state_row and v2_state_row.field_value:
        try:
            parsed_state = json.loads(v2_state_row.field_value)
            if isinstance(parsed_state, dict):
                v2_state = parsed_state
        except (json.JSONDecodeError, TypeError, AttributeError):
            pass  # corrupt saved state: report uses step answers only
    ct = v2_state.get("contract_type") or (contract.contract_type if contract else None)

    contract_data = {
        "case_number": str(case.id),
        "title": case.title or "Senza titolo",
        "contract_type": ct,
        "contract_type_label": _get_contract_type_label(ct),
        "cig": case.cig,
        "cup": case.cup,
        "station": case.stazione_appaltante,
        "lotto": step0_answers.get("lotto"),
        "is_duration_contract": _as_flag(
            _first_present(
                contract.is_duration_contract if contract else None,
                v2_state.get("is_duration_contract"),
            )
        ),
        "instant_execution": _as_flag(
            _first_present(
                contract.instant_execution if contract else None,
                v2_state.get("instant_execution"),
            )
        ),
        "operatore_economico": step0_answers.get("operatore_economico"),
        "created_by": case.created_by,
        "case_notes": case.notes,
        "object_description": case.title or "Senza titolo",
    }

    sections.append(ReportSection(title="Dati Contratto", data=contract_data, order=1))

    total_amount = None
    if contract and contract.contract_amount_total:
        total_amount = float(contract.contract_amount_total)
    if not total_amount:
        total_amount = v2_state.get("amount") or None
    if total_amount:
        try:
            total_amount = float(total_amount)
        except (ValueError, TypeError):
            total_amount = None

    # Sezione 2: Classificazione (TOL o CPV)
    classification_data = {}

    if contract and contract.contract_type == "works":
        # Recupera TOL assignments
        tol_assignments = db.query(TolAssignment).filter(TolAssignment.case_id == case_id).all()

        tol_details = []
        for ta in tol_assignments:
            tol_master = db.query(TolMaster).filter(TolMaster.code == ta.tol_code).first()

            # Recupera series_id e indice
            tol_series = (
                db.query(TolIndexSeries).filter(TolIndexSeries.tol_code == ta.tol_code).first()
            )

            amount = (
                (float(ta.weight_percent) / 100.0 * total_amount)
                if total_amount and ta.weight_percent
                else None
            )

            tol_details.append(
                {
                    "code": ta.tol_code,
                    "weight_percent": ta.weight_percent,
                    "description": tol_master.short_description if tol_master else ta.tol_code,
                    "series_id": tol_series.series_id if tol_series else None,
                    "amount": round(amount, 2) if amount is not None else None,
                }
            )

        if tol_details:
            classification_data = {
                "type": "TOL",
                "items": tol_details,
                "total_weight": sum(t["weight_percent"] for t in tol_details),
                "total_amount": total_amount,
            }
        else:
            indices_cfg = v2_state.get("indices_config")
            components = (
                indices_cfg.get("components")
                if isinstance(indices_cfg, dict) and isinstance(indices_cfg.get("components"), dict)
                else None
            )
            pre_tol_sid = (
                indices_cfg.get("single_series_id")
                if isinstance(indices_cfg, dict)
                else None
            )

            pre_tol_items: list[dict] = []
            if components:
                series_ids = list(components.keys())
                series_rows = (
                    db.query(IndexSeries).filter(IndexSeries.id.in_(series_ids)).all()
                    if series_ids
                    else []
                )
                series_map = {row.id: row for row in series_rows}
                for sid, raw_wt in components.items():
                    try:
                        wt = float(raw_wt) if raw_wt is not None else 0.0
                    except (TypeError, ValueError):
                        wt = 0.0
                    if not math.isfinite(wt):
                        wt = 0.0
                    wt = max(0.0, min(100.0, wt))
                    row = series_map.get(sid)
                    desc = (
                        f"{row.name} (procedura ante D.M. MIT 743/2026)"
                        if row and row.name
                        else "Indice ISTAT previgente (procedura ante D.M. MIT 743/2026)"
                    )
                    pre_tol_items.append(
                        {
                            "code": sid,
                            "description": desc,
                            "weight_percent": wt,
                            "amount": (
                                round(total_amount * wt / 100.0, 2)
                                if total_amount is not None
                                else None
                            ),
                        }
                    )
            elif pre_tol_sid:
                series_row = db.query(IndexSeries).filter(IndexSeries.id == pre_tol_sid).first()
                pre_tol_desc = (
                    f"{series_row.name} (procedura ante D.M. MIT 743/2026)"
                    if series_row and series_row.name
                    else "Indice ISTAT previgente (procedura ante D.M. MIT 743/2026)"
                )
                pre_tol_items = [
                    {
                        "code": pre_tol_sid,
                        "description": pre_tol_desc,
                        "weight_percent": 100.0,
                        "amount": round(total_amount, 2) if total_amount is not None else None,
                    }
                ]

            classification_data = {
                "type": "PRE_TOL",
                "series_id": pre_tol_items[0]["code"] if len(pre_tol_items) == 1 else None,
                "description": "Procedura antecedente al D.M. MIT 743/2026 (senza TOL)",
                "items": pre_tol_items,
                "total_weight": round(sum(it["weight_percent"] for it in pre_tol_items), 2),
                "total_amount": total_amount,
            }
    else:
        # Recupera CPV assignments
        cpv_assignments = db.query(CpvAssignment).filter(CpvAssignment.case_id == case_id).all()

        secondary_weight_sum = sum(
            float(a.weight_percent)
            for a in cpv_assignments
            if not a.is_primary and a.weight_percent
        )

        cpv_details = []
        for cpv in cpv_assignments:
            if cpv.is_primary:
                wt = max(0.0, 100.0 - secondary_weight_sum)
            else:
                wt = float(cpv.weight_percent) if cpv.weight_percent else 0.0

            amount = (wt / 100.0 * total_amount) if total_amount else None

            # Usa descrizione dal catalogo CPV, non quella salvata
            # (che può essere object_description)
            cat = db.query(CpvCatalog).filter(CpvCatalog.cpv_code == cpv.cpv_code).first()
            desc = cat.description if cat else (cpv.description or cpv.cpv_code)

            cpv_details.append(
                {
                    "code": cpv.cpv_code,
                    "description": desc,
                    "weight_percent": wt,
                    "amount": round(amount, 2) if amount is not None else None,
                }
            )

        classification_data = {
            "type": "CPV",
            "items": cpv_details,
            "total_weight": sum(d["weight_percent"] for d in cpv_details),
            "total_amount": total_amount,
        }

    sections.append(ReportSection(title="Classificazione", data=classification_data, order=2))

    # Sezione 3: Importi e Date (dal ciclo selezionato o dal blob wizard + proiezione contratto).
    selected_cycle = None
    if cycle:
        try:
            from app.models.revision_cycle import RevisionCycle

            selected_cycle = (
                db.query(RevisionCycle)
                .filter(
                    RevisionCycle.id == _uuid_mod.UUID(cycle),
                    RevisionCycle.case_id == case_id,
                )
                .first()
            )
        except ValueError:
            selected_cycle = None

    revisable = (
        selected_cycle.amount
        if selected_cycle is not None and selected_cycle.amount is not None
        else v2_state.get("amount")
    )
    base_period_val = (
        selected_cycle.base_period.isoformat()
        if selected_cycle is not None
        else v2_state.get("base_period")
    )
    comparison_period_val = (
        selected_cycle.comparison_period.isoformat()
        if selected_cycle is not None
        else v2_state.get("comparison_period")
    )

    amounts_data = {
        "contract_amount": total_amount,
        "revisable_amount": revisable or total_amount,
        "base_period": base_period_val,
        "comparison_period": comparison_period_val,
        "stipulation_date": _as_iso(
            _first_present(
                contract.stipulation_date if contract else None,
                v2_state.get("stipulation_date"),
            )
        ),
        "execution_start_date": _as_iso(
            _first_present(
                contract.execution_start_date if contract else None,
                v2_state.get("execution_start_date"),
            )
        ),
        "contract_end_date": _as_iso(
            _first_present(
                contract.contract_end_date if contract else None,
                v2_state.get("contract_end_date"),
            )
        ),
        "duration_months": _as_int(
            _first_present(
                contract.duration_months if contract else None,
                v2_state.get("duration_months"),
            )
        ),
    }

    sections.append(ReportSection(title="Importi e Date", data=amounts_data, order=3))

    # Sezione 4: Indici ISTAT (incluse serie usate nel confronto: trasparenza legale)
    if selected_cycle is not None:
        raw_snap = selected_cycle.snapshot_json
        snap = raw_snap if isinstance(raw_snap, dict) else {}
        saved_result = snap.get("result") if isinstance(snap.get("result"), dict) else None
    else:
        saved_result = v2_state.get("result") if isinstance(v2_state.get("result"), dict) else None
    v2_indices_cfg = (
        v2_state.get("indices_config") if isinstance(v2_state.get("indices_config"), dict) else None
    )
    series_id = v2_indices_cfg.get("single_series_id") if v2_indices_cfg else None
    indices_data: dict = {"synthetic_index_base": None, "synthetic_index_comparison": None}

    is_plurimensile = bool(
        saved_result and saved_result.get("averaging_mode") == "plurimensile_mean"
    )
    if series_id and not is_plurimensile:
        base_period_str = base_period_val
        comp_period_str = comparison_period_val
        for period_str, key in [
            (base_period_str, "synthetic_index_base"),
            (comp_period_str, "synthetic_index_comparison"),
        ]:
            if period_str:
                try:
                    period_date = date.fromisoformat(
                        period_str
                        if "-" in period_str and len(period_str) == 10
                        else f"{period_str}-01"
                    )
                    from app.services.revision_calculation_v2 import _get_index_value

                    val = _get_index_value(db, series_id, period_date)
                    if val is not None:
                        indices_data[key] = val
                except ValueError:
                    pass  # malformed period string: omit synthetic index for this period
    if indices_data["synthetic_index_base"] is None and saved_result:
        indices_data["synthetic_index_base"] = saved_result.get("base_value")
    if indices_data["synthetic_index_comparison"] is None and saved_result:
        indices_data["synthetic_index_comparison"] = saved_result.get("comparison_value")
    if is_plurimensile and saved_result:
        indices_data["averaging_mode"] = saved_result.get("averaging_mode")
        indices_data["plurimensile_detail"] = saved_result.get("plurimensile_detail")

    # Ultimo risultato salvato: fonte primaria delle serie effettivamente usate
    q = db.query(RevisionResult).filter(RevisionResult.case_id == case_id)
    if cycle:
        try:
            q = q.filter(RevisionResult.cycle_id == _uuid_mod.UUID(cycle))
        except ValueError:
            # cycle id non valido: ignora il filtro
            pass
    calc_result_row = q.order_by(RevisionResult.created_at.desc()).first()
    try:
        detail = calc_result_row.formula_detail if calc_result_row else None
        formula_steps = json.loads(detail or "[]")
        if not isinstance(formula_steps, list):
            formula_steps = []
    except (json.JSONDecodeError, TypeError, AttributeError):
        formula_steps = []
    if not formula_steps and isinstance(saved_result, dict):
        fallback_steps = saved_result.get("steps")
        if isinstance(fallback_steps, list):
            formula_steps = fallback_steps

    # saved_result già estratto dal blob V2 sopra; qui solo evidenza serie

    fallback_components: dict | None = None
    if (
        selected_cycle is not None
        and selected_cycle.plan is not None
        and selected_cycle.plan.series
    ):
        fallback_components = {
            s.series_id: s.weight for s in selected_cycle.plan.series
        }
    elif (
        v2_indices_cfg
        and isinstance(v2_indices_cfg.get("components"), dict)
        and v2_indices_cfg["components"]
    ):
        fallback_components = v2_indices_cfg["components"]

    indices_data.update(
        _extract_series_evidence(formula_steps, saved_result, series_id, fallback_components)
    )
    indices_data["series_labels"] = _report_series_labels(
        db,
        _collect_report_series_ids(indices_data),
    )
    sections.append(ReportSection(title="Indici ISTAT", data=indices_data, order=4))

    # Sezione 5: Parametri Normativi
    raw_ct = contract.contract_type if contract else None
    # Normalize: vecchi blob possono contenere "service"/"supply".
    CT_NORMALIZE = {
        "service": "services",
        "supply": "supplies",
        "works": "works",
        "services": "services",
        "supplies": "supplies",
        "mixed": "mixed",
    }
    contract_type = CT_NORMALIZE.get(raw_ct) if raw_ct else None
    normative_params = {}
    if contract_type:
        ref_date: date | None = None
        if base_period_val:
            try:
                raw_bp = str(base_period_val).strip()
                ref_date = date.fromisoformat(raw_bp if len(raw_bp) == 10 else f"{raw_bp[:7]}-01")
            except ValueError:
                ref_date = None
        params = resolve_normative_params(
            contract_type=contract_type,  # type: ignore[arg-type]
            works_pre_tol=bool(v2_state.get("works_pre_tol")),
            reference_date=ref_date,
            threshold_override=v2_state.get("pre_tol_threshold_override"),
            recognition_override=v2_state.get("pre_tol_recognition_override"),
        )
        normative_params = {
            "threshold_percent": params.get("threshold_percent"),
            "recognition_rate_percent": params.get("recognition_rate_percent"),
            "reference": params.get("reference"),
            "regime": params.get("regime"),
            "art60_applicable": params.get("art60_applicable"),
        }

    sections.append(ReportSection(title="Parametri Normativi", data=normative_params, order=5))

    # Sezione 6: Risultato Calcolo (riusa riga e passi già caricati in Sezione 4)
    if calc_result_row:
        calc_data = {
            "variation_percent": calc_result_row.variation_percent,
            "threshold_exceeded": (
                abs(calc_result_row.variation_percent or 0)
                > abs(calc_result_row.threshold_percent or 0)
            )
            if calc_result_row.variation_percent is not None
            else None,
            "threshold_percent": calc_result_row.threshold_percent,
            "excess_percent": calc_result_row.excess_percent,
            "recognition_percent": calc_result_row.recognition_percent,
            "revision_amount": calc_result_row.revision_amount,
            "revision_type": (
                "aumento"
                if (calc_result_row.revision_amount or 0) > 0
                else "decurtazione"
                if (calc_result_row.revision_amount or 0) < 0
                else None
            ),
            "formula_steps": formula_steps,
            "components": _multi_component_rows(saved_result),
            "base_link_applied": (
                saved_result.get("base_link_applied", False) if saved_result else False
            ),
            "base_link_details": saved_result.get("base_link_details") if saved_result else None,
            "homogenized_comparison_value": (
                saved_result.get("homogenized_comparison_value") if saved_result else None
            ),
            "averaging_mode": (
                saved_result.get("averaging_mode") if saved_result else None
            ),
            "plurimensile_detail": (
                saved_result.get("plurimensile_detail") if saved_result else None
            ),
        }
    else:
        calc_data = {
            "variation_percent": None,
            "threshold_exceeded": None,
            "threshold_percent": None,
            "excess_percent": None,
            "recognition_percent": None,
            "revision_amount": None,
            "revision_type": None,
            "formula_steps": [],
            "components": _multi_component_rows(saved_result),
        }

    sections.append(ReportSection(title="Risultato Calcolo", data=calc_data, order=6))

    from datetime import datetime

    report = ReportResponse(
        case_id=str(case_id),
        sections=sections,
        calculation_result=None,
        generated_at=datetime.utcnow().isoformat(),
    )

    # Immutabilità per ciclo: se è stato richiesto un ciclo e esiste uno
    # snapshot salvato, usalo; altrimenti salva il report appena generato
    # nello snapshot del ciclo per le chiamate successive.
    if cycle:
        try:
            rr = None
            q = db.query(RevisionResult).filter(RevisionResult.case_id == case_id)
            try:
                rr = (
                    q.filter(RevisionResult.cycle_id == _uuid_mod.UUID(cycle))
                    .order_by(RevisionResult.created_at.desc())
                    .first()
                )
            except ValueError:
                rr = None
            if (
                rr is not None
                and isinstance(rr.snapshot_json, dict)
                and "report" in rr.snapshot_json
            ):
                cached = rr.snapshot_json["report"]
                try:
                    return ReportResponse(**cached)
                except Exception:
                    # snapshot non leggibile: rigenera
                    pass
            if rr is not None and (
                not isinstance(rr.snapshot_json, dict) or "report" not in rr.snapshot_json
            ):
                snap = dict(rr.snapshot_json) if isinstance(rr.snapshot_json, dict) else {}
                snap["report"] = report.model_dump()
                rr.snapshot_json = snap
                db.commit()
        except Exception:
            db.rollback()

    return report


def _get_contract_type_label(contract_type: Optional[str]) -> str:
    """Converte contract_type in label italiana"""
    labels = {
        "works": "Lavori",
        "services": "Servizi",
        "service": "Servizi",
        "supplies": "Forniture",
        "supply": "Forniture",
        "mixed": "Misto servizi-forniture",
    }
    return labels.get(contract_type, contract_type or "Non specificato")


def _first_present(*values: object) -> object:
    """Primo valore non-None (catena ContractContext → blob → legacy)."""
    for v in values:
        if v is not None:
            return v
    return None


def _as_flag(value: object) -> bool | None:
    """bool|None per S1: assente → None (—), altrimenti semantica V1."""
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return value
    return str(value) in ("true", "True", "1")


def _as_iso(value: object) -> str | None:
    """Data → ISO YYYY-MM-DD; assente → None (chiave null, cella saltata)."""
    if value is None or value == "":
        return None
    if isinstance(value, date):
        return value.isoformat()
    return str(value)


def _as_int(value: object) -> int | None:
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return None
    try:
        return int(float(str(value)))
    except (ValueError, TypeError):
        return None


def _collect_report_series_ids(indices_data: dict) -> list[str]:
    """Raccoglie tutti i series_id citati nella sezione Indici del report."""
    ids: list[str] = []
    if indices_data.get("series_id"):
        ids.append(indices_data["series_id"])
    for comp in indices_data.get("components") or []:
        if isinstance(comp, dict) and comp.get("series_id"):
            ids.append(comp["series_id"])
    for group in indices_data.get("multi_components") or []:
        if not isinstance(group, dict):
            continue
        if group.get("series_id"):
            ids.append(group["series_id"])
        for comp in group.get("components") or []:
            if isinstance(comp, dict) and comp.get("series_id"):
                ids.append(comp["series_id"])
    return ids


def _ecoicop_series_labels(db, series_ids: list[str]) -> dict[str, str]:
    """Descrizioni ECOICOP 2 per le serie NIC citate nel report."""
    from app.services.ecoicop_labels import ecoicop_labels_for_series_ids

    return ecoicop_labels_for_series_ids(db, series_ids)


def _report_series_labels(db, series_ids: list[str]) -> dict[str, str]:
    """Etichette leggibili per le serie citate nel report: ECOICOP + ATECO.

    Riusa la stessa risoluzione del catalogo (AtecoCatalog + fallback
    Tabella D), così wages_ateco & co. non restano codici muti.
    """
    from app.api.v1.indices import _ateco_labels_for_wages
    from app.models.index_series import IndexSeries

    labels = _ecoicop_series_labels(db, series_ids)
    rows = db.query(IndexSeries).filter(IndexSeries.id.in_(series_ids)).all() if series_ids else []
    for sid, label in _ateco_labels_for_wages(db, rows).items():
        if label and sid not in labels:
            labels[sid] = label
    return labels


def _multi_component_rows(saved_result: dict | None) -> list | None:
    """Righe per-componente Art. 13 da blob V2 (is_multi_component)."""
    saved = saved_result if isinstance(saved_result, dict) else {}
    if not saved.get("is_multi_component"):
        return None
    multi = saved.get("components")
    if not isinstance(multi, list):
        return None
    rows = []
    for comp in multi:
        if not isinstance(comp, dict):
            continue
        res = comp.get("result") if isinstance(comp.get("result"), dict) else {}
        rows.append(
            {
                "description": comp.get("description"),
                "amount": comp.get("amount"),
                "variation_percent": res.get("variation_percent"),
                "revision_amount": res.get("revision_amount"),
            }
        )
    return rows or None


def _extract_series_evidence(
    formula_steps: list,
    saved_result: dict | None,
    fallback_series_id: str | None,
    fallback_components: dict | None = None,
) -> dict:
    """Estrae le serie ISTAT usate nel confronto per il report (trasparenza legale).

    Fonti, in ordine: passi del calcolo salvato in RevisionResult
    (`details.serie` per il singolo, `details.component_details` per il composito),
    risultato persistito nello stato wizard-v2 (copre anche il multi-componente),
    serie selezionata allo step 4 come ultima istanza.
    """
    evidence: dict = {}

    def _from_steps(steps: list, entry: dict) -> None:
        for step in steps or []:
            details = step.get("details") if isinstance(step, dict) else None
            if not isinstance(details, dict):
                continue
            if details.get("serie") and "series_id" not in entry:
                entry["series_id"] = details.get("serie")
            if isinstance(details.get("component_details"), list) and "components" not in entry:
                entry["components"] = details["component_details"]
                if details.get("calculation"):
                    entry["calc_math"] = details["calculation"]
            elif (
                isinstance(details.get("componenti"), dict)
                and details["componenti"]
                and "components" not in entry
            ):
                entry["components"] = [
                    {"series_id": str(sid), "weight": float(w)}
                    for sid, w in details["componenti"].items()
                ]

    _from_steps(formula_steps, evidence)

    saved = saved_result if isinstance(saved_result, dict) else {}
    if "series_id" not in evidence and "components" not in evidence:
        wcv = saved.get("weighted_component_variations")
        if isinstance(wcv, list) and wcv:
            evidence["components"] = wcv

    multi = saved.get("components") if saved.get("is_multi_component") else None
    if isinstance(multi, list) and multi:
        groups = []
        for comp in multi:
            if not isinstance(comp, dict):
                continue
            res = comp.get("result") if isinstance(comp.get("result"), dict) else {}
            entry: dict = {
                "description": comp.get("description"),
                "amount": comp.get("amount"),
            }
            _from_steps(res.get("steps") if isinstance(res, dict) else [], entry)
            if "series_id" not in entry and "components" not in entry and isinstance(res, dict):
                for cfg_src in (res.get("indices_config"), comp.get("indices_config")):
                    if isinstance(cfg_src, dict) and cfg_src.get("single_series_id"):
                        entry["series_id"] = cfg_src["single_series_id"]
                        break
            groups.append(entry)
        if groups:
            evidence["multi_components"] = groups

    if (
        "series_id" not in evidence
        and "components" not in evidence
        and "multi_components" not in evidence
    ):
        if isinstance(fallback_components, dict) and fallback_components:
            evidence["components"] = [
                {"series_id": str(sid), "weight": float(w)}
                for sid, w in fallback_components.items()
            ]
        elif fallback_series_id:
            evidence["series_id"] = fallback_series_id
    return evidence


@router.post("/cases/{case_id}/calculation")
def add_calculation_to_report(
    case_id: UUID, calculation_result: dict, db: Session = Depends(get_db)
):
    """
    Aggiunge risultato calcolo al report
    (questo endpoint può essere chiamato dopo il calcolo per aggiornare il report)
    """
    case = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    from app.services.calculation_service import save_result

    # Normalizza il risultato v2 nelle colonne di RevisionResult:
    # il ramo multi-componente espone overall_variation_percent invece di
    # variation_percent e non ha valori sintetici.
    result = dict(calculation_result)
    if result.get("is_multi_component"):
        result["variation_percent"] = result.get("overall_variation_percent")
        overall = result.get("overall_variation_percent")
        threshold = result.get("threshold_percent")
        result["excess_percent"] = (
            max(0.0, (overall or 0.0) - (threshold or 0.0)) if overall is not None else None
        )
        result["base_value"] = None
        result["comparison_value"] = None
        result["recognition_percent"] = None
        if not result.get("steps") and not result.get("formula_detail"):
            result["formula_detail"] = result.get("summary") or ""

    last = (
        db.query(RevisionResult)
        .filter(RevisionResult.case_id == case_id)
        .order_by(RevisionResult.result_version.desc())
        .first()
    )
    next_version = (last.result_version + 1) if last else 1
    record = save_result(db, case_id, result, version=next_version)
    db.commit()

    return {
        "case_id": str(case_id),
        "calculation_saved": True,
        "result_version": next_version,
        "result_id": str(record.id),
    }


@router.get("/cases/{case_id}/fascicolo")
def fascicolo(case_id: UUID, db: Session = Depends(get_db)):
    case = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    plan = None
    cycles = []
    try:
        from app.models.revision_plan import RevisionPlan
        from app.models.revision_cycle import RevisionCycle

        plan = db.query(RevisionPlan).filter(RevisionPlan.case_id == case_id).first()
        if plan:
            cycles = (
                db.query(RevisionCycle)
                .filter(RevisionCycle.plan_id == plan.id)
                .order_by(RevisionCycle.sequence_no)
                .all()
            )
    except Exception:
        # errore nel caricamento del piano: fascicolo senza cicli
        pass

    out_cycles = []
    for c in cycles:
        rep = None
        try:
            rep = generate_report_v2(case_id, cycle=str(c.id), db=db)
        except Exception as e:  # noqa: BLE001
            rep = {"error": str(e)}
        _rr = (
            db.query(RevisionResult).filter(RevisionResult.id == c.result_id).first()
            if c.result_id
            else None
        )
        out_cycles.append(
            {
                "cycle": {
                    "id": str(c.id),
                    "sequence_no": c.sequence_no,
                    "base_period": c.base_period.isoformat(),
                    "comparison_period": c.comparison_period.isoformat(),
                    "amount": c.amount,
                    "status": c.status,
                    "variation_percent": _rr.variation_percent if _rr else None,
                    "revision_amount": _rr.revision_amount if _rr else None,
                    "snapshot_hash": c.snapshot_hash,
                },
                "report": rep,
            }
        )
    return {
        "case_id": str(case_id),
        "plan": (
            {
                "id": str(plan.id),
                "frequency": plan.frequency,
                "status": plan.status,
                "plan_version": plan.plan_version,
            }
            if plan
            else None
        ),
        "cycles": out_cycles,
    }
