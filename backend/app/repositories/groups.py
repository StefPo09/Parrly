"""Atomic repository operations for groups, members, and transactions."""

from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_FLOOR, ROUND_HALF_UP
from hashlib import sha256
from secrets import token_urlsafe
from typing import Literal
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session, selectinload

from ..models import ChecklistItem, Group, GroupNote, Member, Transaction, TransactionPayer, TransactionShare
from ..models.entities import utc_now


TransactionType = Literal["expense", "transfer", "income"]
AllocationMap = Mapping[str, int]
_TRANSACTION_TYPES = {"expense", "transfer", "income"}
_TRANSACTION_CATEGORIES = {
    "food", "transport", "lodging", "activities", "groceries",
    "shopping", "bills", "other", "settlement",
}
_GROUP_ACCENT_COLORS = {"terracotta", "forest", "cobalt", "slate"}
_CURRENCY_EXPONENTS = {
    "BIF": 0, "CLP": 0, "DJF": 0, "GNF": 0, "ISK": 0, "JPY": 0,
    "KMF": 0, "KRW": 0, "PYG": 0, "RWF": 0, "UGX": 0, "UYI": 0,
    "VND": 0, "VUV": 0, "XAF": 0, "XOF": 0, "XPF": 0,
    "BHD": 3, "IQD": 3, "JOD": 3, "KWD": 3, "LYD": 3, "OMR": 3,
    "TND": 3,
    "CLF": 4,
}


class RepositoryError(ValueError):
    """Raised when a requested persistence operation violates domain rules."""


@contextmanager
def _atomic(session: Session) -> Iterator[None]:
    transaction = session.begin_nested() if session.in_transaction() else session.begin()
    with transaction:
        yield


def _required_text(value: str, label: str, maximum: int) -> str:
    if not isinstance(value, str):
        raise RepositoryError(f"{label} must be text")
    value = value.strip()
    if not value or len(value) > maximum:
        raise RepositoryError(f"{label} must contain between 1 and {maximum} characters")
    return value


def _currency(value: str, label: str = "Currency") -> str:
    currency = value.strip().upper() if isinstance(value, str) else ""
    if len(currency) != 3 or not currency.isascii() or not currency.isalpha():
        raise RepositoryError(f"{label} must be a three-letter currency code")
    return currency


def _accent_color(value: str) -> str:
    if value not in _GROUP_ACCENT_COLORS:
        raise RepositoryError(
            "Accent color must be terracotta, forest, cobalt, or slate"
        )
    return value


def _positive_amount(amount: int, label: str) -> int:
    if not isinstance(amount, int) or isinstance(amount, bool) or amount <= 0:
        raise RepositoryError(f"{label} must be a positive integer minor-unit amount")
    if not isinstance(amount, int) or amount > 9_007_199_254_740_991:
        raise RepositoryError(f"{label} exceeds the safe integer range")
    return amount


def _validate_allocations(
    allocations: AllocationMap,
    transaction_amount: int,
    label: str,
) -> dict[str, int]:
    if not isinstance(allocations, Mapping) or not allocations:
        raise RepositoryError(f"At least one {label} allocation is required")
    normalized: dict[str, int] = {}
    for member_id, amount in allocations.items():
        if not isinstance(member_id, str) or not member_id.strip():
            raise RepositoryError(f"{label} allocations require valid member IDs")
        if member_id in normalized:
            raise RepositoryError(f"Duplicate {label} allocation for member {member_id}")
        normalized[member_id] = _positive_amount(amount, f"{label} allocation")
    if sum(normalized.values()) != transaction_amount:
        raise RepositoryError(f"{label} allocations must sum to the transaction amount")
    return normalized


def _validate_rate(exchange_rate_snapshot: Decimal | int | float | str) -> Decimal:
    try:
        rate = Decimal(str(exchange_rate_snapshot))
    except (InvalidOperation, TypeError, ValueError) as error:
        raise RepositoryError("Exchange rate must be a positive decimal") from error
    if not rate.is_finite() or rate <= 0 or rate >= Decimal("10000000000"):
        raise RepositoryError("Exchange rate must be positive and within the supported range")
    quantized = rate.quantize(Decimal("0.0000000001"))
    if quantized != rate:
        raise RepositoryError("Exchange rate supports at most 10 decimal places")
    return quantized


