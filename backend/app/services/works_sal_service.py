"""Servizio per la gestione multi-SAL dei contratti di lavori (TOL e Pre-TOL)."""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy.orm import Session

from app.models.contract_context import ContractContext
from app.models.revision_cycle import RevisionCycle
from app.models.revision_plan import RevisionPlan
from app.models.revision_result import RevisionResult
from app.models.tol import TolAssignment
from app.models.wizard_answer import WizardAnswer
from app.models.works_sal import WorksSal, WorksSalStatus
from app.models.works_variant import WorksVariant
from app.services.revision_calculation_v2 import (
    _round,
    calculate_works_sal_revision,
    calculate_works_sal_tabella_c_revision,
)
from app.services.revision_plan_service import _latest_saved_queries
from app.services.works_variant_service import (
    list_variants_serialized,
    load_variants,
    resolve_auto_variant,
    resolve_series_for_tol,
    resolve_tols_bundle,
)


def _month_start(d: date) -> date:
    return date(d.year, d.month, 1)


def _months_between(start: date, end: date) -> int:
    s = _month_start(start)
    e = _month_start(end)
    if e < s:
        return 0
    return (e.year - s.year) * 12 + (e.month - s.month) + 1


def _parse_iso_month(raw: object) -> date | None:
    if raw is None:
        return None
    if isinstance(raw, date):
        return _month_start(raw)
    s = str(raw).strip()
    if not s:
        return None
    try:
        parsed = date.fromisoformat(s[:10] if len(s) >= 10 else f"{s[:7]}-01")
        return _month_start(parsed)
    except ValueError:
        return None


def _parse_exact_date(raw: object) -> date | None:
    if raw is None:
        return None
    if isinstance(raw, date):
        return raw
    s = str(raw).strip()
    if not s:
        return None
    try:
        return date.fromisoformat(s[:10] if len(s) >= 10 else f"{s[:7]}-01")
    except ValueError:
        return None


def _load_v2_state(db: Session, case_id: uuid.UUID) -> dict[str, Any]:
    row = (
        db.query(WizardAnswer)
        .filter(
            WizardAnswer.case_id == case_id,
            WizardAnswer.step == 0,
            WizardAnswer.field_key == "wizard_v2_state",
        )
        .first()
    )
    if not row or not row.field_value:
        return {}
    try:
        parsed = json.loads(row.field_value)
        return parsed if isinstance(parsed, dict) else {}
    except (json.JSONDecodeError, TypeError):
        return {}


def resolve_works_context(db: Session, case_id: uuid.UUID) -> dict[str, Any]:
    """Risolve contesto, parametri, configurazione indici e varianti Art. 7."""
    contract = db.query(ContractContext).filter(ContractContext.case_id == case_id).first()
    state = _load_v2_state(db, case_id)

    ct = state.get("contract_type") or (contract.contract_type if contract else None)
    works_pre_tol = bool(state.get("works_pre_tol"))
    raw_method = state.get("works_calculation_method")
    works_calc_method = (
        "tabella_c" if (not works_pre_tol and raw_method == "tabella_c") else "tabella_b"
    )
    raw_mot = state.get("tabella_c_motivation")
    tabella_c_motivation = (
        str(raw_mot).strip() if isinstance(raw_mot, str) and raw_mot.strip() else None
    )

    award_base = _parse_iso_month(state.get("base_period")) or _parse_iso_month(
        state.get("award_date")
    )
    if award_base is None and contract and contract.stipulation_date:
        award_base = _month_start(contract.stipulation_date)
    procedure_start = _parse_exact_date(state.get("procedure_start_date")) or award_base

    contract_amount: float | None = None
    for candidate in (
        contract.contract_amount_total if contract else None,
        state.get("amount"),
        contract.amount_subject_to_revision if contract else None,
    ):
        if candidate is not None:
            try:
                val = float(candidate)
                if val > 0:
                    contract_amount = val
                    break
            except (TypeError, ValueError):
                # Valore non numerico in fallback: passa al candidato successivo
                continue

    indices_config: dict[str, Any] | None = None
    series_ids: list[str] = []
    project_tols: list[dict[str, Any]] = []

    if not works_pre_tol:
        assignments = (
            db.query(TolAssignment)
            .filter(TolAssignment.case_id == case_id)
            .order_by(TolAssignment.created_at.asc())
            .all()
        )
        raw_tols: list[tuple[str, float]] = []
        if assignments:
            raw_tols = [(a.tol_code, float(a.weight_percent)) for a in assignments]
        elif isinstance(state.get("tol_selections"), list) and state["tol_selections"]:
            for sel in state["tol_selections"]:
                if not isinstance(sel, dict):
                    continue
                code = str(sel.get("code") or "").strip()
                if code:
                    raw_tols.append((code, float(sel.get("weight") or 0)))

        project_tols, indices_config, series_ids = resolve_tols_bundle(db, raw_tols)

    if indices_config is None and isinstance(state.get("indices_config"), dict):
        cfg = state["indices_config"]
        cfg_type = cfg.get("type")
        if cfg_type == "single" and cfg.get("single_series_id"):
            sid = str(cfg["single_series_id"])
            indices_config = {"type": "single", "single_series_id": sid}
            series_ids = [sid]
        elif (
            cfg_type == "composite"
            and isinstance(cfg.get("components"), dict)
            and cfg["components"]
        ):
            comps = {str(k): float(v) for k, v in cfg["components"].items()}
            indices_config = {
                "type": "composite",
                "method": "weighted_values",
                "components": comps,
            }
            series_ids = list(comps.keys())

    variants: list[WorksVariant] = [] if works_pre_tol else load_variants(db, case_id)
    effective_contract_amount = contract_amount
    all_series_ids = list(series_ids)
    for var in variants:
        if var.new_contract_amount is not None and var.new_contract_amount > 0:
            effective_contract_amount = float(var.new_contract_amount)
        for item in var.tol_selections_json or []:
            if isinstance(item, dict) and item.get("code"):
                v_sid = resolve_series_for_tol(db, str(item["code"]).strip())
                if v_sid not in all_series_ids:
                    all_series_ids.append(v_sid)

    return {
        "contract_type": ct,
        "works_pre_tol": works_pre_tol,
        "works_calculation_method": works_calc_method,
        "tabella_c_motivation": tabella_c_motivation,
        "project_tols": project_tols,
        "variants": variants,
        "award_base_period": award_base,
        "procedure_start_date": procedure_start,
        "contract_amount": contract_amount,
        "effective_contract_amount": effective_contract_amount,
        "indices_config": indices_config,
        "series_ids": all_series_ids,
        "origin_series_ids": series_ids,
        "threshold_override": state.get("pre_tol_threshold_override"),
        "recognition_override": state.get("pre_tol_recognition_override"),
        "state": state,
    }


