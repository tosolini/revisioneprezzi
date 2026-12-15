"""Add tol_breakdown_json column to works_sal for Tabella C per-SAL TOL weights/amounts

Revision ID: h3c4d5e6f7a8
Revises: g2b3c4d5e6f7
Create Date: 2026-12-14 18:05:00.000000
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "h3c4d5e6f7a8"
down_revision = "g2b3c4d5e6f7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("works_sal", sa.Column("tol_breakdown_json", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("works_sal", "tol_breakdown_json")