def _validate_client_id(client_id: str | None) -> str | None:
    if client_id is None:
        return None
    try:
        return str(UUID(client_id))
    except (AttributeError, TypeError, ValueError) as error:
        raise RepositoryError("Client transaction ID must be a UUID") from error


def _validate_transaction(
    transaction_type: str,
    description: str,
    category: str,
    amount_minor: int,
    currency: str,
    exchange_rate_snapshot: Decimal | int | float | str,
    exchange_rate_override: bool,
    payer_allocations: AllocationMap,
    share_allocations: AllocationMap,
) -> tuple[str, str, str, int, str, Decimal, bool, dict[str, int], dict[str, int]]:
    if transaction_type not in _TRANSACTION_TYPES:
        raise RepositoryError("Transaction type must be expense, transfer, or income")
    description = _required_text(description, "Description", 160)
    if category not in _TRANSACTION_CATEGORIES:
        raise RepositoryError("Transaction category is not supported")
    amount_minor = _positive_amount(amount_minor, "Transaction amount")
    currency = _currency(currency)
    rate = _validate_rate(exchange_rate_snapshot)
    if not isinstance(exchange_rate_override, bool):
        raise RepositoryError("Exchange-rate override flag must be boolean")
    if not exchange_rate_override and rate != Decimal("1"):
        raise RepositoryError("A custom exchange rate must be marked as a manual override")
    payers = _validate_allocations(payer_allocations, amount_minor, "payer")
    shares = _validate_allocations(share_allocations, amount_minor, "share")
    return (
        transaction_type,
        description,
        category,
        amount_minor,
        currency,
        rate,
        exchange_rate_override,
        payers,
        shares,
    )


def _require_group(session: Session, group_id: str) -> Group:
    group = session.get(Group, group_id)
    if group is None:
        raise RepositoryError(f"Group not found: {group_id}")
    return group


def _require_active_group(group: Group) -> None:
    if group.archived:
        raise RepositoryError("This group is archived and read-only")


def _require_members(session: Session, group_id: str, member_ids: set[str]) -> None:
    found = set(
        session.scalars(
            select(Member.id).where(
                Member.group_id == group_id,
                Member.id.in_(member_ids),
            )
        )
    ) if member_ids else set()
    missing = member_ids - found
    if missing:
        raise RepositoryError(
            "Members must belong to this group; invalid member IDs: "
            + ", ".join(sorted(missing))
        )


def create_group(
    session: Session,
    name: str,
    base_currency: str = "USD",
    accent_color: str = "forest",
) -> Group:
    name = _required_text(name, "Group name", 120)
    base_currency = _currency(base_currency, "Base currency")
    accent_color = _accent_color(accent_color)
    access_token = token_urlsafe(32)
    with _atomic(session):
        group = Group(
            name=name,
            base_currency=base_currency,
            accent_color=accent_color,
            access_token_hash=sha256(access_token.encode("utf-8")).hexdigest(),
        )
        session.add(group)
        session.flush()
    group._initial_access_token = access_token
    return group


def claim_group_access(
    session: Session,
    share_token: str,
) -> tuple[Group, str]:
    access_token = token_urlsafe(32)
    next_share_token = token_urlsafe(32)
    access_hash = sha256(access_token.encode("utf-8")).hexdigest()
    with _atomic(session):
        claimed = session.execute(
            update(Group)
            .where(
                Group.share_token == share_token,
                Group.access_token_hash.is_(None),
            )
            .values(
                access_token_hash=access_hash,
                share_token=next_share_token,
            )
        )
        if claimed.rowcount != 1:
            raise RepositoryError("Invite link not found or access has already been claimed")
        group = session.scalar(select(Group).where(Group.share_token == next_share_token))
        if group is None:
            raise RepositoryError("Group was not available after claiming access")
        session.flush()
    return group, access_token


def rotate_group_share_token(session: Session, group_id: str) -> Group:
    with _atomic(session):
        group = _require_group(session, group_id)
        _require_active_group(group)
        group.share_token = token_urlsafe(32)
        session.flush()
    return group


