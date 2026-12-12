from collections.abc import Generator
from datetime import datetime, timezone
from urllib.parse import urlparse

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Group


class CredentialTestClient(TestClient):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.credentials: dict[str, str] = {}

    def request(self, method, url, **kwargs):
        path = urlparse(str(url)).path
        parts = path.strip("/").split("/")
        if len(parts) >= 3 and parts[:2] == ["api", "groups"]:
            group_id = parts[2]
            credential = self.credentials.get(group_id)
            headers = dict(kwargs.get("headers") or {})
            if credential and "Authorization" not in headers:
                headers["Authorization"] = f"Bearer {credential}"
                kwargs["headers"] = headers

        response = super().request(method, url, **kwargs)
        if response.status_code in {200, 201}:
            try:
                payload = response.json()
            except ValueError:
                payload = {}
            if method.upper() == "POST" and path == "/api/groups" and payload.get("access_token"):
                self.credentials[payload["id"]] = payload["access_token"]
            elif method.upper() == "POST" and path.endswith("/clone") and payload.get("access_token"):
                self.credentials[payload["id"]] = payload["access_token"]
            elif method.upper() == "POST" and len(parts) == 4 and parts[:2] == ["api", "share"] and parts[3] == "members":
                if payload.get("access_token"):
                    self.credentials[payload["group_id"]] = payload["access_token"]
            elif method.upper() == "POST" and path.endswith("/access/owner/rotate"):
                if payload.get("access_token"):
                    self.credentials[parts[2]] = payload["access_token"]
        return response


@pytest.fixture
def client() -> Generator[CredentialTestClient, None, None]:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _record):
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(engine)

    def override_get_db():
        with Session(engine, expire_on_commit=False) as session:
            try:
                yield session
            except Exception:
                session.rollback()
                raise
            else:
                session.commit()

    app.dependency_overrides[get_db] = override_get_db
    with CredentialTestClient(app) as test_client:
        test_client.test_engine = engine
        yield test_client
    app.dependency_overrides.clear()
    Base.metadata.drop_all(engine)
    engine.dispose()


def test_group_dashboard_create_members_and_record_settlement(client: TestClient):
    group_response = client.post(
        "/api/groups",
        json={"name": "Cabin weekend", "base_currency": "USD"},
    )
    assert group_response.status_code == 201
    group = group_response.json()

    member_ids = []
    for name in ("Alex", "Blair"):
        response = client.post(
            f"/api/groups/{group['id']}/members",
            json={"display_name": name},
        )
        assert response.status_code == 201
        member_ids.append(response.json()["id"])

    checklist = client.post(
        f"/api/groups/{group['id']}/checklist-items",
        json={
            "title": "Download tickets",
            "category": "documents",
            "assignee_id": member_ids[0],
        },
    )
    note = client.post(
        f"/api/groups/{group['id']}/notes",
        json={"title": "Meet-up", "body": "Main station at 09:00"},
    )
    assert checklist.status_code == note.status_code == 201

    expense = client.post(
        f"/api/groups/{group['id']}/transactions",
        json={
            "transaction_type": "expense",
            "description": "Groceries",
            "amount_minor": 1001,
            "currency": "USD",
            "payer_allocations": {member_ids[0]: 1001},
            "share_allocations": {member_ids[0]: 501, member_ids[1]: 500},
        },
    )
    assert expense.status_code == 201

    dashboard = client.get(f"/api/groups/{group['id']}")
    assert dashboard.status_code == 200
    view = dashboard.json()
    assert view["total_spent_minor"] == 1001
    assert [balance["balance_minor"] for balance in view["balances"]] == [500, -500]
    assert view["suggested_settlements"] == [
        {
            "from_member_id": member_ids[1],
            "to_member_id": member_ids[0],
            "amount_minor": 500,
        }
    ]

    paid = client.post(
        f"/api/groups/{group['id']}/transactions",
        json={
            "transaction_type": "transfer",
            "description": "Settlement",
            "amount_minor": 500,
            "currency": "USD",
            "payer_allocations": {member_ids[1]: 500},
            "share_allocations": {member_ids[0]: 500},
        },
    )
    assert paid.status_code == 201
    settled_dashboard = client.get(f"/api/groups/{group['id']}").json()
    assert settled_dashboard["suggested_settlements"] == []
    assert [balance["balance_minor"] for balance in settled_dashboard["balances"]] == [0, 0]
    assert settled_dashboard["checklist_items"][0]["assignee_id"] == member_ids[0]
    assert settled_dashboard["notes"][0]["title"] == "Meet-up"