def _normalize_tol_breakdown(
    raw_breakdown: Any,
    project_tols: list[dict[str, Any]],
) -> dict[str, Any] | None:
    """Valida e normalizza la ripartizione TOL del SAL (Tabella C p. 1 lett. d-e)."""
    if raw_breakdown is None:
        return None
    if hasattr(raw_breakdown, "model_dump"):
        raw = raw_breakdown.model_dump()
    elif isinstance(raw_breakdown, dict):
        raw = raw_breakdown
    else:
        raise ValueError("Formato ripartizione TOL del SAL non valido.")

    mode = "amounts" if raw.get("mode") == "amounts" else "weights"
    raw_items = raw.get("items") or []
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        raise ValueError("Inserire almeno una TOL rendicontata nella ripartizione del SAL.")

    allowed_codes = {t["code"] for t in project_tols}
    seen_codes: set[str] = set()
    cleaned: list[dict[str, Any]] = []

    for it in raw_items:
        if hasattr(it, "model_dump"):
            it = it.model_dump()
        if not isinstance(it, dict):
            continue
        code = str(it.get("tol_code") or "").strip()
        if not code:
            raise ValueError("Codice TOL mancante nella ripartizione del SAL.")
        if code in seen_codes:
            raise ValueError(f"Codice TOL duplicato nella ripartizione del SAL: {code}")
        seen_codes.add(code)
        if allowed_codes and code not in allowed_codes:
            raise ValueError(
                f"La TOL {code} non fa parte delle TOL configurate per questo appalto."
            )
        amt = it.get("amount")
        wt = it.get("weight_percent")
        cleaned.append(
            {
                "tol_code": code,
                "amount": float(amt) if amt is not None else None,
                "weight_percent": float(wt) if wt is not None else None,
            }
        )

    if not cleaned:
        raise ValueError("Inserire almeno una TOL rendicontata nella ripartizione del SAL.")

    if mode == "amounts":
        total_amt = 0.0
        for item in cleaned:
            val = float(item["amount"] or 0.0)
            if val < 0:
                raise ValueError("Gli importi per TOL non possono essere negativi.")
            item["amount"] = _round(val, 2)
            total_amt += item["amount"]
        if total_amt <= 0:
            raise ValueError(
                "Inserire almeno un importo > 0 per le lavorazioni TOL rendicontate nel SAL."
            )
        # Calcola pesi % e chiude residuo arrotondamento sulla voce di importo maggiore
        max_idx = max(range(len(cleaned)), key=lambda i: cleaned[i]["amount"] or 0.0)
        for item in cleaned:
            item["weight_percent"] = _round((item["amount"] / total_amt) * 100.0, 4)
        residual = _round(100.0 - sum(float(i["weight_percent"]) for i in cleaned), 4)
        cleaned[max_idx]["weight_percent"] = _round(
            float(cleaned[max_idx]["weight_percent"]) + residual, 4
        )
        return {
            "mode": "amounts",
            "total_net_amount": _round(total_amt, 2),
            "items": cleaned,
        }

    total_wt = 0.0
    has_positive = False
    for item in cleaned:
        w = float(item["weight_percent"] or 0.0)
        if w < 0 or w > 100.0:
            raise ValueError("Ogni peso percentuale TOL nel SAL deve essere compreso tra 0 e 100.")
        item["weight_percent"] = _round(w, 4)
        total_wt += item["weight_percent"]
        if item["weight_percent"] > 0:
            has_positive = True
    if not has_positive:
        raise ValueError("Indicare almeno una TOL con peso > 0% per il SAL.")
    if abs(total_wt - 100.0) > 0.05:
        raise ValueError(
            "I pesi percentuali delle TOL rendicontate nel SAL devono sommarsi a 100% "
            f"(attuale: {_round(total_wt, 2)}%)."
        )
    return {"mode": "weights", "total_net_amount": None, "items": cleaned}


def _variant_metadata_dict(variant: WorksVariant | None) -> dict[str, Any] | None:
    if variant is None:
        return None
    return {
        "id": str(variant.id),
        "sequence_no": variant.sequence_no,
        "label": variant.label or f"Variante #{variant.sequence_no}",
        "variant_type": variant.variant_type,
        "approval_date": variant.approval_date.isoformat(),
        "approval_reference": variant.approval_reference,
        "new_contract_amount": variant.new_contract_amount,
    }