def rotate_group_access_token(session: Session, group_id: str) -> tuple[Group, str]:
    access_token = token_urlsafe(32)
    with _atomic(session):
        group = _require_group(session, group_id)
        if group.access_token_hash is None:
            raise RepositoryError("Group owner access has not been claimed")
        group.access_token_hash = sha256(access_token.encode("utf-8")).hexdigest()
        session.flush()
    return group, access_token


def update_group_settings(
    session: Session,
    group_id: str,
    *,
    base_currency: str | None = None,
    accent_color: str | None = None,
) -> Group:
    if base_currency is None and accent_color is None:
        raise RepositoryError("At least one group setting must be provided")
    normalized_currency = _currency(base_currency, "Base currency") if base_currency else None
    normalized_accent = _accent_color(accent_color) if accent_color else None
    with _atomic(session):
        group = _require_group(session, group_id)
        _require_active_group(group)
        if normalized_currency and normalized_currency != group.base_currency:
            has_transactions = session.scalar(
                select(Transaction.id)
                .where(Transaction.group_id == group_id)
                .limit(1)
            )
            if has_transactions:
                raise RepositoryError(
                    "Base currency cannot change after transactions have been recorded"
                )
            group.base_currency = normalized_currency
        if normalized_accent:
            group.accent_color = normalized_accent
        session.flush()
    return group


def archive_group(session: Session, group_id: str) -> Group:
    with _atomic(session):
        group = _require_group(session, group_id)
        group.archived = True
        session.flush()
    return group


def clone_group(
    session: Session,
    group_id: str,
    name: str | None = None,
) -> Group:
    with _atomic(session):
        source = _require_group(session, group_id)
        _require_active_group(source)
        source_members = session.scalars(
            select(Member)
            .where(Member.group_id == group_id)
            .order_by(Member.created_at, Member.id)
        ).all()
        clone_name = _required_text(name or f"{source.name} (new trip)", "Group name", 120)
        access_token = token_urlsafe(32)
        clone = Group(
            name=clone_name,
            base_currency=source.base_currency,
            accent_color=source.accent_color,
            access_token_hash=sha256(access_token.encode("utf-8")).hexdigest(),
        )
        session.add(clone)
        session.flush()
        session.add_all(
            Member(
                group_id=clone.id,
                display_name=member.display_name,
                joined_via="manual",
            )
            for member in source_members
        )
        session.flush()
    clone._initial_access_token = access_token
    return clone


def create_checklist_item(
    session: Session,
    group_id: str,
    title: str,
    category: str = "other",
    assignee_id: str | None = None,
    client_id: str | None = None,
) -> ChecklistItem:
    title = _required_text(title, "Checklist item", 120)
    client_id = _validate_client_id(client_id)
    if category not in {"documents", "gear", "before_leaving", "other"}:
        raise RepositoryError("Checklist category must be documents, gear, before_leaving, or other")
    with _atomic(session):
        group = _require_group(session, group_id)
        _require_active_group(group)
        if client_id:
            existing = session.scalar(
                select(ChecklistItem).where(
                    ChecklistItem.group_id == group_id,
                    ChecklistItem.client_id == client_id,
                )
            )
            if existing is not None:
                if (
                    existing.title != title
                    or existing.category != category
                    or existing.assignee_id != assignee_id
                ):
                    raise RepositoryError("Checklist client ID was already used for different content")
                return existing
        if assignee_id is not None:
            _require_members(session, group_id, {assignee_id})
        item = ChecklistItem(
            group_id=group_id,
            title=title,
            category=category,
            assignee_id=assignee_id,
            client_id=client_id,
        )
        session.add(item)
        session.flush()
    return item


