from datetime import datetime
from decimal import Decimal
from hashlib import sha256
from secrets import compare_digest, token_urlsafe
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..database import get_db
from ..domain.balances import simplify_debt
from ..models import ChecklistItem, Group, GroupNote, Member, Transaction
from ..repositories import (
    RepositoryError,
    add_member,
    claim_group_access,
    archive_group,
    clone_group,
    create_group,
    create_checklist_item,
    create_group_note,
    create_transaction,
    delete_transaction,
    delete_checklist_item,
    delete_group_note,
    delete_member,
    edit_transaction,
    fetch_group_balances,
    fetch_group_total_spent,
    rename_member,
    revoke_member_access,
    rotate_group_access_token,
    rotate_group_share_token,
    update_group_settings,
    update_checklist_item,
    update_group_note,
)

router = APIRouter(prefix="/api")


def require_group_access(
    group_id: str,
    authorization: str | None = Header(default=None),
    session: Session = Depends(get_db),
) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="A group access credential is required")
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="A group access credential is required")
    group = session.get(Group, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    token_hash = sha256(token.encode("utf-8")).hexdigest()
    if group.access_token_hash and compare_digest(group.access_token_hash, token_hash):
        return "owner"
    hashes = session.scalars(
        select(Member.access_token_hash).where(
            Member.group_id == group_id,
            Member.access_token_hash.is_not(None),
        )
    )
    if any(stored and compare_digest(stored, token_hash) for stored in hashes):
        return "member"
    raise HTTPException(
        status_code=403,
        detail="This credential cannot access the group. Join using its current invite link.",
    )


def require_group_owner(
    group_id: str,
    authorization: str | None = Header(default=None),
    session: Session = Depends(get_db),
) -> None:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="A group owner credential is required")
    group = session.get(Group, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    token = authorization.removeprefix("Bearer ").strip()
    token_hash = sha256(token.encode("utf-8")).hexdigest()
    if not group.access_token_hash or not compare_digest(group.access_token_hash, token_hash):
        raise HTTPException(status_code=403, detail="Only the group owner credential can manage access")


class GroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    base_currency: str = Field(default="USD", min_length=3, max_length=3)
    accent_color: Literal["terracotta", "forest", "cobalt", "slate"] = "forest"


class GroupSettingsWrite(BaseModel):
    base_currency: str | None = Field(default=None, min_length=3, max_length=3)
    accent_color: Literal["terracotta", "forest", "cobalt", "slate"] | None = None


class GroupClone(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)


class ChecklistItemCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    category: Literal["documents", "gear", "before_leaving", "other"] = "other"
    assignee_id: str | None = None
    client_id: UUID | None = None


class ChecklistItemUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    category: Literal["documents", "gear", "before_leaving", "other"] | None = None
    assignee_id: str | None = None
    completed: bool | None = None
    expected_version: int = Field(gt=0)


class GroupNoteCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    body: str = Field(min_length=1, max_length=2000)
    pinned: bool = True
    client_id: UUID | None = None


class GroupNoteUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    body: str | None = Field(default=None, min_length=1, max_length=2000)
    pinned: bool | None = None
    expected_version: int = Field(gt=0)


class MemberCreate(BaseModel):
    display_name: str = Field(min_length=1, max_length=80)
    joined_via: Literal["manual", "invite", "link"] = "manual"


class MemberRename(BaseModel):
    display_name: str = Field(min_length=1, max_length=80)


class InviteJoin(BaseModel):
    display_name: str = Field(min_length=1, max_length=80)


class TransactionWrite(BaseModel):
    transaction_type: Literal["expense", "transfer", "income"] = "expense"
    description: str = Field(min_length=1, max_length=160)
    category: Literal[
        "food", "transport", "lodging", "activities", "groceries",
        "shopping", "bills", "other", "settlement",
    ] = "other"
    amount_minor: int = Field(gt=0)
    currency: str = Field(min_length=3, max_length=3)
    exchange_rate_snapshot: Decimal = Field(default=Decimal("1"), gt=0)
    exchange_rate_override: bool = False
    client_id: UUID | None = None
    payer_allocations: dict[str, int]
    share_allocations: dict[str, int]
    occurred_at: datetime | None = None


def _member_json(member: Member) -> dict:
    return {
        "id": member.id,
        "display_name": member.display_name,
        "claimed": member.claimed_user_id is not None,
        "joined_via": member.joined_via,
        "access_enabled": member.access_token_hash is not None,
    }


def _checklist_item_json(item, member_names: dict[str, str]) -> dict:
    return {
        "id": item.id,
        "title": item.title,
        "category": item.category,
        "assignee_id": item.assignee_id,
        "assignee_name": member_names.get(item.assignee_id) if item.assignee_id else None,
        "completed": item.completed,
        "version": item.version,
        "created_at": item.created_at.isoformat(),
    }


def _group_note_json(note: GroupNote) -> dict:
    return {
        "id": note.id,
        "title": note.title,
        "body": note.body,
        "pinned": note.pinned,
        "version": note.version,
        "created_at": note.created_at.isoformat(),
    }


def _transaction_json(transaction: Transaction) -> dict:
    return {
        "id": transaction.id,
        "transaction_type": transaction.transaction_type,
        "description": transaction.description,
        "category": transaction.category,
        "amount_minor": transaction.amount_minor,
        "currency": transaction.currency,
        "exchange_rate_snapshot": str(transaction.exchange_rate_snapshot),
        "exchange_rate_override": transaction.exchange_rate_override,
        "client_id": transaction.client_id,
        "occurred_at": transaction.occurred_at.isoformat(),
        "created_at": transaction.created_at.isoformat(),
        "payer_allocations": [
            {"member_id": payer.member_id, "amount_minor": payer.amount_minor}
            for payer in transaction.payers
        ],
        "share_allocations": [
            {"member_id": share.member_id, "amount_minor": share.amount_minor}
            for share in transaction.shares
        ],
    }


def _raise_repository_error(error: RepositoryError) -> None:
    message = str(error).lower()
    code = (
        404 if "not found" in message
        else 409 if "cannot change" in message or "cannot remove" in message or "archived" in message or "changed since" in message or "already used" in message
        else 422
    )
    raise HTTPException(status_code=code, detail=str(error)) from error


@router.post("/groups", status_code=status.HTTP_201_CREATED)
def post_group(request: GroupCreate, session: Session = Depends(get_db)):
    try:
        group = create_group(
            session,
            request.name,
            request.base_currency,
            request.accent_color,
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    return {
        "id": group.id,
        "name": group.name,
        "base_currency": group.base_currency,
        "accent_color": group.accent_color,
        "archived": group.archived,
        "share_token": group.share_token,
        "access_level": "owner",
        "access_token": group._initial_access_token,
        "members": [],
        "checklist_items": [],
        "notes": [],
        "transactions": [],
        "balances": [],
        "suggested_settlements": [],
        "total_spent_minor": 0,
    }


@router.post("/share/{share_token}/claim")
def post_claim_group_access(share_token: str, session: Session = Depends(get_db)):
    try:
        group, access_token = claim_group_access(session, share_token)
    except RepositoryError as error:
        _raise_repository_error(error)
    return {
        "group_id": group.id,
        "share_token": group.share_token,
        "access_token": access_token,
    }


@router.get("/share/{share_token}")
def get_shared_group(share_token: str, session: Session = Depends(get_db)):
    group = session.scalar(select(Group).where(Group.share_token == share_token))
    if group is None:
        raise HTTPException(status_code=404, detail="Invite link not found")
    result = get_group(group.id, session, "guest")
    result["access_token"] = None
    return result


@router.post("/share/{share_token}/members", status_code=status.HTTP_201_CREATED)
def join_shared_group(
    share_token: str,
    request: InviteJoin,
    session: Session = Depends(get_db),
):
    group = session.scalar(select(Group).where(Group.share_token == share_token))
    if group is None:
        raise HTTPException(status_code=404, detail="Invite link not found")
    try:
        access_token = token_urlsafe(32)
        member = add_member(
            session,
            group.id,
            request.display_name,
            joined_via="link",
            access_token_hash=sha256(access_token.encode("utf-8")).hexdigest(),
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    return {
        "group_id": group.id,
        "group_name": group.name,
        "member": _member_json(member),
        "access_token": access_token,
    }


@router.get("/groups/{group_id}")
def get_group(
    group_id: str,
    session: Session = Depends(get_db),
    access_level: str = Depends(require_group_access),
):
    group = session.get(Group, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    members = session.scalars(
        select(Member).where(Member.group_id == group_id).order_by(Member.created_at, Member.id)
    ).all()
    transactions = session.scalars(
        select(Transaction)
        .where(Transaction.group_id == group_id)
        .options(selectinload(Transaction.payers), selectinload(Transaction.shares))
        .order_by(Transaction.occurred_at.desc(), Transaction.created_at.desc())
    ).all()
    try:
        balances = fetch_group_balances(session, group_id)
        total_spent = fetch_group_total_spent(session, group_id)
    except RepositoryError as error:
        _raise_repository_error(error)
    settlements = simplify_debt(balances)
    checklist_items = session.scalars(
        select(ChecklistItem)
        .where(ChecklistItem.group_id == group_id)
        .order_by(ChecklistItem.created_at, ChecklistItem.id)
    ).all()
    notes = session.scalars(
        select(GroupNote)
        .where(GroupNote.group_id == group_id)
        .order_by(GroupNote.pinned.desc(), GroupNote.created_at, GroupNote.id)
    ).all()
    member_names = {member.id: member.display_name for member in members}
    return {
        "id": group.id,
        "name": group.name,
        "base_currency": group.base_currency,
        "accent_color": group.accent_color,
        "archived": group.archived,
        "share_token": group.share_token,
        "access_level": access_level,
        "members": [_member_json(member) for member in members],
        "checklist_items": [_checklist_item_json(item, member_names) for item in checklist_items],
        "notes": [_group_note_json(note) for note in notes],
        "transactions": [_transaction_json(transaction) for transaction in transactions],
        "balances": [
            {"member_id": member.id, "balance_minor": balances[member.id]}
            for member in members
        ],
        "suggested_settlements": [
            {
                "from_member_id": transfer["from"],
                "to_member_id": transfer["to"],
                "amount_minor": transfer["amount"],
            }
            for transfer in settlements
        ],
        "total_spent_minor": total_spent,
    }


@router.patch("/groups/{group_id}", dependencies=[Depends(require_group_access)])
def patch_group(
    group_id: str,
    request: GroupSettingsWrite,
    session: Session = Depends(get_db),
):
    try:
        group = update_group_settings(
            session,
            group_id,
            base_currency=request.base_currency,
            accent_color=request.accent_color,
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    return {
        "id": group.id,
        "base_currency": group.base_currency,
        "accent_color": group.accent_color,
        "archived": group.archived,
    }


@router.post("/groups/{group_id}/archive", dependencies=[Depends(require_group_owner)])
def post_archive_group(group_id: str, session: Session = Depends(get_db)):
    try:
        group = archive_group(session, group_id)
    except RepositoryError as error:
        _raise_repository_error(error)
    return {"id": group.id, "archived": group.archived}


@router.post(
    "/groups/{group_id}/invite/rotate",
    dependencies=[Depends(require_group_owner)],
)
def post_rotate_invite(group_id: str, session: Session = Depends(get_db)):
    try:
        group = rotate_group_share_token(session, group_id)
    except RepositoryError as error:
        _raise_repository_error(error)
    return {"id": group.id, "share_token": group.share_token}


@router.post(
    "/groups/{group_id}/access/owner/rotate",
    dependencies=[Depends(require_group_owner)],
)
def post_rotate_owner_access(group_id: str, session: Session = Depends(get_db)):
    try:
        group, access_token = rotate_group_access_token(session, group_id)
    except RepositoryError as error:
        _raise_repository_error(error)
    return {"id": group.id, "access_token": access_token}


@router.post(
    "/groups/{group_id}/clone",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_group_owner)],
)
def post_clone_group(
    group_id: str,
    request: GroupClone,
    session: Session = Depends(get_db),
):
    try:
        clone = clone_group(session, group_id, request.name)
    except RepositoryError as error:
        _raise_repository_error(error)
    result = get_group(clone.id, session, "owner")
    result["access_token"] = clone._initial_access_token
    return result


@router.post(
    "/groups/{group_id}/members",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_group_access)],
)
def post_member(
    group_id: str,
    request: MemberCreate,
    session: Session = Depends(get_db),
):
    try:
        member = add_member(
            session,
            group_id,
            request.display_name,
            joined_via=request.joined_via,
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    return _member_json(member)


@router.post(
    "/groups/{group_id}/checklist-items",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_group_access)],
)
def post_checklist_item(
    group_id: str,
    request: ChecklistItemCreate,
    session: Session = Depends(get_db),
):
    try:
        item = create_checklist_item(
            session,
            group_id,
            request.title,
            request.category,
            request.assignee_id,
            str(request.client_id) if request.client_id else None,
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    member_names = {
        member.id: member.display_name
        for member in session.scalars(select(Member).where(Member.group_id == group_id))
    }
    return _checklist_item_json(item, member_names)


@router.patch(
    "/groups/{group_id}/checklist-items/{item_id}",
    dependencies=[Depends(require_group_access)],
)
def patch_checklist_item(
    group_id: str,
    item_id: str,
    request: ChecklistItemUpdate,
    session: Session = Depends(get_db),
):
    try:
        item = update_checklist_item(
            session,
            group_id,
            item_id,
            title=request.title,
            category=request.category,
            assignee_id=request.assignee_id,
            completed=request.completed,
            update_assignee="assignee_id" in request.model_fields_set,
            expected_version=request.expected_version,
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    member_names = {
        member.id: member.display_name
        for member in session.scalars(select(Member).where(Member.group_id == group_id))
    }
    return _checklist_item_json(item, member_names)


@router.delete(
    "/groups/{group_id}/checklist-items/{item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_group_access)],
)
def remove_checklist_item(
    group_id: str,
    item_id: str,
    expected_version: int = Query(gt=0),
    session: Session = Depends(get_db),
):
    try:
        delete_checklist_item(session, group_id, item_id, expected_version)
    except RepositoryError as error:
        _raise_repository_error(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/groups/{group_id}/notes",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_group_access)],
)
def post_group_note(
    group_id: str,
    request: GroupNoteCreate,
    session: Session = Depends(get_db),
):
    try:
        note = create_group_note(
            session,
            group_id,
            request.title,
            request.body,
            request.pinned,
            str(request.client_id) if request.client_id else None,
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    return _group_note_json(note)


@router.patch(
    "/groups/{group_id}/notes/{note_id}",
    dependencies=[Depends(require_group_access)],
)
def patch_group_note(
    group_id: str,
    note_id: str,
    request: GroupNoteUpdate,
    session: Session = Depends(get_db),
):
    try:
        note = update_group_note(
            session,
            group_id,
            note_id,
            title=request.title,
            body=request.body,
            pinned=request.pinned,
            expected_version=request.expected_version,
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    return _group_note_json(note)


@router.delete(
    "/groups/{group_id}/notes/{note_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_group_access)],
)
def remove_group_note(
    group_id: str,
    note_id: str,
    expected_version: int = Query(gt=0),
    session: Session = Depends(get_db),
):
    try:
        delete_group_note(session, group_id, note_id, expected_version)
    except RepositoryError as error:
        _raise_repository_error(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch(
    "/groups/{group_id}/members/{member_id}",
    dependencies=[Depends(require_group_access)],
)
def patch_member(
    group_id: str,
    member_id: str,
    request: MemberRename,
    session: Session = Depends(get_db),
):
    try:
        member = rename_member(session, group_id, member_id, request.display_name)
    except RepositoryError as error:
        _raise_repository_error(error)
    return _member_json(member)


@router.delete(
    "/groups/{group_id}/members/{member_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_group_owner)],
)
def remove_member(
    group_id: str,
    member_id: str,
    session: Session = Depends(get_db),
):
    try:
        delete_member(session, group_id, member_id)
    except RepositoryError as error:
        _raise_repository_error(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/groups/{group_id}/members/{member_id}/revoke-access",
    dependencies=[Depends(require_group_owner)],
)
def post_revoke_member_access(
    group_id: str,
    member_id: str,
    session: Session = Depends(get_db),
):
    try:
        member = revoke_member_access(session, group_id, member_id)
    except RepositoryError as error:
        _raise_repository_error(error)
    return {"id": member.id, "access_enabled": member.access_token_hash is not None}


@router.post(
    "/groups/{group_id}/transactions",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_group_access)],
)
def post_transaction(
    group_id: str,
    request: TransactionWrite,
    session: Session = Depends(get_db),
):
    try:
        transaction = create_transaction(
            session,
            group_id,
            transaction_type=request.transaction_type,
            description=request.description,
            category=request.category,
            amount_minor=request.amount_minor,
            currency=request.currency,
            exchange_rate_snapshot=request.exchange_rate_snapshot,
            exchange_rate_override=request.exchange_rate_override,
            client_id=str(request.client_id) if request.client_id else None,
            payer_allocations=request.payer_allocations,
            share_allocations=request.share_allocations,
            occurred_at=request.occurred_at,
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    transaction = session.scalar(
        select(Transaction)
        .where(Transaction.id == transaction.id)
        .options(selectinload(Transaction.payers), selectinload(Transaction.shares))
    )
    return _transaction_json(transaction)


@router.put(
    "/groups/{group_id}/transactions/{transaction_id}",
    dependencies=[Depends(require_group_access)],
)
def put_transaction(
    group_id: str,
    transaction_id: str,
    request: TransactionWrite,
    session: Session = Depends(get_db),
):
    try:
        transaction = edit_transaction(
            session,
            group_id,
            transaction_id,
            transaction_type=request.transaction_type,
            description=request.description,
            category=request.category,
            amount_minor=request.amount_minor,
            currency=request.currency,
            exchange_rate_snapshot=request.exchange_rate_snapshot,
            exchange_rate_override=request.exchange_rate_override,
            payer_allocations=request.payer_allocations,
            share_allocations=request.share_allocations,
            occurred_at=request.occurred_at,
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    transaction = session.scalar(
        select(Transaction)
        .where(Transaction.id == transaction.id)
        .options(selectinload(Transaction.payers), selectinload(Transaction.shares))
    )
    return _transaction_json(transaction)


@router.delete(
    "/groups/{group_id}/transactions/{transaction_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_group_access)],
)
def remove_transaction(
    group_id: str,
    transaction_id: str,
    session: Session = Depends(get_db),
):
    try:
        delete_transaction(session, group_id, transaction_id)
    except RepositoryError as error:
        _raise_repository_error(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
