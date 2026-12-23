import json
import logging
from datetime import date as _date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.case_file import CaseFile
from app.models.contract_context import ContractContext
from app.models.cpv_assignment import CpvAssignment
from app.models.cpv_catalog import CpvCatalog
from app.models.tol import TolAssignment
from app.models.wizard_answer import WizardAnswer
from app.models.works_sal import WorksSal, WorksSalStatus
from app.schemas.works_sal import WorksSalTolBreakdown

_LOG = logging.getLogger(__name__)


class TolSelectionSchema(BaseModel):
    code: str
    weight: float
    works_base_amount: float | None = None
    safety_amount_psc: float | None = None
    safety_incidence_percent: float | None = None


class WizardCpvSelection(BaseModel):
    """Selezione CPV singola (servizi/forniture, Art. 13 multi-CPV)."""

    cpv_code: str
    description: str | None = None
    weight: float | None = None


class WizardAtecoSelection(BaseModel):
    """Codice ATECO dal testo contrattuale (pesi di conferma, Art. 11.3)."""

    ateco_code: str
    weight: float


class IndicesConfigSchema(BaseModel):
    type: str
    single_series_id: str | None = None
    components: dict[str, float] | None = None


class WizardV2State(BaseModel):
    current_step: int = 1
    contract_type: str = ""
    # Inquadramento operativo (nessuna funzione su validazione/calcolo):
    # opzionali, mai bloccanti.
    is_duration_contract: bool | None = None
    instant_execution: bool | None = None
    # Dati contrattuali step 3: date ISO YYYY-MM-DD, durata in mesi interi.
    stipulation_date: str | None = None
    award_date: str | None = None
    procedure_start_date: str | None = None
    execution_start_date: str | None = None
    contract_end_date: str | None = None
    duration_months: int | None = None
    tol_selections: list[TolSelectionSchema] = []
    works_pre_tol: bool = False
    works_calculation_method: Literal["tabella_b", "tabella_c"] = "tabella_b"
    tabella_c_motivation: str | None = Field(default=None, max_length=1000)
    determina_reference: str | None = Field(default=None, max_length=255)
    clause_reference: str | None = Field(default=None, max_length=255)
    tender_docs_tabella_c_explicit: bool = False
    base_works_amount: float | None = None
    safety_costs_psc: float | None = None
    tender_discount_percent: float | None = None
    psc_allocation_method: Literal["proportional", "specific_incidence"] = "proportional"
    project_weight_basis: Literal["base_tender", "award_post_discount"] = "base_tender"
    allegato_i3_enabled: bool = False
    allegato_i3_max_term_month: str | None = None
    monitoring_cadence: Literal["at_sal", "monthly", "quarterly"] = "at_sal"
    pre_tol_threshold_override: float | None = None
    pre_tol_recognition_override: float | None = None
    cpv_code: str | None = None
    cpv_description: str | None = None
    cpv_selections: list[WizardCpvSelection] = []
    cpv_override_reasons: dict[str, str] | None = None
    ateco_selections: list[WizardAtecoSelection] = []
    amount: float = 0.0
    base_period: str | None = None
    comparison_period: str | None = None
    indices_config: IndicesConfigSchema | None = None
    result: dict | None = None
    averaging_mode: str | None = None
    apply_only_exceeding_components: bool = False
    recurrent_enabled: bool = False
    recurrent_frequency: str | None = None
    # 1ª SAL opzionale per contratti lavori (TOL / Pre-TOL)
    sal1_label: str | None = None
    sal1_period_start: str | None = None
    sal1_period_end: str | None = None
    sal1_amount: float | None = None
    sal1_accounting_mode: Literal["incremental", "cumulative"] = "incremental"
    sal1_safety_costs_sal: float | None = None
    sal1_cumulative_amount: float | None = None
    sal1_dl_activation_date: str | None = None
    sal1_tol_breakdown: WorksSalTolBreakdown | None = None


class WizardV2Response(BaseModel):
    case_id: str
    title: str
    state: WizardV2State

# Vocabolario canonico chiuso 1.2.0: unione V1 {service,supply,mixed} + V2
# {works,services,supplies}. In scrittura solo canonico; in lettura le forme
# legacy service/supply sono normalizzate.
CANONICAL_CONTRACT_TYPES = ("works", "services", "supplies", "mixed")

_LEGACY_CONTRACT_TYPE = {"service": "services", "supply": "supplies"}


def normalize_contract_type(value: str | None) -> str:
    """Riporta una forma legacy al vocabolario canonico (write-canonical)."""
    if not value:
        return ""
    return _LEGACY_CONTRACT_TYPE.get(value, value)