def update_checklist_item(
    session: Session,
    group_id: str,
    item_id: str,
    *,
    title: str | None = None,
    category: str | None = None,
    assignee_id: str | None = None,
    completed: bool | None = None,
    update_assignee: bool = False,
    expected_version: int,
) -> ChecklistItem:
    if title is None and category is None and completed is None and not update_assignee:
        raise RepositoryError("At least one checklist item field must be provided")
    normalized_title = _required_text(title, "Checklist item", 120) if title is not None else None
    if category is not None and category not in {"documents", "gear", "before_leaving", "other"}:
        raise RepositoryError("Checklist category must be documents, gear, before_leaving, or other")
    if completed is not None and not isinstance(completed, bool):
        raise RepositoryError("Checklist completion state must be boolean")
    with _atomic(session):
        group = _require_group(session, group_id)
        _require_active_group(group)
        item = session.scalar(
            select(ChecklistItem).where(
                ChecklistItem.group_id == group_id,
                ChecklistItem.id == item_id,
            )
        )
        if item is None:
            raise RepositoryError(f"Checklist item not found: {item_id}")
        if item.version != expected_version:
            retried_successfully = (
                item.version == expected_version + 1
                and (normalized_title is None or item.title == normalized_title)
                and (category is None or item.category == category)
                and (not update_assignee or item.assignee_id == assignee_id)
                and (completed is None or item.completed == completed)
            )
            if retried_successfully:
                return item
            raise RepositoryError("Checklist item changed since it was loaded; refresh before retrying")
        if update_assignee and assignee_id is not None:
            _require_members(session, group_id, {assignee_id})
        if normalized_title is not None:
            item.title = normalized_title
        if category is not None:
            item.category = category
        if update_assignee:
            item.assignee_id = assignee_id
        if completed is not None:
            item.completed = completed
        item.version += 1
        session.flush()
    return item


def delete_checklist_item(
    session: Session,
    group_id: str,
    item_id: str,
    expected_version: int,
) -> None:
    with _atomic(session):
        group = _require_group(session, group_id)
        _require_active_group(group)
        item = session.scalar(
            select(ChecklistItem).where(
                ChecklistItem.group_id == group_id,
                ChecklistItem.id == item_id,
            )
        )
        if item is None:
            raise RepositoryError(f"Checklist item not found: {item_id}")
        if item.version != expected_version:
            raise RepositoryError("Checklist item changed since it was loaded; refresh before retrying")
        session.delete(item)
        session.flush()


def create_group_note(
    session: Session,
    group_id: str,
    title: str,
    body: str,
    pinned: bool = True,
    client_id: str | None = None,
) -> GroupNote:
    title = _required_text(title, "Note title", 120)
    body = _required_text(body, "Note", 2000)
    client_id = _validate_client_id(client_id)
    if not isinstance(pinned, bool):
        raise RepositoryError("Note pinned state must be boolean")
    with _atomic(session):
        group = _require_group(session, group_id)
        _require_active_group(group)
        if client_id:
            existing = session.scalar(
                select(GroupNote).where(
                    GroupNote.group_id == group_id,
                    GroupNote.client_id == client_id,
                )
            )
            if existing is not None:
                if (
                    existing.title != title
                    or existing.body != body
                    or existing.pinned != pinned
                ):
                    raise RepositoryError("Note client ID was already used for different content")
                return existing
        note = GroupNote(
            group_id=group_id,
            title=title,
            body=body,
            pinned=pinned,
            client_id=client_id,
        )
        session.add(note)
        session.flush()
    return note


def update_group_note(
    session: Session,
    group_id: str,
    note_id: str,
    *,
    title: str | None = None,
    body: str | None = None,
    pinned: bool | None = None,
    expected_version: int,
) -> GroupNote:
    if title is None and body is None and pinned is None:
        raise RepositoryError("At least one note field must be provided")
    normalized_title = _required_text(title, "Note title", 120) if title is not None else None
    normalized_body = _required_text(body, "Note", 2000) if body is not None else None
    if pinned is not None and not isinstance(pinned, bool):
        raise RepositoryError("Note pinned state must be boolean")
    with _atomic(session):
        group = _require_group(session, group_id)
        _require_active_group(group)
        note = session.scalar(
            select(GroupNote).where(
                GroupNote.group_id == group_id,
                GroupNote.id == note_id,
            )
        )
        if note is None:
            raise RepositoryError(f"Group note not found: {note_id}")
        if note.version != expected_version:
            retried_successfully = (
                note.version == expected_version + 1
                and (normalized_title is None or note.title == normalized_title)
                and (normalized_body is None or note.body == normalized_body)
                and (pinned is None or note.pinned == pinned)
            )
            if retried_successfully:
                return note
            raise RepositoryError("Group note changed since it was loaded; refresh before retrying")
        if normalized_title is not None:
            note.title = normalized_title
        if normalized_body is not None:
            note.body = normalized_body
        if pinned is not None:
            note.pinned = pinned
        note.version += 1
        session.flush()
    return note


