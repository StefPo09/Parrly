"""Persist a category for each transaction.

Revision ID: 20261212_0006
Revises: 20261212_0005
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "20261212_0006"
down_revision: Union[str, None] = "20261212_0005"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("transactions") as batch_op:
        batch_op.add_column(
            sa.Column(
                "category",
                sa.String(length=20),
                nullable=False,
                server_default=sa.text("'other'"),
            )
        )
        batch_op.create_check_constraint(
            "ck_transactions_category",
            "category IN ('food', 'transport', 'lodging', 'activities', "
            "'groceries', 'shopping', 'bills', 'other', 'settlement')",
        )


def downgrade() -> None:
    with op.batch_alter_table("transactions") as batch_op:
        batch_op.drop_constraint("ck_transactions_category", type_="check")
        batch_op.drop_column("category")
