"""Modello SQLAlchemy per gli Stati di Avanzamento Lavori (SAL) revisionali."""

import uuid
from datetime import date, datetime
from enum import Enum

from sqlalchemy import (
    Boolean,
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


class WorksSalStatus(str, Enum):
    planned = "planned"
    waiting_data = "waiting_data"
    calculated = "calculated"
    approved = "approved"
    void = "void"


class WorksSal(Base):
    """Stato di Avanzamento Lavori (SAL) revisionale per contratti di lavori (TOL e Pre-TOL)."""

    __tablename__ = "works_sal"
    __table_args__ = (
        UniqueConstraint("case_id", "sequence_no", name="uq_works_sal_case_seq"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    case_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("case_file.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    sequence_no: Mapped[int] = mapped_column(Integer, nullable=False)
    label: Mapped[str | None] = mapped_column(String(100), nullable=True)
    base_period: Mapped[date] = mapped_column(Date, nullable=False)
    period_start: Mapped[date] = mapped_column(Date, nullable=False)
    period_end: Mapped[date] = mapped_column(Date, nullable=False)
    amount: Mapped[float] = mapped_column(Float, nullable=False)
    works_net_base_amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    safety_costs_sal: Mapped[float | None] = mapped_column(Float, nullable=True)
    accounting_mode: Mapped[str] = mapped_column(
        String(20), nullable=False, default="incremental"
    )
    dl_activation_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    sal_type: Mapped[str] = mapped_column(String(20), nullable=False, default="plurimensile")
    tol_breakdown_json: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    variant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(
            "works_variant.id",
            name="fk_works_sal_variant",
            ondelete="SET NULL",
        ),
        nullable=True,
    )
    variant_override: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_final: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default=WorksSalStatus.planned.value
    )
    waiting_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    result_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(
            "revision_result.id",
            name="fk_works_sal_result",
            use_alter=True,
            ondelete="SET NULL",
        ),
        nullable=True,
    )
    snapshot_json: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    snapshot_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    calculated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    void_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    case_file = relationship("CaseFile", back_populates="works_sals")
