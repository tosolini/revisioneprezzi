"""API endpoints per Computo Metrico Estimativo (CME), sicurezza PSC e allocazione pesi TOL."""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.case_file import CaseFile
from app.schemas.works_cme import (
    WorksCmeAllocateWeightsRequest,
    WorksCmeBulkReplace,
    WorksCmeSummaryResponse,
)
from app.services import works_cme_service as cme_svc
from app.services.audit_service import log_event as log_audit
from app.services.works_sal_service import invalidate_unapproved_sals_on_config_change

router = APIRouter(tags=["works-cme"])

MAX_CME_FILE_BYTES = 15 * 1024 * 1024


def _case_or_404(db: Session, case_id: str) -> CaseFile:
    try:
        cid = uuid.UUID(case_id)
    except ValueError:
        raise HTTPException(400, "case_id non valido")
    case = db.query(CaseFile).filter(CaseFile.id == cid).first()
    if not case:
        raise HTTPException(404, "Pratica non trovata")
    return case


@router.get("/cases/{case_id}/works-cme", response_model=WorksCmeSummaryResponse)
def get_works_cme(
    case_id: str,
    variant_id: uuid.UUID | None = Query(default=None),
    db: Session = Depends(get_db),
):
    case = _case_or_404(db, case_id)
    return cme_svc.list_cme_items_with_summary(db, case.id, variant_id=variant_id)


@router.put("/cases/{case_id}/works-cme", response_model=WorksCmeSummaryResponse)
def replace_works_cme(
    case_id: str,
    payload: WorksCmeBulkReplace,
    db: Session = Depends(get_db),
):
    case = _case_or_404(db, case_id)
    try:
        summary = cme_svc.replace_cme_items(
            db,
            case.id,
            variant_id=payload.variant_id,
            items=[it.model_dump() for it in payload.items],
            safety_costs_psc=payload.safety_costs_psc,
            tender_discount_percent=payload.tender_discount_percent,
            psc_allocation_method=payload.psc_allocation_method,
            project_weight_basis=payload.project_weight_basis,
            sync_tol_assignments=payload.sync_tol_assignments,
        )
    except PermissionError as exc:
        raise HTTPException(409, str(exc))
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    if payload.sync_tol_assignments and payload.variant_id is None:
        invalidate_unapproved_sals_on_config_change(db, case.id, only_origin=True)
        db.commit()

    log_audit(db, "works_cme.updated", case_id=case.id, user_id=None)
    return summary


@router.post("/cases/{case_id}/works-cme/parse")
async def parse_works_cme_upload(
    case_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    _case_or_404(db, case_id)
    content = await file.read(MAX_CME_FILE_BYTES + 1)
    if len(content) > MAX_CME_FILE_BYTES:
        raise HTTPException(413, "File CME troppo grande (limite 15 MB).")
    try:
        parsed = cme_svc.parse_cme_file(file.filename or "cme.csv", content)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return {
        "items_count": len(parsed["items"]),
        "items": parsed["items"],
        "warnings": parsed["warnings"],
        "detected_columns": parsed["detected_columns"],
    }


@router.post("/cases/{case_id}/works-cme/import", response_model=WorksCmeSummaryResponse)
async def import_works_cme_file(
    case_id: str,
    file: UploadFile = File(...),
    variant_id: uuid.UUID | None = Query(default=None),
    safety_costs_psc: float | None = Query(default=None, ge=0.0),
    tender_discount_percent: float | None = Query(default=None, ge=0.0, lt=100.0),
    psc_allocation_method: Literal["proportional", "specific_incidence"] = Query(
        default="proportional"
    ),
    project_weight_basis: Literal["base_tender", "award_post_discount"] = Query(
        default="base_tender"
    ),
    sync_tol_assignments: bool = Query(default=True),
    db: Session = Depends(get_db),
):
    case = _case_or_404(db, case_id)
    content = await file.read(MAX_CME_FILE_BYTES + 1)
    if len(content) > MAX_CME_FILE_BYTES:
        raise HTTPException(413, "File CME troppo grande (limite 15 MB).")
    try:
        parsed = cme_svc.parse_cme_file(file.filename or "cme.csv", content)
        summary = cme_svc.replace_cme_items(
            db,
            case.id,
            variant_id=variant_id,
            items=parsed["items"],
            safety_costs_psc=safety_costs_psc,
            tender_discount_percent=tender_discount_percent,
            psc_allocation_method=psc_allocation_method,
            project_weight_basis=project_weight_basis,
            sync_tol_assignments=sync_tol_assignments,
        )
    except PermissionError as exc:
        raise HTTPException(409, str(exc))
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    if sync_tol_assignments and variant_id is None:
        invalidate_unapproved_sals_on_config_change(db, case.id, only_origin=True)
        db.commit()

    if parsed.get("warnings"):
        summary["warnings"] = list(parsed["warnings"]) + list(summary.get("warnings") or [])
    log_audit(db, "works_cme.imported", case_id=case.id, user_id=None)
    return summary


@router.post("/cases/{case_id}/works-cme/allocate-weights")
def allocate_works_tol_weights(
    case_id: str,
    payload: WorksCmeAllocateWeightsRequest,
    db: Session = Depends(get_db),
):
    _case_or_404(db, case_id)
    try:
        return cme_svc.compute_project_tol_weights(
            db,
            [r.model_dump() for r in payload.tol_rows],
            safety_costs_psc=payload.safety_costs_psc,
            tender_discount_percent=payload.tender_discount_percent,
            psc_allocation_method=payload.psc_allocation_method,
            project_weight_basis=payload.project_weight_basis,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