def delete_group_note(
    session: Session,
    group_id: str,
    note_id: str,
    expected_version: int,
) -> None:
    with _atomic(session):
        group = _require_group(session, group_id)
        _require_active_group(group)
        note = session.scalar(
            select(GroupNote).where(
                GroupNote.group_id == group_id,
                GroupNote.id == note_id,
            )
        )
        if note is None:
            raise RepositoryError(f"Group note not found: {note_id}")
        if note.version != expected_version:
            raise RepositoryError("Group note changed since it was loaded; refresh before retrying")
        session.delete(note)
        session.flush()


def add_member(
    session: Session,
    group_id: str,
    display_name: str,
    *,
    joined_via: Literal["manual", "invite", "link"] = "manual",
    claimed_user_id: str | None = None,
    access_token_hash: str | None = None,
) -> Member:
    display_name = _required_text(display_name, "Member name", 80)
    if joined_via not in {"manual", "invite", "link"}:
        raise RepositoryError("joined_via must be manual, invite, or link")
    if claimed_user_id is not None:
        claimed_user_id = _required_text(claimed_user_id, "Claimed user ID", 255)
    with _atomic(session):
        group = _require_group(session, group_id)
        _require_active_group(group)
        member = Member(
            group_id=group_id,
            display_name=display_name,
            joined_via=joined_via,
            claimed_user_id=claimed_user_id,
            claimed_at=utc_now() if claimed_user_id else None,
            access_token_hash=access_token_hash,
        )
        session.add(member)
        session.flush()
    return member


def rename_member(
    session: Session,
    group_id: str,
    member_id: str,
    display_name: str,
) -> Member:
    display_name = _required_text(display_name, "Member name", 80)
    with _atomic(session):
        member = session.scalar(
            select(Member).where(Member.group_id == group_id, Member.id == member_id)
        )
        if member is None:
            raise RepositoryError(f"Member not found in group: {member_id}")
        _require_active_group(member.group)
        member.display_name = display_name
        session.flush()
    return member


def delete_member(session: Session, group_id: str, member_id: str) -> None:
    with _atomic(session):
        member = session.scalar(
            select(Member).where(Member.group_id == group_id, Member.id == member_id)
        )
        if member is None:
            raise RepositoryError(f"Member not found in group: {member_id}")
        _require_active_group(member.group)
        has_payments = session.scalar(
            select(TransactionPayer.transaction_id)
            .where(TransactionPayer.member_id == member_id)
            .limit(1)
        )
        has_shares = session.scalar(
            select(TransactionShare.transaction_id)
            .where(TransactionShare.member_id == member_id)
            .limit(1)
        )
        if has_payments or has_shares:
            raise RepositoryError("Cannot remove a member with transaction history")
        session.delete(member)
        session.flush()


def revoke_member_access(session: Session, group_id: str, member_id: str) -> Member:
    with _atomic(session):
        member = session.scalar(
            select(Member).where(Member.group_id == group_id, Member.id == member_id)
        )
        if member is None:
            raise RepositoryError(f"Member not found in group: {member_id}")
        _require_active_group(member.group)
        if member.access_token_hash is None:
            raise RepositoryError("Member has no active guest access to revoke")
        member.access_token_hash = None
        session.flush()
    return member