def _parse_iso_date(value: object) -> _date | None:
    """YYYY-MM-DD → date; stringhe vuote/malformate → None (mai eccezioni)."""
    if value is None:
        return None
    if isinstance(value, _date):
        return value
    s = str(value).strip()
    if not s:
        return None
    try:
        return _date.fromisoformat(s[:10])
    except ValueError:
        return None


router = APIRouter(prefix="/cases/{case_id}/wizard-v2", tags=["wizard-v2"])


@router.get("")
def get_wizard_v2_state(case_id: UUID, db: Session = Depends(get_db)) -> WizardV2Response:
    case = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    state = WizardV2State()

    saved = (
        db.query(WizardAnswer)
        .filter(
            WizardAnswer.case_id == case_id,
            WizardAnswer.step == 0,
            WizardAnswer.field_key == "wizard_v2_state",
        )
        .first()
    )
    if saved and saved.field_value:
        try:
            state = WizardV2State(**json.loads(saved.field_value))
        except Exception:
            # Blob corrotto: si riparte dallo stato vuoto.
            _LOG.debug("wizard_v2_state parse failed, falling back to default", exc_info=True)
            saved = None

    if not saved:
        state.current_step = case.current_step or 1
    else:
        # Normalizza il tipo (blob scritti prima del vocabolario chiuso).
        state.contract_type = normalize_contract_type(state.contract_type)

    # Sincronizzazione retro-compat: cpv_selections ↔ cpv_code/description.
    if state.contract_type in ("services", "supplies", "mixed"):
        if not state.cpv_selections:
            all_cpv = (
                db.query(CpvAssignment)
                .filter(CpvAssignment.case_id == case_id)
                .order_by(CpvAssignment.is_primary.desc())
                .all()
            )
            if all_cpv:
                state.cpv_selections = [
                    WizardCpvSelection(
                        cpv_code=c.cpv_code,
                        description=c.description,
                        weight=c.weight_percent,
                    )
                    for c in all_cpv
                ]
            elif state.cpv_code:
                state.cpv_selections = [
                    WizardCpvSelection(
                        cpv_code=state.cpv_code,
                        description=state.cpv_description,
                    )
                ]
        elif not state.cpv_code:
            state.cpv_code = state.cpv_selections[0].cpv_code
            state.cpv_description = state.cpv_selections[0].description

    return WizardV2Response(
        case_id=str(case.id),
        title=case.title,
        state=state,
    )


def _normalize_for_compare(value: object) -> object:
    """Normalizza i valori per evitare falsi positivi tra None, stringa vuota e dict vuoti."""
    if isinstance(value, str):
        stripped = value.strip()
        return stripped or None
    if isinstance(value, dict):
        normalized = {k: _normalize_for_compare(v) for k, v in value.items()}
        return normalized or None
    if isinstance(value, list):
        return [_normalize_for_compare(v) for v in value]
    return value


def _has_wizard_data_changed(prev_state: dict, payload: WizardV2State) -> bool:
    """Ritorna True se almeno un campo dati dello stato wizard è cambiato rispetto al DB.

    Esclude `current_step`, così riaprire una pratica chiusa e scorrere gli step
    senza modificare alcun campo non la riporta in bozza.
    """
    if not prev_state:
        return True
    prev_copy = dict(prev_state)
    prev_copy["contract_type"] = normalize_contract_type(prev_copy.get("contract_type"))
    if prev_copy.get("works_pre_tol"):
        prev_copy["works_calculation_method"] = "tabella_b"
    try:
        prev_model = WizardV2State(**prev_copy)
    except Exception:
        return True

    prev_dump = prev_model.model_dump(exclude={"current_step"})
    new_dump = payload.model_dump(exclude={"current_step"})

    # Legacy: None e "point" sono equivalenti per averaging_mode.
    if prev_dump.get("averaging_mode") in (None, "point") and new_dump.get("averaging_mode") in (
        None,
        "point",
    ):
        prev_dump["averaging_mode"] = "point"
        new_dump["averaging_mode"] = "point"

    return _normalize_for_compare(prev_dump) != _normalize_for_compare(new_dump)