def _resolve_variant_config(
    db: Session,
    ctx: dict[str, Any],
    *,
    period_start: date,
    variant_id: uuid.UUID | None = None,
    variant_override: bool = False,
    frozen_approved: bool = False,
) -> tuple[WorksVariant | None, dict[str, Any] | None, list[dict[str, Any]], dict[str, Any] | None]:
    """Determina la variante Art. 7 effettiva e la configurazione TOL/indici associata."""
    variants: list[WorksVariant] = ctx.get("variants") or []
    by_id = {v.id: v for v in variants}
    if variant_override or frozen_approved:
        eff_var = by_id.get(variant_id) if variant_id is not None else None
    else:
        eff_var = resolve_auto_variant(period_start, variants)

    if eff_var is None:
        return None, None, ctx["project_tols"], ctx["indices_config"]

    raw_tols = [
        (str(it["code"]), float(it.get("weight") or 0.0))
        for it in (eff_var.tol_selections_json or [])
        if isinstance(it, dict) and it.get("code")
    ]
    eff_tols, eff_cfg, _ = resolve_tols_bundle(db, raw_tols)
    return eff_var, _variant_metadata_dict(eff_var), eff_tols, eff_cfg


def _apply_variant_metadata(result: dict[str, Any], variant_info: dict[str, Any] | None) -> None:
    if "error" in result:
        return
    result["variant_info"] = variant_info
    if isinstance(result.get("sal_detail"), dict):
        result["sal_detail"]["variant_info"] = variant_info
    steps = result.get("steps")
    if isinstance(steps, list) and steps and isinstance(steps[0], dict):
        details = steps[0].get("details")
        if isinstance(details, dict):
            if variant_info:
                vt_lbl = (
                    "Qualitativa (Art. 7 c. 1 lett. b)"
                    if variant_info["variant_type"] == "qualitative"
                    else "Quantitativa (Art. 7 c. 1 lett. a)"
                )
                details["indice_sintetico"] = (
                    f"{variant_info['label']} · {vt_lbl} · appr. {variant_info['approval_date']}"
                )
                ref = str(details.get("riferimento") or "")
                details["riferimento"] = f"{ref} · Art. 7 ({variant_info['label']})"
            else:
                details["indice_sintetico"] = "Originario (Aggiudicazione)"


def _build_sal_snapshot(
    sal: WorksSal,
    result: dict[str, Any],
    ctx: dict[str, Any],
    variant_info: dict[str, Any] | None = None,
    eff_indices_config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "schema_version": 1,
        "sal": {
            "id": str(sal.id),
            "sequence_no": sal.sequence_no,
            "label": sal.label or f"SAL #{sal.sequence_no}",
            "base_period": sal.base_period.isoformat(),
            "period_start": sal.period_start.isoformat(),
            "period_end": sal.period_end.isoformat(),
            "amount": sal.amount,
            "sal_type": sal.sal_type,
            "tol_breakdown": sal.tol_breakdown_json,
            "variant_id": str(sal.variant_id) if sal.variant_id else None,
            "variant_override": bool(sal.variant_override),
            "is_final": sal.is_final,
        },
        "works_context": {
            "works_pre_tol": ctx["works_pre_tol"],
            "works_calculation_method": ctx["works_calculation_method"],
            "tabella_c_motivation": ctx["tabella_c_motivation"],
            "contract_amount": ctx["contract_amount"],
            "effective_contract_amount": ctx.get("effective_contract_amount"),
            "indices_config": eff_indices_config or ctx["indices_config"],
            "variant": variant_info,
        },
        "result": result,
        "generated_at": datetime.utcnow().isoformat() + "Z",
    }


def _hash_snapshot(snap: dict[str, Any]) -> str:
    canonical = json.dumps(snap, sort_keys=True, default=str)
    return hashlib.sha256(canonical.encode()).hexdigest()


