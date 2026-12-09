"""Aggiunge slot settimanale (giorno/ora) e last_checked_at a revision_plan.

Revision ID: e7f8a9b0c1d2
Revises: c3d4e5f6a7b8
Create Date: 2026-12-09 12:45:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "e7f8a9b0c1d2"
down_revision: Union[str, None] = "c3d4e5f6a7b8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

__all__ = ["revision", "down_revision", "branch_labels", "depends_on", "upgrade", "downgrade"]


def upgrade() -> None:
    op.add_column("revision_plan", sa.Column("schedule_weekday", sa.Integer(), nullable=True))
    op.add_column("revision_plan", sa.Column("schedule_hour", sa.Integer(), nullable=True))
    op.add_column(
        "revision_plan",
        sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        op.f("ix_revision_plan_status_weekday_hour"),
        "revision_plan",
        ["status", "schedule_weekday", "schedule_hour"],
        unique=False,
    )

    # Backfill deterministico per eventuali piani già attivi:
    # prima i 7 giorni della settimana alle 06:00, poi 07:00, 08:00... fino alle 05:00.
    conn = op.get_bind()
    rows = conn.execute(
        sa.text(
            "SELECT id FROM revision_plan WHERE status = 'active' "
            "AND schedule_weekday IS NULL ORDER BY created_at ASC, id ASC"
        )
    ).fetchall()
    hours = [(6 + i) % 24 for i in range(24)]
    slots = [(d, h) for h in hours for d in range(7)]
    for idx, row in enumerate(rows):
        weekday, hour = slots[idx % len(slots)]
        conn.execute(
            sa.text(
                "UPDATE revision_plan SET schedule_weekday = :w, schedule_hour = :h WHERE id = :id"
            ),
            {"w": weekday, "h": hour, "id": row[0]},
        )


def downgrade() -> None:
    op.drop_column("revision_plan", "last_checked_at")
    op.drop_column("revision_plan", "schedule_hour")
    op.drop_column("revision_plan", "schedule_weekday")
