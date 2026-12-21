"""Servizio per piani di revisione prezzi ricorrenti e cicli."""

from __future__ import annotations

import hashlib
import json
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.index_import_query import IndexImportQuery, IndexImportQuerySeries
from app.models.index_series import IndexSeries
from app.models.revision_cycle import RevisionCycle
from app.models.revision_plan import RevisionPlan, RevisionPlanSeries
from app.models.revision_result import RevisionResult
from app.models.wizard_answer import WizardAnswer
from app.services.revision_calculation_v2 import (
    calculate_price_revision,
    get_missing_strict_periods_in_range,
    get_strict_index_observation,
)
from app.services.sdmx_backfill import build_sdmx_url

FREQ_MONTHS = {"monthly": 1, "quarterly": 3, "semiannual": 6, "annual": 12}
PLURIMENSILE_FREQUENCIES = {"quarterly", "semiannual", "annual"}
MAX_CYCLES = 240


def is_plurimensile_frequency(frequency: str | None) -> bool:
    """Ritorna True per frequenze plurimensili (trimestrale/semestrale/annuale)."""
    return (frequency or "").lower() in PLURIMENSILE_FREQUENCIES


def _load_wizard_v2_state(db: Session, case_id: Any) -> dict[str, Any]:
    """Legge e decodifica il payload JSON di wizard_v2_state (step=0)."""
    wa = (
        db.query(WizardAnswer)
        .filter(
            WizardAnswer.case_id == case_id,
            WizardAnswer.step == 0,
            WizardAnswer.field_key == "wizard_v2_state",
        )
        .first()
    )
    if not wa or not wa.field_value:
        return {}
    try:
        state = json.loads(wa.field_value)
    except (json.JSONDecodeError, TypeError):
        return {}
    return state if isinstance(state, dict) else {}


def _wizard_averaging_mode(db: Session, case_id: Any) -> str:
    """Legge eventuale averaging_mode salvato in wizard_v2_state."""
    state = _load_wizard_v2_state(db, case_id)
    if not state:
        return "point"
    mode = state.get("averaging_mode")
    if mode in ("point", "plurimensile_mean"):
        return mode
    res = state.get("result")
    if isinstance(res, dict) and res.get("averaging_mode") in ("point", "plurimensile_mean"):
        return str(res["averaging_mode"])
    return "point"


def resolve_plan_averaging_mode(db: Session, plan: RevisionPlan | None, case_id: Any) -> str:
    """Determina la modalità di calcolo (point | plurimensile_mean) per i cicli del piano.

    I contratti di servizi, forniture e misti (Sezione III / Tabella D) usano
    sempre il confronto puntuale rispetto al mese del provvedimento di aggiudicazione.
    La normalizzazione a base 100 e media plurimensile (Tabella B) è riservata ai lavori.
    """
    if _contract_type_for_case(db, case_id) != "works":
        return "point"
    if plan and is_plurimensile_frequency(plan.frequency):
        return "plurimensile_mean"
    return _wizard_averaging_mode(db, case_id)


def _add_months(d: date, months: int) -> date:
    y = d.year + (d.month - 1 + months) // 12
    m = (d.month - 1 + months) % 12 + 1
    # day clamp
    import calendar

    day = min(d.day, calendar.monthrange(y, m)[1])
    return date(y, m, day)


def generate_comparison_periods(
    anchor: date, frequency: str, contract_end: date | None
) -> list[date]:
    step = FREQ_MONTHS[frequency]
    periods: list[date] = []
    cur = _add_months(anchor, step)
    limit = contract_end or _add_months(anchor, step * MAX_CYCLES)
    while cur <= limit and len(periods) < MAX_CYCLES:
        periods.append(cur)
        cur = _add_months(cur, step)
    if not periods:
        periods.append(_add_months(anchor, step))
    return periods


def _latest_saved_queries(db: Session, series_ids: list[str]) -> dict[str, IndexImportQuery]:
    if not series_ids:
        return {}
    links = (
        db.query(IndexImportQuerySeries, IndexImportQuery)
        .join(IndexImportQuery, IndexImportQuerySeries.query_id == IndexImportQuery.id)
        .filter(IndexImportQuerySeries.series_id.in_(series_ids))
        .order_by(IndexImportQuery.created_at.desc(), IndexImportQuery.last_run_at.desc())
        .all()
    )
    latest: dict[str, IndexImportQuery] = {}
    for link, q in links:
        latest.setdefault(link.series_id, q)
    return latest


