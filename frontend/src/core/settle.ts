export interface ExpenseAllocation {
  memberId: string;
  amount: number;
}

export interface SharedExpense {
  payments: ExpenseAllocation[];
  fairShares: ExpenseAllocation[];
}

export interface RecordedSettlement {
  fromMemberId: string;
  toMemberId: string;
  amount: number;
}

export interface SettlementTransfer {
  fromMemberId: string;
  toMemberId: string;
  amount: number;
}

export class SettlementValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettlementValidationError";
  }
}

function assertAmount(amount: number, label: string, allowZero = true): void {
  if (
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    (!allowZero && amount === 0)
  ) {
    throw new SettlementValidationError(
      `${label} must be a ${allowZero ? "non-negative" : "positive"} safe integer minor-unit amount`,
    );
  }
}

function assertMember(
  memberId: string,
  members: Set<string>,
  label: string,
): void {
  if (!members.has(memberId)) {
    throw new SettlementValidationError(`${label} references unknown member "${memberId}"`);
  }
}

function addBalance(
  balances: Record<string, number>,
  memberId: string,
  amount: number,
): void {
  const updated = balances[memberId] + amount;
  if (!Number.isSafeInteger(updated)) {
    throw new SettlementValidationError(`Balance for "${memberId}" exceeds the safe integer range`);
  }
  balances[memberId] = updated;
}

/**
 * Computes each member's net position in minor units:
 * expenses contribute paid - fair share; recorded settlements adjust both sides.
 * Settlement amounts are expressed in the same currency as the group balances.
 */
export function computeNetBalances(
  memberIds: string[],
  expenses: SharedExpense[],
  settlements: RecordedSettlement[] = [],
): Record<string, number> {
  if (new Set(memberIds).size !== memberIds.length) {
    throw new SettlementValidationError("Member IDs must be unique");
  }
  if (memberIds.some((memberId) => !memberId.trim())) {
    throw new SettlementValidationError("Member IDs must not be empty");
  }

  const members = new Set(memberIds);
  const balances: Record<string, number> = Object.fromEntries(
    memberIds.map((memberId) => [memberId, 0]),
  );

  for (const [expenseIndex, expense] of expenses.entries()) {
    let paidTotal = 0;
    let shareTotal = 0;

    for (const payment of expense.payments) {
      assertMember(payment.memberId, members, `Expense ${expenseIndex} payment`);
      assertAmount(payment.amount, `Expense ${expenseIndex} payment`);
      paidTotal += payment.amount;
      if (!Number.isSafeInteger(paidTotal)) {
        throw new SettlementValidationError(`Expense ${expenseIndex} payment total is unsafe`);
      }
      addBalance(balances, payment.memberId, payment.amount);
    }

    for (const share of expense.fairShares) {
      assertMember(share.memberId, members, `Expense ${expenseIndex} fair share`);
      assertAmount(share.amount, `Expense ${expenseIndex} fair share`);
      shareTotal += share.amount;
      if (!Number.isSafeInteger(shareTotal)) {
        throw new SettlementValidationError(`Expense ${expenseIndex} share total is unsafe`);
      }
      addBalance(balances, share.memberId, -share.amount);
    }

    if (paidTotal !== shareTotal) {
      throw new SettlementValidationError(
        `Expense ${expenseIndex} payments and fair shares must have equal totals`,
      );
    }
  }

  for (const [settlementIndex, settlement] of settlements.entries()) {
    assertMember(settlement.fromMemberId, members, `Settlement ${settlementIndex} sender`);
    assertMember(settlement.toMemberId, members, `Settlement ${settlementIndex} recipient`);
    if (settlement.fromMemberId === settlement.toMemberId) {
      throw new SettlementValidationError(`Settlement ${settlementIndex} cannot be self-directed`);
    }
    assertAmount(settlement.amount, `Settlement ${settlementIndex}`, false);
    addBalance(balances, settlement.fromMemberId, settlement.amount);
    addBalance(balances, settlement.toMemberId, -settlement.amount);
  }

  return balances;
}

/**
 * Matches debtors to creditors in member order, settling the smaller balance
 * each time. This produces the standard greedy reduced transfer list.
 */
export function simplifyDebts(
  balances: Record<string, number>,
): SettlementTransfer[] {
  const debtors: { memberId: string; amount: number }[] = [];
  const creditors: { memberId: string; amount: number }[] = [];
  let netTotal = 0;

  for (const [memberId, balance] of Object.entries(balances)) {
    if (!memberId.trim()) {
      throw new SettlementValidationError("Member IDs must not be empty");
    }
    if (!Number.isSafeInteger(balance)) {
      throw new SettlementValidationError(`Balance for "${memberId}" must be a safe integer`);
    }
    netTotal += balance;
    if (!Number.isSafeInteger(netTotal)) {
      throw new SettlementValidationError("Net balance total exceeds the safe integer range");
    }

    if (balance < 0) debtors.push({ memberId, amount: -balance });
    if (balance > 0) creditors.push({ memberId, amount: balance });
  }

  if (netTotal !== 0) {
    throw new SettlementValidationError("Balances must sum to zero before simplifying debts");
  }

  const transfers: SettlementTransfer[] = [];
  let debtorIndex = 0;
  let creditorIndex = 0;

  while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
    const debtor = debtors[debtorIndex];
    const creditor = creditors[creditorIndex];
    const amount = Math.min(debtor.amount, creditor.amount);

    transfers.push({
      fromMemberId: debtor.memberId,
      toMemberId: creditor.memberId,
      amount,
    });

    debtor.amount -= amount;
    creditor.amount -= amount;
    if (debtor.amount === 0) debtorIndex += 1;
    if (creditor.amount === 0) creditorIndex += 1;
  }

  return transfers;
}

export function getSuggestedSettlements(
  memberIds: string[],
  expenses: SharedExpense[],
  settlements: RecordedSettlement[] = [],
): SettlementTransfer[] {
  return simplifyDebts(computeNetBalances(memberIds, expenses, settlements));
}
