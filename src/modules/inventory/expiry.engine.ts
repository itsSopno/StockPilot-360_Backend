/**
 * Expiry rules engine (BB-08 & PDF Section 4D / 4F)
 */

// Returns number of days until expiry (negative if already expired, null if no expiry date)
export function getDaysUntilExpiry(
  expiryDate: string | Date | null,
  referenceDate: Date = new Date(),
): number | null {
  if (!expiryDate) return null;

  const exp = typeof expiryDate === 'string' ? new Date(expiryDate) : new Date(expiryDate);
  // Compare using UTC date boundaries (start of day)
  const expDay = Date.UTC(exp.getUTCFullYear(), exp.getUTCMonth(), exp.getUTCDate());
  const refDay = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );

  return Math.floor((expDay - refDay) / (1000 * 60 * 60 * 24));
}

// A batch is expired if its expiry date is strictly before today
export function isBatchExpired(
  expiryDate: string | Date | null,
  referenceDate: Date = new Date(),
): boolean {
  const days = getDaysUntilExpiry(expiryDate, referenceDate);
  return days !== null && days < 0;
}

// A batch is "near expiry" if it expires within the next N days (default 30)
export function isBatchNearExpiry(
  expiryDate: string | Date | null,
  thresholdDays = 30,
  referenceDate: Date = new Date(),
): boolean {
  const days = getDaysUntilExpiry(expiryDate, referenceDate);
  return days !== null && days >= 0 && days <= thresholdDays;
}

// Blocks dispatching expired or quarantined batches
export function canDispatchBatch(batch: {
  expiryDate: string | Date | null;
  isQuarantined: boolean;
  referenceDate?: Date;
}): { allowed: boolean; reason?: string } {
  if (batch.isQuarantined) {
    return { allowed: false, reason: 'Batch is quarantined and cannot be dispatched' };
  }
  if (isBatchExpired(batch.expiryDate, batch.referenceDate)) {
    return { allowed: false, reason: 'Batch is expired and cannot be dispatched' };
  }
  return { allowed: true };
}
