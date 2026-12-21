"""API endpoints per Stati di Avanzamento Lavori (SAL) revisionali."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.case_file import CaseFile
from app.models.works_sal import WorksSal
from app.models.works_variant import WorksVariant
from app.schemas.works_sal import (
    WorksSalApproveIn,
    WorksSalCreate,
    WorksSalListResponse,
    WorksSalReopenIn,
    WorksSalUpdate,
    WorksSalVoidIn,
    WorksVariantCreate,
    WorksVariantUpdate,
)
from app.services import works_sal_service as svc
from app.services import works_variant_service as var_svc
from app.services.audit_service import log_event as log_audit

router = APIRouter(tags=["works-sals"])


def _case_or_404(db: Session, case_id: str) -> CaseFile:
    try:
        cid = uuid.UUID(case_id)
    except ValueError:
        raise HTTPException(400, "case_id non valido")
    case = db.query(CaseFile).filter(CaseFile.id == cid).first()
    if not case:
        raise HTTPException(404, "Pratica non trovata")
    return case


def _sal_or_404(db: Session, case_id: uuid.UUID, sal_id: str) -> WorksSal:
    try:
        sid = uuid.UUID(sal_id)
    except ValueError:
        raise HTTPException(400, "sal_id non valido")
    sal = (
        db.query(WorksSal)
        .filter(WorksSal.id == sid, WorksSal.case_id == case_id)
        .first()
    )
    if not sal:
        raise HTTPException(404, "SAL non trovata")
    return sal


def _variant_or_404(db: Session, case_id: uuid.UUID, variant_id: str) -> WorksVariant:
    try:
        vid = uuid.UUID(variant_id)
    except ValueError:
        raise HTTPException(400, "variant_id non valido")
    variant = (
        db.query(WorksVariant)
        .filter(WorksVariant.id == vid, WorksVariant.case_id == case_id)
        .first()
    )
    if not variant:
        raise HTTPException(404, "Variante non trovata")
    return variant


@router.get("/cases/{case_id}/works-sals", response_model=WorksSalListResponse)
def list_works_sals(case_id: str, db: Session = Depends(get_db)):
    case = _case_or_404(db, case_id)
    return svc.list_sals_with_summary(db, case.id)


@router.post("/cases/{case_id}/works-sals", status_code=201)
def create_works_sal(case_id: str, payload: WorksSalCreate, db: Session = Depends(get_db)):
    case = _case_or_404(db, case_id)
    try:
        res = svc.create_sal(
            db,
            case_id=case.id,
            period_start=payload.period_start,
            period_end=payload.period_end,
            amount=payload.amount,
            label=payload.label,
            base_period=payload.base_period,
            tol_breakdown=payload.tol_breakdown,
            variant_id=payload.variant_id,
            variant_override=payload.variant_override,
            is_final=payload.is_final,
            notes=payload.notes,
            auto_calculate=payload.auto_calculate,
            cumulative_amount=payload.cumulative_amount,
            safety_costs_sal=payload.safety_costs_sal,
            accounting_mode=payload.accounting_mode,
            dl_activation_date=payload.dl_activation_date,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    log_audit(db, "works_sal.created", case_id=case.id, user_id=None)
    return res


@router.patch("/cases/{case_id}/works-sals/{sal_id}")
def update_works_sal(
    case_id: str, sal_id: str, payload: WorksSalUpdate, db: Session = Depends(get_db)
):
    case = _case_or_404(db, case_id)
    sal = _sal_or_404(db, case.id, sal_id)
    try:
        res = svc.update_sal(
            db,
            sal=sal,
            label=payload.label,
            period_start=payload.period_start,
            period_end=payload.period_end,
            amount=payload.amount,
            tol_breakdown=payload.tol_breakdown,
            variant_id=payload.variant_id,
            variant_override=payload.variant_override,
            is_final=payload.is_final,
            notes=payload.notes,
            auto_calculate=payload.auto_calculate,
            cumulative_amount=payload.cumulative_amount,
            safety_costs_sal=payload.safety_costs_sal,
            accounting_mode=payload.accounting_mode,
            dl_activation_date=payload.dl_activation_date,
        )
    except PermissionError as exc:
        raise HTTPException(409, str(exc))
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    log_audit(db, "works_sal.updated", case_id=case.id, user_id=None)
    return res


@router.delete("/cases/{case_id}/works-sals/{sal_id}", status_code=204)
def delete_works_sal(case_id: str, sal_id: str, db: Session = Depends(get_db)):
    case = _case_or_404(db, case_id)
    sal = _sal_or_404(db, case.id, sal_id)
    try:
        svc.delete_sal(db, sal)
    except PermissionError as exc:
        raise HTTPException(409, str(exc))
    log_audit(db, "works_sal.deleted", case_id=case.id, user_id=None)


@router.post("/cases/{case_id}/works-sals/{sal_id}/calculate")
def calculate_works_sal(case_id: str, sal_id: str, db: Session = Depends(get_db)):
    case = _case_or_404(db, case_id)
    sal = _sal_or_404(db, case.id, sal_id)
    try:
        return svc.calculate_sal(db, sal)
    except PermissionError as exc:
        raise HTTPException(409, str(exc))
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@router.post("/cases/{case_id}/works-sals/recalculate-all")
def recalculate_all_works_sals(case_id: str, db: Session = Depends(get_db)):
    case = _case_or_404(db, case_id)
    return svc.recalculate_all_sals(db, case.id)


@router.post("/cases/{case_id}/works-sals/refresh-and-recalculate")
def refresh_and_recalculate_works_sals(case_id: str, db: Session = Depends(get_db)):
    case = _case_or_404(db, case_id)
    out = svc.refresh_and_recalculate_sals(db, case.id)
    log_audit(db, "works_sal.refreshed_sdmx", case_id=case.id, user_id=None)
    return out | svc.list_sals_with_summary(db, case.id)


@router.post("/cases/{case_id}/works-sals/{sal_id}/approve")
def approve_works_sal(
    case_id: str, sal_id: str, payload: WorksSalApproveIn, db: Session = Depends(get_db)
):
    case = _case_or_404(db, case_id)
    sal = _sal_or_404(db, case.id, sal_id)
    try:
        updated = svc.approve_sal(db, sal, payload.approved_by)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    log_audit(db, "works_sal.approved", case_id=case.id, user_id=payload.approved_by)
    return {"sal": svc.serialize_sal(db, updated)}


@router.post("/cases/{case_id}/works-sals/{sal_id}/reopen")
def reopen_works_sal(
    case_id: str, sal_id: str, payload: WorksSalReopenIn, db: Session = Depends(get_db)
):
    case = _case_or_404(db, case_id)
    sal = _sal_or_404(db, case.id, sal_id)
    try:
        updated = svc.reopen_sal(db, sal)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    log_audit(
        db,
        "works_sal.reopened",
        case_id=case.id,
        user_id=None,
        motivation=payload.motivation,
    )
    return {"sal": svc.serialize_sal(db, updated)}


@router.post("/cases/{case_id}/works-sals/{sal_id}/void")
def void_works_sal(
    case_id: str, sal_id: str, payload: WorksSalVoidIn, db: Session = Depends(get_db)
):
    case = _case_or_404(db, case_id)
    sal = _sal_or_404(db, case.id, sal_id)
    try:
        updated = svc.void_sal(db, sal, payload.reason)
    except PermissionError as exc:
        raise HTTPException(409, str(exc))
    log_audit(
        db,
        "works_sal.voided",
        case_id=case.id,
        user_id=None,
        motivation=payload.reason,
    )
    return {"sal": svc.serialize_sal(db, updated)}


@router.post("/cases/{case_id}/works-sals/migrate-legacy")
def migrate_legacy_works_sals(case_id: str, db: Session = Depends(get_db)):
    case = _case_or_404(db, case_id)
    try:
        sals = svc.convert_legacy_works_case(db, case.id)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    log_audit(db, "works_sal.migrated_legacy", case_id=case.id, user_id=None)
    return svc.list_sals_with_summary(db, case.id) | {"migrated_count": len(sals)}


@router.get("/cases/{case_id}/works-variants")
def list_works_variants(case_id: str, db: Session = Depends(get_db)):
    case = _case_or_404(db, case_id)
    ctx = svc.resolve_works_context(db, case.id)
    variants = (
        []
        if ctx["works_pre_tol"]
        else var_svc.list_variants_serialized(db, case.id, ctx["project_tols"])
    )
    return {
        "case_id": str(case.id),
        "origin_tols": ctx["project_tols"],
        "effective_contract_amount": ctx["effective_contract_amount"],
        "variants": variants,
    }


@router.post("/cases/{case_id}/works-variants", status_code=201)
def create_works_variant(
    case_id: str, payload: WorksVariantCreate, db: Session = Depends(get_db)
):
    case = _case_or_404(db, case_id)
    try:
        works_ctx = svc.resolve_works_context(db, case.id)
        out = var_svc.create_variant(
            db,
            case_id=case.id,
            works_ctx=works_ctx,
            calculate_sal_fn=svc.calculate_sal,
            label=payload.label,
            variant_type=payload.variant_type,
            approval_date=payload.approval_date,
            approval_reference=payload.approval_reference,
            new_contract_amount=payload.new_contract_amount,
            new_base_works_amount=payload.new_base_works_amount,
            new_safety_costs_psc=payload.new_safety_costs_psc,
            new_tender_discount_percent=payload.new_tender_discount_percent,
            psc_allocation_method=payload.psc_allocation_method,
            tol_selections=payload.tol_selections,
            notes=payload.notes,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    log_audit(db, "works_variant.created", case_id=case.id, user_id=None)
    return out | svc.list_sals_with_summary(db, case.id)


@router.patch("/cases/{case_id}/works-variants/{variant_id}")
def update_works_variant(
    case_id: str,
    variant_id: str,
    payload: WorksVariantUpdate,
    db: Session = Depends(get_db),
):
    case = _case_or_404(db, case_id)
    variant = _variant_or_404(db, case.id, variant_id)
    try:
        works_ctx = svc.resolve_works_context(db, case.id)
        out = var_svc.update_variant(
            db,
            variant,
            works_ctx=works_ctx,
            calculate_sal_fn=svc.calculate_sal,
            label=payload.label,
            variant_type=payload.variant_type,
            approval_date=payload.approval_date,
            approval_reference=payload.approval_reference,
            new_contract_amount=payload.new_contract_amount,
            clear_new_contract_amount=payload.clear_new_contract_amount,
            new_base_works_amount=payload.new_base_works_amount,
            new_safety_costs_psc=payload.new_safety_costs_psc,
            new_tender_discount_percent=payload.new_tender_discount_percent,
            psc_allocation_method=payload.psc_allocation_method,
            tol_selections=payload.tol_selections,
            notes=payload.notes,
        )
    except PermissionError as exc:
        raise HTTPException(409, str(exc))
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    log_audit(db, "works_variant.updated", case_id=case.id, user_id=None)
    return out | svc.list_sals_with_summary(db, case.id)


@router.delete("/cases/{case_id}/works-variants/{variant_id}")
def delete_works_variant(case_id: str, variant_id: str, db: Session = Depends(get_db)):
    case = _case_or_404(db, case_id)
    variant = _variant_or_404(db, case.id, variant_id)
    try:
        stats = var_svc.delete_variant(db, variant, calculate_sal_fn=svc.calculate_sal)
    except PermissionError as exc:
        raise HTTPException(409, str(exc))
    log_audit(db, "works_variant.deleted", case_id=case.id, user_id=None)
    return stats | svc.list_sals_with_summary(db, case.id)
