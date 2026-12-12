import os
from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from sqlalchemy.engine import make_url

from app.database import DATABASE_URL, SessionLocal, get_db
from app.main import app
from app.models import Group


def _assert_disposable_test_database() -> None:
    url = make_url(DATABASE_URL)
    if not url.database or not url.database.endswith("_test"):
        raise RuntimeError(
            "PostgreSQL integration tests require a database name ending in '_test'"
        )


@pytest.fixture
def postgres_client() -> Generator[TestClient, None, None]:
    if os.getenv("PARRLY_RUN_POSTGRES_INTEGRATION") != "1":
        pytest.skip("Set PARRLY_RUN_POSTGRES_INTEGRATION=1 to run disposable PostgreSQL tests")
    _assert_disposable_test_database()

    def override_get_db():
        with SessionLocal() as session:
            yield session

    previous_override = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            yield client
    finally:
        if previous_override is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous_override


def test_postgres_group_expense_settlement_and_logistics_round_trip(
    postgres_client: TestClient,
):
    created = postgres_client.post(
        "/api/groups",
        json={"name": "PostgreSQL integration"},
    )
    assert created.status_code == 201
    group = created.json()
    group_id = group["id"]
    headers = {"Authorization": f"Bearer {group['access_token']}"}

    try:
        members = [
            postgres_client.post(
                f"/api/groups/{group_id}/members",
                headers=headers,
                json={"display_name": name},
            )
            for name in ("Riley", "Casey")
        ]
        assert [response.status_code for response in members] == [201, 201]
        riley_id, casey_id = [response.json()["id"] for response in members]

        expense = postgres_client.post(
            f"/api/groups/{group_id}/transactions",
            headers=headers,
            json={
                "description": "Dinner",
                "amount_minor": 1001,
                "currency": "USD",
                "payer_allocations": {riley_id: 1001},
                "share_allocations": {riley_id: 501, casey_id: 500},
            },
        )
        assert expense.status_code == 201, expense.text

        checklist = postgres_client.post(
            f"/api/groups/{group_id}/checklist-items",
            headers=headers,
            json={"title": "Save receipt", "category": "documents"},
        )
        note = postgres_client.post(
            f"/api/groups/{group_id}/notes",
            headers=headers,
            json={"title": "Meet here", "body": "Outside the station"},
        )
        assert checklist.status_code == note.status_code == 201

        dashboard = postgres_client.get(
            f"/api/groups/{group_id}",
            headers=headers,
        )
        assert dashboard.status_code == 200
        assert [entry["balance_minor"] for entry in dashboard.json()["balances"]] == [500, -500]
        assert dashboard.json()["checklist_items"][0]["title"] == "Save receipt"
        assert dashboard.json()["notes"][0]["title"] == "Meet here"

        settlement = postgres_client.post(
            f"/api/groups/{group_id}/transactions",
            headers=headers,
            json={
                "transaction_type": "transfer",
                "description": "Paid back",
                "amount_minor": 500,
                "currency": "USD",
                "payer_allocations": {casey_id: 500},
                "share_allocations": {riley_id: 500},
            },
        )
        assert settlement.status_code == 201, settlement.text
        settled = postgres_client.get(
            f"/api/groups/{group_id}",
            headers=headers,
        ).json()
        assert settled["suggested_settlements"] == []
        assert [entry["balance_minor"] for entry in settled["balances"]] == [0, 0]
    finally:
        _assert_disposable_test_database()
        with SessionLocal() as session:
            group_record = session.scalar(select(Group).where(Group.id == group_id))
            if group_record is not None:
                session.delete(group_record)
                session.commit()