def serialize_sal(
    db: Session,
    sal: WorksSal,
    result_row: RevisionResult | None = None,
    ctx: dict[str, Any] | None = None,
) -> dict[str, Any]:
    snap = sal.snapshot_json if isinstance(sal.snapshot_json, dict) else {}
    snap_res = snap.get("result") if isinstance(snap.get("result"), dict) else None
    snap_ctx = snap.get("works_context") if isinstance(snap.get("works_context"), dict) else {}
    rr = result_row
    if rr is None and sal.result_id is not None:
        rr = db.query(RevisionResult).filter(RevisionResult.id == sal.result_id).first()

    base_val = snap_res.get("base_value") if snap_res else (rr.base_value if rr else None)
    comp_val = (
        snap_res.get("comparison_value")
        if snap_res
        else (rr.comparison_value if rr else None)
    )
    var_pct = (
        snap_res.get("variation_percent")
        if snap_res
        else (rr.variation_percent if rr else None)
    )
    rev_coeff = snap_res.get("revision_coefficient") if snap_res else None
    if rev_coeff is None and var_pct is not None:
        rev_coeff = _round(var_pct / 100.0, 4)
    thr_pct = (
        snap_res.get("threshold_percent")
        if snap_res
        else (rr.threshold_percent if rr else None)
    )
    thr_exc = (
        snap_res.get("threshold_exceeded")
        if snap_res
        else (
            abs(var_pct or 0) > abs(thr_pct or 0)
            if var_pct is not None and thr_pct is not None
            else None
        )
    )
    exc_pct = snap_res.get("excess_percent") if snap_res else (rr.excess_percent if rr else None)
    rec_pct = (
        snap_res.get("recognition_percent")
        if snap_res
        else (rr.recognition_percent if rr else None)
    )
    rev_amt = snap_res.get("revision_amount") if snap_res else (rr.revision_amount if rr else None)
    rev_type = snap_res.get("revision_type") if snap_res else (
        "aumento" if (rev_amt or 0) > 0 else "diminuzione" if (rev_amt or 0) < 0 else None
    )
    calc_method = (
        (snap_res.get("calculation_method") if snap_res else None)
        or snap_ctx.get("works_calculation_method")
        or (ctx.get("works_calculation_method") if ctx else None)
        or ("tabella_c" if sal.tol_breakdown_json else "tabella_b")
    )

    var_info: dict[str, Any] | None = None
    if snap_res and isinstance(snap_res.get("variant_info"), dict):
        var_info = snap_res["variant_info"]
    elif isinstance(snap_ctx.get("variant"), dict):
        var_info = snap_ctx["variant"]
    elif sal.variant_id is not None:
        v_map = {v.id: v for v in (ctx.get("variants") or [])} if ctx else {}
        v_obj = v_map.get(sal.variant_id)
        if v_obj is None:
            v_obj = db.query(WorksVariant).filter(WorksVariant.id == sal.variant_id).first()
        var_info = _variant_metadata_dict(v_obj)

    return {
        "id": str(sal.id),
        "case_id": str(sal.case_id),
        "sequence_no": sal.sequence_no,
        "label": sal.label or f"SAL #{sal.sequence_no}",
        "base_period": sal.base_period.isoformat(),
        "period_start": sal.period_start.isoformat(),
        "period_end": sal.period_end.isoformat(),
        "months_count": _months_between(sal.period_start, sal.period_end),
        "amount": sal.amount,
        "sal_type": sal.sal_type,
        "calculation_method": calc_method,
        "tol_breakdown": sal.tol_breakdown_json,
        "variant_id": (
            var_info["id"]
            if var_info and var_info.get("id")
            else (str(sal.variant_id) if sal.variant_id else None)
        ),
        "variant_override": bool(sal.variant_override),
        "variant_sequence_no": var_info.get("sequence_no") if var_info else None,
        "variant_label": var_info.get("label") if var_info else None,
        "variant_type": var_info.get("variant_type") if var_info else None,
        "variant_approval_date": var_info.get("approval_date") if var_info else None,
        "is_final": sal.is_final,
        "notes": sal.notes,
        "status": sal.status,
        "waiting_reason": sal.waiting_reason,
        "result_id": str(sal.result_id) if sal.result_id else None,
        "snapshot_hash": sal.snapshot_hash,
        "base_value": base_val,
        "comparison_value": comp_val,
        "revision_coefficient": rev_coeff,
        "variation_percent": var_pct,
        "project_comparison_value": (
            snap_res.get("project_comparison_value") if snap_res else None
        ),
        "project_revision_coefficient": (
            snap_res.get("project_revision_coefficient") if snap_res else None
        ),
        "project_variation_percent": (
            snap_res.get("project_variation_percent") if snap_res else None
        ),
        "project_threshold_exceeded": (
            snap_res.get("project_threshold_exceeded") if snap_res else None
        ),
        "activation_status": snap_res.get("activation_status") if snap_res else None,
        "threshold_percent": thr_pct,
        "threshold_exceeded": thr_exc,
        "excess_percent": exc_pct,
        "recognition_percent": rec_pct,
        "revision_amount": rev_amt,
        "revision_type": rev_type,
        "calculated_at": sal.calculated_at.isoformat() if sal.calculated_at else None,
        "approved_at": sal.approved_at.isoformat() if sal.approved_at else None,
        "approved_by": sal.approved_by,
        "void_reason": sal.void_reason,
        "created_at": sal.created_at.isoformat() if sal.created_at else None,
        "updated_at": sal.updated_at.isoformat() if sal.updated_at else None,
        "result": snap_res,
    }


