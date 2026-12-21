"""Servizio per varianti in corso d'opera dei contratti lavori (Art. 7 Allegato II.2-bis)."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from datetime import date
from typing import Any

from sqlalchemy.orm import Session

from app.models.tol import TolIndexSeries, TolMaster
from app.models.works_sal import WorksSal, WorksSalStatus
from app.models.works_variant import WorksVariant, WorksVariantType


def resolve_series_for_tol(db: Session, tol_code: str) -> str:
    """Risolve la serie ISTAT attiva associata a una TOL."""
    ts = (
        db.query(TolIndexSeries)
        .filter(
            TolIndexSeries.tol_code == tol_code,
            TolIndexSeries.is_active.is_(True),
        )
        .order_by(TolIndexSeries.created_at.desc())
        .first()
    )
    if ts is None:
        ts = db.query(TolIndexSeries).filter(TolIndexSeries.tol_code == tol_code).first()
    return ts.series_id if ts else f"TOL_{tol_code}"


def resolve_tols_bundle(
    db: Session,
    raw_tols: list[tuple[str, float]],
) -> tuple[list[dict[str, Any]], dict[str, Any] | None, list[str]]:
    """Converte [(tol_code, weight)] in (project_tols, indices_config, series_ids)."""
    tol_desc_map: dict[str, str] = {}
    if raw_tols:
        codes = [c for c, _ in raw_tols]
        for tm in db.query(TolMaster).filter(TolMaster.code.in_(codes)).all():
            tol_desc_map[tm.code] = tm.short_description

    project_tols: list[dict[str, Any]] = []
    resolved: list[tuple[str, float]] = []
    for code, wt in raw_tols:
        sid = resolve_series_for_tol(db, code)
        resolved.append((sid, wt))
        project_tols.append(
            {
                "code": code,
                "short_description": tol_desc_map.get(code, code),
                "weight_percent": wt,
                "series_id": sid,
            }
        )

    indices_config: dict[str, Any] | None = None
    series_ids: list[str] = []
    if len(resolved) == 1:
        indices_config = {"type": "single", "single_series_id": resolved[0][0]}
        series_ids = [resolved[0][0]]
    elif len(resolved) > 1:
        comps: dict[str, float] = {}
        for sid, wt in resolved:
            comps[sid] = comps.get(sid, 0.0) + wt
        indices_config = {
            "type": "composite",
            "method": "weighted_values",
            "components": comps,
        }
        series_ids = list(comps.keys())
    return project_tols, indices_config, series_ids


def load_variants(db: Session, case_id: uuid.UUID) -> list[WorksVariant]:
    """Carica le varianti ordinate cronologicamente per data di approvazione e sequenza."""
    return (
        db.query(WorksVariant)
        .filter(WorksVariant.case_id == case_id)
        .order_by(WorksVariant.approval_date.asc(), WorksVariant.sequence_no.asc())
        .all()
    )


def resolve_auto_variant(
    period_start: date,
    variants: list[WorksVariant],
) -> WorksVariant | None:
    """Ritorna la variante vigente per la SAL (Art. 7 c. 2: approval_date <= period_start)."""
    matched: WorksVariant | None = None
    for v in variants:
        if v.approval_date <= period_start:
            matched = v
    return matched


def locked_variant_ids(db: Session, case_id: uuid.UUID) -> set[uuid.UUID]:
    """IDs delle varianti gia' referenziate da SAL approvate (immodificabili ex Art. 7 c. 2)."""
    rows = (
        db.query(WorksSal.variant_id)
        .filter(
            WorksSal.case_id == case_id,
            WorksSal.status == WorksSalStatus.approved.value,
            WorksSal.variant_id.isnot(None),
        )
        .all()
    )
    return {r[0] for r in rows if r[0] is not None}


def _extract_tol_tuples(raw_selections: list[Any]) -> list[tuple[str, float]]:
    out: list[tuple[str, float]] = []
    for item in raw_selections or []:
        if hasattr(item, "model_dump"):
            item = item.model_dump()
        if not isinstance(item, dict):
            continue
        code = str(item.get("code") or "").strip()
        if code:
            out.append((code, float(item.get("weight") or 0.0)))
    return out


