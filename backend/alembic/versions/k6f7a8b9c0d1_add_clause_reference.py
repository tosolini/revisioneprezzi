"""Add clause_reference column to contract_context for Tabella C compliance

Revision ID: k6f7a8b9c0d1
Revises: j5e6f7a8b9c0
Create Date: 2026-12-23 14:10:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "k6f7a8b9c0d1"
down_revision = "j5e6f7a8b9c0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "contract_context",
        sa.Column("clause_reference", sa.String(length=255), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("contract_context", "clause_reference")
