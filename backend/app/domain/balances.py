"""Net balance calculation and debt simplification."""


def calculate_balances(
    member_ids: list[str],
    payments: list[tuple[str, int]],
    shares: list[tuple[str, int]],
    transfers: list[tuple[str, str, int]] | None = None,
) -> dict[str, int]:
    """Return paid - share + settled transfer adjustments in minor units."""
    balances = {member_id: 0 for member_id in member_ids}
    for member_id, amount in payments:
        balances[member_id] = balances.get(member_id, 0) + amount
    for member_id, amount in shares:
        balances[member_id] = balances.get(member_id, 0) - amount
    for sender, receiver, amount in transfers or []:
        balances[sender] = balances.get(sender, 0) + amount
        balances[receiver] = balances.get(receiver, 0) - amount
    return balances


def simplify_debt(balances: dict[str, int]) -> list[dict[str, str | int]]:
    """Greedily reduce balances to the minimum practical set of transfers."""
    debtors = [[name, -amount] for name, amount in balances.items() if amount < 0]
    creditors = [[name, amount] for name, amount in balances.items() if amount > 0]
    transfers: list[dict[str, str | int]] = []

    debtor_index = creditor_index = 0
    while debtor_index < len(debtors) and creditor_index < len(creditors):
        debtor, debt = debtors[debtor_index]
        creditor, credit = creditors[creditor_index]
        amount = min(debt, credit)
        transfers.append({"from": debtor, "to": creditor, "amount": amount})
        debtors[debtor_index][1] -= amount
        creditors[creditor_index][1] -= amount
        if debtors[debtor_index][1] == 0:
            debtor_index += 1
        if creditors[creditor_index][1] == 0:
            creditor_index += 1
    return transfers
