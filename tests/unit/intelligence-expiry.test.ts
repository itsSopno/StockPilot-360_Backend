import { describe, expect, it } from 'vitest';
import {
  calculateReorderSuggestion,
  getStockAgeBucket,
} from '../../src/modules/intelligence/intelligence.engine.js';
import {
  canDispatchBatch,
  getDaysUntilExpiry,
  isBatchExpired,
  isBatchNearExpiry,
} from '../../src/modules/inventory/expiry.engine.js';

describe('Intelligence & Expiry Engines (White Box Tests)', () => {
  it('generates reorder suggestion when stock reaches or falls below minimum', () => {
    const res = calculateReorderSuggestion({
      availableQty: 15,
      pendingPoQty: 5,
      minStock: 20,
      maxStock: 100,
    });

    expect(res.needsReorder).toBe(true);
    expect(res.effectiveStock).toBe('20.00');
    expect(res.suggestedReorderQty).toBe('80.00');
  });

  it('does not reorder when available + pending PO exceeds minimum threshold', () => {
    const res = calculateReorderSuggestion({
      availableQty: 15,
      pendingPoQty: 30,
      minStock: 20,
      maxStock: 100,
    });

    expect(res.needsReorder).toBe(false);
    expect(res.suggestedReorderQty).toBe('0.00');
  });

  it('classifies stock layers into exact PDF aging buckets', () => {
    const now = new Date('2026-06-01T00:00:00Z');
    const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60 * 1000);

    expect(getStockAgeBucket(daysAgo(10), now)).toBe('0-30');
    expect(getStockAgeBucket(daysAgo(45), now)).toBe('31-60');
    expect(getStockAgeBucket(daysAgo(75), now)).toBe('61-90');
    expect(getStockAgeBucket(daysAgo(120), now)).toBe('91-180');
    expect(getStockAgeBucket(daysAgo(200), now)).toBe('180+');
  });

  it('handles expiry boundaries and blocks expired or quarantined batches (BB-08)', () => {
    const ref = new Date('2026-06-01T00:00:00Z');

    expect(getDaysUntilExpiry(null, ref)).toBeNull();
    expect(isBatchExpired('2026-05-31', ref)).toBe(true);
    expect(isBatchExpired('2026-06-01', ref)).toBe(false);
    expect(isBatchNearExpiry('2026-06-15', 30, ref)).toBe(true);
    expect(isBatchNearExpiry('2026-08-01', 30, ref)).toBe(false);

    expect(canDispatchBatch({ expiryDate: '2026-05-31', isQuarantined: false, referenceDate: ref })).toEqual({
      allowed: false,
      reason: 'Batch is expired and cannot be dispatched',
    });
    expect(canDispatchBatch({ expiryDate: '2026-12-31', isQuarantined: true, referenceDate: ref })).toEqual({
      allowed: false,
      reason: 'Batch is quarantined and cannot be dispatched',
    });
    expect(canDispatchBatch({ expiryDate: '2026-12-31', isQuarantined: false, referenceDate: ref })).toEqual({
      allowed: true,
    });
  });
});
