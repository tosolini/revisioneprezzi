import json
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.api.v1.wizard_v2 import WizardV2State, normalize_contract_type
from app.core.database import get_db
from app.models.case_file import CaseFile
from app.models.contract_context import ContractContext
from app.models.revision_cycle import RevisionCycle
from app.models.revision_result import RevisionResult
from app.models.wizard_answer import WizardAnswer
from app.models.works_cme import WorksCmeItem
from app.models.works_sal import WorksSal
from app.schemas.case import CaseCreate, CaseListResponse, CaseResponse, CaseUpdate

router = APIRouter(prefix="/cases", tags=["cases"])


@router.post("", response_model=CaseResponse, status_code=201)
def create_case(payload: CaseCreate, db: Session = Depends(get_db)):
    case = CaseFile(**payload.model_dump())
    db.add(case)
    db.commit()
    db.refresh(case)
    return case


@router.get("", response_model=list[CaseListResponse])
def list_cases(q: str | None = None, db: Session = Depends(get_db)):
    from sqlalchemy.orm import selectinload

    query = (
        db.query(CaseFile)
        .options(
            selectinload(CaseFile.revision_plan),
            selectinload(CaseFile.works_sals),
            selectinload(CaseFile.contract_context),
        )
        .order_by(CaseFile.created_at.desc())
    )
    if q:
        like = f"%{q}%"
        direct = or_(
            CaseFile.title.ilike(like),
            CaseFile.notes.ilike(like),
            CaseFile.created_by.ilike(like),
            CaseFile.cig.ilike(like),
        )
        matching = (
            db.query(WizardAnswer.case_id)
            .filter(
                WizardAnswer.step.in_([0, 1]),
                WizardAnswer.field_key.in_(["cig", "operatore_economico", "ente", "cup", "lotto"]),
                WizardAnswer.field_value.ilike(like),
            )
            .distinct()
            .subquery()
        )
        query = query.filter(or_(direct, CaseFile.id.in_(matching)))
    return query.all()


@router.get("/{case_id}", response_model=CaseResponse)
def get_case(case_id: UUID, db: Session = Depends(get_db)):
    case = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    return case


@router.patch("/{case_id}", response_model=CaseResponse)
def update_case(case_id: UUID, payload: CaseUpdate, db: Session = Depends(get_db)):
    case = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(case, key, value)
    db.commit()
    db.refresh(case)
    return case


def _delete_cases(db: Session, cases: list[CaseFile]) -> None:
    """Elimina pratiche rompendo le FK circolari cycle/works_sal <-> revision_result."""
    if not cases:
        return
    case_ids = [c.id for c in cases]
    db.query(RevisionCycle).filter(RevisionCycle.case_id.in_(case_ids)).update(
        {RevisionCycle.result_id: None}, synchronize_session=False
    )
    db.query(WorksSal).filter(WorksSal.case_id.in_(case_ids)).update(
        {WorksSal.result_id: None, WorksSal.variant_id: None}, synchronize_session=False
    )
    db.query(WorksCmeItem).filter(WorksCmeItem.case_id.in_(case_ids)).delete(
        synchronize_session=False
    )
    db.query(RevisionResult).filter(RevisionResult.case_id.in_(case_ids)).update(
        {RevisionResult.cycle_id: None, RevisionResult.works_sal_id: None},
        synchronize_session=False,
    )
    db.flush()
    for case in cases:
        db.delete(case)
    db.commit()


@router.delete("/{case_id}", status_code=204)
def delete_case(case_id: UUID, db: Session = Depends(get_db)):
    case = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    _delete_cases(db, [case])


@router.post("/delete-drafts")
def delete_draft_cases(db: Session = Depends(get_db)):
    """Elimina in blocco le pratiche lasciate in bozza (status 'draft')."""
    drafts = db.query(CaseFile).filter(CaseFile.status == "draft").all()
    count = len(drafts)
    _delete_cases(db, drafts)
    return {"deleted": count}


class PracticeMetaSave(BaseModel):
    lotto: str | None = None
    operatore_economico: str | None = None


