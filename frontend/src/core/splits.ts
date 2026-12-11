export type SplitMode = "equal" | "exact" | "weight" | "percentage";

export class SplitValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SplitValidationError";
  }
}

function assertMinorUnits(amount: number, name = "Amount"): void {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new SplitValidationError(`${name} must be a non-negative safe integer minor-unit amount`);
  }
}

function assertSharers(sharerCount: number): void {
  if (!Number.isSafeInteger(sharerCount) || sharerCount <= 0) {
    throw new SplitValidationError("At least one sharer is required");
  }
}

/**
 * Adds or removes leftover cents deterministically.
 * Positive remainders are distributed to priority sharers in index order.
 * Negative remainders are removed from priority sharers in index order.
 */
export function distributeRemainder(
  allocations: number[],
  remainder: number,
  priorityOrder: number[] = allocations.map((_, index) => index),
): number[] {
  const result = [...allocations];
  assertSharers(result.length);

  if (!Number.isSafeInteger(remainder)) {
    throw new SplitValidationError("Remainder must be a safe integer");
  }

  const seen = new Set<number>();
  for (const index of priorityOrder) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= result.length) {
      throw new SplitValidationError("Priority order contains an invalid sharer index");
    }
    if (seen.has(index)) {
      throw new SplitValidationError("Priority order contains duplicate sharer indexes");
    }
    seen.add(index);
  }

  const order = [...priorityOrder];
  for (let index = 0; index < result.length && order.length < result.length; index += 1) {
    if (!seen.has(index)) order.push(index);
  }

  let remaining = remainder;
  if (remaining > 0) {
    let cursor = 0;
    while (remaining !== 0) {
      const index = order[cursor % order.length];
      result[index] += 1;
      remaining -= 1;
      cursor += 1;
    }
  } else if (remaining < 0) {
    while (remaining !== 0) {
      let changed = false;
      for (const index of order) {
        if (result[index] > 0) {
          result[index] -= 1;
          remaining += 1;
          changed = true;
          if (remaining === 0) break;
        }
      }
      if (!changed) throw new SplitValidationError("Remainder could not be removed");
    }
  }

  if (result.some((share) => !Number.isSafeInteger(share) || share < 0)) {
    throw new SplitValidationError("Shares must be non-negative safe integers");
  }
  return result;
}

export function equalSplit(totalMinorUnits: number, sharerCount: number): number[] {
  assertMinorUnits(totalMinorUnits);
  assertSharers(sharerCount);

  const base = Math.floor(totalMinorUnits / sharerCount);
  const remainder = totalMinorUnits - base * sharerCount;
  return distributeRemainder(
    Array(sharerCount).fill(base),
    remainder,
  );
}

export function exactSplit(totalMinorUnits: number, exactAmounts: number[]): number[] {
  assertMinorUnits(totalMinorUnits);
  assertSharers(exactAmounts.length);

  const result = exactAmounts.map((amount) => {
    assertMinorUnits(amount, "Exact share");
    return amount;
  });
  const sum = result.reduce((current, amount) => current + amount, 0);
  if (!Number.isSafeInteger(sum)) {
    throw new SplitValidationError("Exact shares sum to an unsafe integer");
  }
  if (sum !== totalMinorUnits) {
    throw new SplitValidationError("Exact shares must add up to the transaction amount");
  }
  return result;
}

interface DecimalFraction {
  numerator: bigint;
  denominator: bigint;
}

function toDecimalFraction(value: number): DecimalFraction {
  if (!Number.isFinite(value) || value < 0) {
    throw new SplitValidationError("Split values must be finite and non-negative");
  }

  const text = value.toString().toLowerCase();
  const [coefficient, exponentText = "0"] = text.split("e");
  const exponent = Number(exponentText);
  const decimalParts = coefficient.split(".");
  const digits = (decimalParts[0] + (decimalParts[1] ?? "")).replace(/^0+/, "") || "0";
  const decimalPlaces = decimalParts[1]?.length ?? 0;
  const power = decimalPlaces - exponent;

  let numerator = BigInt(digits);
  let denominator = 1n;
  if (power > 0) denominator = 10n ** BigInt(power);
  if (power < 0) numerator *= 10n ** BigInt(-power);
  return { numerator, denominator };
}

function proportionalSplit(totalMinorUnits: number, values: number[]): number[] {
  assertMinorUnits(totalMinorUnits);
  assertSharers(values.length);

  const fractions = values.map(toDecimalFraction);
  const scale = fractions.reduce(
    (largest, fraction) => (fraction.denominator > largest ? fraction.denominator : largest),
    1n,
  );
  const weights = fractions.map((fraction) => (fraction.numerator * (scale / fraction.denominator)));
  const denominator = weights.reduce((sum, weight) => sum + weight, 0n);
  if (denominator === 0n) {
    throw new SplitValidationError("Split values must have a positive total");
  }

  const allocations: number[] = [];
  const remainders: { index: number; remainder: bigint; denominator: bigint }[] = [];
  for (let index = 0; index < weights.length; index += 1) {
    const numerator = BigInt(totalMinorUnits) * weights[index];
    const base = numerator / denominator;
    const remainder = numerator % denominator;
    allocations.push(Number(base));
    remainders.push({ index, remainder, denominator });
  }

  const leftover = totalMinorUnits - allocations.reduce((sum, share) => sum + share, 0);
  remainders.sort((left, right) => {
    const leftProduct = left.remainder * right.denominator;
    const rightProduct = right.remainder * left.denominator;
    if (leftProduct > rightProduct) return -1;
    if (leftProduct < rightProduct) return 1;
    return left.index - right.index;
  });

  return distributeRemainder(
    allocations,
    leftover,
    remainders.map((entry) => entry.index),
  );
}

export function weightedSplit(totalMinorUnits: number, weights: number[]): number[] {
  return proportionalSplit(totalMinorUnits, weights);
}

export function shareSplit(totalMinorUnits: number, shares: number[]): number[] {
  return weightedSplit(totalMinorUnits, shares);
}

export function percentageSplit(totalMinorUnits: number, percentages: number[]): number[] {
  const fractions = percentages.map(toDecimalFraction);
  const scale = fractions.reduce(
    (largest, fraction) => (fraction.denominator > largest ? fraction.denominator : largest),
    1n,
  );
  const numerator = fractions.reduce(
    (sum, fraction) => sum + fraction.numerator * (scale / fraction.denominator),
    0n,
  );
  if (numerator !== 100n * scale) {
    throw new SplitValidationError("Percentages must add up to 100");
  }
  return proportionalSplit(totalMinorUnits, percentages);
}

export function splitExpense(
  totalMinorUnits: number,
  mode: SplitMode,
  values?: number[],
): number[] {
  if (mode === "equal") {
    if (values?.length) return equalSplit(totalMinorUnits, values.length);
    throw new SplitValidationError("Equal splits require a sharer count");
  }
  if (!values?.length) throw new SplitValidationError("Split values are required");
  if (mode === "exact") return exactSplit(totalMinorUnits, values);
  if (mode === "weight") return weightedSplit(totalMinorUnits, values);
  if (mode === "percentage") return percentageSplit(totalMinorUnits, values);
  throw new SplitValidationError(`Unsupported split mode: ${String(mode)}`);
}

// Common aliases for callers that use "amount", "shares", or "weights" terminology.
export const splitEqual = equalSplit;
export const splitExact = exactSplit;
export const splitByWeight = weightedSplit;
export const splitByShare = shareSplit;
export const splitByPercentage = percentageSplit;