def test_group_accent_is_persisted_and_returned_in_dashboard_and_invite(client: TestClient):
    created = client.post(
        "/api/groups",
        json={
            "name": "Blue hour",
            "base_currency": "EUR",
            "accent_color": "cobalt",
        },
    )
    assert created.status_code == 201
    group = created.json()
    assert group["accent_color"] == "cobalt"
    assert client.get(f"/api/groups/{group['id']}").json()["accent_color"] == "cobalt"
    assert client.get(f"/api/share/{group['share_token']}").json()["accent_color"] == "cobalt"

    invalid = client.post(
        "/api/groups",
        json={"name": "Invalid color", "accent_color": "rainbow"},
    )
    assert invalid.status_code == 422


def test_group_access_requires_scoped_credential_and_invites_are_read_join_only(client: TestClient):
    created = client.post("/api/groups", json={"name": "Private ledger"}).json()
    group_id = created["id"]
    assert created["access_token"]
    owner_headers = {"Authorization": f"Bearer {created['access_token']}"}

    missing = client.get(
        f"/api/groups/{group_id}",
        headers={"Authorization": ""},
    )
    assert missing.status_code == 401
    wrong = client.get(
        f"/api/groups/{group_id}",
        headers={"Authorization": "Bearer not-a-group-credential"},
    )
    assert wrong.status_code == 403

    invite_preview = client.get(f"/api/share/{created['share_token']}")
    assert invite_preview.status_code == 200
    assert invite_preview.json()["access_token"] is None
    assert invite_preview.json()["access_level"] == "guest"

    joined = client.post(
        f"/api/share/{created['share_token']}/members",
        json={"display_name": "Guest"},
    )
    assert joined.status_code == 201
    member_token = joined.json()["access_token"]
    assert member_token
    member_view = client.get(
        f"/api/groups/{group_id}",
        headers={"Authorization": f"Bearer {member_token}"},
    )
    assert member_view.status_code == 200
    assert member_view.json()["members"][0]["display_name"] == "Guest"
    assert member_view.json()["members"][0]["access_enabled"] is True
    assert member_view.json()["access_level"] == "member"
    member_rotate = client.post(
        f"/api/groups/{group_id}/invite/rotate",
        headers={"Authorization": f"Bearer {member_token}"},
    )
    assert member_rotate.status_code == 403

    revoked = client.post(
        f"/api/groups/{group_id}/members/{joined.json()['member']['id']}/revoke-access",
        headers=owner_headers,
    )
    assert revoked.status_code == 200
    assert revoked.json()["access_enabled"] is False
    assert client.get(
        f"/api/groups/{group_id}",
        headers={"Authorization": f"Bearer {member_token}"},
    ).status_code == 403
    assert client.get(f"/api/groups/{group_id}", headers=owner_headers).status_code == 200

    rotated = client.post(f"/api/groups/{group_id}/invite/rotate", headers=owner_headers)
    assert rotated.status_code == 200
    assert rotated.json()["share_token"] != created["share_token"]
    assert client.get(f"/api/share/{created['share_token']}").status_code == 404
    assert client.get(f"/api/share/{rotated.json()['share_token']}").status_code == 200

    rotated_owner = client.post(
        f"/api/groups/{group_id}/access/owner/rotate",
        headers=owner_headers,
    )
    assert rotated_owner.status_code == 200
    assert rotated_owner.json()["access_token"] != created["access_token"]
    assert client.get(f"/api/groups/{group_id}", headers=owner_headers).status_code == 403
    rotated_owner_headers = {
        "Authorization": f"Bearer {rotated_owner.json()['access_token']}",
    }
    assert client.get(
        f"/api/groups/{group_id}",
        headers=rotated_owner_headers,
    ).status_code == 200

    other_group = client.post("/api/groups", json={"name": "Other ledger"}).json()
    cross_group = client.get(
        f"/api/groups/{other_group['id']}",
        headers={"Authorization": f"Bearer {member_token}"},
    )
    assert cross_group.status_code == 403


