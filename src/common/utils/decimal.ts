import { Decimal } from 'decimal.js';

// Always use Decimal instead of JavaScript float for financial calculations!
export function toDec(value: string | number | Decimal): Decimal {
  return new Decimal(value);
}

// Money values (e.g. COGS, revenue, profit) -> 2 decimal places
export function roundMoney(value: Decimal | string | number): string {
  return toDec(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

// Unit cost values (e.g. WAC per unit) -> 4 decimal places for accuracy
export function roundCost(value: Decimal | string | number): string {
  return toDec(value).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);
}

// Quantity values -> 2 decimal places
export function roundQty(value: Decimal | string | number): string {
  return toDec(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}
