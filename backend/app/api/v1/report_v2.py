"""
API endpoint per generazione report revisione prezzi v2
Ritorna dati strutturati per sezioni per visualizzazione UI
"""

import json
import math
from uuid import UUID
import uuid as _uuid_mod
from datetime import date, datetime, timezone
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
    sal_id: str | None = None,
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
        "works_calculation_method": (
            "tabella_c"
            if (
                ct == "works"
                and not v2_state.get("works_pre_tol")
                and v2_state.get("works_calculation_method") == "tabella_c"
            )
            else "tabella_b"
        ),
        "tabella_c_motivation": v2_state.get("tabella_c_motivation"),
        "determina_reference": (
            (contract.determina_reference if contract else None)
            or v2_state.get("determina_reference")
        ),
        "clause_reference": (
            (contract.clause_reference if contract else None)
            or v2_state.get("clause_reference")
        ),
        "monitoring_cadence": (
            (contract.monitoring_cadence if contract else None)
            or v2_state.get("monitoring_cadence")
            or ("at_sal" if ct == "works" else None)
        ),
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

    if ct == "works":
        # Recupera TOL assignments (fallback da wizard_v2_state se non ancora sincronizzate)
        tol_assignments = db.query(TolAssignment).filter(TolAssignment.case_id == case_id).all()

        tol_details = []
        tol_code_by_series: dict[str, str] = {}
        tol_rows: list[tuple[str, float]] = [
            (ta.tol_code, float(ta.weight_percent)) for ta in tol_assignments
        ]
        tol_econ_by_code: dict[str, dict] = {
            ta.tol_code: {
                "works_base_amount": ta.works_base_amount,
                "safety_amount_psc": ta.safety_amount_psc,
                "safety_incidence_percent": ta.safety_incidence_percent,
                "amount_allocated": ta.amount_allocated,
            }
            for ta in tol_assignments
        }
        if not tol_rows and not v2_state.get("works_pre_tol") and isinstance(
            v2_state.get("tol_selections"), list
        ):
            for sel in v2_state["tol_selections"]:
                if isinstance(sel, dict) and sel.get("code"):
                    c_code = str(sel["code"])
                    tol_rows.append((c_code, float(sel.get("weight") or 0.0)))
                    tol_econ_by_code[c_code] = {
                        "works_base_amount": sel.get("works_base_amount"),
                        "safety_amount_psc": sel.get("safety_amount_psc"),
                        "safety_incidence_percent": sel.get("safety_incidence_percent"),
                    }

        tol_codes = list({code for code, _ in tol_rows})
        tol_masters_by_code = (
            {
                m.code: m
                for m in db.query(TolMaster).filter(TolMaster.code.in_(tol_codes)).all()
            }
            if tol_codes
            else {}
        )
        tol_series_by_code: dict[str, TolIndexSeries] = {}
        if tol_codes:
            for ts in (
                db.query(TolIndexSeries)
                .filter(TolIndexSeries.tol_code.in_(tol_codes))
                .order_by(TolIndexSeries.is_active.desc(), TolIndexSeries.created_at.desc())
                .all()
            ):
                tol_series_by_code.setdefault(ts.tol_code, ts)

        for tol_code, weight_pct in tol_rows:
            tol_master = tol_masters_by_code.get(tol_code)
            tol_series = tol_series_by_code.get(tol_code)

            amount = (
                (weight_pct / 100.0 * total_amount)
                if total_amount and weight_pct
                else None
            )
            if tol_series and tol_series.series_id:
                tol_code_by_series[tol_series.series_id] = tol_code

            econ = tol_econ_by_code.get(tol_code, {})
            tol_details.append(
                {
                    "code": tol_code,
                    "weight_percent": weight_pct,
                    "description": tol_master.short_description if tol_master else tol_code,
                    "series_id": tol_series.series_id if tol_series else None,
                    "amount": round(amount, 2) if amount is not None else None,
                    "works_base_amount": econ.get("works_base_amount"),
                    "safety_amount_psc": econ.get("safety_amount_psc"),
                    "safety_incidence_percent": econ.get("safety_incidence_percent"),
                }
            )

        if tol_details:
            classification_data = {
                "type": "TOL",
                "items": tol_details,
                "total_weight": sum(t["weight_percent"] for t in tol_details),
                "total_amount": total_amount,
                "base_works_amount": (
                    contract.base_works_amount
                    if contract and contract.base_works_amount is not None
                    else v2_state.get("base_works_amount")
                ),
                "safety_costs_psc": (
                    contract.safety_costs_psc
                    if contract and contract.safety_costs_psc is not None
                    else v2_state.get("safety_costs_psc")
                ),
                "tender_discount_percent": (
                    contract.tender_discount_percent
                    if contract and contract.tender_discount_percent is not None
                    else v2_state.get("tender_discount_percent")
                ),
                "psc_allocation_method": (
                    (contract.psc_allocation_method if contract else None)
                    or v2_state.get("psc_allocation_method")
                    or "proportional"
                ),
                "project_weight_basis": (
                    (contract.project_weight_basis if contract else None)
                    or v2_state.get("project_weight_basis")
                    or "base_tender"
                ),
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

        cpv_codes = [c.cpv_code for c in cpv_assignments if c.cpv_code]
        cpv_catalog_by_code = (
            {
                c.cpv_code: c
                for c in db.query(CpvCatalog).filter(CpvCatalog.cpv_code.in_(cpv_codes)).all()
            }
            if cpv_codes
            else {}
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
            cat = cpv_catalog_by_code.get(cpv.cpv_code)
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

    if ct != "works":
        tol_code_by_series = {}

    # Stato SAL lavori (TOL e Pre-TOL)
    works_sal_mode = False
    legacy_works_single_result = False
    works_sals_list: list[dict] = []
    works_sal_summary: dict = {}
    works_ctx: dict = {}
    active_sal: dict | None = None

    if ct == "works" and not cycle:
        from app.models.revision_cycle import RevisionCycle
        from app.services.works_sal_service import list_sals_with_summary, resolve_works_context

        works_ctx = resolve_works_context(db, case_id)
        sal_payload = list_sals_with_summary(db, case_id)
        works_sals_list = sal_payload["sals"]
        works_sal_summary = sal_payload["summary"]

        has_legacy_cycles = (
            db.query(RevisionCycle.id).filter(RevisionCycle.case_id == case_id).first() is not None
        )
        has_legacy_result = (
            isinstance(v2_state.get("result"), dict)
            or db.query(RevisionResult.id)
            .filter(RevisionResult.case_id == case_id, RevisionResult.works_sal_id.is_(None))
            .first()
            is not None
        )
        if len(works_sals_list) == 0 and (has_legacy_cycles or has_legacy_result):
            legacy_works_single_result = True
        else:
            works_sal_mode = True
            class_sec = next(
                (s for s in sections if s.title == "Classificazione"), None
            )
            if class_sec is not None and class_sec.data.get("type") == "TOL":
                class_sec.data["variants"] = works_sal_summary.get("variants") or []
                class_sec.data["effective_contract_amount"] = works_sal_summary.get(
                    "effective_contract_amount"
                )
            if sal_id:
                active_sal = next(
                    (s for s in works_sals_list if s["id"] == sal_id), None
                )
            if active_sal is None and works_sals_list:
                active_sal = next(
                    (
                        s
                        for s in works_sals_list
                        if s["status"] in ("calculated", "approved")
                    ),
                    works_sals_list[0],
                )

    # Sezione 3: Importi e Date (dal ciclo selezionato / SAL attiva / blob wizard).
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

    if works_sal_mode:
        award_bp = (
            works_sal_summary.get("effective_award_base_period")
            or works_sal_summary.get("award_base_period")
            or v2_state.get("base_period")
        )
        amounts_data = {
            "works_sal_mode": True,
            "contract_type": ct,
            "contract_amount": works_sal_summary.get("contract_amount") or total_amount,
            "effective_contract_amount": (
                works_sal_summary.get("effective_contract_amount")
                or works_sal_summary.get("contract_amount")
                or total_amount
            ),
            "base_works_amount": works_sal_summary.get("base_works_amount"),
            "safety_costs_psc": works_sal_summary.get("safety_costs_psc"),
            "tender_discount_percent": works_sal_summary.get("tender_discount_percent"),
            "psc_allocation_method": works_sal_summary.get("psc_allocation_method"),
            "project_weight_basis": works_sal_summary.get("project_weight_basis"),
            "has_cme_items": works_sal_summary.get("has_cme_items", False),
            "cme_items_count": works_sal_summary.get("cme_items_count", 0),
            "original_award_base_period": works_sal_summary.get("award_base_period"),
            "effective_award_base_period": works_sal_summary.get("effective_award_base_period"),
            "allegato_i3_max_term_month": works_sal_summary.get("allegato_i3_max_term_month"),
            "revisable_amount": (
                active_sal["amount"]
                if active_sal is not None
                else (works_sal_summary.get("contract_amount") or total_amount)
            ),
            "active_sal_works_net_base": (
                active_sal.get("works_net_base_amount") if active_sal else None
            ),
            "active_sal_safety_costs": (
                active_sal.get("safety_costs_sal") if active_sal else None
            ),
            "active_sal_accounting_mode": (
                active_sal.get("accounting_mode") if active_sal else None
            ),
            "active_sal_dl_activation_date": (
                active_sal.get("dl_activation_date") if active_sal else None
            ),
            "base_period": award_bp,
            "comparison_period": active_sal["period_end"] if active_sal else None,
            "sal_period_start": active_sal["period_start"] if active_sal else None,
            "sal_period_end": active_sal["period_end"] if active_sal else None,
            "active_sal_label": active_sal["label"] if active_sal else None,
            "total_sal_amount": works_sal_summary.get("total_sal_amount", 0.0),
            "progress_percent": works_sal_summary.get("progress_percent"),
            "total_revision_amount": works_sal_summary.get("total_revision_amount", 0.0),
            "sals_count": works_sal_summary.get("sals_count", 0),
            **_extract_contract_dates(contract, v2_state),
        }
        base_period_val = award_bp
        comparison_period_val = amounts_data["comparison_period"]
    else:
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
            "contract_type": ct,
            "contract_amount": total_amount,
            "revisable_amount": revisable or total_amount,
            "base_period": base_period_val,
            "comparison_period": comparison_period_val,
            **_extract_contract_dates(contract, v2_state),
        }

    sections.append(ReportSection(title="Importi e Date", data=amounts_data, order=3))

    # Sezione 4: Indici ISTAT (incluse serie usate nel confronto: trasparenza legale)
    if works_sal_mode:
        active_res = (
            active_sal.get("result")
            if active_sal and isinstance(active_sal.get("result"), dict)
            else None
        )
        saved_result = active_res
        active_var_id = active_sal.get("variant_id") if active_sal else None
        variants_list = works_sal_summary.get("variants") or []
        active_variant = next(
            (v for v in variants_list if v.get("id") == active_var_id),
            None,
        )
        if active_variant and isinstance(active_variant.get("tols_enriched"), list):
            comp_weights = {
                str(t["series_id"]): float(t["weight_percent"])
                for t in active_variant["tols_enriched"]
                if t.get("series_id")
            }
            active_tol_by_series = {
                str(t["series_id"]): str(t["code"])
                for t in active_variant["tols_enriched"]
                if t.get("series_id")
            }
        else:
            cfg = works_ctx.get("indices_config") or {}
            comp_weights = {}
            if cfg.get("type") == "single" and cfg.get("single_series_id"):
                comp_weights = {str(cfg["single_series_id"]): 100.0}
            elif isinstance(cfg.get("components"), dict):
                comp_weights = {str(k): float(v) for k, v in cfg["components"].items()}
            active_tol_by_series = tol_code_by_series

        from app.services.revision_calculation_v2 import (
            _get_index_observation,
            _resolve_series_frequency,
        )

        award_dt = works_ctx.get("award_base_period")
        base_100_indices: list[dict] = []
        for sid, wt in comp_weights.items():
            raw_val = None
            used_p = None
            exact_p = False
            if award_dt is not None:
                freq = _resolve_series_frequency(db, sid)
                raw_val, used_p, exact_p = _get_index_observation(db, sid, award_dt, freq)
            base_100_indices.append(
                {
                    "series_id": sid,
                    "tol_code": active_tol_by_series.get(sid),
                    "weight": wt,
                    "raw_base_value": raw_val,
                    "used_base_period": used_p.isoformat() if used_p else None,
                    "base_exact": exact_p,
                    "normalized_base_value": 100.0,
                }
            )

        active_var_info = (
            active_res.get("variant_info")
            if active_res and isinstance(active_res.get("variant_info"), dict)
            else active_variant
        )
        indices_data = {
            "works_sal_mode": True,
            "calculation_method": (
                (active_res.get("calculation_method") if active_res else None)
                or works_sal_summary.get("works_calculation_method", "tabella_b")
            ),
            "tabella_c_motivation": works_sal_summary.get("tabella_c_motivation"),
            "determina_reference": works_sal_summary.get("determina_reference"),
            "clause_reference": works_sal_summary.get("clause_reference"),
            "active_variant": active_var_info,
            "award_base_period": award_dt.isoformat() if award_dt else base_period_val,
            "synthetic_index_base": 100.0 if comp_weights else None,
            "synthetic_index_comparison": (
                active_res.get("comparison_value") if active_res else None
            ),
            "project_comparison_value": (
                active_res.get("project_comparison_value") if active_res else None
            ),
            "project_revision_coefficient": (
                active_res.get("project_revision_coefficient") if active_res else None
            ),
            "project_variation_percent": (
                active_res.get("project_variation_percent") if active_res else None
            ),
            "project_threshold_exceeded": (
                active_res.get("project_threshold_exceeded") if active_res else None
            ),
            "activation_status": active_res.get("activation_status") if active_res else None,
            "project_components": (
                active_res.get("project_components") if active_res else None
            ),
            "base_100_indices": base_100_indices,
            "averaging_mode": active_res.get("averaging_mode") if active_res else None,
            "sal_detail": active_res.get("sal_detail") if active_res else None,
            "plurimensile_detail": (
                active_res.get("plurimensile_detail") if active_res else None
            ),
            "is_manual_estimate": (
                bool(active_res.get("is_manual_estimate"))
                if active_res
                else bool(
                    isinstance((active_sal or {}).get("tol_breakdown"), dict)
                    and active_sal["tol_breakdown"].get("is_manual_estimate")
                )
            ),
            "tol_breakdown_mode": (
                active_res.get("tol_breakdown_mode")
                if active_res
                else (
                    active_sal["tol_breakdown"].get("mode")
                    if active_sal and isinstance(active_sal.get("tol_breakdown"), dict)
                    else None
                )
            ),
            "accounting_mode": (
                active_res.get("accounting_mode")
                if active_res
                else (active_sal.get("accounting_mode") if active_sal else None)
            ),
            "economic_reconciliation": (
                active_res.get("economic_reconciliation") if active_res else None
            ),
            "cme_entries_detail": (
                active_res.get("cme_entries_detail") if active_res else None
            ),
        }
        formula_steps = (
            active_res.get("steps")
            if active_res and isinstance(active_res.get("steps"), list)
            else []
        )
        single_sid = next(iter(comp_weights)) if len(comp_weights) == 1 else None
        if indices_data["calculation_method"] == "tabella_c" and active_res:
            issal_comps = active_res.get("weighted_component_variations")
            if not issal_comps and len(formula_steps) > 2 and isinstance(formula_steps[2], dict):
                d2 = formula_steps[2].get("details")
                if isinstance(d2, dict) and isinstance(d2.get("component_details"), list):
                    issal_comps = d2["component_details"]
            if issal_comps:
                indices_data["components"] = issal_comps
            if len(formula_steps) > 2 and isinstance(formula_steps[2], dict):
                d2 = formula_steps[2].get("details")
                indices_data["calc_math"] = formula_steps[2].get("calculation") or (
                    d2.get("calculation") if isinstance(d2, dict) else None
                )
            if len(formula_steps) > 1 and isinstance(formula_steps[1], dict):
                d1 = formula_steps[1].get("details")
                indices_data["project_calc_math"] = formula_steps[1].get("calculation") or (
                    d1.get("calculation") if isinstance(d1, dict) else None
                )
                if not indices_data.get("project_components") and isinstance(d1, dict):
                    if isinstance(d1.get("component_details"), list):
                        indices_data["project_components"] = d1["component_details"]
        else:
            indices_data.update(
                _extract_series_evidence(
                    formula_steps, active_res, single_sid, comp_weights or None
                )
            )
        all_sids = list(
            dict.fromkeys(
                _collect_report_series_ids(indices_data) + list(comp_weights.keys())
            )
        )
        indices_data["series_labels"] = _report_series_labels(db, all_sids)
        calc_result_row = None
    else:
        if selected_cycle is not None:
            raw_snap = selected_cycle.snapshot_json
            snap = raw_snap if isinstance(raw_snap, dict) else {}
            saved_result = snap.get("result") if isinstance(snap.get("result"), dict) else None
        else:
            saved_result = (
                v2_state.get("result") if isinstance(v2_state.get("result"), dict) else None
            )
        v2_indices_cfg = (
            v2_state.get("indices_config")
            if isinstance(v2_state.get("indices_config"), dict)
            else None
        )
        series_id = v2_indices_cfg.get("single_series_id") if v2_indices_cfg else None
        indices_data = {"synthetic_index_base": None, "synthetic_index_comparison": None}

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
        ref_candidate = (
            v2_state.get("procedure_start_date")
            if contract_type == "works" and v2_state.get("procedure_start_date")
            else base_period_val
        )
        if ref_candidate:
            try:
                raw_bp = str(ref_candidate).strip()
                ref_date = date.fromisoformat(
                    raw_bp[:10] if len(raw_bp) >= 10 else f"{raw_bp[:7]}-01"
                )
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
            "works_calculation_method": (
                contract_data["works_calculation_method"] if contract_type == "works" else None
            ),
            "tabella_c_motivation": (
                contract_data["tabella_c_motivation"] if contract_type == "works" else None
            ),
            "determina_reference": (
                contract_data["determina_reference"] if contract_type == "works" else None
            ),
            "clause_reference": (
                contract_data["clause_reference"] if contract_type == "works" else None
            ),
            "monitoring_cadence": (
                contract_data["monitoring_cadence"] if contract_type == "works" else None
            ),
            "allegato_i3_max_term_month": (
                works_sal_summary.get("allegato_i3_max_term_month")
                if works_sal_mode
                else (
                    v2_state.get("allegato_i3_max_term_month")
                    if v2_state.get("allegato_i3_enabled")
                    else None
                )
            ),
            "psc_allocation_method": (
                classification_data.get("psc_allocation_method")
                if contract_type == "works" and classification_data
                else None
            ),
            "project_weight_basis": (
                classification_data.get("project_weight_basis")
                if contract_type == "works" and classification_data
                else None
            ),
            "dl_activation_date": (
                active_sal.get("dl_activation_date")
                if works_sal_mode and active_sal
                else None
            ),
        }

    sections.append(ReportSection(title="Parametri Normativi", data=normative_params, order=5))

    # Sezione 6: Risultato Calcolo (riusa riga e passi già caricati in Sezione 4)
    if works_sal_mode:
        active_res = (
            active_sal.get("result")
            if active_sal and isinstance(active_sal.get("result"), dict)
            else None
        )
        if active_sal and active_res:
            calc_data = {
                "works_sal_mode": True,
                "calculation_method": (
                    active_res.get("calculation_method")
                    or works_sal_summary.get("works_calculation_method", "tabella_b")
                ),
                "tabella_c_motivation": (
                    active_res.get("tabella_c_motivation")
                    or works_sal_summary.get("tabella_c_motivation")
                ),
                "determina_reference": (
                    active_res.get("determina_reference")
                    or works_sal_summary.get("determina_reference")
                ),
                "clause_reference": (
                    active_res.get("clause_reference")
                    or works_sal_summary.get("clause_reference")
                ),
                "allegato_i3_max_term_month": (
                    active_res.get("allegato_i3_max_term_month")
                    or works_sal_summary.get("allegato_i3_max_term_month")
                ),
                "monitoring_cadence": (
                    active_res.get("monitoring_cadence")
                    or works_sal_summary.get("monitoring_cadence")
                ),
                "dl_activation_date": (
                    active_res.get("dl_activation_date")
                    or active_sal.get("dl_activation_date")
                ),
                "dl_activation_note": active_res.get("dl_activation_note"),
                "economic_reconciliation": active_res.get("economic_reconciliation"),
                "cme_entries_detail": active_res.get("cme_entries_detail"),
                "tol_breakdown_mode": active_res.get("tol_breakdown_mode"),
                "accounting_mode": active_res.get("accounting_mode"),
                "is_manual_estimate": bool(active_res.get("is_manual_estimate")),
                "active_sal_variant": active_res.get("variant_info"),
                "works_sals": works_sals_list,
                "works_sal_summary": works_sal_summary,
                "active_sal_id": active_sal["id"],
                "active_sal_label": active_sal["label"],
                "active_sal_status": active_sal["status"],
                "active_sal_waiting_reason": active_sal.get("waiting_reason"),
                "active_sal_period_start": active_sal["period_start"],
                "active_sal_period_end": active_sal["period_end"],
                "active_sal_amount": active_sal["amount"],
                "active_sal_tol_breakdown": active_sal.get("tol_breakdown"),
                "variation_percent": active_res.get("variation_percent"),
                "revision_coefficient": active_res.get("revision_coefficient"),
                "project_comparison_value": active_res.get("project_comparison_value"),
                "project_revision_coefficient": active_res.get("project_revision_coefficient"),
                "project_variation_percent": active_res.get("project_variation_percent"),
                "project_threshold_exceeded": active_res.get("project_threshold_exceeded"),
                "activation_status": active_res.get("activation_status"),
                "project_components": active_res.get("project_components"),
                "threshold_exceeded": active_res.get("threshold_exceeded"),
                "threshold_percent": active_res.get("threshold_percent"),
                "excess_percent": active_res.get("excess_percent"),
                "recognition_percent": active_res.get("recognition_percent"),
                "revision_amount": active_res.get("revision_amount"),
                "revision_type": active_res.get("revision_type"),
                "formula_steps": active_res.get("steps") or [],
                "components": None,
                "base_link_applied": active_res.get("base_link_applied", False),
                "base_link_details": active_res.get("base_link_details"),
                "homogenized_comparison_value": None,
                "averaging_mode": active_res.get("averaging_mode"),
                "sal_detail": active_res.get("sal_detail"),
                "plurimensile_detail": active_res.get("plurimensile_detail"),
            }
        else:
            calc_data = {
                "works_sal_mode": True,
                "calculation_method": works_sal_summary.get(
                    "works_calculation_method", "tabella_b"
                ),
                "tabella_c_motivation": works_sal_summary.get("tabella_c_motivation"),
                "active_sal_variant": (
                    {
                        "id": active_sal.get("variant_id"),
                        "sequence_no": active_sal.get("variant_sequence_no"),
                        "label": active_sal.get("variant_label"),
                        "variant_type": active_sal.get("variant_type"),
                        "approval_date": active_sal.get("variant_approval_date"),
                    }
                    if active_sal and active_sal.get("variant_id")
                    else None
                ),
                "works_sals": works_sals_list,
                "works_sal_summary": works_sal_summary,
                "active_sal_id": active_sal["id"] if active_sal else None,
                "active_sal_label": active_sal["label"] if active_sal else None,
                "active_sal_status": active_sal["status"] if active_sal else None,
                "active_sal_waiting_reason": (
                    active_sal.get("waiting_reason") if active_sal else None
                ),
                "active_sal_period_start": active_sal["period_start"] if active_sal else None,
                "active_sal_period_end": active_sal["period_end"] if active_sal else None,
                "active_sal_amount": active_sal["amount"] if active_sal else None,
                "active_sal_tol_breakdown": (
                    active_sal.get("tol_breakdown") if active_sal else None
                ),
                "variation_percent": None,
                "revision_coefficient": None,
                "threshold_exceeded": None,
                "threshold_percent": normative_params.get("threshold_percent"),
                "excess_percent": None,
                "recognition_percent": normative_params.get("recognition_rate_percent"),
                "revision_amount": None,
                "revision_type": None,
                "formula_steps": [],
                "components": None,
            }
    elif calc_result_row:
        calc_data = {
            "legacy_works_single_result": legacy_works_single_result,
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
            "legacy_works_single_result": legacy_works_single_result,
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

    report = ReportResponse(
        case_id=str(case_id),
        sections=sections,
        calculation_result=None,
        generated_at=datetime.now(timezone.utc).replace(tzinfo=None).isoformat(),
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


def _extract_contract_dates(
    contract: ContractContext | None, v2_state: dict
) -> dict[str, str | int | None]:
    """Estrae date contrattuali e durata con precedenza ContractContext → v2_state."""
    return {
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


def _as_iso(value: object) -> str | None:
    """Data → ISO YYYY-MM-DD; assente → None (chiave null, cella saltata)."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    text = str(value).strip()
    return text or None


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
    for comp in indices_data.get("project_components") or []:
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
                calc_str = details.get("calculation") or (
                    step.get("calculation") if isinstance(step, dict) else None
                )
                if calc_str:
                    entry["calc_math"] = calc_str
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
        if result.get("excess_percent") is None and overall is not None and threshold is not None:
            if abs(overall) > threshold:
                result["excess_percent"] = (
                    overall - threshold if overall > 0 else overall + threshold
                )
            else:
                result["excess_percent"] = 0.0
        result["base_value"] = None
        result["comparison_value"] = None
        if not result.get("steps") and result.get("overall_steps"):
            result["steps"] = result.get("overall_steps")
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
