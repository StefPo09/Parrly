"""Support idempotent and conflict-aware offline logistics mutations.

Revision ID: 20261212_0010
Revises: 20261212_0009
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "20261212_0010"
down_revision: Union[str, None] = "20261212_0009"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    for table in ("checklist_items", "group_notes"):
        op.add_column(
            table,
            sa.Column("client_id", sa.String(length=36), nullable=True),
        )
        op.add_column(
            table,
            sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        )
        op.create_index(
            f"uq_{table}_group_client_id",
            table,
            ["group_id", "client_id"],
            unique=True,
        )


def downgrade() -> None:
    for table in ("group_notes", "checklist_items"):
        op.drop_index(f"uq_{table}_group_client_id", table_name=table)
        op.drop_column(table, "version")
        op.drop_column(table, "client_id")