def test_legacy_group_access_claim_rotates_public_invite_once(client: TestClient):
    with Session(client.test_engine) as session:
        legacy = Group(name="Legacy group", share_token="legacy-invite-token")
        session.add(legacy)
        session.commit()
        group_id = legacy.id

    claim = client.post("/api/share/legacy-invite-token/claim")
    assert claim.status_code == 200
    credentials = claim.json()
    assert credentials["group_id"] == group_id
    assert credentials["share_token"] != "legacy-invite-token"
    assert client.get("/api/share/legacy-invite-token").status_code == 404
    assert client.get(
        f"/api/groups/{group_id}",
        headers={"Authorization": f"Bearer {credentials['access_token']}"},
    ).status_code == 200
    assert client.post("/api/share/legacy-invite-token/claim").status_code == 404


def test_group_hub_settings_clone_and_archive_flow(client: TestClient):
    created = client.post(
        "/api/groups",
        json={"name": "Original trip", "base_currency": "EUR", "accent_color": "cobalt"},
    ).json()
    group_id = created["id"]
    for name in ("Alex", "Blair"):
        assert client.post(
            f"/api/groups/{group_id}/members",
            json={"display_name": name},
        ).status_code == 201

    updated = client.patch(
        f"/api/groups/{group_id}",
        json={"base_currency": "GBP", "accent_color": "forest"},
    )
    assert updated.status_code == 200
    assert updated.json() == {
        "id": group_id,
        "base_currency": "GBP",
        "accent_color": "forest",
        "archived": False,
    }

    clone_response = client.post(f"/api/groups/{group_id}/clone", json={})
    assert clone_response.status_code == 201
    clone = clone_response.json()
    assert clone["name"] == "Original trip (new trip)"
    assert clone["base_currency"] == "GBP"
    assert clone["accent_color"] == "forest"
    assert len(clone["members"]) == 2
    assert clone["transactions"] == []

    archived = client.post(f"/api/groups/{group_id}/archive")
    assert archived.status_code == 200
    assert archived.json()["archived"] is True
    assert client.get(f"/api/groups/{group_id}").json()["archived"] is True
    rejected_member = client.post(
        f"/api/groups/{group_id}/members",
        json={"display_name": "Casey"},
    )
    assert rejected_member.status_code == 409
    assert "archived" in rejected_member.json()["detail"].lower()


def test_member_can_be_removed_only_before_transaction_history(client: TestClient):
    group = client.post("/api/groups", json={"name": "Member lifecycle"}).json()
    alex = client.post(
        f"/api/groups/{group['id']}/members",
        json={"display_name": "Alex"},
    ).json()
    blair = client.post(
        f"/api/groups/{group['id']}/members",
        json={"display_name": "Blair"},
    ).json()
    checklist = client.post(
        f"/api/groups/{group['id']}/checklist-items",
        json={
            "title": "Bring a charger",
            "category": "gear",
            "assignee_id": blair["id"],
        },
    )
    assert checklist.status_code == 201

    assert client.delete(
        f"/api/groups/{group['id']}/members/{blair['id']}",
    ).status_code == 204
    after_remove = client.get(f"/api/groups/{group['id']}").json()
    assert [member["id"] for member in after_remove["members"]] == [alex["id"]]
    assert after_remove["checklist_items"][0]["assignee_id"] is None

    expense = client.post(
        f"/api/groups/{group['id']}/transactions",
        json={
            "transaction_type": "expense",
            "description": "Lunch",
            "amount_minor": 500,
            "currency": "USD",
            "payer_allocations": {alex["id"]: 500},
            "share_allocations": {alex["id"]: 500},
        },
    )
    assert expense.status_code == 201
    blocked = client.delete(f"/api/groups/{group['id']}/members/{alex['id']}")
    assert blocked.status_code == 409
    assert "history" in blocked.json()["detail"].lower()


def test_group_base_currency_cannot_change_after_transaction(client: TestClient):
    group = client.post("/api/groups", json={"name": "Currency lock"}).json()
    member = client.post(
        f"/api/groups/{group['id']}/members",
        json={"display_name": "Alex"},
    ).json()
    transaction = client.post(
        f"/api/groups/{group['id']}/transactions",
        json={
            "transaction_type": "expense",
            "description": "First charge",
            "amount_minor": 100,
            "currency": "USD",
            "payer_allocations": {member["id"]: 100},
            "share_allocations": {member["id"]: 100},
        },
    )
    assert transaction.status_code == 201

    response = client.patch(
        f"/api/groups/{group['id']}",
        json={"base_currency": "EUR"},
    )
    assert response.status_code == 409
    assert "cannot change" in response.json()["detail"].lower()
    assert client.get(f"/api/groups/{group['id']}").json()["base_currency"] == "USD"