def _extract_tol_dicts(raw_selections: list[Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for item in raw_selections or []:
        if hasattr(item, "model_dump"):
            item = item.model_dump()
        if not isinstance(item, dict):
            continue
        code = str(item.get("code") or "").strip()
        if code:
            entry: dict[str, Any] = {
                "code": code,
                "weight": round(float(item.get("weight") or 0.0), 4),
            }
            for k in ("works_base_amount", "safety_amount_psc", "safety_incidence_percent"):
                if item.get(k) is not None:
                    entry[k] = float(item[k])
            out.append(entry)
    return out


def validate_variant_tol_selections(
    db: Session,
    raw_selections: list[Any],
    prev_codes: list[str],
    variant_type: str,
    works_calculation_method: str,
) -> list[dict[str, Any]]:
    """Valida composizione TOL e pesi secondo Art. 7, c. 1, lett. a) e lett. b)."""
    extracted = _extract_tol_dicts(raw_selections)
    if not extracted:
        raise ValueError("Selezionare almeno una TOL per la variante.")

    seen: set[str] = set()
    normalized: list[dict[str, Any]] = []
    total_wt = 0.0
    for item in extracted:
        code = item["code"]
        wt = float(item["weight"])
        if code in seen:
            raise ValueError(f"Codice TOL duplicato nella variante: {code}")
        seen.add(code)
        if wt < 0 or wt > 100.0:
            raise ValueError(f"Il peso percentuale di {code} deve essere tra 0 e 100.")
        if works_calculation_method == "tabella_c" and wt <= 0.0:
            raise ValueError(
                f"Art. 4, c. 3, lett. b) e Tabella C p. 2: con metodologia Tabella C la TOL {code} "
                "non può avere peso 0% né essere espunta."
            )
        w_round = round(wt, 4)
        total_wt += w_round
        item["weight"] = w_round
        normalized.append(item)

    existing_codes = {
        row[0] for row in db.query(TolMaster.code).filter(TolMaster.code.in_(list(seen))).all()
    }
    missing_master = sorted(seen - existing_codes)
    if missing_master:
        raise ValueError(f"Codici TOL inesistenti in catalogo: {', '.join(missing_master)}")

    if not any(it["weight"] > 0 for it in normalized) or abs(total_wt - 100.0) > 0.05:
        raise ValueError(
            f"I pesi percentuali delle TOL della variante devono sommarsi a 100% "
            f"(attuale: {round(total_wt, 2)}%)."
        )

    prev_set = set(prev_codes)
    new_set = seen
    added = sorted(new_set - prev_set)
    removed = sorted(prev_set - new_set)

    if variant_type == WorksVariantType.quantitative.value:
        if added:
            raise ValueError(
                "Art. 7, c. 1, lett. a): in variante meramente quantitativa restano ferme le "
                f"TOL individuate in precedenza; non è ammesso introdurre nuove TOL "
                f"({', '.join(added)}). Utilizzare una variante qualitativa."
            )
        if removed and works_calculation_method == "tabella_c":
            raise ValueError(
                "Art. 4, c. 3, lett. b) e Tabella C: con metodologia Tabella C tutte le TOL "
                "individuate restano incluse ai fini dell'indice sintetico di attivazione "
                f"(mancano: {', '.join(removed)})."
            )
    elif variant_type == WorksVariantType.qualitative.value:
        if prev_set and not added:
            raise ValueError(
                "Art. 7, c. 1, lett. b): una variante qualitativa richiede l'integrazione "
                "di almeno una nuova TOL rispetto alla configurazione precedente; in assenza di "
                "nuove lavorazioni utilizzare una variante quantitativa."
            )
        if removed and works_calculation_method == "tabella_c":
            raise ValueError(
                "Art. 7, c. 1, lett. b) e Tabella C p. 2: in metodologia Tabella C la variante "
                "qualitativa integra nuove TOL ma non può rimuovere TOL già presenti nel progetto "
                f"(mancano: {', '.join(removed)})."
            )
        if prev_set and not (new_set & prev_set):
            raise ValueError(
                "La variante qualitativa deve integrare le nuove TOL mantenendo le "
                "tipologie già presenti nel progetto."
            )
    else:
        raise ValueError("Tipo variante non valido: usare 'quantitative' o 'qualitative'.")

    return normalized


def serialize_variant(
    db: Session,
    variant: WorksVariant,
    prev_codes: list[str],
    locked_ids: set[uuid.UUID],
) -> dict[str, Any]:
    raw_tols = _extract_tol_tuples(variant.tol_selections_json or [])
    tols_enriched, _, _ = resolve_tols_bundle(db, raw_tols)
    prev_set = set(prev_codes)
    added_codes: list[str] = []
    for item in tols_enriched:
        is_new = item["code"] not in prev_set
        item["is_new"] = is_new
        if is_new:
            added_codes.append(item["code"])

    return {
        "id": str(variant.id),
        "case_id": str(variant.case_id),
        "sequence_no": variant.sequence_no,
        "label": variant.label or f"Variante #{variant.sequence_no}",
        "variant_type": variant.variant_type,
        "approval_date": variant.approval_date.isoformat(),
        "approval_reference": variant.approval_reference,
        "new_contract_amount": variant.new_contract_amount,
        "new_base_works_amount": variant.new_base_works_amount,
        "new_safety_costs_psc": variant.new_safety_costs_psc,
        "new_tender_discount_percent": variant.new_tender_discount_percent,
        "psc_allocation_method": variant.psc_allocation_method,
        "tol_selections": variant.tol_selections_json or [],
        "tols_enriched": tols_enriched,
        "added_tol_codes": added_codes,
        "notes": variant.notes,
        "is_locked": variant.id in locked_ids,
        "created_at": variant.created_at.isoformat() if variant.created_at else None,
        "updated_at": variant.updated_at.isoformat() if variant.updated_at else None,
    }


def list_variants_serialized(
    db: Session,
    case_id: uuid.UUID,
    origin_tols: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    variants = load_variants(db, case_id)
    locked = locked_variant_ids(db, case_id)
    prev_codes = [t["code"] for t in origin_tols]
    out: list[dict[str, Any]] = []
    for v in variants:
        out.append(serialize_variant(db, v, prev_codes, locked))
        prev_codes = [code for code, _ in _extract_tol_tuples(v.tol_selections_json or [])]
    return out


def _realign_unapproved_sals(
    db: Session,
    case_id: uuid.UUID,
    calculate_sal_fn: Callable[[Session, WorksSal], dict[str, Any]] | None = None,
) -> dict[str, int]:
    """Riallinea solo le SAL non approvate dopo modifica varianti, preservando quelle approvate."""
    variants = load_variants(db, case_id)
    valid_ids = {v.id for v in variants}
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

    targets: list[WorksSal] = []
    for sal in sals:
        if sal.variant_override:
            if sal.variant_id is not None and sal.variant_id not in valid_ids:
                sal.variant_override = False
                eff = resolve_auto_variant(sal.period_start, variants)
                sal.variant_id = eff.id if eff else None
                sal.status = WorksSalStatus.planned.value
                sal.waiting_reason = None
                targets.append(sal)
            elif sal.variant_id in valid_ids:
                sal.status = WorksSalStatus.planned.value
                sal.waiting_reason = None
                targets.append(sal)
            continue

        eff = resolve_auto_variant(sal.period_start, variants)
        new_vid = eff.id if eff else None
        if sal.variant_id != new_vid or (eff is not None and sal.period_start >= eff.approval_date):
            sal.variant_id = new_vid
            sal.status = WorksSalStatus.planned.value
            sal.waiting_reason = None
            targets.append(sal)

    db.commit()

    calculated = 0
    waiting_data = 0
    planned = 0
    for sal in targets:
        if calculate_sal_fn is None:
            planned += 1
            continue
        try:
            out = calculate_sal_fn(db, sal)
            if out["status"] == "calculated":
                calculated += 1
            elif out["status"] == "waiting_data":
                waiting_data += 1
            else:
                planned += 1
        except Exception:
            db.rollback()
            sal_row = db.query(WorksSal).filter(WorksSal.id == sal.id).first()
            if sal_row is not None:
                sal_row.status = WorksSalStatus.planned.value
                db.commit()
            planned += 1
    return {
        "recalculated_count": calculated,
        "waiting_count": waiting_data,
        "planned_count": planned,
    }


def _check_works_tol_case(works_ctx: dict[str, Any]) -> dict[str, Any]:
    if works_ctx["contract_type"] and works_ctx["contract_type"] != "works":
        raise ValueError("Le varianti Art. 7 sono disponibili solo per contratti di lavori.")
    if works_ctx["works_pre_tol"]:
        raise ValueError(
            "Le varianti ex Art. 7 Allegato II.2-bis si applicano agli appalti con indici TOL."
        )
    if not works_ctx["project_tols"]:
        raise ValueError("Configurare prima le TOL di progetto per poter registrare una variante.")
    return works_ctx


def create_variant(
    db: Session,
    case_id: uuid.UUID,
    *,
    variant_type: str,
    approval_date: date,
    tol_selections: list[Any],
    works_ctx: dict[str, Any],
    calculate_sal_fn: Callable[[Session, WorksSal], dict[str, Any]] | None = None,
    label: str | None = None,
    approval_reference: str | None = None,
    new_contract_amount: float | None = None,
    new_base_works_amount: float | None = None,
    new_safety_costs_psc: float | None = None,
    new_tender_discount_percent: float | None = None,
    psc_allocation_method: str | None = None,
    notes: str | None = None,
) -> dict[str, Any]:
    ctx = _check_works_tol_case(works_ctx)
    award_base = ctx["award_base_period"]
    if award_base is not None and approval_date < award_base:
        raise ValueError(
            "La data di approvazione della variante non può precedere il mese di aggiudicazione "
            f"({award_base.strftime('%Y-%m')})."
        )

    existing = load_variants(db, case_id)
    if existing and approval_date < existing[-1].approval_date:
        raise ValueError(
            "La data della nuova variante deve essere uguale o successiva all'ultima variante "
            f"approvata ({existing[-1].approval_date.strftime('%d/%m/%Y')})."
        )

    prev_codes = (
        [c for c, _ in _extract_tol_tuples(existing[-1].tol_selections_json or [])]
        if existing
        else [t["code"] for t in ctx["project_tols"]]
    )
    normalized_tols = validate_variant_tol_selections(
        db,
        tol_selections,
        prev_codes=prev_codes,
        variant_type=variant_type,
        works_calculation_method=ctx["works_calculation_method"],
    )

    max_seq = (
        db.query(WorksVariant.sequence_no)
        .filter(WorksVariant.case_id == case_id)
        .order_by(WorksVariant.sequence_no.desc())
        .first()
    )
    next_seq = (max_seq[0] if max_seq else 0) + 1
    clean_label = (label or "").strip() or f"Variante #{next_seq}"

    variant = WorksVariant(
        case_id=case_id,
        sequence_no=next_seq,
        label=clean_label,
        variant_type=variant_type,
        approval_date=approval_date,
        approval_reference=(approval_reference or "").strip() or None,
        new_contract_amount=float(new_contract_amount) if new_contract_amount is not None else None,
        new_base_works_amount=(
            float(new_base_works_amount) if new_base_works_amount is not None else None
        ),
        new_safety_costs_psc=(
            float(new_safety_costs_psc) if new_safety_costs_psc is not None else None
        ),
        new_tender_discount_percent=(
            float(new_tender_discount_percent)
            if new_tender_discount_percent is not None
            else None
        ),
        psc_allocation_method=psc_allocation_method,
        tol_selections_json=normalized_tols,
        notes=notes.strip() if isinstance(notes, str) and notes.strip() else None,
    )
    db.add(variant)
    db.commit()
    db.refresh(variant)

    realign_stats = _realign_unapproved_sals(db, case_id, calculate_sal_fn)
    serialized = serialize_variant(
        db, variant, prev_codes, locked_variant_ids(db, case_id)
    )
    return {"variant": serialized, **realign_stats}


def update_variant(
    db: Session,
    variant: WorksVariant,
    *,
    works_ctx: dict[str, Any],
    calculate_sal_fn: Callable[[Session, WorksSal], dict[str, Any]] | None = None,
    label: str | None = None,
    variant_type: str | None = None,
    approval_date: date | None = None,
    approval_reference: str | None = None,
    new_contract_amount: float | None = None,
    clear_new_contract_amount: bool = False,
    new_base_works_amount: float | None = None,
    new_safety_costs_psc: float | None = None,
    new_tender_discount_percent: float | None = None,
    psc_allocation_method: str | None = None,
    tol_selections: list[Any] | None = None,
    notes: str | None = None,
) -> dict[str, Any]:
    if variant.id in locked_variant_ids(db, variant.case_id):
        raise PermissionError(
            "Variante già applicata a SAL approvate: riaprire le relative SAL prima di "
            "modificarla (Art. 7, c. 2 Allegato II.2-bis)."
        )

    ctx = _check_works_tol_case(works_ctx)
    new_date = approval_date if approval_date is not None else variant.approval_date
    award_base = ctx["award_base_period"]
    if award_base is not None and new_date < award_base:
        raise ValueError(
            "La data di approvazione della variante non può precedere il mese di aggiudicazione "
            f"({award_base.strftime('%Y-%m')})."
        )

    ordered = load_variants(db, variant.case_id)
    idx = next((i for i, v in enumerate(ordered) if v.id == variant.id), 0)
    prev_variant = ordered[idx - 1] if idx > 0 else None
    next_variant = ordered[idx + 1] if idx + 1 < len(ordered) else None
    if prev_variant and new_date < prev_variant.approval_date:
        raise ValueError(
            "La data non può precedere la variante precedente "
            f"({prev_variant.approval_date.strftime('%d/%m/%Y')})."
        )
    if next_variant and new_date > next_variant.approval_date:
        raise ValueError(
            "La data non può superare la variante successiva "
            f"({next_variant.approval_date.strftime('%d/%m/%Y')})."
        )

    prev_codes = (
        [c for c, _ in _extract_tol_tuples(prev_variant.tol_selections_json or [])]
        if prev_variant
        else [t["code"] for t in ctx["project_tols"]]
    )
    new_type = variant_type if variant_type is not None else variant.variant_type
    raw_tols = tol_selections if tol_selections is not None else variant.tol_selections_json
    normalized_tols = validate_variant_tol_selections(
        db,
        raw_tols,
        prev_codes=prev_codes,
        variant_type=new_type,
        works_calculation_method=ctx["works_calculation_method"],
    )

    if label is not None:
        variant.label = label.strip() or f"Variante #{variant.sequence_no}"
    variant.variant_type = new_type
    variant.approval_date = new_date
    if approval_reference is not None:
        variant.approval_reference = approval_reference.strip() or None
    if clear_new_contract_amount:
        variant.new_contract_amount = None
    elif new_contract_amount is not None:
        variant.new_contract_amount = float(new_contract_amount)
    if new_base_works_amount is not None:
        variant.new_base_works_amount = float(new_base_works_amount)
    if new_safety_costs_psc is not None:
        variant.new_safety_costs_psc = float(new_safety_costs_psc)
    if new_tender_discount_percent is not None:
        variant.new_tender_discount_percent = float(new_tender_discount_percent)
    if psc_allocation_method is not None:
        variant.psc_allocation_method = psc_allocation_method
    variant.tol_selections_json = normalized_tols
    if notes is not None:
        variant.notes = notes.strip() or None

    db.commit()
    db.refresh(variant)

    realign_stats = _realign_unapproved_sals(db, variant.case_id, calculate_sal_fn)
    serialized = serialize_variant(
        db, variant, prev_codes, locked_variant_ids(db, variant.case_id)
    )
    return {"variant": serialized, **realign_stats}


def delete_variant(
    db: Session,
    variant: WorksVariant,
    *,
    calculate_sal_fn: Callable[[Session, WorksSal], dict[str, Any]] | None = None,
) -> dict[str, int]:
    if variant.id in locked_variant_ids(db, variant.case_id):
        raise PermissionError(
            "Variante già applicata a SAL approvate: riaprire le relative SAL prima di "
            "eliminarla (Art. 7, c. 2 Allegato II.2-bis)."
        )

    case_id = variant.case_id
    from app.models.works_cme import WorksCmeItem

    db.query(WorksCmeItem).filter(WorksCmeItem.variant_id == variant.id).delete(
        synchronize_session=False
    )
    db.query(WorksSal).filter(WorksSal.variant_id == variant.id).update(
        {WorksSal.variant_id: None, WorksSal.variant_override: False},
        synchronize_session=False,
    )
    db.delete(variant)
    db.commit()

    return _realign_unapproved_sals(db, case_id, calculate_sal_fn)