def create_transaction(
    session: Session,
    group_id: str,
    *,
    transaction_type: TransactionType,
    description: str,
    category: str = "other",
    amount_minor: int,
    currency: str,
    payer_allocations: AllocationMap,
    share_allocations: AllocationMap,
    exchange_rate_snapshot: Decimal | int | float | str = Decimal("1"),
    exchange_rate_override: bool = False,
    client_id: str | None = None,
    occurred_at: datetime | None = None,
) -> Transaction:
    (
        transaction_type,
        description,
        category,
        amount_minor,
        currency,
        exchange_rate_snapshot,
        exchange_rate_override,
        payers,
        shares,
    ) = _validate_transaction(
        transaction_type,
        description,
        category,
        amount_minor,
        currency,
        exchange_rate_snapshot,
        exchange_rate_override,
        payer_allocations,
        share_allocations,
    )
    if occurred_at is not None and not isinstance(occurred_at, datetime):
        raise RepositoryError("Transaction date must be a datetime")
    client_id = _validate_client_id(client_id)

    with _atomic(session):
        group = _require_group(session, group_id)
        _require_active_group(group)
        if currency != group.base_currency and not exchange_rate_override:
            raise RepositoryError("Non-base currency transactions require a manual exchange rate")
        if client_id:
            existing = session.scalar(
                select(Transaction)
                .where(Transaction.group_id == group_id, Transaction.client_id == client_id)
                .options(
                    selectinload(Transaction.payers),
                    selectinload(Transaction.shares),
                )
            )
            if existing is not None:
                same_request = (
                    existing.transaction_type == transaction_type
                    and existing.description == description
                    and existing.category == category
                    and existing.amount_minor == amount_minor
                    and existing.currency == currency
                    and existing.exchange_rate_snapshot == exchange_rate_snapshot
                    and existing.exchange_rate_override == exchange_rate_override
                    and {payer.member_id: payer.amount_minor for payer in existing.payers} == payers
                    and {share.member_id: share.amount_minor for share in existing.shares} == shares
                )
                if not same_request:
                    raise RepositoryError("Client transaction ID was already used for different data")
                return existing
        _require_members(session, group_id, set(payers) | set(shares))
        transaction = Transaction(
            id=client_id,
            client_id=client_id,
            group_id=group_id,
            transaction_type=transaction_type,
            description=description,
            category=category,
            amount_minor=amount_minor,
            currency=currency,
            exchange_rate_snapshot=exchange_rate_snapshot,
            exchange_rate_override=exchange_rate_override,
            occurred_at=occurred_at or utc_now(),
        )
        session.add(transaction)
        session.flush()
        transaction.payers.extend(
            TransactionPayer(
                group_id=group_id,
                member_id=member_id,
                amount_minor=amount,
            )
            for member_id, amount in payers.items()
        )
        transaction.shares.extend(
            TransactionShare(
                group_id=group_id,
                member_id=member_id,
                amount_minor=amount,
            )
            for member_id, amount in shares.items()
        )
        session.flush()
    return transaction


def edit_transaction(
    session: Session,
    group_id: str,
    transaction_id: str,
    *,
    transaction_type: TransactionType,
    description: str,
    category: str = "other",
    amount_minor: int,
    currency: str,
    payer_allocations: AllocationMap,
    share_allocations: AllocationMap,
    exchange_rate_snapshot: Decimal | int | float | str = Decimal("1"),
    exchange_rate_override: bool = False,
    occurred_at: datetime | None = None,
) -> Transaction:
    (
        transaction_type,
        description,
        category,
        amount_minor,
        currency,
        exchange_rate_snapshot,
        exchange_rate_override,
        payers,
        shares,
    ) = _validate_transaction(
        transaction_type,
        description,
        category,
        amount_minor,
        currency,
        exchange_rate_snapshot,
        exchange_rate_override,
        payer_allocations,
        share_allocations,
    )
    if occurred_at is not None and not isinstance(occurred_at, datetime):
        raise RepositoryError("Transaction date must be a datetime")

    with _atomic(session):
        transaction = session.scalar(
            select(Transaction)
            .where(Transaction.group_id == group_id, Transaction.id == transaction_id)
            .options(
                selectinload(Transaction.payers),
                selectinload(Transaction.shares),
            )
        )
        if transaction is None:
            raise RepositoryError(f"Transaction not found in group: {transaction_id}")
        group = _require_group(session, group_id)
        _require_active_group(group)
        if currency != group.base_currency and not exchange_rate_override:
            raise RepositoryError("Non-base currency transactions require a manual exchange rate")
        _require_members(session, group_id, set(payers) | set(shares))

        transaction.transaction_type = transaction_type
        transaction.description = description
        transaction.category = category
        transaction.amount_minor = amount_minor
        transaction.currency = currency
        transaction.exchange_rate_snapshot = exchange_rate_snapshot
        transaction.exchange_rate_override = exchange_rate_override
        if occurred_at is not None:
            transaction.occurred_at = occurred_at

        transaction.payers.clear()
        transaction.shares.clear()
        session.flush()
        transaction.payers.extend(
            TransactionPayer(
                group_id=group_id,
                member_id=member_id,
                amount_minor=amount,
            )
            for member_id, amount in payers.items()
        )
        transaction.shares.extend(
            TransactionShare(
                group_id=group_id,
                member_id=member_id,
                amount_minor=amount,
            )
            for member_id, amount in shares.items()
        )
        session.flush()
    return transaction