def test_transaction_category_is_saved_and_editable(client: TestClient):
    group = client.post("/api/groups", json={"name": "Food weekend"}).json()
    member = client.post(
        f"/api/groups/{group['id']}/members",
        json={"display_name": "Alex"},
    ).json()
    payload = {
        "transaction_type": "expense",
        "description": "Dinner",
        "category": "food",
        "amount_minor": 2400,
        "currency": "USD",
        "payer_allocations": {member["id"]: 2400},
        "share_allocations": {member["id"]: 2400},
    }
    created = client.post(f"/api/groups/{group['id']}/transactions", json=payload)
    assert created.status_code == 201
    assert created.json()["category"] == "food"

    payload["category"] = "groceries"
    edited = client.put(
        f"/api/groups/{group['id']}/transactions/{created.json()['id']}",
        json=payload,
    )
    assert edited.status_code == 200
    assert edited.json()["category"] == "groceries"

    payload["category"] = "unlisted"
    rejected = client.post(f"/api/groups/{group['id']}/transactions", json=payload)
    assert rejected.status_code == 422


def test_group_checklist_create_assign_complete_and_delete(client: TestClient):
    group = client.post("/api/groups", json={"name": "Packing list"}).json()
    members = [
        client.post(
            f"/api/groups/{group['id']}/members",
            json={"display_name": name},
        ).json()
        for name in ("Alex", "Blair")
    ]
    created = client.post(
        f"/api/groups/{group['id']}/checklist-items",
        json={
            "title": "Confirm train tickets",
            "category": "documents",
            "assignee_id": members[0]["id"],
            "client_id": "d17b4d2d-c798-4a56-8895-7fac777e3ee1",
        },
    )
    assert created.status_code == 201
    item = created.json()
    assert item["assignee_name"] == "Alex"
    assert item["completed"] is False
    assert item["version"] == 1
    retried = client.post(
        f"/api/groups/{group['id']}/checklist-items",
        json={
            "title": "Confirm train tickets",
            "category": "documents",
            "assignee_id": members[0]["id"],
            "client_id": "d17b4d2d-c798-4a56-8895-7fac777e3ee1",
        },
    )
    assert retried.json()["id"] == item["id"]
    loaded_item = client.get(f"/api/groups/{group['id']}").json()["checklist_items"][0]
    assert {key: value for key, value in loaded_item.items() if key != "created_at"} == {
        key: value for key, value in item.items() if key != "created_at"
    }

    updated = client.patch(
        f"/api/groups/{group['id']}/checklist-items/{item['id']}",
        json={"completed": True, "assignee_id": members[1]["id"], "expected_version": 1},
    )
    assert updated.status_code == 200
    assert updated.json()["completed"] is True
    assert updated.json()["assignee_name"] == "Blair"
    assert updated.json()["version"] == 2
    replayed_update = client.patch(
        f"/api/groups/{group['id']}/checklist-items/{item['id']}",
        json={"completed": True, "assignee_id": members[1]["id"], "expected_version": 1},
    )
    assert replayed_update.status_code == 200
    assert replayed_update.json()["version"] == 2
    stale_update = client.patch(
        f"/api/groups/{group['id']}/checklist-items/{item['id']}",
        json={"completed": False, "expected_version": 1},
    )
    assert stale_update.status_code == 409

    cleared = client.patch(
        f"/api/groups/{group['id']}/checklist-items/{item['id']}",
        json={"assignee_id": None, "expected_version": 2},
    )
    assert cleared.status_code == 200
    assert cleared.json()["assignee_id"] is None

    foreign_group = client.post("/api/groups", json={"name": "Other"}).json()
    foreign_member = client.post(
        f"/api/groups/{foreign_group['id']}/members",
        json={"display_name": "Guest"},
    ).json()
    rejected = client.post(
        f"/api/groups/{group['id']}/checklist-items",
        json={"title": "Invalid assignee", "assignee_id": foreign_member["id"]},
    )
    assert rejected.status_code == 422

    assert client.delete(
        f"/api/groups/{group['id']}/checklist-items/{item['id']}?expected_version=3",
    ).status_code == 204
    assert client.get(f"/api/groups/{group['id']}").json()["checklist_items"] == []