@router.put("")
def save_wizard_v2_state(case_id: UUID, payload: WizardV2State, db: Session = Depends(get_db)):
    case = db.query(CaseFile).filter(CaseFile.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    # Write-canonical: il blob conserva solo il vocabolario chiuso 1.2.0.
    payload.contract_type = normalize_contract_type(payload.contract_type)
    if payload.works_pre_tol:
        payload.works_calculation_method = "tabella_b"

    existing = (
        db.query(WizardAnswer)
        .filter(
            WizardAnswer.case_id == case_id,
            WizardAnswer.step == 0,
            WizardAnswer.field_key == "wizard_v2_state",
        )
        .first()
    )
    prev_state: dict = {}
    if existing and existing.field_value:
        try:
            parsed_prev = json.loads(existing.field_value)
            if isinstance(parsed_prev, dict):
                prev_state = parsed_prev
        except (json.JSONDecodeError, TypeError):
            prev_state = {}

    data_changed = _has_wizard_data_changed(prev_state, payload)
    # Se una pratica chiusa viene sfogliata negli step 1..4 senza modificare alcun dato,
    # resta completed allo step 5.
    if case.status == "completed" and payload.current_step < 5 and not data_changed:
        return {
            "status": "ok",
            "case_id": str(case_id),
            "case_status": case.status,
            "changed": False,
        }

    prev_method = prev_state.get("works_calculation_method") or "tabella_b"
    if (
        payload.contract_type == "works"
        and prev_method != payload.works_calculation_method
    ):
        has_approved = (
            db.query(WorksSal.id)
            .filter(
                WorksSal.case_id == case_id,
                WorksSal.status == WorksSalStatus.approved.value,
            )
            .first()
            is not None
        )
        if has_approved:
            raise HTTPException(
                status_code=409,
                detail=(
                    "Art. 5, c. 5 Allegato II.2-bis: la metodologia di calcolo "
                    "(Tabella B / Tabella C) non può essere modificata dopo "
                    "l'approvazione delle SAL."
                ),
            )

    if (
        payload.contract_type == "works"
        and not payload.works_pre_tol
        and payload.works_calculation_method == "tabella_c"
        and payload.current_step >= 3
    ):
        # I campi documentali (motivazione, estremi determina, clausola, conferma gara)
        # non incidono sul calcolo e restano non bloccanti per consentire anche simulazioni;
        # sono comunque salvati e riportati nei Report Web/PDF per la conformità Art. 5, c. 5.
        if any(sel.weight <= 0 for sel in payload.tol_selections):
            raise HTTPException(
                status_code=400,
                detail=(
                    "Art. 4, c. 3, lett. b) e Tabella C p. 2: tutte le TOL di progetto "
                    "devono avere peso > 0% (l'espunzione <= 4% non si applica in Tabella C)."
                ),
            )

    if payload.contract_type == "works" and payload.tol_selections and payload.sal1_tol_breakdown:
        valid_codes = {s.code for s in payload.tol_selections}
        if payload.sal1_tol_breakdown.mode != "cme_items":
            payload.sal1_tol_breakdown.items = [
                it for it in payload.sal1_tol_breakdown.items if it.tol_code in valid_codes
            ]

    if existing:
        existing.field_value = json.dumps(payload.model_dump())
    else:
        db.add(
            WizardAnswer(
                case_id=case_id,
                step=0,
                field_key="wizard_v2_state",
                field_value=json.dumps(payload.model_dump()),
            )
        )


    if payload.contract_type:
        contract = db.query(ContractContext).filter(ContractContext.case_id == case_id).first()
        if not contract:
            contract = ContractContext(case_id=case_id)
            db.add(contract)
        contract.contract_type = payload.contract_type
        if payload.amount > 0:
            contract.amount_subject_to_revision = payload.amount
            if payload.contract_type == "works":
                contract.contract_amount_total = payload.amount
        # Specchio pieno del blob (None compreso): il blob è la fonte,
        # la proiezione lo segue. I flag restano puro dato operativo:
        # nessun effetto su validazione, branching o calcolo.
        contract.is_duration_contract = payload.is_duration_contract
        contract.instant_execution = payload.instant_execution
        contract.stipulation_date = _parse_iso_date(payload.stipulation_date)
        contract.execution_start_date = _parse_iso_date(payload.execution_start_date)
        contract.contract_end_date = _parse_iso_date(payload.contract_end_date)
        contract.duration_months = payload.duration_months
        if payload.contract_type == "works":
            contract.base_works_amount = payload.base_works_amount
            contract.safety_costs_psc = payload.safety_costs_psc
            contract.tender_discount_percent = payload.tender_discount_percent
            contract.psc_allocation_method = payload.psc_allocation_method
            contract.project_weight_basis = payload.project_weight_basis
            contract.determina_reference = (
                payload.determina_reference.strip()
                if isinstance(payload.determina_reference, str)
                and payload.determina_reference.strip()
                else None
            )
            contract.clause_reference = (
                payload.clause_reference.strip()
                if isinstance(payload.clause_reference, str)
                and payload.clause_reference.strip()
                else None
            )
            contract.allegato_i3_max_term_month = (
                _parse_iso_date(payload.allegato_i3_max_term_month)
                if payload.allegato_i3_enabled
                else None
            )
            contract.monitoring_cadence = payload.monitoring_cadence

    if payload.contract_type == "works":
        # Mantieni le TolAssignment sincronizzate con lo stato wizard.
        db.query(TolAssignment).filter(TolAssignment.case_id == case_id).delete()
        if not payload.works_pre_tol:
            disc = float(payload.tender_discount_percent or 0.0)
            for sel in payload.tol_selections:
                amt_alloc: float | None = None
                if sel.works_base_amount is not None:
                    w_contract = float(sel.works_base_amount) * (1.0 - disc / 100.0)
                    amt_alloc = round(w_contract + float(sel.safety_amount_psc or 0.0), 2)
                db.add(
                    TolAssignment(
                        case_id=case_id,
                        tol_code=sel.code,
                        weight_percent=sel.weight,
                        amount_allocated=amt_alloc,
                        works_base_amount=sel.works_base_amount,
                        safety_amount_psc=sel.safety_amount_psc,
                        safety_incidence_percent=sel.safety_incidence_percent,
                    )
                )
        prev_base = _parse_iso_date(prev_state.get("base_period"))
        new_base = _parse_iso_date(payload.base_period)
        prev_eff_i3 = (
            _parse_iso_date(prev_state.get("allegato_i3_max_term_month"))
            if prev_state.get("allegato_i3_enabled")
            else None
        )
        new_eff_i3 = (
            _parse_iso_date(payload.allegato_i3_max_term_month)
            if payload.allegato_i3_enabled
            else None
        )
        prev_tols = prev_state.get("tol_selections") or []
        new_tols = [s.model_dump() for s in payload.tol_selections]
        prev_cfg = prev_state.get("indices_config")
        new_cfg = payload.indices_config.model_dump() if payload.indices_config else None
        if (
            prev_base != new_base
            or prev_eff_i3 != new_eff_i3
            or prev_tols != new_tols
            or prev_cfg != new_cfg
            or bool(prev_state.get("works_pre_tol")) != bool(payload.works_pre_tol)
            or prev_method != payload.works_calculation_method
            or prev_state.get("procedure_start_date") != payload.procedure_start_date
            or prev_state.get("pre_tol_threshold_override") != payload.pre_tol_threshold_override
            or (
                prev_state.get("pre_tol_recognition_override")
                != payload.pre_tol_recognition_override
            )
            or prev_state.get("tender_discount_percent") != payload.tender_discount_percent
        ):
            from app.services.works_sal_service import invalidate_unapproved_sals_on_config_change

            invalidate_unapproved_sals_on_config_change(
                db,
                case_id,
                new_base_period=(new_eff_i3 or new_base),
                only_origin=(
                    prev_base == new_base
                    and prev_eff_i3 == new_eff_i3
                    and bool(prev_state.get("works_pre_tol")) == bool(payload.works_pre_tol)
                    and prev_method == payload.works_calculation_method
                ),
            )

    if payload.contract_type in ("services", "supplies", "mixed") and (
        payload.cpv_selections or payload.cpv_code
    ):
        db.query(CpvAssignment).filter(CpvAssignment.case_id == case_id).delete()
        selections = list(payload.cpv_selections)
        if not selections and payload.cpv_code:
            selections = [
                WizardCpvSelection(
                    cpv_code=payload.cpv_code,
                    description=payload.cpv_description,
                )
            ]
        for i, sel in enumerate(selections):
            cat = db.query(CpvCatalog).filter(CpvCatalog.cpv_code == sel.cpv_code).first()
            db.add(
                CpvAssignment(
                    case_id=case_id,
                    cpv_code=sel.cpv_code,
                    is_primary=i == 0,
                    weight_percent=sel.weight,
                    description=cat.description if cat else sel.description,
                )
            )

    case.current_step = payload.current_step
    # Marca completata quando il report V2 (passo 5) ha un risultato calcolato,
    # oppure per i contratti lavori giunti allo step 5 (SAL inseribili dal Report).
    if payload.current_step >= 5 and (
        payload.result is not None or payload.contract_type == "works"
    ):
        case.status = "completed"
    elif case.status == "completed" and payload.current_step < 5 and data_changed:
        # Un campo dati è stato modificato su una pratica chiusa: torna in bozza
        # finché l'utente non ricalcola/completa nuovamente il passaggio 5.
        case.status = "draft"

    db.commit()
    return {
        "status": "ok",
        "case_id": str(case_id),
        "case_status": case.status,
        "changed": data_changed,
    }