def plan_readiness(db: Session, plan: RevisionPlan) -> list[dict]:
    series_ids = [s.series_id for s in plan.series]
    latest = _latest_saved_queries(db, series_ids)
    series_rows = {
        s.id: s for s in db.query(IndexSeries).filter(IndexSeries.id.in_(series_ids)).all()
    }
    out: list[dict] = []
    for ps in plan.series:
        q = latest.get(ps.series_id)
        row = series_rows.get(ps.series_id)
        if q is None:
            suggested = build_sdmx_url(row) if row else None
            status = "missing_query" if suggested else "not_mappable"
            out.append(
                {
                    "series_id": ps.series_id,
                    "name": row.name if row else ps.series_id,
                    "weight": ps.weight,
                    "frequency": ps.frequency or (row.frequency if row else None),
                    "base_year": ps.base_year,
                    "status": status,
                    "query_id": None,
                    "last_run_at": None,
                    "end_period_strategy": None,
                    "suggested_url": suggested,
                    "blocking": True,
                    "warning": None,
                }
            )
        else:
            warning = None
            if getattr(q, "end_period_strategy", None) == "fixed":
                warning = (
                    "end_period_strategy=fixed: lo scheduler usa "
                    "comunque una finestra incrementale propria"
                )
            out.append(
                {
                    "series_id": ps.series_id,
                    "name": row.name if row else ps.series_id,
                    "weight": ps.weight,
                    "frequency": ps.frequency or (row.frequency if row else None),
                    "base_year": ps.base_year,
                    "status": "ready",
                    "query_id": str(q.id),
                    "last_run_at": q.last_run_at.isoformat() if q.last_run_at else None,
                    "end_period_strategy": getattr(q, "end_period_strategy", None),
                    "suggested_url": None,
                    "blocking": False,
                    "warning": warning,
                }
            )
    return out


def is_plan_ready(db: Session, plan: RevisionPlan) -> tuple[bool, list[dict]]:
    rd = plan_readiness(db, plan)
    blocking = [r for r in rd if r["blocking"]]
    return len(blocking) == 0, rd


def create_or_update_plan(
    db: Session,
    case_id: str,
    payload: dict,
) -> RevisionPlan:
    plan = db.query(RevisionPlan).filter(RevisionPlan.case_id == case_id).first()
    if plan is None:
        plan = RevisionPlan(case_id=case_id)
        db.add(plan)
    plan.frequency = payload["frequency"]
    plan.anchor_period = payload["anchor_period"]
    plan.first_comparison_period = payload["first_comparison_period"]
    plan.next_comparison_period = (
        payload.get("next_comparison_period") or payload["first_comparison_period"]
    )
    plan.amount_policy = payload.get("amount_policy", "period")
    plan.auto_generate = payload.get("auto_generate", True)
    plan.lead_days = payload.get("lead_days", 0)
    plan.status = payload.get("status", plan.status or "draft")
    # replace series
    plan.series.clear()
    db.flush()
    for s in payload.get("series", []):
        ps = RevisionPlanSeries(
            plan_id=plan.id,
            series_id=s["series_id"],
            weight=s["weight"],
            frequency=s.get("frequency"),
            base_year=s.get("base_year"),
            sdmx_query_id=s.get("sdmx_query_id"),
        )
        db.add(ps)
    db.commit()
    db.refresh(plan)
    return plan


def get_plan(db: Session, case_id: str) -> RevisionPlan | None:
    return db.query(RevisionPlan).filter(RevisionPlan.case_id == case_id).first()


def assign_weekly_slot(
    db: Session, base_hour: int = 6
) -> tuple[int, int]:
    """Assegna lo slot settimanale (weekday 0..6, hour 0..23) meno carico.

    Distribuisce prima sui 7 giorni della settimana all'ora base (default 06:00),
    poi scala sulle ore successive (07:00..23:00, 00:00..05:00) fino a 168 slot
    disgiunti prima di avere due piani nello stesso slot.
    """
    rows = (
        db.query(
            RevisionPlan.schedule_weekday,
            RevisionPlan.schedule_hour,
            func.count(RevisionPlan.id),
        )
        .filter(
            RevisionPlan.status == "active",
            RevisionPlan.schedule_weekday.is_not(None),
            RevisionPlan.schedule_hour.is_not(None),
        )
        .group_by(RevisionPlan.schedule_weekday, RevisionPlan.schedule_hour)
        .all()
    )
    counts: dict[tuple[int, int], int] = {(w, h): c for w, h, c in rows}
    hours = [(base_hour + i) % 24 for i in range(24)]
    ordered_slots = [(d, h) for h in hours for d in range(7)]
    return min(ordered_slots, key=lambda slot: counts.get(slot, 0))


