"""Add pinned group reference notes.

Revision ID: 20261212_0008
Revises: 20261212_0007
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "20261212_0008"
down_revision: Union[str, None] = "20261212_0007"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "group_notes",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("group_id", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("body", sa.String(length=2000), nullable=False),
        sa.Column("pinned", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["group_id"], ["groups.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_group_notes_group_pinned",
        "group_notes",
        ["group_id", "pinned"],
    )


def downgrade() -> None:
    op.drop_index("ix_group_notes_group_pinned", table_name="group_notes")
    op.drop_table("group_notes")
