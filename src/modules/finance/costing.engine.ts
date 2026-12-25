import { Decimal } from 'decimal.js';
import { AppError } from '../../common/errors/app-errors.js';
import { roundCost, roundMoney, roundQty, toDec } from '../../common/utils/decimal.js';

type NumInput = string | number | Decimal;

export interface FifoLayerInput {
  id: string;
  remainingQty: NumInput;
  unitCost: NumInput;
}

export interface FifoConsumptionItem {
  layerId: string;
  consumedQty: string;
  remainingAfter: string;
  unitCost: string;
  layerCost: string;
}

export interface FifoIssueResult {
  totalIssuedQty: string;
  totalCogs: string;
  consumptions: FifoConsumptionItem[];
}

/**
 * FIFO Engine (First-In, First-Out)
 * Assumes `layers` are already sorted oldest-first (earliest receivedAt first).
 *
 * Example from StockPilot 360 PDF:
 *   Layer 1: 100 units @ 100
 *   Layer 2: 100 units @ 120
 *   Issue 150 units -> (100 * 100) + (50 * 120) = 16,000.00
 */
export function calculateFifoIssue(
  layers: FifoLayerInput[],
  issueQtyInput: NumInput,
): FifoIssueResult {
  const issueQty = toDec(issueQtyInput);

  if (issueQty.lte(0)) {
    throw AppError.badRequest('Issue quantity must be greater than zero', 'INVALID_QUANTITY');
  }

  let needed = issueQty;
  let totalCogs = toDec(0);
  const consumptions: FifoConsumptionItem[] = [];

  for (const layer of layers) {
    if (needed.lte(0)) break;

    const availableInLayer = toDec(layer.remainingQty);
    if (availableInLayer.lte(0)) continue;

    // Take as much as needed from the oldest layer (or whatever is left in it)
    const takeQty = availableInLayer.lt(needed) ? availableInLayer : needed;
    const layerCost = takeQty.mul(toDec(layer.unitCost));
    const remainingAfter = availableInLayer.minus(takeQty);

    consumptions.push({
      layerId: layer.id,
      consumedQty: roundQty(takeQty),
      remainingAfter: roundQty(remainingAfter),
      unitCost: roundCost(layer.unitCost),
      layerCost: roundMoney(layerCost),
    });

    totalCogs = totalCogs.plus(layerCost);
    needed = needed.minus(takeQty);
  }

  // If layers did not have enough stock, reject cleanly
  if (needed.gt(0)) {
    throw AppError.conflict(
      'Not enough FIFO cost layers to cover requested issue quantity',
      'INSUFFICIENT_COST_LAYERS',
    );
  }

  return {
    totalIssuedQty: roundQty(issueQty),
    totalCogs: roundMoney(totalCogs),
    consumptions,
  };
}

/**
 * WAC Engine (Weighted Average Cost)
 * Recalculated whenever new stock is received!
 *
 * Example from StockPilot 360 PDF:
 *   Existing: 100 units @ 100 = 10,000
 *   Receipt : 100 units @ 120 = 12,000
 *   New WAC = (10,000 + 12,000) / (100 + 100) = 110.0000 per unit
 */
export function calculateNewWac(
  currentQtyInput: NumInput,
  currentWacInput: NumInput,
  receivedQtyInput: NumInput,
  receivedUnitCostInput: NumInput,
): string {
  const currentQty = toDec(currentQtyInput);
  const currentWac = toDec(currentWacInput);
  const receivedQty = toDec(receivedQtyInput);
  const receivedUnitCost = toDec(receivedUnitCostInput);

  if (receivedQty.lte(0)) {
    throw AppError.badRequest('Received quantity must be greater than zero', 'INVALID_QUANTITY');
  }
  if (receivedUnitCost.lt(0)) {
    throw AppError.badRequest('Unit cost cannot be negative', 'INVALID_COST');
  }

  // If there is no existing stock, new WAC is simply the received unit cost
  const safeCurrentQty = currentQty.gt(0) ? currentQty : toDec(0);
  const totalQty = safeCurrentQty.plus(receivedQty);
  const totalValue = safeCurrentQty.mul(currentWac).plus(receivedQty.mul(receivedUnitCost));

  return roundCost(totalValue.div(totalQty));
}

/**
 * Calculates COGS using the current WAC per unit.
 */
export function calculateWacCogs(
  issueQtyInput: NumInput,
  wacCostInput: NumInput,
): string {
  const issueQty = toDec(issueQtyInput);
  const wacCost = toDec(wacCostInput);

  if (issueQty.lte(0)) {
    throw AppError.badRequest('Issue quantity must be greater than zero', 'INVALID_QUANTITY');
  }

  return roundMoney(issueQty.mul(wacCost));
}

/**
 * Calculates Gross Profit = Revenue - COGS
 */
export function calculateGrossProfit(
  revenueInput: NumInput,
  cogsInput: NumInput,
): string {
  return roundMoney(toDec(revenueInput).minus(toDec(cogsInput)));
}

/**
 * Calculates total remaining value of FIFO layers.
 */
export function calculateFifoValuation(layers: FifoLayerInput[]): string {
  let total = toDec(0);
  for (const layer of layers) {
    const qty = toDec(layer.remainingQty);
    if (qty.gt(0)) {
      total = total.plus(qty.mul(toDec(layer.unitCost)));
    }
  }
  return roundMoney(total);
}