def activate_plan(
    db: Session, plan: RevisionPlan, contract_end: date | None = None
) -> tuple[bool, list[dict]]:
    ready, rd = is_plan_ready(db, plan)
    if plan.schedule_weekday is None or plan.schedule_hour is None:
        plan.schedule_weekday, plan.schedule_hour = assign_weekly_slot(db)
    plan.status = "active"
    plan.readiness_checked_at = datetime.now(timezone.utc).replace(tzinfo=None)
    # ensure cycles exist even if scheduling is degraded (missing queries)
    ensure_cycles(db, plan, contract_end)
    db.commit()
    db.refresh(plan)
    return ready, rd


def ensure_cycles(
    db: Session, plan: RevisionPlan, contract_end: date | None = None
) -> list[RevisionCycle]:
    periods = generate_comparison_periods(plan.anchor_period, plan.frequency, contract_end)
    period_set = set(periods)
    # Rimuovi cicli non approvati obsoleti (es. anchor_period o frequenza cambiati)
    stale_ids = [
        c.id
        for c in plan.cycles
        if c.status != "approved"
        and (c.base_period != plan.anchor_period or c.comparison_period not in period_set)
    ]
    if stale_ids:
        db.query(RevisionResult).filter(RevisionResult.cycle_id.in_(stale_ids)).update(
            {RevisionResult.cycle_id: None}, synchronize_session=False
        )
        db.query(RevisionCycle).filter(RevisionCycle.id.in_(stale_ids)).delete(
            synchronize_session=False
        )
        db.flush()
        db.refresh(plan, attribute_names=["cycles"])

    existing = {c.comparison_period for c in plan.cycles}
    created: list[RevisionCycle] = []
    seq = max((c.sequence_no for c in plan.cycles), default=0) + 1
    for p in periods:
        if p in existing:
            continue
        cyc = RevisionCycle(
            plan_id=plan.id,
            case_id=plan.case_id,
            sequence_no=seq,
            base_period=plan.anchor_period,
            comparison_period=p,
            status="planned",
        )
        db.add(cyc)
        created.append(cyc)
        seq += 1
    if created:
        db.flush()
    # set next_comparison_period
    future = sorted(
        c.comparison_period for c in plan.cycles if c.status in ("planned", "waiting_data", "ready")
    )
    plan.next_comparison_period = future[0] if future else None
    return created


def cycle_strict_check(
    db: Session, cycle: RevisionCycle, indices_config: dict[str, Any]
) -> tuple[bool, str | None]:
    series_ids: list[str] = []
    if indices_config.get("type") == "single" and indices_config.get("single_series_id"):
        series_ids = [str(indices_config["single_series_id"])]
    elif isinstance(indices_config.get("components"), dict) and indices_config["components"]:
        series_ids = [str(sid) for sid in indices_config["components"]]
    else:
        series_ids = [s.series_id for s in cycle.plan.series]

    freq_map = {s.series_id: s.frequency for s in cycle.plan.series}
    plurimensile = resolve_plan_averaging_mode(db, cycle.plan, cycle.case_id) == "plurimensile_mean"
    for sid in series_ids:
        freq = freq_map.get(sid)
        if plurimensile:
            missing = get_missing_strict_periods_in_range(
                db, sid, cycle.base_period, cycle.comparison_period, freq
            )
            if missing:
                preview = ", ".join(p.strftime("%Y-%m") for p in missing[:6])
                if len(missing) > 6:
                    preview += f" (+{len(missing) - 6})"
                return (
                    False,
                    f"Dati definitivi mancanti per {sid} nella finestra plurimensile: {preview}",
                )
            continue
        base = get_strict_index_observation(db, sid, cycle.base_period, freq)
        comp = get_strict_index_observation(db, sid, cycle.comparison_period, freq)
        base_lbl = cycle.base_period.strftime("%Y-%m")
        comp_lbl = cycle.comparison_period.strftime("%Y-%m")
        if base is None and comp is None:
            return (
                False,
                f"Dati mancanti per {sid} nei periodi {base_lbl} e {comp_lbl}",
            )
        if base is None:
            return (
                False,
                f"Dato mancante per {sid} nel periodo base {base_lbl}",
            )
        if comp is None:
            return (
                False,
                f"Dato mancante per {sid} nel periodo di confronto {comp_lbl}",
            )
    return True, None


