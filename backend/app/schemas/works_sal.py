"""Pydantic schemas per gli Stati di Avanzamento Lavori (SAL) revisionali."""

from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field


class WorksSalTolItem(BaseModel):
    tol_code: str = Field(..., min_length=1, max_length=20)
    weight_percent: float | None = Field(
        default=None, ge=0.0, le=100.0, allow_inf_nan=False
    )
    amount: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    amount_base_net: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    cumulative_amount: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)


class WorksSalCmeEntry(BaseModel):
    cme_item_id: UUID
    item_code: str | None = None
    tol_code: str | None = None
    quantity_period: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    quantity_cumulative: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    amount_base_period: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)


class WorksSalTolBreakdown(BaseModel):
    mode: Literal["cme_items", "amounts", "weights"] = "amounts"
    accounting_mode: Literal["incremental", "cumulative"] = "incremental"
    safety_costs_sal: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    cumulative_safety_costs: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    cumulative_sal_cpx: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    cme_entries: list[WorksSalCmeEntry] = Field(default_factory=list, max_length=2000)
    items: list[WorksSalTolItem] = Field(default_factory=list, max_length=100)


class WorksVariantTolSelection(BaseModel):
    code: str = Field(..., min_length=1, max_length=20)
    weight: float = Field(..., ge=0.0, le=100.0, allow_inf_nan=False)
    works_base_amount: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    safety_amount_psc: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    safety_incidence_percent: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)


class WorksVariantCreate(BaseModel):
    label: str | None = Field(default=None, max_length=120)
    variant_type: Literal["quantitative", "qualitative"]
    approval_date: date = Field(..., description="Data approvazione variante (YYYY-MM-DD)")
    approval_reference: str | None = Field(default=None, max_length=255)
    new_contract_amount: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    new_base_works_amount: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    new_safety_costs_psc: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    new_tender_discount_percent: float | None = Field(
        default=None, ge=0, lt=100, allow_inf_nan=False
    )
    psc_allocation_method: Literal["proportional", "specific_incidence"] | None = None
    tol_selections: list[WorksVariantTolSelection] = Field(..., min_length=1, max_length=100)
    notes: str | None = Field(default=None, max_length=5000)


class WorksVariantUpdate(BaseModel):
    label: str | None = Field(default=None, max_length=120)
    variant_type: Literal["quantitative", "qualitative"] | None = None
    approval_date: date | None = None
    approval_reference: str | None = Field(default=None, max_length=255)
    new_contract_amount: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    clear_new_contract_amount: bool = False
    new_base_works_amount: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    new_safety_costs_psc: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    new_tender_discount_percent: float | None = Field(
        default=None, ge=0, lt=100, allow_inf_nan=False
    )
    psc_allocation_method: Literal["proportional", "specific_incidence"] | None = None
    tol_selections: list[WorksVariantTolSelection] | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=5000)


class WorksVariantResponse(BaseModel):
    id: UUID
    case_id: UUID
    sequence_no: int
    label: str
    variant_type: str
    approval_date: date
    approval_reference: str | None = None
    new_contract_amount: float | None = None
    new_base_works_amount: float | None = None
    new_safety_costs_psc: float | None = None
    new_tender_discount_percent: float | None = None
    psc_allocation_method: str | None = None
    tol_selections: list[dict[str, Any]] = Field(default_factory=list)
    tols_enriched: list[dict[str, Any]] = Field(default_factory=list)
    added_tol_codes: list[str] = Field(default_factory=list)
    notes: str | None = None
    is_locked: bool = False
    created_at: datetime
    updated_at: datetime


class WorksSalCreate(BaseModel):
    label: str | None = Field(default=None, max_length=100)
    base_period: date | None = Field(
        default=None,
        description="Mese di aggiudicazione (Base 100); se omesso usa quello della pratica",
    )
    period_start: date = Field(..., description="Mese inizio maturazione SAL (YYYY-MM-01)")
    period_end: date = Field(..., description="Mese fine maturazione SAL (YYYY-MM-01)")
    amount: float | None = Field(
        default=None,
        gt=0,
        allow_inf_nan=False,
        description="Importo maturato nel periodo SAL_cp,x (€)",
    )
    cumulative_amount: float | None = Field(
        default=None,
        gt=0,
        allow_inf_nan=False,
        description="Importo progressivo cumulato a tutto il SAL (se accounting_mode='cumulative')",
    )
    safety_costs_sal: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    accounting_mode: Literal["incremental", "cumulative"] = "incremental"
    dl_activation_date: date | None = Field(
        default=None,
        description="Data accertamento attivazione clausola da parte del DL (Art. 5 c. 2)",
    )
    tol_breakdown: WorksSalTolBreakdown | None = Field(
        default=None,
        description="Ripartizione TOL rendicontate nel SAL (Tabella C, p. 1 lett. d-e)",
    )
    variant_id: UUID | None = Field(
        default=None,
        description=(
            "ID variante Art. 7 applicabile (opzionale; automatico se variant_override=False)"
        ),
    )
    variant_override: bool = Field(
        default=False,
        description=(
            "True per forzare la configurazione scelta (Originaria se variant_id=None)"
        ),
    )
    is_final: bool = Field(default=False)
    notes: str | None = Field(default=None, max_length=5000)
    auto_calculate: bool = Field(default=True)


