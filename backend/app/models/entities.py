"""SQLAlchemy persistence models for groups and their transactions."""

from datetime import datetime, timezone
from decimal import Decimal
from secrets import token_urlsafe
from uuid import uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    false,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..database import Base


def new_id() -> str:
    return str(uuid4())


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Group(Base):
    __tablename__ = "groups"
    __table_args__ = (
        CheckConstraint(
            "length(base_currency) = 3 AND base_currency = upper(base_currency)",
            name="ck_groups_base_currency",
        ),
        CheckConstraint(
            "accent_color IN ('terracotta', 'forest', 'cobalt', 'slate')",
            name="ck_groups_accent_color",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    base_currency: Mapped[str] = mapped_column(String(3), nullable=False, default="USD")
    accent_color: Mapped[str] = mapped_column(
        String(12), nullable=False, default="forest", server_default="'forest'"
    )
    archived: Mapped[bool] = mapped_column(
        nullable=False, default=False, server_default=false()
    )
    share_token: Mapped[str] = mapped_column(
        String(64), nullable=False, unique=True, default=lambda: token_urlsafe(32)
    )
    access_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )

    members: Mapped[list["Member"]] = relationship(
        back_populates="group", cascade="all, delete-orphan", passive_deletes=True
    )
    transactions: Mapped[list["Transaction"]] = relationship(
        back_populates="group", cascade="all, delete-orphan", passive_deletes=True
    )


class Member(Base):
    __tablename__ = "members"
    __table_args__ = (
        CheckConstraint(
            "joined_via IN ('manual', 'invite', 'link')",
            name="ck_members_joined_via",
        ),
        CheckConstraint(
            "(claimed_user_id IS NULL AND claimed_at IS NULL) OR "
            "(claimed_user_id IS NOT NULL AND claimed_at IS NOT NULL)",
            name="ck_members_claim_state",
        ),
        UniqueConstraint("group_id", "claimed_user_id", name="uq_members_group_claimed_user"),
        UniqueConstraint("group_id", "id", name="uq_members_group_id_id"),
        Index("ix_members_group_id", "group_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    group_id: Mapped[str] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), nullable=False
    )
    display_name: Mapped[str] = mapped_column(String(80), nullable=False)
    # Null for an unclaimed member; the auth provider owns the user identity.
    claimed_user_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    joined_via: Mapped[str] = mapped_column(String(10), nullable=False, default="manual")
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    access_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )

    group: Mapped[Group] = relationship(back_populates="members")
    payments: Mapped[list["TransactionPayer"]] = relationship(
        back_populates="member",
        passive_deletes="all",
        overlaps="payers,transaction",
    )
    shares: Mapped[list["TransactionShare"]] = relationship(
        back_populates="member",
        passive_deletes="all",
        overlaps="shares,transaction",
    )


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        CheckConstraint(
            "transaction_type IN ('expense', 'transfer', 'income')",
            name="ck_transactions_type",
        ),
        CheckConstraint("amount_minor > 0", name="ck_transactions_amount_positive"),
        CheckConstraint(
            "length(currency) = 3 AND currency = upper(currency)",
            name="ck_transactions_currency",
        ),
        CheckConstraint(
            "exchange_rate_snapshot > 0",
            name="ck_transactions_exchange_rate_positive",
        ),
        CheckConstraint(
            "exchange_rate_override IN (false, true)",
            name="ck_transactions_exchange_rate_override",
        ),
        CheckConstraint(
            "category IN ('food', 'transport', 'lodging', 'activities', "
            "'groceries', 'shopping', 'bills', 'other', 'settlement')",
            name="ck_transactions_category",
        ),
        UniqueConstraint("id", "group_id", name="uq_transactions_id_group_id"),
        UniqueConstraint("group_id", "client_id", name="uq_transactions_group_client_id"),
        Index("ix_transactions_group_date", "group_id", "occurred_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    group_id: Mapped[str] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), nullable=False
    )
    transaction_type: Mapped[str] = mapped_column(String(10), nullable=False)
    description: Mapped[str] = mapped_column(String(160), nullable=False)
    category: Mapped[str] = mapped_column(
        String(20), nullable=False, default="other", server_default="'other'"
    )
    # Monetary values are stored in the currency's minor unit (e.g. cents).
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    # Multiplier converting transaction currency into the group's base currency.
    exchange_rate_snapshot: Mapped[Decimal] = mapped_column(
        Numeric(20, 10), nullable=False, default=Decimal("1")
    )
    exchange_rate_override: Mapped[bool] = mapped_column(
        nullable=False, default=False, server_default=false()
    )
    client_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )

    group: Mapped[Group] = relationship(back_populates="transactions")
    payers: Mapped[list["TransactionPayer"]] = relationship(
        back_populates="transaction",
        cascade="all, delete-orphan",
        passive_deletes=True,
        overlaps="member,payments",
    )
    shares: Mapped[list["TransactionShare"]] = relationship(
        back_populates="transaction",
        cascade="all, delete-orphan",
        passive_deletes=True,
        overlaps="member,shares",
    )


