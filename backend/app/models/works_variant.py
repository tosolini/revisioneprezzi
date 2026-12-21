"""Modello SQLAlchemy per le varianti in corso d'opera dei lavori (Art. 7 Allegato II.2-bis)."""

import uuid
from datetime import date, datetime
from enum import Enum

from sqlalchemy import (
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class WorksVariantType(str, Enum):
    quantitative = "quantitative"
    qualitative = "qualitative"


class WorksVariant(Base):
    """Variante in corso d'opera su indice sintetico TOL (Art. 7 Allegato II.2-bis)."""

    __tablename__ = "works_variant"
    __table_args__ = (
        UniqueConstraint("case_id", "sequence_no", name="uq_works_variant_case_seq"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    case_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("case_file.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    sequence_no: Mapped[int] = mapped_column(Integer, nullable=False)
    label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    variant_type: Mapped[str] = mapped_column(String(20), nullable=False)
    approval_date: Mapped[date] = mapped_column(Date, nullable=False)
    approval_reference: Mapped[str | None] = mapped_column(String(255), nullable=True)
    new_contract_amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    new_base_works_amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    new_safety_costs_psc: Mapped[float | None] = mapped_column(Float, nullable=True)
    new_tender_discount_percent: Mapped[float | None] = mapped_column(Float, nullable=True)
    psc_allocation_method: Mapped[str | None] = mapped_column(String(32), nullable=True)
    tol_selections_json: Mapped[list] = mapped_column(JSONB, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    case_file = relationship("CaseFile", back_populates="works_variants")