class WorksSalUpdate(BaseModel):
    label: str | None = Field(default=None, max_length=100)
    period_start: date | None = None
    period_end: date | None = None
    amount: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    cumulative_amount: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    safety_costs_sal: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    accounting_mode: Literal["incremental", "cumulative"] | None = None
    dl_activation_date: date | None = None
    tol_breakdown: WorksSalTolBreakdown | None = None
    variant_id: UUID | None = None
    variant_override: bool | None = None
    is_final: bool | None = None
    notes: str | None = Field(default=None, max_length=5000)
    auto_calculate: bool = Field(default=True)


class WorksSalApproveIn(BaseModel):
    approved_by: str = Field(..., min_length=1, max_length=255)


class WorksSalReopenIn(BaseModel):
    motivation: str = Field(..., min_length=1, max_length=2000)


class WorksSalVoidIn(BaseModel):
    reason: str = Field(..., min_length=1, max_length=2000)


class WorksSalResponse(BaseModel):
    id: UUID
    case_id: UUID
    sequence_no: int
    label: str
    base_period: date
    period_start: date
    period_end: date
    months_count: int
    amount: float
    works_net_base_amount: float | None = None
    safety_costs_sal: float | None = None
    accounting_mode: str = "incremental"
    dl_activation_date: date | None = None
    sal_type: str
    calculation_method: str = "tabella_b"
    tol_breakdown: dict[str, Any] | None = None
    variant_id: UUID | None = None
    variant_override: bool = False
    variant_sequence_no: int | None = None
    variant_label: str | None = None
    variant_type: str | None = None
    variant_approval_date: date | None = None
    is_final: bool
    notes: str | None = None
    status: str
    waiting_reason: str | None = None
    result_id: UUID | None = None
    snapshot_hash: str | None = None
    base_value: float | None = None
    comparison_value: float | None = None
    revision_coefficient: float | None = None
    variation_percent: float | None = None
    project_comparison_value: float | None = None
    project_revision_coefficient: float | None = None
    project_variation_percent: float | None = None
    project_threshold_exceeded: bool | None = None
    activation_status: str | None = None
    threshold_percent: float | None = None
    threshold_exceeded: bool | None = None
    excess_percent: float | None = None
    recognition_percent: float | None = None
    revision_amount: float | None = None
    revision_type: str | None = None
    calculated_at: datetime | None = None
    approved_at: datetime | None = None
    approved_by: str | None = None
    void_reason: str | None = None
    created_at: datetime
    updated_at: datetime
    result: dict[str, Any] | None = None


class WorksSalSummary(BaseModel):
    case_id: UUID
    contract_amount: float | None = None
    effective_contract_amount: float | None = None
    base_works_amount: float | None = None
    safety_costs_psc: float | None = None
    tender_discount_percent: float | None = None
    psc_allocation_method: str | None = None
    project_weight_basis: str | None = None
    determina_reference: str | None = None
    clause_reference: str | None = None
    allegato_i3_max_term_month: date | None = None
    monitoring_cadence: str | None = None
    has_cme_items: bool = False
    cme_items_count: int = 0
    award_base_period: date | None = None
    effective_award_base_period: date | None = None
    works_pre_tol: bool = False
    works_calculation_method: str = "tabella_b"
    tabella_c_motivation: str | None = None
    project_tols: list[dict[str, Any]] = Field(default_factory=list)
    variants_count: int = 0
    variants: list[WorksVariantResponse] = Field(default_factory=list)
    total_sal_amount: float = 0.0
    progress_percent: float | None = None
    exceeds_contract_amount: bool = False
    total_revision_amount: float = 0.0
    sals_count: int = 0
    active_count: int = 0
    calculated_count: int = 0
    approved_count: int = 0
    waiting_count: int = 0
    planned_count: int = 0
    void_count: int = 0
    can_refresh_sdmx: bool = False
    sdmx_query_ids: list[str] = Field(default_factory=list)
    missing_sdmx_series: list[str] = Field(default_factory=list)


class WorksSalListResponse(BaseModel):
    summary: WorksSalSummary
    sals: list[WorksSalResponse]