def list_sals_with_summary(db: Session, case_id: uuid.UUID) -> dict[str, Any]:
    """Ritorna riepilogo cumulato + elenco ordinato delle SAL lavori della pratica."""
    ctx = resolve_works_context(db, case_id)
    sals = (
        db.query(WorksSal)
        .filter(WorksSal.case_id == case_id)
        .order_by(WorksSal.sequence_no.asc())
        .all()
    )
    result_ids = [s.result_id for s in sals if s.result_id is not None]
    results_by_id: dict[uuid.UUID, RevisionResult] = {}
    if result_ids:
        for rr in db.query(RevisionResult).filter(RevisionResult.id.in_(result_ids)).all():
            results_by_id[rr.id] = rr

    serialized = [
        serialize_sal(db, s, results_by_id.get(s.result_id) if s.result_id else None, ctx=ctx)
        for s in sals
    ]

    active_items = [item for item in serialized if item["status"] != WorksSalStatus.void.value]
    total_sal_amount = _round(sum(float(item["amount"]) for item in active_items), 2)
    contract_amount = ctx["contract_amount"]
    effective_contract_amount = ctx.get("effective_contract_amount") or contract_amount
    progress_percent = (
        _round((total_sal_amount / effective_contract_amount) * 100.0, 2)
        if effective_contract_amount and effective_contract_amount > 0
        else None
    )
    exceeds_contract = bool(
        effective_contract_amount is not None
        and effective_contract_amount > 0
        and total_sal_amount > effective_contract_amount + 0.01
    )

    done_items = [
        item
        for item in active_items
        if item["status"] in (WorksSalStatus.calculated.value, WorksSalStatus.approved.value)
    ]
    total_revision_amount = _round(
        sum(float(item["revision_amount"] or 0.0) for item in done_items), 2
    )

    variants_serialized = (
        []
        if ctx["works_pre_tol"]
        else list_variants_serialized(db, case_id, ctx["project_tols"])
    )

    latest_queries = _latest_saved_queries(db, ctx["series_ids"])
    query_ids = sorted({str(q.id) for q in latest_queries.values()})
    missing_sdmx = [sid for sid in ctx["series_ids"] if sid not in latest_queries]

    summary = {
        "case_id": str(case_id),
        "contract_amount": contract_amount,
        "effective_contract_amount": effective_contract_amount,
        "award_base_period": (
            ctx["award_base_period"].isoformat() if ctx["award_base_period"] else None
        ),
        "works_pre_tol": ctx["works_pre_tol"],
        "works_calculation_method": ctx["works_calculation_method"],
        "tabella_c_motivation": ctx["tabella_c_motivation"],
        "project_tols": ctx["project_tols"],
        "variants_count": len(variants_serialized),
        "variants": variants_serialized,
        "total_sal_amount": total_sal_amount,
        "progress_percent": progress_percent,
        "exceeds_contract_amount": exceeds_contract,
        "total_revision_amount": total_revision_amount,
        "sals_count": len(serialized),
        "active_count": len(active_items),
        "calculated_count": sum(
            1 for s in active_items if s["status"] == WorksSalStatus.calculated.value
        ),
        "approved_count": sum(
            1 for s in active_items if s["status"] == WorksSalStatus.approved.value
        ),
        "waiting_count": sum(
            1 for s in active_items if s["status"] == WorksSalStatus.waiting_data.value
        ),
        "planned_count": sum(
            1 for s in active_items if s["status"] == WorksSalStatus.planned.value
        ),
        "void_count": sum(1 for s in serialized if s["status"] == WorksSalStatus.void.value),
        "can_refresh_sdmx": len(ctx["series_ids"]) > 0
        and len(missing_sdmx) == 0
        and len(query_ids) > 0,
        "sdmx_query_ids": query_ids,
        "missing_sdmx_series": missing_sdmx,
    }
    return {"summary": summary, "sals": serialized}


def create_sal(
    db: Session,
    case_id: uuid.UUID,
    period_start: date,
    period_end: date,
    amount: float,
    label: str | None = None,
    base_period: date | None = None,
    tol_breakdown: Any = None,
    variant_id: uuid.UUID | None = None,
    variant_override: bool = False,
    is_final: bool = False,
    notes: str | None = None,
    auto_calculate: bool = True,
) -> dict[str, Any]:
    ctx = resolve_works_context(db, case_id)
    if ctx["contract_type"] and ctx["contract_type"] != "works":
        raise ValueError("Le SAL sono disponibili solo per contratti di lavori.")

    award_base = _month_start(base_period) if base_period else ctx["award_base_period"]
    if award_base is None:
        raise ValueError(
            "Mese di aggiudicazione (base 100) non impostato sulla pratica."
        )

    p_start = _month_start(period_start)
    p_end = _month_start(period_end)
    if p_start < award_base:
        raise ValueError(
            "L'inizio del periodo SAL non può precedere il mese di aggiudicazione "
            f"({award_base.strftime('%Y-%m')})."
        )
    if p_end < p_start:
        raise ValueError("La fine del periodo SAL deve essere >= all'inizio.")
    if amount <= 0:
        raise ValueError("L'importo della SAL deve essere maggiore di zero.")

    if variant_id is not None:
        if ctx["works_pre_tol"]:
            raise ValueError("Le varianti Art. 7 non sono applicabili a procedure Pre-TOL.")
        valid_ids = {v.id for v in ctx["variants"]}
        if variant_id not in valid_ids:
            raise ValueError("Variante Art. 7 non valida per questa pratica.")
        variant_override = True

    eff_var, _, eff_tols, _ = _resolve_variant_config(
        db,
        ctx,
        period_start=p_start,
        variant_id=variant_id,
        variant_override=variant_override,
    )

    normalized_tb: dict[str, Any] | None = None
    if ctx["works_calculation_method"] == "tabella_c":
        if tol_breakdown is not None:
            normalized_tb = _normalize_tol_breakdown(tol_breakdown, eff_tols)
        elif auto_calculate:
            raise ValueError(
                "In metodologia Tabella C è obbligatorio indicare le TOL rendicontate nel SAL "
                "(al netto degli oneri di sicurezza)."
            )

    max_seq = (
        db.query(WorksSal.sequence_no)
        .filter(WorksSal.case_id == case_id)
        .order_by(WorksSal.sequence_no.desc())
        .first()
    )
    next_seq = (max_seq[0] if max_seq else 0) + 1
    sal_type = "monthly" if p_start == p_end else "plurimensile"
    clean_label = (label or "").strip() or f"SAL #{next_seq}"

    sal = WorksSal(
        case_id=case_id,
        sequence_no=next_seq,
        label=clean_label,
        base_period=award_base,
        period_start=p_start,
        period_end=p_end,
        amount=float(amount),
        sal_type=sal_type,
        tol_breakdown_json=normalized_tb,
        variant_id=eff_var.id if eff_var else None,
        variant_override=bool(variant_override),
        is_final=bool(is_final),
        notes=notes.strip() if isinstance(notes, str) and notes.strip() else None,
        status=WorksSalStatus.planned.value,
    )
    db.add(sal)
    db.commit()
    db.refresh(sal)

    if auto_calculate:
        return calculate_sal(db, sal)
    return {"status": sal.status, "sal": serialize_sal(db, sal, ctx=ctx)}


