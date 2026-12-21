"""Pydantic schemas per Computo Metrico Estimativo (CME) e allocazione PSC (Tabella C)."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class WorksCmeItemIn(BaseModel):
    line_no: int | None = Field(default=None, ge=1)
    item_code: str = Field(..., min_length=1, max_length=80)
    description: str = Field(..., min_length=1, max_length=5000)
    unit: str | None = Field(default=None, max_length=30)
    quantity_planned: float = Field(..., ge=0.0, allow_inf_nan=False)
    unit_price_base: float = Field(..., ge=0.0, allow_inf_nan=False)
    amount_base: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    safety_amount_psc: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    tol_code: str = Field(..., min_length=1, max_length=10)
    notes: str | None = Field(default=None, max_length=2000)


class WorksCmeItemOut(BaseModel):
    id: UUID
    case_id: UUID
    variant_id: UUID | None = None
    line_no: int
    item_code: str
    description: str
    unit: str | None = None
    quantity_planned: float
    unit_price_base: float
    amount_base: float
    safety_amount_psc: float | None = None
    tol_code: str
    notes: str | None = None
    created_at: datetime
    updated_at: datetime


class WorksCmeTolAllocationInput(BaseModel):
    tol_code: str = Field(..., min_length=1, max_length=10)
    works_base_amount: float = Field(..., ge=0.0, allow_inf_nan=False)
    safety_amount_psc: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)


class WorksCmeTolAllocationItem(BaseModel):
    tol_code: str
    short_description: str | None = None
    is_specialized: bool = False
    items_count: int = 0
    works_base_amount: float
    works_contract_amount: float
    safety_amount_psc: float
    safety_incidence_percent: float
    total_amount: float
    weight_percent: float


class WorksCmeBulkReplace(BaseModel):
    variant_id: UUID | None = None
    items: list[WorksCmeItemIn] = Field(..., max_length=5000)
    safety_costs_psc: float | None = Field(default=None, ge=0.0, allow_inf_nan=False)
    tender_discount_percent: float | None = Field(
        default=None, ge=0.0, lt=100.0, allow_inf_nan=False
    )
    psc_allocation_method: Literal["proportional", "specific_incidence"] = "proportional"
    project_weight_basis: Literal["base_tender", "award_post_discount"] = "base_tender"
    sync_tol_assignments: bool = True


class WorksCmeAllocateWeightsRequest(BaseModel):
    tol_rows: list[WorksCmeTolAllocationInput] = Field(..., min_length=1, max_length=20)
    safety_costs_psc: float = Field(default=0.0, ge=0.0, allow_inf_nan=False)
    tender_discount_percent: float = Field(default=0.0, ge=0.0, lt=100.0, allow_inf_nan=False)
    psc_allocation_method: Literal["proportional", "specific_incidence"] = "proportional"
    project_weight_basis: Literal["base_tender", "award_post_discount"] = "base_tender"


class WorksCmeSummaryResponse(BaseModel):
    case_id: UUID
    variant_id: UUID | None = None
    items_count: int
    items: list[WorksCmeItemOut]
    tol_allocations: list[WorksCmeTolAllocationItem]
    base_works_amount_total: float
    safety_costs_psc_total: float
    tender_discount_percent: float
    contract_works_amount: float
    contract_total_amount: float
    psc_allocation_method: str
    project_weight_basis: str
    warnings: list[str] = Field(default_factory=list)
