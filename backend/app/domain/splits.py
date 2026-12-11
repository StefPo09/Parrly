"""Deterministic, integer-based expense allocation."""

from decimal import Decimal
from math import floor


def split_expense(total: int, mode: str, values: list[int | float | str | None] | None = None) -> list[int]:
    """Split a total in minor units across ordered participants."""
    if total < 0:
        raise ValueError("Total must not be negative")
    if not values:
        raise ValueError("At least one participant is required")

    count = len(values)
    if mode == "equal":
        base, remainder = divmod(total, count)
        return [base + (1 if index < remainder else 0) for index in range(count)]

    weights = [Decimal(str(value)) for value in values]
    if any(weight < 0 for weight in weights):
        raise ValueError("Split values must not be negative")

    if mode == "exact":
        if sum(weights) != total:
            raise ValueError("Exact shares must add up to the total")
        return [int(value) for value in weights]

    if mode in {"percentage", "weight"}:
        denominator = sum(weights) if mode == "weight" else Decimal("100")
        if denominator <= 0:
            raise ValueError("Split weights must have a positive total")

        raw = [Decimal(total) * weight / denominator for weight in weights]
        allocations = [int(value // 1) for value in raw]
        remainder = total - sum(allocations)
        remainders = sorted(
            range(count),
            key=lambda index: (-(raw[index] - allocations[index]), index),
        )
        for index in remainders[:remainder]:
            allocations[index] += 1
        return allocations

    raise ValueError(f"Unsupported split mode: {mode}")