def update_sal(
    db: Session,
    sal: WorksSal,
    label: str | None = None,
    period_start: date | None = None,
    period_end: date | None = None,
    amount: float | None = None,
    tol_breakdown: Any = None,
    variant_id: uuid.UUID | None = None,
    variant_override: bool | None = None,
    is_final: bool | None = None,
    notes: str | None = None,
    auto_calculate: bool = True,
) -> dict[str, Any]:
    if sal.status == WorksSalStatus.approved.value:
        raise PermissionError("SAL approvata: riaprirla con motivazione prima di modificarla.")
    if sal.status == WorksSalStatus.void.value:
        raise PermissionError("SAL annullata non modificabile.")

    ctx = resolve_works_context(db, sal.case_id)
    award_base = ctx["award_base_period"] or sal.base_period

    new_start = _month_start(period_start) if period_start is not None else sal.period_start
    new_end = _month_start(period_end) if period_end is not None else sal.period_end
    if new_start < award_base:
        raise ValueError(
            "L'inizio del periodo SAL non può precedere il mese di aggiudicazione "
            f"({award_base.strftime('%Y-%m')})."
        )
    if new_end < new_start:
        raise ValueError("La fine del periodo SAL deve essere >= all'inizio.")
    if amount is not None and amount <= 0:
        raise ValueError("L'importo della SAL deve essere maggiore di zero.")

    if variant_override is False:
        sal.variant_override = False
        eff_auto = resolve_auto_variant(new_start, ctx["variants"])
        sal.variant_id = eff_auto.id if eff_auto else None
    elif variant_override is True:
        if variant_id is not None:
            if ctx["works_pre_tol"]:
                raise ValueError("Le varianti Art. 7 non sono applicabili a procedure Pre-TOL.")
            if variant_id not in {v.id for v in ctx["variants"]}:
                raise ValueError("Variante Art. 7 non valida per questa pratica.")
        sal.variant_override = True
        sal.variant_id = variant_id
    elif variant_id is not None:
        if variant_id not in {v.id for v in ctx["variants"]}:
            raise ValueError("Variante Art. 7 non valida per questa pratica.")
        sal.variant_override = True
        sal.variant_id = variant_id
    elif not sal.variant_override:
        eff_auto = resolve_auto_variant(new_start, ctx["variants"])
        sal.variant_id = eff_auto.id if eff_auto else None

    _, _, eff_tols, _ = _resolve_variant_config(
        db,
        ctx,
        period_start=new_start,
        variant_id=sal.variant_id,
        variant_override=bool(sal.variant_override),
    )

    if tol_breakdown is not None and ctx["works_calculation_method"] == "tabella_c":
        sal.tol_breakdown_json = _normalize_tol_breakdown(tol_breakdown, eff_tols)

    if label is not None:
        sal.label = label.strip() or f"SAL #{sal.sequence_no}"
    sal.base_period = award_base
    sal.period_start = new_start
    sal.period_end = new_end
    sal.sal_type = "monthly" if new_start == new_end else "plurimensile"
    if amount is not None:
        sal.amount = float(amount)
    if is_final is not None:
        sal.is_final = bool(is_final)
    if notes is not None:
        sal.notes = notes.strip() or None
    sal.status = WorksSalStatus.planned.value
    sal.waiting_reason = None
    db.commit()
    db.refresh(sal)

    if auto_calculate:
        return calculate_sal(db, sal)
    return {"status": sal.status, "sal": serialize_sal(db, sal, ctx=ctx)}