def test_group_notes_create_pin_edit_delete(client: TestClient):
    group = client.post("/api/groups", json={"name": "Trip notes"}).json()
    created = client.post(
        f"/api/groups/{group['id']}/notes",
        json={
            "title": "Check-in",
            "body": "Key is in the lockbox · code 4931",
            "client_id": "980b1b8c-5fd5-49df-a450-139ac12fc212",
        },
    )
    assert created.status_code == 201
    note = created.json()
    assert note["pinned"] is True
    retry = client.post(
        f"/api/groups/{group['id']}/notes",
        json={
            "title": "Check-in",
            "body": "Key is in the lockbox · code 4931",
            "client_id": "980b1b8c-5fd5-49df-a450-139ac12fc212",
        },
    )
    assert retry.json()["id"] == note["id"]
    assert client.get(f"/api/groups/{group['id']}").json()["notes"][0]["id"] == note["id"]

    updated = client.patch(
        f"/api/groups/{group['id']}/notes/{note['id']}",
        json={"body": "Use side entrance · code 4931", "pinned": False, "expected_version": 1},
    )
    assert updated.status_code == 200
    assert updated.json()["body"] == "Use side entrance · code 4931"
    assert updated.json()["pinned"] is False
    assert updated.json()["version"] == 2
    replayed_update = client.patch(
        f"/api/groups/{group['id']}/notes/{note['id']}",
        json={"body": "Use side entrance · code 4931", "pinned": False, "expected_version": 1},
    )
    assert replayed_update.status_code == 200
    assert replayed_update.json()["version"] == 2
    stale = client.patch(
        f"/api/groups/{group['id']}/notes/{note['id']}",
        json={"title": "Stale title", "expected_version": 1},
    )
    assert stale.status_code == 409

    empty_patch = client.patch(f"/api/groups/{group['id']}/notes/{note['id']}", json={})
    assert empty_patch.status_code == 422
    assert client.delete(
        f"/api/groups/{group['id']}/notes/{note['id']}?expected_version=2",
    ).status_code == 204
    assert client.get(f"/api/groups/{group['id']}").json()["notes"] == []


def test_group_transaction_endpoint_rejects_bad_allocation_total(client: TestClient):
    group = client.post("/api/groups", json={"name": "Trip"}).json()
    member = client.post(
        f"/api/groups/{group['id']}/members",
        json={"display_name": "Alex"},
    ).json()

    response = client.post(
        f"/api/groups/{group['id']}/transactions",
        json={
            "transaction_type": "expense",
            "description": "Incorrect total",
            "amount_minor": 100,
            "currency": "USD",
            "payer_allocations": {member["id"]: 80},
            "share_allocations": {member["id"]: 100},
        },
    )
    assert response.status_code == 422


def test_non_base_expense_persists_manual_exchange_rate(client: TestClient):
    group = client.post(
        "/api/groups",
        json={"name": "Currency trip", "base_currency": "EUR"},
    ).json()
    members = [
        client.post(
            f"/api/groups/{group['id']}/members",
            json={"display_name": name},
        ).json()
        for name in ("Alex", "Blair")
    ]
    payload = {
        "transaction_type": "expense",
        "description": "USD dinner",
        "amount_minor": 1000,
        "currency": "USD",
        "exchange_rate_snapshot": "0.92",
        "exchange_rate_override": True,
        "payer_allocations": {members[0]["id"]: 1000},
        "share_allocations": {members[0]["id"]: 500, members[1]["id"]: 500},
    }

    created = client.post(f"/api/groups/{group['id']}/transactions", json=payload)

    assert created.status_code == 201
    assert created.json()["exchange_rate_snapshot"] == "0.9200000000"
    assert created.json()["exchange_rate_override"] is True
    assert [balance["balance_minor"] for balance in
            client.get(f"/api/groups/{group['id']}").json()["balances"]] == [460, -460]

    payload["exchange_rate_override"] = False
    rejected = client.post(f"/api/groups/{group['id']}/transactions", json=payload)
    assert rejected.status_code == 422


