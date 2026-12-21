"""Modello SQLAlchemy per le voci del Computo Metrico Estimativo (CME) nei lavori TOL."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class WorksCmeItem(Base):
    """Voce del Computo Metrico Estimativo attribuita univocamente a una TOL (Tabella C lett. a)."""

    __tablename__ = "works_cme_item"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    case_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("case_file.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    variant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("works_variant.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    line_no: Mapped[int] = mapped_column(Integer, nullable=False)
    item_code: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    unit: Mapped[str | None] = mapped_column(String(30), nullable=True)
    quantity_planned: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    unit_price_base: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    amount_base: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    safety_amount_psc: Mapped[float | None] = mapped_column(Float, nullable=True)
    tol_code: Mapped[str] = mapped_column(
        String(10), ForeignKey("tol_master.code"), nullable=False
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    case_file = relationship("CaseFile", back_populates="works_cme_items")
    tol_master = relationship("TolMaster")
