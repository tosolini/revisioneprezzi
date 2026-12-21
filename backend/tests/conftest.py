import uuid

import pytest
from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.main import app
from app.models.audit_log import AuditLog
from app.models.case_file import CaseFile
from app.models.contract_context import ContractContext
from app.models.cpv_assignment import CpvAssignment
from app.models.revision_cycle import RevisionCycle
from app.models.revision_input import RevisionInput
from app.models.revision_plan import RevisionPlan
from app.models.revision_result import RevisionResult
from app.models.tol import TolAssignment
from app.models.wizard_answer import WizardAnswer
from app.models.works_sal import WorksSal


def delete_test_case(db, case_id: str | uuid.UUID) -> None:
    """Rimuove una pratica di test e tutte le righe figlie in ordine FK sicuro."""
    cid = uuid.UUID(str(case_id))
    db.rollback()
    db.query(AuditLog).filter(AuditLog.case_id == cid).delete(synchronize_session=False)
    db.query(RevisionCycle).filter(RevisionCycle.case_id == cid).update(
        {"result_id": None}, synchronize_session=False
    )
    db.query(RevisionResult).filter(RevisionResult.case_id == cid).delete(
        synchronize_session=False
    )
    db.query(RevisionCycle).filter(RevisionCycle.case_id == cid).delete(synchronize_session=False)
    db.query(RevisionPlan).filter(RevisionPlan.case_id == cid).delete(synchronize_session=False)
    db.query(RevisionInput).filter(RevisionInput.case_id == cid).delete(synchronize_session=False)
    db.query(WorksSal).filter(WorksSal.case_id == cid).delete(synchronize_session=False)
    db.query(CpvAssignment).filter(CpvAssignment.case_id == cid).delete(synchronize_session=False)
    db.query(TolAssignment).filter(TolAssignment.case_id == cid).delete(synchronize_session=False)
    db.query(WizardAnswer).filter(WizardAnswer.case_id == cid).delete(synchronize_session=False)
    db.query(ContractContext).filter(ContractContext.case_id == cid).delete(
        synchronize_session=False
    )
    db.query(CaseFile).filter(CaseFile.id == cid).delete(synchronize_session=False)
    db.commit()


@pytest.fixture
def client():
    return TestClient(app)


@pytest.fixture
def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        session.rollback()
        session.close()


@pytest.fixture
def track_case(db):
    """Registra case_id creati durante un test e li elimina automaticamente a fine test."""
    created: list[str] = []

    def _register(case_id: str | uuid.UUID) -> str:
        cid = str(case_id)
        created.append(cid)
        return cid

    yield _register
    for cid in reversed(created):
        delete_test_case(db, cid)
