"""Fix TOL.16, TOL.17, TOL.18 is_specialized flag per Tabella A.2

Revision ID: g2b3c4d5e6f7
Revises: f1a2b3c4d5e6
Create Date: 2026-12-14 17:45:00.000000
"""

from alembic import op

revision = "g2b3c4d5e6f7"
down_revision = "f1a2b3c4d5e6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "UPDATE tol_master SET is_specialized = false WHERE code IN ('TOL.16', 'TOL.17', 'TOL.18')"
    )


def downgrade() -> None:
    op.execute(
        "UPDATE tol_master SET is_specialized = true WHERE code IN ('TOL.16', 'TOL.17', 'TOL.18')"
    )
