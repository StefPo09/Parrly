"""Persist client-generated transaction IDs for safe offline retries.

Revision ID: 20261212_0003
Revises: 20261212_0002
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "20261212_0003"
down_revision: Union[str, None] = "20261212_0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("transactions") as batch_op:
        batch_op.add_column(sa.Column("client_id", sa.String(length=36), nullable=True))
        batch_op.create_unique_constraint(
            "uq_transactions_group_client_id",
            ["group_id", "client_id"],
        )


def downgrade() -> None:
    with op.batch_alter_table("transactions") as batch_op:
        batch_op.drop_constraint("uq_transactions_group_client_id", type_="unique")
        batch_op.drop_column("client_id")
