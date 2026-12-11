import pytest

from app.domain.splits import split_expense
from app.domain.balances import calculate_balances, simplify_debt


def test_equal_split_reconciles_remainder():
    assert split_expense(1001, "equal", [None, None, None]) == [334, 334, 333]


def test_exact_split():
    assert split_expense(500, "exact", [100, 150, 250]) == [100, 150, 250]


def test_percentage_split():
    assert split_expense(1000, "percentage", [50, 25, 25]) == [500, 250, 250]


def test_weight_split_rounding():
    assert split_expense(100, "weight", [1, 1, 1]) == [34, 33, 33]


@pytest.mark.parametrize("total,mode,values", [(101, "exact", [50, 50]), (-1, "equal", [1, 2])])
def test_invalid_split(total, mode, values):
    with pytest.raises(ValueError):
        split_expense(total, mode, values)


def test_debt_simplification():
    balances = {"Amy": 800, "Ben": -300, "Cam": -500}
    assert simplify_debt(balances) == [
        {"from": "Ben", "to": "Amy", "amount": 300},
        {"from": "Cam", "to": "Amy", "amount": 500},
    ]


def test_calculate_balances_with_transfer():
    result = calculate_balances(
        ["Amy", "Ben"],
        [("Amy", 1000)],
        [("Amy", 500), ("Ben", 500)],
        [("Ben", "Amy", 500)],
    )
    assert result == {"Amy": 1000 - 500 - 500, "Ben": -500 + 500}
