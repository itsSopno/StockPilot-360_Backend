import { Decimal } from 'decimal.js';
import { roundQty, toDec } from '../../common/utils/decimal.js';

type NumInput = string | number | Decimal;

export interface ReorderInput {
  availableQty: NumInput;
  reservedQty?: NumInput;
  pendingPoQty?: NumInput;
  minStock: NumInput;
  maxStock: NumInput;
}

export interface ReorderSuggestion {
  needsReorder: boolean;
  availableQty: string;
  pendingPoQty: string;
  effectiveStock: string;
  minStock: string;
  maxStock: string;
  suggestedReorderQty: string;
}

/**
 * Low-stock & automatic reorder suggestion engine.
 * Formula:
 *   effectiveStock = availableQty + pendingPoQty
 *   needsReorder   = effectiveStock <= minStock
 *   suggestedQty   = needsReorder ? max(0, maxStock - effectiveStock) : 0
 */
export function calculateReorderSuggestion(input: ReorderInput): ReorderSuggestion {
  const available = toDec(input.availableQty);
  const pendingPo = toDec(input.pendingPoQty ?? 0);
  const minStock = toDec(input.minStock);
  const maxStock = toDec(input.maxStock);

  const effectiveStock = available.plus(pendingPo);
  const needsReorder = effectiveStock.lte(minStock);
  const rawReorder = maxStock.minus(effectiveStock);
  const suggested = needsReorder && rawReorder.gt(0) ? rawReorder : toDec(0);

  return {
    needsReorder,
    availableQty: roundQty(available),
    pendingPoQty: roundQty(pendingPo),
    effectiveStock: roundQty(effectiveStock),
    minStock: roundQty(minStock),
    maxStock: roundQty(maxStock),
    suggestedReorderQty: roundQty(suggested),
  };
}

export type AgeBucket = '0-30' | '31-60' | '61-90' | '91-180' | '180+';

/**
 * Groups stock layers into age buckets required by PDF Section 4F.
 */
export function getStockAgeBucket(receivedAt: Date, now: Date = new Date()): AgeBucket {
  const diffMs = now.getTime() - receivedAt.getTime();
  const ageDays = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));

  if (ageDays <= 30) return '0-30';
  if (ageDays <= 60) return '31-60';
  if (ageDays <= 90) return '61-90';
  if (ageDays <= 180) return '91-180';
  return '180+';
}