class TransactionPayer(Base):
    __tablename__ = "transaction_payers"
    __table_args__ = (
        CheckConstraint("amount_minor > 0", name="ck_transaction_payers_amount_positive"),
        ForeignKeyConstraint(
            ["transaction_id", "group_id"],
            ["transactions.id", "transactions.group_id"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["group_id", "member_id"],
            ["members.group_id", "members.id"],
            ondelete="RESTRICT",
        ),
        Index("ix_transaction_payers_member_id", "member_id"),
    )

    transaction_id: Mapped[str] = mapped_column(
        String(36), primary_key=True
    )
    group_id: Mapped[str] = mapped_column(
        String(36), nullable=False
    )
    member_id: Mapped[str] = mapped_column(
        String(36), primary_key=True
    )
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False)

    transaction: Mapped[Transaction] = relationship(
        back_populates="payers", overlaps="payments"
    )
    member: Mapped[Member] = relationship(back_populates="payments", overlaps="payers,transaction")


class TransactionShare(Base):
    __tablename__ = "transaction_shares"
    __table_args__ = (
        CheckConstraint("amount_minor > 0", name="ck_transaction_shares_amount_positive"),
        ForeignKeyConstraint(
            ["transaction_id", "group_id"],
            ["transactions.id", "transactions.group_id"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["group_id", "member_id"],
            ["members.group_id", "members.id"],
            ondelete="RESTRICT",
        ),
        Index("ix_transaction_shares_member_id", "member_id"),
    )

    transaction_id: Mapped[str] = mapped_column(
        String(36), primary_key=True
    )
    group_id: Mapped[str] = mapped_column(
        String(36), nullable=False
    )
    member_id: Mapped[str] = mapped_column(
        String(36), primary_key=True
    )
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False)

    transaction: Mapped[Transaction] = relationship(
        back_populates="shares", overlaps="shares"
    )
    member: Mapped[Member] = relationship(back_populates="shares", overlaps="shares,transaction")


class ChecklistItem(Base):
    __tablename__ = "checklist_items"
    __table_args__ = (
        CheckConstraint(
            "category IN ('documents', 'gear', 'before_leaving', 'other')",
            name="ck_checklist_items_category",
        ),
        Index("ix_checklist_items_group_order", "group_id", "created_at"),
        UniqueConstraint("group_id", "client_id", name="uq_checklist_items_group_client_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    group_id: Mapped[str] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    category: Mapped[str] = mapped_column(String(24), nullable=False, default="other")
    assignee_id: Mapped[str | None] = mapped_column(
        ForeignKey("members.id", ondelete="SET NULL"), nullable=True
    )
    completed: Mapped[bool] = mapped_column(nullable=False, default=False, server_default=false())
    client_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class GroupNote(Base):
    __tablename__ = "group_notes"
    __table_args__ = (
        Index("ix_group_notes_group_pinned", "group_id", "pinned"),
        UniqueConstraint("group_id", "client_id", name="uq_group_notes_group_client_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    group_id: Mapped[str] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    body: Mapped[str] = mapped_column(String(2000), nullable=False)
    pinned: Mapped[bool] = mapped_column(nullable=False, default=False, server_default=false())
    client_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
