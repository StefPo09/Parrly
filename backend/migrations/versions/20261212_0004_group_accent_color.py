"""Persist a restrained accent choice for each group.

Revision ID: 20261212_0004
Revises: 20261212_0003
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "20261212_0004"
down_revision: Union[str, None] = "20261212_0003"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("groups") as batch_op:
        batch_op.add_column(
            sa.Column(
                "accent_color",
                sa.String(length=12),
                nullable=False,
                server_default=sa.text("'forest'"),
            )
        )
        batch_op.create_check_constraint(
            "ck_groups_accent_color",
            "accent_color IN ('terracotta', 'forest', 'cobalt', 'slate')",
        )


def downgrade() -> None:
    with op.batch_alter_table("groups") as batch_op:
        batch_op.drop_constraint("ck_groups_accent_color", type_="check")
        batch_op.drop_column("accent_color")
