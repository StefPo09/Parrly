"""Add scoped access credentials for groups and link-joined members.

Revision ID: 20261212_0009
Revises: 20261212_0008
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "20261212_0009"
down_revision: Union[str, None] = "20261212_0008"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("groups", sa.Column("access_token_hash", sa.String(length=64), nullable=True))
    op.add_column("members", sa.Column("access_token_hash", sa.String(length=64), nullable=True))


def downgrade() -> None:
    op.drop_column("members", "access_token_hash")
    op.drop_column("groups", "access_token_hash")