def delete_transaction(session: Session, group_id: str, transaction_id: str) -> None:
    with _atomic(session):
        transaction = session.scalar(
            select(Transaction).where(
                Transaction.group_id == group_id,
                Transaction.id == transaction_id,
            )
        )
        if transaction is None:
            raise RepositoryError(f"Transaction not found in group: {transaction_id}")
        _require_active_group(_require_group(session, group_id))
        session.delete(transaction)
        session.flush()


def _currency_exponent(currency: str) -> int:
    return _CURRENCY_EXPONENTS.get(currency, 2)


def _convert_allocations(
    allocations: list[tuple[str, int]],
    transaction: Transaction,
    base_currency: str,
) -> list[tuple[str, int]]:
    rate = Decimal(transaction.exchange_rate_snapshot)
    unit_adjustment = Decimal(10) ** (
        _currency_exponent(base_currency) - _currency_exponent(transaction.currency)
    )
    multiplier = rate * unit_adjustment
    total_in_base_minor = int(
        (Decimal(transaction.amount_minor) * multiplier).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )

    raw_amounts = [Decimal(amount) * multiplier for _, amount in allocations]
    rounded_down = [
        int(amount.quantize(Decimal("1"), rounding=ROUND_FLOOR))
        for amount in raw_amounts
    ]
    remainder = total_in_base_minor - sum(rounded_down)
    order = sorted(
        range(len(allocations)),
        key=lambda index: (-(raw_amounts[index] - rounded_down[index]), index),
    )
    for index in order[:remainder]:
        rounded_down[index] += 1
    return [
        (allocations[index][0], rounded_down[index])
        for index in range(len(allocations))
    ]


def fetch_group_balances(session: Session, group_id: str) -> dict[str, int]:
    """Return each member's net balance in the group's base-currency minor units."""
    with session.no_autoflush:
        group = _require_group(session, group_id)
        transactions = session.scalars(
            select(Transaction)
            .where(Transaction.group_id == group_id)
            .options(
                selectinload(Transaction.payers),
                selectinload(Transaction.shares),
            )
            .order_by(Transaction.occurred_at, Transaction.id)
        ).all()
        members = session.scalars(
            select(Member).where(Member.group_id == group_id).order_by(Member.id)
        ).all()

    balances = {member.id: 0 for member in members}
    for transaction in transactions:
        payers = [(payer.member_id, payer.amount_minor) for payer in transaction.payers]
        shares = [(share.member_id, share.amount_minor) for share in transaction.shares]
        if (
            not payers
            or not shares
            or sum(amount for _, amount in payers) != transaction.amount_minor
            or sum(amount for _, amount in shares) != transaction.amount_minor
        ):
            raise RepositoryError(
                f"Transaction allocations are inconsistent: {transaction.id}"
            )
        for member_id, amount in _convert_allocations(
            payers, transaction, group.base_currency
        ):
            balances[member_id] += amount
        for member_id, amount in _convert_allocations(
            shares, transaction, group.base_currency
        ):
            balances[member_id] -= amount

    if sum(balances.values()) != 0:
        raise RepositoryError(f"Group balances do not reconcile: {group_id}")
    return balances


def fetch_group_total_spent(session: Session, group_id: str) -> int:
    """Return gross expense spend in the group's base-currency minor units."""
    with session.no_autoflush:
        group = _require_group(session, group_id)
        expenses = session.scalars(
            select(Transaction)
            .where(
                Transaction.group_id == group_id,
                Transaction.transaction_type == "expense",
            )
            .order_by(Transaction.occurred_at, Transaction.id)
        ).all()

    return sum(
        _convert_allocations(
            [("", transaction.amount_minor)],
            transaction,
            group.base_currency,
        )[0][1]
        for transaction in expenses
    )
