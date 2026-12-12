"""Use SQL boolean literals in the exchange-rate override constraint.

Revision ID: 20261212_0011
Revises: 20261212_0010
"""

from typing import Sequence, Union

from alembic import op

revision: str = "20261212_0011"
down_revision: Union[str, None] = "20261212_0010"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("transactions") as batch_op:
        batch_op.drop_constraint("ck_transactions_exchange_rate_override", type_="check")
        batch_op.create_check_constraint(
            "ck_transactions_exchange_rate_override",
            "exchange_rate_override IN (false, true)",
        )


def downgrade() -> None:
    with op.batch_alter_table("transactions") as batch_op:
        batch_op.drop_constraint("ck_transactions_exchange_rate_override", type_="check")
        batch_op.create_check_constraint(
            "ck_transactions_exchange_rate_override",
            "exchange_rate_override IN (false, true)",
        )