@router.get("/{case_id}/practice-meta")
def get_practice_meta(case_id: UUID, db: Session = Depends(get_db)):
    """Lotto/operatore della pratica (KV step 0, fallback step 1 legacy)."""
    case = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    rows = {
        (a.step, a.field_key): (a.field_value or "")
        for a in db.query(WizardAnswer)
        .filter(
            WizardAnswer.case_id == case_id,
            WizardAnswer.step.in_([0, 1]),
            WizardAnswer.field_key.in_(["lotto", "operatore_economico"]),
        )
        .all()
    }
    return {
        "lotto": rows.get((0, "lotto")) or rows.get((1, "lotto")) or None,
        "operatore_economico": rows.get((0, "operatore_economico"))
        or rows.get((1, "operatore_economico"))
        or None,
    }


@router.put("/{case_id}/practice-meta")
def save_practice_meta(case_id: UUID, payload: PracticeMetaSave, db: Session = Depends(get_db)):
    """Scrive lotto/operatore come righe KV step 0 (modale pratica, non wizard).

    Upsert per chiave; stringa vuota/None cancella la riga. Non tocca
    current_step: il modale non è un percorso wizard.
    """
    case = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    for key, value in (
        ("lotto", payload.lotto),
        ("operatore_economico", payload.operatore_economico),
    ):
        row = (
            db.query(WizardAnswer)
            .filter(
                WizardAnswer.case_id == case_id,
                WizardAnswer.step == 0,
                WizardAnswer.field_key == key,
            )
            .first()
        )
        text = (value or "").strip()
        if not text:
            if row:
                db.delete(row)
            continue
        if row:
            row.field_value = text
        else:
            db.add(
                WizardAnswer(
                    case_id=case_id,
                    step=0,
                    field_key=key,
                    field_value=text,
                )
            )
    db.commit()
    return get_practice_meta(case_id, db)


@router.post("/{case_id}/duplicate", response_model=CaseResponse, status_code=201)
def duplicate_case(case_id: UUID, db: Session = Depends(get_db)):
    """Duplica i dati di apertura e passo 1 della pratica, ripartendo dal passo 2."""
    src = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not src:
        raise HTTPException(status_code=404, detail="Case not found")

    src_blob_row = (
        db.query(WizardAnswer)
        .filter(
            WizardAnswer.case_id == case_id,
            WizardAnswer.step == 0,
            WizardAnswer.field_key == "wizard_v2_state",
        )
        .first()
    )
    contract_type = ""
    is_duration_contract: bool | None = None
    instant_execution: bool | None = None

    if src_blob_row and src_blob_row.field_value:
        try:
            src_state = json.loads(src_blob_row.field_value)
            if isinstance(src_state, dict):
                contract_type = normalize_contract_type(src_state.get("contract_type"))
                is_duration_contract = src_state.get("is_duration_contract")
                instant_execution = src_state.get("instant_execution")
        except (json.JSONDecodeError, TypeError, ValueError):
            # Invalid or incompatible serialized state: keep fallback to ContractContext.
            pass
        except Exception as exc:
            raise HTTPException(status_code=500, detail="Failed to parse wizard state") from exc

    if not contract_type:
        src_ctx = db.query(ContractContext).filter(ContractContext.case_id == case_id).first()
        if src_ctx:
            contract_type = normalize_contract_type(src_ctx.contract_type)
            if is_duration_contract is None:
                is_duration_contract = src_ctx.is_duration_contract
            if instant_execution is None:
                instant_execution = src_ctx.instant_execution

    target_step = 2 if contract_type else 1

    new_case = CaseFile(
        title=f"{src.title} (copia)",
        created_by=src.created_by,
        cig=src.cig,
        stazione_appaltante=src.stazione_appaltante,
        cup=src.cup,
        notes=src.notes,
        status="draft",
        current_step=target_step,
    )
    db.add(new_case)
    db.flush()

    meta = get_practice_meta(case_id, db)
    for key in ("lotto", "operatore_economico"):
        val = meta.get(key)
        if val:
            db.add(
                WizardAnswer(
                    case_id=new_case.id,
                    step=0,
                    field_key=key,
                    field_value=val,
                )
            )

    new_state = WizardV2State(
        current_step=target_step,
        contract_type=contract_type,
        is_duration_contract=is_duration_contract,
        instant_execution=instant_execution,
    )
    db.add(
        WizardAnswer(
            case_id=new_case.id,
            step=0,
            field_key="wizard_v2_state",
            field_value=new_state.model_dump_json(),
        )
    )

    if contract_type:
        db.add(
            ContractContext(
                case_id=new_case.id,
                contract_type=contract_type,
                is_duration_contract=is_duration_contract,
                instant_execution=instant_execution,
            )
        )

    db.commit()
    db.refresh(new_case)
    return new_case
