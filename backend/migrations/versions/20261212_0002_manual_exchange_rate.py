"""Mark manually supplied transaction exchange rates.

Revision ID: 20261212_0002
Revises: 20261211_0001
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "20261212_0002"
down_revision: Union[str, None] = "20261211_0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "transactions",
        sa.Column("exchange_rate_override", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    with op.batch_alter_table("transactions") as batch_op:
        batch_op.create_check_constraint(
            "ck_transactions_exchange_rate_override",
            "exchange_rate_override IN (false, true)",
        )


def downgrade() -> None:
    with op.batch_alter_table("transactions") as batch_op:
        batch_op.drop_constraint("ck_transactions_exchange_rate_override", type_="check")
    op.drop_column("transactions", "exchange_rate_override")
