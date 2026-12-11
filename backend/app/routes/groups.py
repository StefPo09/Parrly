from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..database import get_db
from ..domain.balances import simplify_debt
from ..models import Group, Member, Transaction
from ..repositories import (
    RepositoryError,
    add_member,
    create_group,
    create_transaction,
    delete_transaction,
    edit_transaction,
    fetch_group_balances,
    fetch_group_total_spent,
    rename_member,
)

router = APIRouter(prefix="/api")


class GroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    base_currency: str = Field(default="USD", min_length=3, max_length=3)
    accent_color: Literal["terracotta", "forest", "cobalt", "slate"] = "forest"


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
    }


def _transaction_json(transaction: Transaction) -> dict:
    return {
        "id": transaction.id,
        "transaction_type": transaction.transaction_type,
        "description": transaction.description,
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
    code = 404 if "not found" in str(error).lower() else 422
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
        "share_token": group.share_token,
        "members": [],
        "transactions": [],
        "balances": [],
        "suggested_settlements": [],
        "total_spent_minor": 0,
    }


@router.get("/share/{share_token}")
def get_shared_group(share_token: str, session: Session = Depends(get_db)):
    group = session.scalar(select(Group).where(Group.share_token == share_token))
    if group is None:
        raise HTTPException(status_code=404, detail="Invite link not found")
    return get_group(group.id, session)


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
        member = add_member(
            session,
            group.id,
            request.display_name,
            joined_via="link",
        )
    except RepositoryError as error:
        _raise_repository_error(error)
    return {
        "group_id": group.id,
        "group_name": group.name,
        "member": _member_json(member),
    }


@router.get("/groups/{group_id}")
def get_group(group_id: str, session: Session = Depends(get_db)):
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
    return {
        "id": group.id,
        "name": group.name,
        "base_currency": group.base_currency,
        "accent_color": group.accent_color,
        "share_token": group.share_token,
        "members": [_member_json(member) for member in members],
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


@router.post("/groups/{group_id}/members", status_code=status.HTTP_201_CREATED)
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


@router.patch("/groups/{group_id}/members/{member_id}")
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


@router.post("/groups/{group_id}/transactions", status_code=status.HTTP_201_CREATED)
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


@router.put("/groups/{group_id}/transactions/{transaction_id}")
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
