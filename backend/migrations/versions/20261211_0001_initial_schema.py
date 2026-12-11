"""Create initial groups, members, transactions, payers and shares schema.

Revision ID: 20261211_0001
Revises:
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "20261211_0001"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "groups",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("base_currency", sa.String(length=3), nullable=False),
        sa.Column("share_token", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(base_currency) = 3 AND base_currency = upper(base_currency)",
            name="ck_groups_base_currency",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("share_token"),
    )
    op.create_table(
        "members",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("group_id", sa.String(length=36), nullable=False),
        sa.Column("display_name", sa.String(length=80), nullable=False),
        sa.Column("claimed_user_id", sa.String(length=255), nullable=True),
        sa.Column("joined_via", sa.String(length=10), nullable=False),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "joined_via IN ('manual', 'invite', 'link')", name="ck_members_joined_via"
        ),
        sa.CheckConstraint(
            "(claimed_user_id IS NULL AND claimed_at IS NULL) OR "
            "(claimed_user_id IS NOT NULL AND claimed_at IS NOT NULL)",
            name="ck_members_claim_state",
        ),
        sa.ForeignKeyConstraint(["group_id"], ["groups.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("group_id", "id", name="uq_members_group_id_id"),
        sa.UniqueConstraint(
            "group_id", "claimed_user_id", name="uq_members_group_claimed_user"
        ),
    )
    op.create_index("ix_members_group_id", "members", ["group_id"], unique=False)
    op.create_table(
        "transactions",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("group_id", sa.String(length=36), nullable=False),
        sa.Column("transaction_type", sa.String(length=10), nullable=False),
        sa.Column("description", sa.String(length=160), nullable=False),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("exchange_rate_snapshot", sa.Numeric(precision=20, scale=10), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "transaction_type IN ('expense', 'transfer', 'income')",
            name="ck_transactions_type",
        ),
        sa.CheckConstraint("amount_minor > 0", name="ck_transactions_amount_positive"),
        sa.CheckConstraint(
            "length(currency) = 3 AND currency = upper(currency)",
            name="ck_transactions_currency",
        ),
        sa.CheckConstraint(
            "exchange_rate_snapshot > 0", name="ck_transactions_exchange_rate_positive"
        ),
        sa.ForeignKeyConstraint(["group_id"], ["groups.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("id", "group_id", name="uq_transactions_id_group_id"),
    )
    op.create_index(
        "ix_transactions_group_date", "transactions", ["group_id", "occurred_at"], unique=False
    )
    op.create_table(
        "transaction_payers",
        sa.Column("transaction_id", sa.String(length=36), nullable=False),
        sa.Column("group_id", sa.String(length=36), nullable=False),
        sa.Column("member_id", sa.String(length=36), nullable=False),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "amount_minor > 0", name="ck_transaction_payers_amount_positive"
        ),
        sa.ForeignKeyConstraint(
            ["group_id", "member_id"], ["members.group_id", "members.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["transaction_id", "group_id"],
            ["transactions.id", "transactions.group_id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("transaction_id", "member_id"),
    )
    op.create_index(
        "ix_transaction_payers_member_id", "transaction_payers", ["member_id"], unique=False
    )
    op.create_table(
        "transaction_shares",
        sa.Column("transaction_id", sa.String(length=36), nullable=False),
        sa.Column("group_id", sa.String(length=36), nullable=False),
        sa.Column("member_id", sa.String(length=36), nullable=False),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "amount_minor > 0", name="ck_transaction_shares_amount_positive"
        ),
        sa.ForeignKeyConstraint(
            ["group_id", "member_id"], ["members.group_id", "members.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["transaction_id", "group_id"],
            ["transactions.id", "transactions.group_id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("transaction_id", "member_id"),
    )
    op.create_index(
        "ix_transaction_shares_member_id", "transaction_shares", ["member_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_transaction_shares_member_id", table_name="transaction_shares")
    op.drop_table("transaction_shares")
    op.drop_index("ix_transaction_payers_member_id", table_name="transaction_payers")
    op.drop_table("transaction_payers")
    op.drop_index("ix_transactions_group_date", table_name="transactions")
    op.drop_table("transactions")
    op.drop_index("ix_members_group_id", table_name="members")
    op.drop_table("members")
    op.drop_table("groups")