def _cycle_indices_config(plan: RevisionPlan, contract_type: str) -> dict[str, Any]:
    """Costruisce indices_config per un ciclo del piano.

    Tabella D punto 7 (servizi/forniture/misto) usa la media ponderata delle
    variazioni (`weighted_variations`); i lavori/TOL usano l'indice sintetico
    ponderato (`weighted_values`).
    """
    method = "weighted_values" if contract_type == "works" else "weighted_variations"
    return {
        "type": "composite",
        "method": method,
        "components": {s.series_id: s.weight for s in plan.series},
    }


def _works_pre_tol_context(
    db: Session, case_id: Any
) -> tuple[bool, date | None, float | None, float | None]:
    """Estrae flag e parametri works_pre_tol dallo stato wizard_v2."""
    state = _load_wizard_v2_state(db, case_id)
    if not state:
        return False, None, None, None
    works_pre_tol = bool(state.get("works_pre_tol"))
    ref_date: date | None = None
    raw_bp = state.get("base_period")
    if raw_bp:
        try:
            s = str(raw_bp).strip()
            ref_date = date.fromisoformat(s if len(s) == 10 else f"{s[:7]}-01")
        except ValueError:
            ref_date = None
    return (
        works_pre_tol,
        ref_date,
        state.get("pre_tol_threshold_override"),
        state.get("pre_tol_recognition_override"),
    )


def calculate_cycle(
    db: Session,
    cycle: RevisionCycle,
    amount: float | None = None,
    indices_config: dict | None = None,
) -> dict:
    if amount is not None:
        cycle.amount = amount
    if cycle.amount is None:
        raise ValueError("amount required")
    contract_type = _contract_type_for_case(db, cycle.case_id)
    cfg = (
        indices_config
        if indices_config is not None
        else _cycle_indices_config(cycle.plan, contract_type)
    )
    # strict check first
    ok, reason = cycle_strict_check(db, cycle, cfg)
    if not ok:
        cycle.status = "waiting_data"
        db.commit()
        return {"status": "waiting_data", "reason": reason}
    works_pre_tol, pre_tol_ref_date, thr_ovr, rec_ovr = _works_pre_tol_context(db, cycle.case_id)
    avg_mode = resolve_plan_averaging_mode(db, cycle.plan, cycle.case_id)
    result = calculate_price_revision(
        db=db,
        contract_type=contract_type,
        amount=cycle.amount,
        base_period=cycle.base_period,
        comparison_period=cycle.comparison_period,
        indices_config=cfg,
        works_pre_tol=works_pre_tol,
        reference_date=pre_tol_ref_date,
        threshold_override=thr_ovr,
        recognition_override=rec_ovr,
        averaging_mode=avg_mode,
    )
    if "error" in result:
        cycle.status = "waiting_data"
        db.commit()
        return {"status": "waiting_data", "reason": result["error"]}
    # save RevisionResult linked to cycle
    steps = result.get("steps")
    rr = RevisionResult(
        case_id=cycle.case_id,
        cycle_id=cycle.id,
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
        result_version=(
            db.query(RevisionResult).filter(RevisionResult.case_id == cycle.case_id).count() + 1
        ),
    )
    db.add(rr)
    db.flush()
    cycle.result_id = rr.id
    cycle.status = "calculated"
    cycle.calculated_at = datetime.now(timezone.utc).replace(tzinfo=None)
    # snapshot
    cycle.snapshot_json = _build_snapshot(cycle, result, cfg)
    cycle.snapshot_hash = _hash_snapshot(cycle.snapshot_json)
    db.commit()
    db.refresh(cycle)
    return {"status": "calculated", "result": result, "cycle_id": str(cycle.id)}


def _contract_type_for_case(db: Session, case_id) -> str:
    # try ContractContext, fallback to wizard_v2_state
    from app.models.contract_context import ContractContext

    ctx = db.query(ContractContext).filter(ContractContext.case_id == case_id).first()
    if ctx and ctx.contract_type:
        return ctx.contract_type
    state = _load_wizard_v2_state(db, case_id)
    ct = state.get("contract_type")
    if isinstance(ct, str) and ct:
        return ct
    return "services"


def approve_cycle(db: Session, cycle: RevisionCycle, approved_by: str) -> None:
    if cycle.status != "calculated":
        raise ValueError("cycle not calculated")
    cycle.status = "approved"
    cycle.approved_at = datetime.now(timezone.utc).replace(tzinfo=None)
    cycle.approved_by = approved_by
    db.commit()


def reopen_cycle(db: Session, cycle: RevisionCycle, motivation: str) -> None:
    if cycle.status != "approved":
        raise ValueError("cycle not approved")
    cycle.status = "calculated"
    # audit written by caller
    db.commit()


