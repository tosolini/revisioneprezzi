"""Add Tabella C CME items, PSC allocation, tender discount, and SAL accounting columns

Revision ID: j5e6f7a8b9c0
Revises: i4d5e6f7a8b9
Create Date: 2026-12-17 15:50:00.000000
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "j5e6f7a8b9c0"
down_revision = "i4d5e6f7a8b9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("contract_context", sa.Column("base_works_amount", sa.Float(), nullable=True))
    op.add_column("contract_context", sa.Column("safety_costs_psc", sa.Float(), nullable=True))
    op.add_column(
        "contract_context", sa.Column("tender_discount_percent", sa.Float(), nullable=True)
    )
    op.add_column(
        "contract_context", sa.Column("psc_allocation_method", sa.String(length=32), nullable=True)
    )
    op.add_column(
        "contract_context", sa.Column("project_weight_basis", sa.String(length=32), nullable=True)
    )
    op.add_column(
        "contract_context", sa.Column("determina_reference", sa.String(length=255), nullable=True)
    )
    op.add_column(
        "contract_context", sa.Column("allegato_i3_max_term_month", sa.Date(), nullable=True)
    )
    op.add_column(
        "contract_context", sa.Column("monitoring_cadence", sa.String(length=24), nullable=True)
    )

    op.add_column("tol_assignment", sa.Column("works_base_amount", sa.Float(), nullable=True))
    op.add_column("tol_assignment", sa.Column("safety_amount_psc", sa.Float(), nullable=True))
    op.add_column(
        "tol_assignment", sa.Column("safety_incidence_percent", sa.Float(), nullable=True)
    )

    op.add_column("works_sal", sa.Column("works_net_base_amount", sa.Float(), nullable=True))
    op.add_column("works_sal", sa.Column("safety_costs_sal", sa.Float(), nullable=True))
    op.add_column(
        "works_sal",
        sa.Column(
            "accounting_mode",
            sa.String(length=20),
            nullable=False,
            server_default="incremental",
        ),
    )
    op.add_column("works_sal", sa.Column("dl_activation_date", sa.Date(), nullable=True))

    op.add_column("works_variant", sa.Column("new_base_works_amount", sa.Float(), nullable=True))
    op.add_column("works_variant", sa.Column("new_safety_costs_psc", sa.Float(), nullable=True))
    op.add_column(
        "works_variant", sa.Column("new_tender_discount_percent", sa.Float(), nullable=True)
    )
    op.add_column(
        "works_variant", sa.Column("psc_allocation_method", sa.String(length=32), nullable=True)
    )

    op.create_table(
        "works_cme_item",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "case_id",
            UUID(as_uuid=True),
            sa.ForeignKey("case_file.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "variant_id",
            UUID(as_uuid=True),
            sa.ForeignKey("works_variant.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("line_no", sa.Integer(), nullable=False),
        sa.Column("item_code", sa.String(length=80), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("unit", sa.String(length=30), nullable=True),
        sa.Column("quantity_planned", sa.Float(), nullable=False, server_default="0"),
        sa.Column("unit_price_base", sa.Float(), nullable=False, server_default="0"),
        sa.Column("amount_base", sa.Float(), nullable=False, server_default="0"),
        sa.Column("safety_amount_psc", sa.Float(), nullable=True),
        sa.Column(
            "tol_code",
            sa.String(length=10),
            sa.ForeignKey("tol_master.code"),
            nullable=False,
        ),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_works_cme_item_case_id", "works_cme_item", ["case_id"])
    op.create_index("ix_works_cme_item_variant_id", "works_cme_item", ["variant_id"])


def downgrade() -> None:
    op.drop_index("ix_works_cme_item_variant_id", table_name="works_cme_item")
    op.drop_index("ix_works_cme_item_case_id", table_name="works_cme_item")
    op.drop_table("works_cme_item")

    op.drop_column("works_variant", "psc_allocation_method")
    op.drop_column("works_variant", "new_tender_discount_percent")
    op.drop_column("works_variant", "new_safety_costs_psc")
    op.drop_column("works_variant", "new_base_works_amount")

    op.drop_column("works_sal", "dl_activation_date")
    op.drop_column("works_sal", "accounting_mode")
    op.drop_column("works_sal", "safety_costs_sal")
    op.drop_column("works_sal", "works_net_base_amount")

    op.drop_column("tol_assignment", "safety_incidence_percent")
    op.drop_column("tol_assignment", "safety_amount_psc")
    op.drop_column("tol_assignment", "works_base_amount")

    op.drop_column("contract_context", "monitoring_cadence")
    op.drop_column("contract_context", "allegato_i3_max_term_month")
    op.drop_column("contract_context", "determina_reference")
    op.drop_column("contract_context", "project_weight_basis")
    op.drop_column("contract_context", "psc_allocation_method")
    op.drop_column("contract_context", "tender_discount_percent")
    op.drop_column("contract_context", "safety_costs_psc")
    op.drop_column("contract_context", "base_works_amount")
