import { z } from "zod";

export type SplitMode = "equal" | "exact" | "weight" | "percentage";

export class SplitValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SplitValidationError";
  }
}

const minorUnitAmountSchema = z.number()
  .int("Amount must be an integer number of minor units")
  .min(0, "Amount must not be negative")
  .max(Number.MAX_SAFE_INTEGER, "Amount exceeds the safe integer range");
const sharerCountSchema = z.number()
  .int("Sharer count must be an integer")
  .min(1, "At least one sharer is required");
const nonNegativeValueSchema = z.number()
  .finite("Split values must be finite numbers")
  .min(0, "Split values must not be negative");
const nonEmptyValuesSchema = z.array(nonNegativeValueSchema)
  .min(1, "At least one sharer is required");

interface DecimalFraction {
  numerator: bigint;
  denominator: bigint;
}

function toDecimalFraction(value: number): DecimalFraction {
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

function sumAsFraction(values: number[]): DecimalFraction {
  const fractions = values.map(toDecimalFraction);
  const denominator = fractions.reduce(
    (largest, fraction) => (fraction.denominator > largest ? fraction.denominator : largest),
    1n,
  );
  return {
    numerator: fractions.reduce(
      (sum, fraction) => sum + fraction.numerator * (denominator / fraction.denominator),
      0n,
    ),
    denominator,
  };
}

const exactValuesSchema = z.array(minorUnitAmountSchema)
  .min(1, "At least one sharer is required")
  .superRefine((values, context) => {
    const sum = values.reduce((total, value) => total + value, 0);
    if (!Number.isSafeInteger(sum)) {
      context.addIssue({ code: "custom", message: "Exact shares exceed the safe integer range" });
    }
  });

const positiveWeightValuesSchema = nonEmptyValuesSchema.refine(
  (values) => sumAsFraction(values).numerator > 0n,
  "Split weights must have a positive total",
);

const percentageValuesSchema = nonEmptyValuesSchema.superRefine((values, context) => {
  const sum = sumAsFraction(values);
  if (sum.numerator !== 100n * sum.denominator) {
    context.addIssue({ code: "custom", message: "Percentages must add up to 100" });
  }
});

export const equalSplitInputSchema = z.object({
  totalMinorUnits: minorUnitAmountSchema,
  sharerCount: sharerCountSchema,
});

export const exactSplitInputSchema = z.object({
  totalMinorUnits: minorUnitAmountSchema,
  exactAmounts: exactValuesSchema,
}).superRefine(({ totalMinorUnits, exactAmounts }, context) => {
  const sum = exactAmounts.reduce((total, amount) => total + amount, 0);
  if (Number.isSafeInteger(sum) && sum !== totalMinorUnits) {
    context.addIssue({
      code: "custom",
      message: "Exact shares must add up to the transaction amount",
      path: ["exactAmounts"],
    });
  }
});

export const weightedSplitInputSchema = z.object({
  totalMinorUnits: minorUnitAmountSchema,
  weights: positiveWeightValuesSchema,
});

export const percentageSplitInputSchema = z.object({
  totalMinorUnits: minorUnitAmountSchema,
  percentages: percentageValuesSchema,
});

export const splitExpenseInputSchema = z.discriminatedUnion("mode", [
  z.object({
    totalMinorUnits: minorUnitAmountSchema,
    mode: z.literal("equal"),
    sharerCount: sharerCountSchema,
  }),
  z.object({
    totalMinorUnits: minorUnitAmountSchema,
    mode: z.literal("exact"),
    values: exactValuesSchema,
  }).superRefine(({ totalMinorUnits, values }, context) => {
    const sum = values.reduce((total, amount) => total + amount, 0);
    if (Number.isSafeInteger(sum) && sum !== totalMinorUnits) {
      context.addIssue({
        code: "custom",
        message: "Exact shares must add up to the transaction amount",
        path: ["values"],
      });
    }
  }),
  z.object({
    totalMinorUnits: minorUnitAmountSchema,
    mode: z.literal("weight"),
    values: positiveWeightValuesSchema,
  }),
  z.object({
    totalMinorUnits: minorUnitAmountSchema,
    mode: z.literal("percentage"),
    values: percentageValuesSchema,
  }),
]);

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new SplitValidationError(result.error.issues.map((issue) => issue.message).join("; "));
  }
  return result.data;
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
  const parsed = parseInput(
    z.object({
      allocations: z.array(minorUnitAmountSchema).min(1, "At least one sharer is required"),
      remainder: z.number()
        .int()
        .min(Number.MIN_SAFE_INTEGER)
        .max(Number.MAX_SAFE_INTEGER),
      priorityOrder: z.array(z.number().int().min(0)).optional(),
    }),
    { allocations, remainder, priorityOrder },
  );
  const result = [...parsed.allocations];

  const seen = new Set<number>();
  for (const index of parsed.priorityOrder ?? result.map((_, i) => i)) {
    if (index >= result.length) {
      throw new SplitValidationError("Priority order contains an invalid sharer index");
    }
    if (seen.has(index)) {
      throw new SplitValidationError("Priority order contains duplicate sharer indexes");
    }
    seen.add(index);
  }

  const order = [...(parsed.priorityOrder ?? result.map((_, i) => i))];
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
  const input = parseInput(equalSplitInputSchema, { totalMinorUnits, sharerCount });

  const base = Math.floor(input.totalMinorUnits / input.sharerCount);
  const remainder = input.totalMinorUnits - base * input.sharerCount;
  return distributeRemainder(
    Array(input.sharerCount).fill(base),
    remainder,
  );
}

export function exactSplit(totalMinorUnits: number, exactAmounts: number[]): number[] {
  return parseInput(exactSplitInputSchema, { totalMinorUnits, exactAmounts }).exactAmounts;
}

function proportionalSplit(totalMinorUnits: number, values: number[]): number[] {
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
  const input = parseInput(weightedSplitInputSchema, { totalMinorUnits, weights });
  return proportionalSplit(input.totalMinorUnits, input.weights);
}

export function shareSplit(totalMinorUnits: number, shares: number[]): number[] {
  return weightedSplit(totalMinorUnits, shares);
}

export function percentageSplit(totalMinorUnits: number, percentages: number[]): number[] {
  const input = parseInput(percentageSplitInputSchema, { totalMinorUnits, percentages });
  return proportionalSplit(input.totalMinorUnits, input.percentages);
}

export function splitExpense(
  totalMinorUnits: number,
  mode: SplitMode,
  values?: number[],
): number[] {
  const input = parseInput(
    splitExpenseInputSchema,
    mode === "equal"
      ? { totalMinorUnits, mode, sharerCount: values?.length }
      : { totalMinorUnits, mode, values },
  );
  if (input.mode === "equal") return equalSplit(input.totalMinorUnits, input.sharerCount);
  if (input.mode === "exact") return exactSplit(input.totalMinorUnits, input.values);
  if (input.mode === "weight") return weightedSplit(input.totalMinorUnits, input.values);
  return percentageSplit(input.totalMinorUnits, input.values);
}

// Common aliases for callers that use "amount", "shares", or "weights" terminology.
export const splitEqual = equalSplit;
export const splitExact = exactSplit;
export const splitByWeight = weightedSplit;
export const splitByShare = shareSplit;
export const splitByPercentage = percentageSplit;
