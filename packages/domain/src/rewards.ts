import { currencyMinorDigits } from './currency';
import { calculateCart, calculateLine, type CartLine } from './money';
import { prorateCumulativeMinor } from './refund';

export type LoyaltyRules = Readonly<{
  enabled: boolean;
  pointsPerMajorUnit: number;
  redeemValueMinorPerPoint: number;
  minRedeemPoints: number;
}>;

function natural(value: number, label: string, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError(label);
  return value;
}

// Largest remainders, then immutable variant IDs, make reordering a cart immaterial.
function distribute(total: number, rows: readonly {variantId:string; weight:number}[]) {
  const denominator = rows.reduce((sum, row) => sum + BigInt(row.weight), 0n);
  if (!total) return rows.map(() => 0);
  if (!denominator) throw new RangeError('NO_ELIGIBLE_VALUE');
  const parts = rows.map(({variantId, weight}, index) => {
    const numerator = BigInt(weight) * BigInt(total);
    return {variantId, index, units:Number(numerator / denominator), remainder:numerator % denominator};
  });
  let extra = total - parts.reduce((sum, part) => sum + part.units, 0);
  const amounts = parts.map(part => part.units);
  parts.sort((a,b) => a.remainder === b.remainder
    ? (a.variantId < b.variantId ? -1 : 1)
    : (a.remainder > b.remainder ? -1 : 1));
  for (const part of parts) {
    if (!extra) break;
    amounts[part.index] = part.units + 1;
    extra--;
  }
  return amounts;
}

/**
 * Pure calculation for a server-priced cart with an identified customer.
 * No balance is reserved here. At commit the Worker must enforce eligibility,
 * bind the quote to the customer and tenders, and debit in the D1 sale batch.
 */
export function calculateCustomerRewards(input: Readonly<{
  lines: readonly CartLine[];
  currency: string;
  rules: LoyaltyRules;
  pointsBalance: number;
  redeemPoints: number;
  creditBalanceMinor: number;
  applyCreditMinor: number;
  provisional: boolean;
}>) {
  const {lines, rules, provisional} = input;
  if (!lines.length || lines.length > 200 || new Set(lines.map(l => l.variantId)).size !== lines.length)
    throw new RangeError('INVALID_REWARD_LINES');
  const scale = 10n ** BigInt(currencyMinorDigits(input.currency));
  const requested = natural(input.redeemPoints, 'INVALID_POINTS');
  const credit = natural(input.applyCreditMinor, 'INVALID_CREDIT');
  natural(rules.pointsPerMajorUnit, 'INVALID_EARN_RATE', 1);
  natural(rules.redeemValueMinorPerPoint, 'INVALID_POINT_VALUE', 1);
  natural(rules.minRedeemPoints, 'INVALID_REDEMPTION_MINIMUM', 1);
  if (provisional && (requested || credit)) throw new RangeError('OFFLINE_REDEMPTION');
  if (requested && !rules.enabled) throw new RangeError('LOYALTY_DISABLED');
  if (requested > natural(input.pointsBalance, 'INVALID_POINTS_BALANCE')) throw new RangeError('INSUFFICIENT_POINTS');
  if (credit > natural(input.creditBalanceMinor, 'INVALID_CREDIT_BALANCE')) throw new RangeError('INSUFFICIENT_STORE_CREDIT');

  const before = calculateCart(lines);
  const pointValue = BigInt(rules.redeemValueMinorPerPoint);
  const capacity = BigInt(before.subtotalMinor - before.discountMinor) / pointValue;
  const redeemed = Math.min(requested, Number(capacity));
  if (requested && redeemed < rules.minRedeemPoints) throw new RangeError('BELOW_REDEMPTION_MINIMUM');
  const discount = Number(BigInt(redeemed) * pointValue);
  const shares = distribute(discount, lines.map(line => {
    const amount = calculateLine(line);
    return {variantId:line.variantId, weight:amount.subtotalMinor - amount.discountMinor};
  }));
  const discounted = lines.map((line,i) => ({...line, discountMinor:(line.discountMinor ?? 0) + shares[i]!}));
  const totals = calculateCart(discounted);
  if (credit > totals.totalMinor) throw new RangeError('CREDIT_EXCEEDS_PAYABLE');

  // Loyalty already reduced the tax base. Subtract store credit once, with a zero floor.
  const eligible = Math.max(0, totals.totalMinor - totals.taxMinor - credit);
  const earned = rules.enabled && !provisional
    ? natural(Number(BigInt(eligible) * BigInt(rules.pointsPerMajorUnit) / scale), 'POINTS_OVERFLOW')
    : 0;
  const earnShares = distribute(earned, discounted.map(line => {
    const amount = calculateLine(line);
    return {variantId:line.variantId, weight:amount.totalMinor - amount.taxMinor};
  }));
  const redeemShares = distribute(redeemed, lines.map((line,i) => ({variantId:line.variantId, weight:shares[i]!})));
  return {
    totals, payableBeforeCashRoundingMinor:totals.totalMinor - credit, storeCreditAppliedMinor:credit,
    earnedPoints:earned, redeemedPoints:redeemed, redemptionDiscountMinor:discount,
    lines:discounted.map((line,i) => ({...line, loyaltyDiscountMinor:shares[i]!,
      earnedPoints:earnShares[i]!, redeemedPoints:redeemShares[i]!})),
  };
}

export type RewardReturn = Readonly<{
  quantity: number; returnedBefore: number; returning: number;
  earnedPoints: number; redeemedPoints: number;
}>;

/** Operates on immutable per-line allocations. Current rates never reprice an old return. */
export function calculateRewardReturn(lines: readonly RewardReturn[], balance: number) {
  natural(balance, 'INVALID_POINTS_BALANCE');
  if (!lines.length || lines.length > 200) throw new RangeError('INVALID_REWARD_LINES');
  let due = 0;
  let restored = 0;
  for (const line of lines) {
    const through = line.returnedBefore + natural(line.returning, 'INVALID_RETURN_QUANTITY', 1);
    const delta = (original: number) => prorateCumulativeMinor(original, line.quantity, through)
      - prorateCumulativeMinor(original, line.quantity, line.returnedBefore);
    due = natural(due + delta(line.earnedPoints), 'POINTS_OVERFLOW');
    restored = natural(restored + delta(line.redeemedPoints), 'POINTS_OVERFLOW');
  }
  const available = natural(balance + restored, 'POINTS_OVERFLOW');
  const reversed = Math.min(available, due);
  return {restoredPoints:restored, reversedPoints:reversed, shortfallPoints:due - reversed, balanceAfter:available - reversed};
}
