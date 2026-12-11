from decimal import Decimal

import pytest
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import Base
from app.models import Member, Transaction, TransactionPayer, TransactionShare
from app.repositories import (
    RepositoryError,
    add_member,
    create_group,
    create_transaction,
    delete_transaction,
    edit_transaction,
    fetch_group_balances,
    rename_member,
)


@pytest.fixture
def db_engine():
    engine = create_engine("sqlite:///:memory:")

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _record):
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(engine)
    yield engine
    Base.metadata.drop_all(engine)
    engine.dispose()


def test_group_and_member_repository_operations(db_engine):
    with Session(db_engine, expire_on_commit=False) as session:
        group = create_group(session, "  Weekend away  ", "eur")
        member = add_member(
            session,
            group.id,
            "  Guest  ",
            joined_via="link",
        )
        claimed = add_member(
            session,
            group.id,
            "Alex",
            joined_via="invite",
            claimed_user_id="user-1",
        )
        renamed = rename_member(session, group.id, member.id, "Guest One")

        assert group.name == "Weekend away"
        assert group.base_currency == "EUR"
        assert renamed.display_name == "Guest One"
        assert renamed.claimed_user_id is None
        assert claimed.claimed_user_id == "user-1"
        assert claimed.claimed_at is not None


def test_create_edit_and_delete_transaction_atomically_updates_allocations(db_engine):
    with Session(db_engine, expire_on_commit=False) as session:
        group = create_group(session, "Trip")
        alex = add_member(session, group.id, "Alex")
        blair = add_member(session, group.id, "Blair")
        casey = add_member(session, group.id, "Casey")

        transaction = create_transaction(
            session,
            group.id,
            transaction_type="expense",
            description="Dinner",
            amount_minor=1000,
            currency="USD",
            payer_allocations={alex.id: 700, blair.id: 300},
            share_allocations={alex.id: 400, blair.id: 300, casey.id: 300},
            exchange_rate_snapshot=Decimal("1"),
        )
        assert len(transaction.payers) == 2
        assert len(transaction.shares) == 3

        edited = edit_transaction(
            session,
            group.id,
            transaction.id,
            transaction_type="expense",
            description="Updated dinner",
            amount_minor=1200,
            currency="USD",
            payer_allocations={blair.id: 1200},
            share_allocations={alex.id: 400, casey.id: 800},
            exchange_rate_snapshot=Decimal("1"),
        )
        assert edited.description == "Updated dinner"
        assert [(payer.member_id, payer.amount_minor) for payer in edited.payers] == [
            (blair.id, 1200)
        ]
        assert {(share.member_id, share.amount_minor) for share in edited.shares} == {
            (alex.id, 400),
            (casey.id, 800),
        }

        with pytest.raises(RepositoryError, match="sum to the transaction amount"):
            edit_transaction(
                session,
                group.id,
                transaction.id,
                transaction_type="expense",
                description="Must not be partially applied",
                amount_minor=500,
                currency="USD",
                payer_allocations={alex.id: 200},
                share_allocations={casey.id: 500},
            )

        persisted = session.get(Transaction, transaction.id)
        assert persisted is not None
        assert persisted.description == "Updated dinner"
        assert persisted.amount_minor == 1200
        assert len(persisted.payers) == 1
        assert len(persisted.shares) == 2

        delete_transaction(session, group.id, transaction.id)
        assert session.get(Transaction, transaction.id) is None
        assert session.scalars(
            select(TransactionPayer).where(TransactionPayer.transaction_id == transaction.id)
        ).all() == []
        assert session.scalars(
            select(TransactionShare).where(TransactionShare.transaction_id == transaction.id)
        ).all() == []


def test_create_transaction_rejects_members_from_another_group(db_engine):
    with Session(db_engine, expire_on_commit=False) as session:
        group = create_group(session, "First group")
        other_group = create_group(session, "Other group")
        valid_member = add_member(session, group.id, "Valid")
        foreign_member = add_member(session, other_group.id, "Foreign")

        with pytest.raises(RepositoryError, match="belong to this group"):
            create_transaction(
                session,
                group.id,
                transaction_type="expense",
                description="Invalid membership",
                amount_minor=100,
                currency="USD",
                payer_allocations={valid_member.id: 100},
                share_allocations={foreign_member.id: 100},
            )

        assert session.scalars(select(Transaction).where(Transaction.group_id == group.id)).all() == []


def test_fetch_group_balances_uses_transaction_exchange_rate_snapshot(db_engine):
    with Session(db_engine, expire_on_commit=False) as session:
        group = create_group(session, "Currency trip", "EUR")
        alex = add_member(session, group.id, "Alex")
        blair = add_member(session, group.id, "Blair")
        uninvolved = add_member(session, group.id, "Uninvolved")

        create_transaction(
            session,
            group.id,
            transaction_type="expense",
            description="USD expense",
            amount_minor=1000,
            currency="USD",
            payer_allocations={alex.id: 1000},
            share_allocations={alex.id: 500, blair.id: 500},
            exchange_rate_snapshot=Decimal("0.9"),
            exchange_rate_override=True,
        )
        create_transaction(
            session,
            group.id,
            transaction_type="transfer",
            description="Partial settlement",
            amount_minor=500,
            currency="EUR",
            payer_allocations={blair.id: 500},
            share_allocations={alex.id: 500},
            exchange_rate_snapshot=Decimal("1"),
        )

        assert fetch_group_balances(session, group.id) == {
            alex.id: -50,
            blair.id: 50,
            uninvolved.id: 0,
        }


def test_failed_transaction_flush_rolls_back_transaction_and_allocations(db_engine):
    with Session(db_engine, expire_on_commit=False) as session:
        group = create_group(session, "Atomic")
        member = add_member(session, group.id, "Member")
        original_flush = session.flush
        flush_count = 0

        def fail_on_allocation_flush(*args, **kwargs):
            nonlocal flush_count
            flush_count += 1
            if flush_count == 2:
                raise IntegrityError("insert allocation", {}, Exception("simulated failure"))
            return original_flush(*args, **kwargs)

        session.flush = fail_on_allocation_flush
        with pytest.raises(IntegrityError):
            create_transaction(
                session,
                group.id,
                transaction_type="expense",
                description="Rollback check",
                amount_minor=100,
                currency="USD",
                payer_allocations={member.id: 100},
                share_allocations={member.id: 100},
            )
        session.flush = original_flush

        assert session.scalars(select(Transaction)).all() == []
        assert session.scalars(select(TransactionPayer)).all() == []
        assert session.scalars(select(TransactionShare)).all() == []


def test_member_with_transaction_history_cannot_be_deleted(db_engine):
    with Session(db_engine, expire_on_commit=False) as session:
        group = create_group(session, "History")
        member = add_member(session, group.id, "Alex")
        transaction = create_transaction(
            session,
            group.id,
            transaction_type="expense",
            description="Historical expense",
            amount_minor=100,
            currency="USD",
            payer_allocations={member.id: 100},
            share_allocations={member.id: 100},
        )
        session.commit()

        session.delete(member)
        with pytest.raises(IntegrityError):
            session.flush()
        session.rollback()

        assert session.get(Member, member.id) is not None
        assert session.get(Transaction, transaction.id) is not None