def test_client_id_makes_transaction_creation_idempotent(client: TestClient):
    group = client.post("/api/groups", json={"name": "Offline trip"}).json()
    member = client.post(
        f"/api/groups/{group['id']}/members",
        json={"display_name": "Alex"},
    ).json()
    payload = {
        "client_id": "d49723b4-9a7a-4a2d-b3c4-b96c3e58dc72",
        "transaction_type": "expense",
        "description": "Train",
        "amount_minor": 800,
        "currency": "USD",
        "payer_allocations": {member["id"]: 800},
        "share_allocations": {member["id"]: 800},
    }

    first = client.post(f"/api/groups/{group['id']}/transactions", json=payload)
    retry = client.post(f"/api/groups/{group['id']}/transactions", json=payload)
    changed = client.post(
        f"/api/groups/{group['id']}/transactions",
        json={**payload, "description": "Different transaction"},
    )

    assert first.status_code == retry.status_code == 201
    assert retry.json()["id"] == first.json()["id"] == payload["client_id"]
    assert changed.status_code == 409
    assert len(client.get(f"/api/groups/{group['id']}").json()["transactions"]) == 1


def test_expense_can_be_edited_and_deleted_through_api(client: TestClient):
    group = client.post("/api/groups", json={"name": "Editing"}).json()
    members = [
        client.post(
            f"/api/groups/{group['id']}/members",
            json={"display_name": name},
        ).json()
        for name in ("Alex", "Blair")
    ]
    transaction = client.post(
        f"/api/groups/{group['id']}/transactions",
        json={
            "transaction_type": "expense",
            "description": "Original",
            "amount_minor": 500,
            "currency": "USD",
            "payer_allocations": {members[0]["id"]: 500},
            "share_allocations": {members[0]["id"]: 250, members[1]["id"]: 250},
            "occurred_at": "2020-01-02T03:04:05+00:00",
        },
    ).json()

    updated = client.put(
        f"/api/groups/{group['id']}/transactions/{transaction['id']}",
        json={
            "transaction_type": "expense",
            "description": "Corrected",
            "amount_minor": 600,
            "currency": "USD",
            "payer_allocations": {members[1]["id"]: 600},
            "share_allocations": {members[0]["id"]: 300, members[1]["id"]: 300},
        },
    )
    assert updated.status_code == 200
    assert updated.json()["description"] == "Corrected"
    updated_date = datetime.fromisoformat(updated.json()["occurred_at"]).replace(
        tzinfo=timezone.utc
    )
    original_date = datetime.fromisoformat(transaction["occurred_at"])
    assert updated_date == original_date
    assert updated.json()["payer_allocations"] == [
        {"member_id": members[1]["id"], "amount_minor": 600}
    ]

    deleted = client.delete(
        f"/api/groups/{group['id']}/transactions/{transaction['id']}"
    )
    assert deleted.status_code == 204
    assert client.get(f"/api/groups/{group['id']}").json()["transactions"] == []


def test_share_link_previews_group_and_adds_unclaimed_member(client: TestClient):
    group = client.post(
        "/api/groups",
        json={"name": "Lake house", "base_currency": "EUR"},
    ).json()
    existing = client.post(
        f"/api/groups/{group['id']}/members",
        json={"display_name": "Alex"},
    ).json()

    preview = client.get(f"/api/share/{group['share_token']}")
    assert preview.status_code == 200
    assert preview.json()["name"] == "Lake house"
    assert preview.json()["members"][0]["id"] == existing["id"]

    joined = client.post(
        f"/api/share/{group['share_token']}/members",
        json={"display_name": "New guest"},
    )
    assert joined.status_code == 201
    assert joined.json()["group_id"] == group["id"]
    assert joined.json()["member"]["joined_via"] == "link"
    assert joined.json()["member"]["claimed"] is False
    assert len(client.get(f"/api/groups/{group['id']}").json()["members"]) == 2


def test_unknown_share_link_is_not_found(client: TestClient):
    assert client.get("/api/share/not-a-real-token").status_code == 404
    assert client.post(
        "/api/share/not-a-real-token/members",
        json={"display_name": "Guest"},
    ).status_code == 404


def test_local_frontend_on_fallback_port_is_allowed_by_cors(client: TestClient):
    response = client.options(
        "/api/groups",
        headers={
            "Origin": "http://localhost:3001",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,x-client-mutation-id",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:3001"
    assert "x-client-mutation-id" in response.headers["access-control-allow-headers"].lower()


def test_health_and_readiness_endpoints(client: TestClient):
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/ready").json() == {"status": "ready"}
