"""Add persistent group checklist items.

Revision ID: 20261212_0007
Revises: 20261212_0006
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "20261212_0007"
down_revision: Union[str, None] = "20261212_0006"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "checklist_items",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("group_id", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("category", sa.String(length=24), nullable=False),
        sa.Column("assignee_id", sa.String(length=36), nullable=True),
        sa.Column("completed", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "category IN ('documents', 'gear', 'before_leaving', 'other')",
            name="ck_checklist_items_category",
        ),
        sa.ForeignKeyConstraint(["assignee_id"], ["members.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["group_id"], ["groups.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_checklist_items_group_order",
        "checklist_items",
        ["group_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_checklist_items_group_order", table_name="checklist_items")
    op.drop_table("checklist_items")