def calculate_sal(db: Session, sal: WorksSal) -> dict[str, Any]:
    if sal.status == WorksSalStatus.approved.value:
        raise PermissionError("SAL approvata: impossibile ricalcolare senza riapertura.")
    if sal.status == WorksSalStatus.void.value:
        raise PermissionError("SAL annullata: impossibile calcolare.")

    ctx = resolve_works_context(db, sal.case_id)
    eff_var, variant_info, eff_tols, eff_cfg = _resolve_variant_config(
        db,
        ctx,
        period_start=sal.period_start,
        variant_id=sal.variant_id,
        variant_override=bool(sal.variant_override),
        frozen_approved=False,
    )
    sal.variant_id = eff_var.id if eff_var else None

    indices_config = eff_cfg
    if not indices_config:
        raise ValueError("Nessun indice TOL o Pre-TOL configurato sulla pratica.")

    award_base = ctx["award_base_period"] or sal.base_period
    sal.base_period = award_base

    if ctx["works_calculation_method"] == "tabella_c":
        normalized_tb = _normalize_tol_breakdown(sal.tol_breakdown_json, eff_tols)
        if normalized_tb is None:
            raise ValueError(
                "In metodologia Tabella C è necessario indicare le TOL rendicontate nel SAL "
                "(al netto degli oneri di sicurezza)."
            )
        sal.tol_breakdown_json = normalized_tb
        series_by_tol = {pt["code"]: pt["series_id"] for pt in eff_tols}
        project_components = [
            {
                "tol_code": pt["code"],
                "series_id": pt["series_id"],
                "weight": float(pt["weight_percent"]),
            }
            for pt in eff_tols
        ]
        sal_components = [
            {
                "tol_code": it["tol_code"],
                "series_id": series_by_tol.get(it["tol_code"])
                or resolve_series_for_tol(db, it["tol_code"]),
                "weight": float(it["weight_percent"]),
                "amount": it.get("amount"),
            }
            for it in normalized_tb["items"]
            if float(it.get("weight_percent") or 0.0) > 0.0
        ]
        result = calculate_works_sal_tabella_c_revision(
            db=db,
            amount=sal.amount,
            award_base_period=award_base,
            sal_period_start=sal.period_start,
            sal_period_end=sal.period_end,
            project_components=project_components,
            sal_components=sal_components,
            works_pre_tol=ctx["works_pre_tol"],
            reference_date=ctx.get("procedure_start_date") or award_base,
            threshold_override=ctx["threshold_override"],
            recognition_override=ctx["recognition_override"],
            strict_mode=True,
            sal_label=sal.label or f"SAL #{sal.sequence_no}",
            tabella_c_motivation=ctx.get("tabella_c_motivation"),
        )
    else:
        result = calculate_works_sal_revision(
            db=db,
            amount=sal.amount,
            award_base_period=award_base,
            sal_period_start=sal.period_start,
            sal_period_end=sal.period_end,
            indices_config=indices_config,
            works_pre_tol=ctx["works_pre_tol"],
            reference_date=ctx.get("procedure_start_date") or award_base,
            threshold_override=ctx["threshold_override"],
            recognition_override=ctx["recognition_override"],
            strict_mode=True,
            sal_label=sal.label or f"SAL #{sal.sequence_no}",
        )

    if "error" in result:
        if result.get("missing_data"):
            sal.status = WorksSalStatus.waiting_data.value
            sal.waiting_reason = result["error"]
            db.commit()
            db.refresh(sal)
            return {
                "status": "waiting_data",
                "reason": result["error"],
                "missing_by_series": result.get("missing_by_series"),
                "sal": serialize_sal(db, sal, ctx=ctx),
            }
        raise ValueError(result["error"])

    _apply_variant_metadata(result, variant_info)

    next_ver = (
        db.query(RevisionResult).filter(RevisionResult.case_id == sal.case_id).count() + 1
    )
    steps = result.get("steps")
    rr = RevisionResult(
        case_id=sal.case_id,
        works_sal_id=sal.id,
        base_value=result.get("base_value"),
        comparison_value=result.get("comparison_value"),
        variation_percent=result.get("variation_percent"),
        threshold_percent=result.get("threshold_percent"),
        excess_percent=result.get("excess_percent"),
        recognition_percent=result.get("recognition_percent"),
        revision_amount=result.get("revision_amount"),
        formula_detail=(
            json.dumps(steps, ensure_ascii=False) if steps else result.get("formula_detail")
        ),
        result_version=next_ver,
    )
    db.add(rr)
    db.flush()

    sal.result_id = rr.id
    sal.status = WorksSalStatus.calculated.value
    sal.waiting_reason = None
    sal.calculated_at = datetime.utcnow()
    sal.snapshot_json = _build_sal_snapshot(
        sal,
        result,
        ctx,
        variant_info=variant_info,
        eff_indices_config=indices_config,
    )
    sal.snapshot_hash = _hash_snapshot(sal.snapshot_json)
    db.commit()
    db.refresh(sal)

    return {
        "status": "calculated",
        "result": result,
        "sal": serialize_sal(db, sal, rr, ctx=ctx),
    }


def recalculate_all_sals(db: Session, case_id: uuid.UUID) -> dict[str, Any]:
    sals = (
        db.query(WorksSal)
        .filter(
            WorksSal.case_id == case_id,
            WorksSal.status.in_(
                [
                    WorksSalStatus.planned.value,
                    WorksSalStatus.waiting_data.value,
                    WorksSalStatus.calculated.value,
                ]
            ),
        )
        .order_by(WorksSal.sequence_no.asc())
        .all()
    )
    calculated = 0
    waiting_data = 0
    skipped = 0
    for sal in sals:
        try:
            out = calculate_sal(db, sal)
            if out["status"] == "calculated":
                calculated += 1
            elif out["status"] == "waiting_data":
                waiting_data += 1
            else:
                skipped += 1
        except Exception:
            db.rollback()
            skipped += 1
    return {"calculated": calculated, "waiting_data": waiting_data, "skipped": skipped}


def refresh_and_recalculate_sals(db: Session, case_id: uuid.UUID) -> dict[str, Any]:
    """Esegue le query SDMX registrate per le serie della pratica e ricalcola le SAL aperte."""
    ctx = resolve_works_context(db, case_id)
    series_ids = ctx["series_ids"]
    latest_queries = _latest_saved_queries(db, series_ids)
    unique_queries = {str(q.id): q for q in latest_queries.values()}

    queries_run = 0
    queries_failed = 0
    added = 0
    updated = 0
    errors: list[str] = []

    if unique_queries:
        from app.api.v1 import indices as _indices_api
        from app.services.indices_import import import_sdmx_content
        from app.services.sdmx_url_utils import resolve_sdmx_url_dates_both

        for qid, q in unique_queries.items():
            try:
                end_strategy = (
                    getattr(q, "end_period_strategy", "last_month_end") or "last_month_end"
                )
                start_strategy = getattr(q, "start_period_strategy", "fixed") or "fixed"
                resolved_url, _ = resolve_sdmx_url_dates_both(q.url, end_strategy, start_strategy)
                content = _indices_api._fetch_sdmx_csv(resolved_url)
                res_imp = import_sdmx_content(content, db, group_key="", freq_param="")
                q.last_run_at = datetime.utcnow()
                db.commit()
                queries_run += 1
                if isinstance(res_imp, dict):
                    added += int(res_imp.get("added", 0) or 0)
                    updated += int(res_imp.get("updated", 0) or 0)
            except Exception as exc:
                db.rollback()
                queries_failed += 1
                errors.append(f"Query {qid}: {exc}")

    recalc = recalculate_all_sals(db, case_id)
    return {
        "queries_run": queries_run,
        "queries_failed": queries_failed,
        "added": added,
        "updated": updated,
        "errors": errors,
        **recalc,
    }