def void_cycle(db: Session, cycle: RevisionCycle, reason: str) -> None:
    cycle.status = "void"
    cycle.void_reason = reason
    db.commit()


def recalculate_all_cycles(db: Session, case_id, default_amount: float | None = None) -> dict:
    """Calcola in blocco i cicli con dati ISTAT disponibili (strict).

    Salta i cicli senza importo e quelli senza dati definitivi.
    Ritorna un riepilogo {calculated, skipped, waiting}.
    """
    plan = db.query(RevisionPlan).filter(RevisionPlan.case_id == case_id).first()
    if not plan:
        return {"calculated": 0, "skipped": 0, "waiting": 0, "error": "no plan"}

    # importo base della pratica (già risolto dal chiamante; nessun fallback qui)

    cycles = (
        db.query(RevisionCycle)
        .filter(RevisionCycle.plan_id == plan.id)
        .filter(RevisionCycle.status.in_(["planned", "ready", "waiting_data"]))
        .order_by(RevisionCycle.sequence_no)
        .all()
    )

    contract_type = _contract_type_for_case(db, case_id)
    calculated = 0
    skipped = 0
    waiting = 0
    for cyc in cycles:
        amt = cyc.amount if cyc.amount is not None else default_amount
        if amt is None:
            skipped += 1
            continue
        cyc.amount = amt
        cfg = _cycle_indices_config(plan, contract_type)
        ok, reason = cycle_strict_check(db, cyc, cfg)
        if not ok:
            cyc.status = "waiting_data"
            waiting += 1
            db.commit()
            continue
        try:
            # calculate without re-saving amount issues
            works_pre_tol, pre_tol_ref_date, thr_ovr, rec_ovr = _works_pre_tol_context(
                db, cyc.case_id
            )
            avg_mode = resolve_plan_averaging_mode(db, plan, cyc.case_id)
            result = calculate_price_revision(
                db=db,
                contract_type=contract_type,
                amount=cyc.amount,
                base_period=cyc.base_period,
                comparison_period=cyc.comparison_period,
                indices_config=cfg,
                works_pre_tol=works_pre_tol,
                reference_date=pre_tol_ref_date,
                threshold_override=thr_ovr,
                recognition_override=rec_ovr,
                averaging_mode=avg_mode,
            )
            if "error" in result:
                cyc.status = "waiting_data"
                waiting += 1
                db.commit()
                continue
            steps = result.get("steps")
            rr = RevisionResult(
                case_id=cyc.case_id,
                cycle_id=cyc.id,
                base_value=result.get("base_value"),
                comparison_value=result.get("comparison_value"),
                variation_percent=result.get("variation_percent"),
                threshold_percent=result.get("threshold_percent"),
                excess_percent=result.get("excess_percent"),
                recognition_percent=result.get("recognition_percent"),
                revision_amount=result.get("revision_amount"),
                formula_detail=(
                    json.dumps(steps, ensure_ascii=False)
                    if steps
                    else result.get("formula_detail")
                ),
                result_version=(
                    db.query(RevisionResult).filter(RevisionResult.case_id == case_id).count() + 1
                ),
            )
            db.add(rr)
            db.flush()
            cyc.result_id = rr.id
            cyc.status = "calculated"
            cyc.calculated_at = datetime.now(timezone.utc).replace(tzinfo=None)
            cyc.snapshot_json = _build_snapshot(cyc, result, cfg)
            cyc.snapshot_hash = _hash_snapshot(cyc.snapshot_json)
            db.commit()
            calculated += 1
        except Exception:
            db.rollback()
            skipped += 1
    return {"calculated": calculated, "skipped": skipped, "waiting": waiting}


def _build_snapshot(cycle: RevisionCycle, result: dict, cfg: dict) -> dict:
    return {
        "schema_version": 1,
        "plan_id": str(cycle.plan_id),
        "plan_version": cycle.plan.plan_version,
        "cycle": {
            "id": str(cycle.id),
            "sequence_no": cycle.sequence_no,
            "base_period": cycle.base_period.isoformat(),
            "comparison_period": cycle.comparison_period.isoformat(),
            "amount": cycle.amount,
            "status": cycle.status,
        },
        "result": result,
        "generated_at": datetime.now(timezone.utc).replace(tzinfo=None).isoformat() + "Z",
    }


def _hash_snapshot(snap: dict) -> str:
    canonical = json.dumps(snap, sort_keys=True, default=str)
    return hashlib.sha256(canonical.encode()).hexdigest()
