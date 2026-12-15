"""Add works_variant table and variant columns on works_sal (Art. 7 Allegato II.2-bis)

Revision ID: i4d5e6f7a8b9
Revises: h3c4d5e6f7a8
Create Date: 2026-12-14 19:00:00.000000
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "i4d5e6f7a8b9"
down_revision = "h3c4d5e6f7a8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "works_variant",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "case_id",
            UUID(as_uuid=True),
            sa.ForeignKey("case_file.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("sequence_no", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(length=120), nullable=True),
        sa.Column("variant_type", sa.String(length=20), nullable=False),
        sa.Column("approval_date", sa.Date(), nullable=False),
        sa.Column("approval_reference", sa.String(length=255), nullable=True),
        sa.Column("new_contract_amount", sa.Float(), nullable=True),
        sa.Column("tol_selections_json", JSONB(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint("case_id", "sequence_no", name="uq_works_variant_case_seq"),
    )
    op.create_index("ix_works_variant_case_id", "works_variant", ["case_id"])

    op.add_column(
        "works_sal",
        sa.Column(
            "variant_id",
            UUID(as_uuid=True),
            sa.ForeignKey("works_variant.id", name="fk_works_sal_variant", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "works_sal",
        sa.Column("variant_override", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("works_sal", "variant_override")
    op.drop_column("works_sal", "variant_id")
    op.drop_index("ix_works_variant_case_id", table_name="works_variant")
    op.drop_table("works_variant")
