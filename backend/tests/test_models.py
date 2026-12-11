from datetime import datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy import create_engine, event, inspect
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import Base
from app.models import Group, Member, Transaction, TransactionPayer, TransactionShare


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


def test_schema_has_expected_tables_and_indexes(db_engine):
    schema = inspect(db_engine)
    assert set(schema.get_table_names()) == {
        "groups",
        "members",
        "transactions",
        "transaction_payers",
        "transaction_shares",
        "checklist_items",
        "group_notes",
    }
    assert "access_token_hash" in {column["name"] for column in schema.get_columns("groups")}
    assert "access_token_hash" in {column["name"] for column in schema.get_columns("members")}
    assert "version" in {column["name"] for column in schema.get_columns("checklist_items")}
    assert "version" in {column["name"] for column in schema.get_columns("group_notes")}
    assert "ix_transactions_group_date" in {
        index["name"] for index in schema.get_indexes("transactions")
    }


def test_persists_unclaimed_members_and_transaction_allocations(db_engine):
    with Session(db_engine) as session:
        group = Group(name="Weekend trip", base_currency="EUR")
        session.add(group)
        session.flush()

        unclaimed = Member(
            group_id=group.id,
            display_name="Guest",
            joined_via="link",
        )
        claimed = Member(
            group_id=group.id,
            display_name="Alex",
            claimed_user_id="auth-user-123",
            claimed_at=datetime.now(timezone.utc),
            joined_via="invite",
        )
        session.add_all([unclaimed, claimed])
        session.flush()

        expense = Transaction(
            group_id=group.id,
            transaction_type="expense",
            description="Train tickets",
            amount_minor=12345,
            currency="USD",
            exchange_rate_snapshot=Decimal("0.9234000000"),
            exchange_rate_override=True,
        )
        session.add(expense)
        session.flush()
        session.add_all(
            [
                TransactionPayer(
                    transaction_id=expense.id,
                    group_id=group.id,
                    member_id=claimed.id,
                    amount_minor=12345,
                ),
                TransactionShare(
                    transaction_id=expense.id,
                    group_id=group.id,
                    member_id=unclaimed.id,
                    amount_minor=12345,
                ),
            ]
        )
        session.commit()

        loaded = session.get(Transaction, expense.id)
        assert loaded is not None
        assert loaded.currency == "USD"
        assert loaded.exchange_rate_snapshot == Decimal("0.9234000000")
        assert loaded.exchange_rate_override is True
        assert loaded.payers[0].member.claimed_user_id == "auth-user-123"
        assert loaded.shares[0].member.joined_via == "link"


def test_allocation_cannot_reference_member_from_another_group(db_engine):
    with Session(db_engine) as session:
        first_group = Group(name="First")
        second_group = Group(name="Second")
        session.add_all([first_group, second_group])
        session.flush()

        member = Member(group_id=second_group.id, display_name="Guest", joined_via="link")
        transaction = Transaction(
            group_id=first_group.id,
            transaction_type="transfer",
            description="Settlement",
            amount_minor=100,
            currency="USD",
            exchange_rate_snapshot=Decimal("1"),
        )
        session.add_all([member, transaction])
        session.flush()
        session.add(
            TransactionPayer(
                transaction_id=transaction.id,
                group_id=first_group.id,
                member_id=member.id,
                amount_minor=100,
            )
        )

        with pytest.raises(IntegrityError):
            session.flush()