def approve_sal(db: Session, sal: WorksSal, approved_by: str) -> WorksSal:
    if sal.status != WorksSalStatus.calculated.value:
        raise ValueError("Solo una SAL calcolata può essere approvata.")
    sal.status = WorksSalStatus.approved.value
    sal.approved_at = datetime.utcnow()
    sal.approved_by = approved_by.strip()
    db.commit()
    db.refresh(sal)
    return sal


def reopen_sal(db: Session, sal: WorksSal) -> WorksSal:
    if sal.status != WorksSalStatus.approved.value:
        raise ValueError("Solo una SAL approvata può essere riaperta.")
    sal.status = WorksSalStatus.calculated.value
    db.commit()
    db.refresh(sal)
    return sal


def void_sal(db: Session, sal: WorksSal, reason: str) -> WorksSal:
    if sal.status == WorksSalStatus.approved.value:
        raise PermissionError("SAL approvata: riaprirla prima di annullarla.")
    sal.status = WorksSalStatus.void.value
    sal.void_reason = reason.strip()
    db.commit()
    db.refresh(sal)
    return sal


def delete_sal(db: Session, sal: WorksSal) -> None:
    if sal.status == WorksSalStatus.approved.value:
        raise PermissionError("SAL approvata: riaprirla con motivazione prima di eliminarla.")
    db.query(RevisionResult).filter(RevisionResult.works_sal_id == sal.id).update(
        {RevisionResult.works_sal_id: None}, synchronize_session=False
    )
    sal.result_id = None
    db.flush()
    db.delete(sal)
    db.commit()


def invalidate_unapproved_sals_on_config_change(
    db: Session,
    case_id: uuid.UUID,
    new_base_period: date | None = None,
    only_origin: bool = False,
) -> int:
    """Marca le SAL non approvate come 'planned' quando cambiano TOL o mese base."""
    q = db.query(WorksSal).filter(
        WorksSal.case_id == case_id,
        WorksSal.status.in_(
            [WorksSalStatus.calculated.value, WorksSalStatus.waiting_data.value]
        ),
    )
    if only_origin:
        q = q.filter(WorksSal.variant_id.is_(None))
    sals = q.all()
    if not sals:
        return 0
    for sal in sals:
        if new_base_period is not None:
            norm_base = _month_start(new_base_period)
            sal.base_period = norm_base
            if sal.period_start < norm_base:
                sal.period_start = norm_base
            if sal.period_end < sal.period_start:
                sal.period_end = sal.period_start
            sal.sal_type = "monthly" if sal.period_start == sal.period_end else "plurimensile"
        sal.status = WorksSalStatus.planned.value
        sal.waiting_reason = None
    db.flush()
    return len(sals)


def convert_legacy_works_case(db: Session, case_id: uuid.UUID) -> list[dict[str, Any]]:
    """Converte in SAL eventuali cicli o risultati singoli di pratiche lavori pre-refactor."""
    existing = (
        db.query(WorksSal)
        .filter(WorksSal.case_id == case_id)
        .order_by(WorksSal.sequence_no.asc())
        .all()
    )
    if existing:
        return [serialize_sal(db, s) for s in existing]

    ctx = resolve_works_context(db, case_id)
    if ctx["contract_type"] != "works":
        raise ValueError("Conversione applicabile solo a pratiche di lavori.")

    plan = db.query(RevisionPlan).filter(RevisionPlan.case_id == case_id).first()
    created: list[dict[str, Any]] = []
    if plan:
        cycles = (
            db.query(RevisionCycle)
            .filter(RevisionCycle.plan_id == plan.id, RevisionCycle.status != "void")
            .order_by(RevisionCycle.sequence_no.asc())
            .all()
        )
        prev_end: date | None = None
        for cyc in cycles:
            if cyc.amount is None or cyc.amount <= 0:
                continue
            award_base = _month_start(cyc.base_period)
            if prev_end is None:
                p_start = award_base
            else:
                next_m = prev_end.month + 1
                next_y = prev_end.year + (1 if next_m > 12 else 0)
                p_start = date(next_y, 1 if next_m > 12 else next_m, 1)
            p_end = max(p_start, _month_start(cyc.comparison_period))
            out = create_sal(
                db,
                case_id=case_id,
                period_start=p_start,
                period_end=p_end,
                amount=float(cyc.amount),
                label=f"SAL #{cyc.sequence_no}",
                base_period=award_base,
                auto_calculate=True,
            )
            created.append(out["sal"])
            prev_end = p_end
        if created:
            return created

    state = ctx["state"]
    award_base = ctx["award_base_period"]
    comp_period = _parse_iso_month(state.get("comparison_period"))
    amount = ctx["contract_amount"]
    if award_base and comp_period and amount and amount > 0:
        out = create_sal(
            db,
            case_id=case_id,
            period_start=award_base,
            period_end=max(award_base, comp_period),
            amount=float(amount),
            label="SAL #1",
            base_period=award_base,
            auto_calculate=True,
        )
        created.append(out["sal"])
    return created
